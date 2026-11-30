-- Ember & Bean Cafe — Supabase (Postgres) schema
-- Mirrors the in-memory `state` object in index.html.
-- Not applied yet. Run once in a Supabase project, then run seed.sql.

begin;

-- ---------------------------------------------------------------
-- Staff (replaces the hard-coded demo admin password)
-- ---------------------------------------------------------------
create table public.staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff s where s.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------
create table public.menu_items (
  id          bigint generated always as identity primary key,
  name        text not null check (length(name) between 1 and 80),
  price       numeric(10,2) not null check (price >= 0),
  category    text not null,
  diet        text[] not null default '{}',
  moods       text[] not null default '{}',
  prep_minutes int not null default 5 check (prep_minutes > 0),
  available   boolean not null default true,
  emoji       text,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------
create table public.events (
  id          bigint generated always as identity primary key,
  title       text not null check (length(title) between 1 and 120),
  event_date  date not null,
  start_time  time not null,
  end_time    time not null,
  description text not null default '',
  check (end_time > start_time)
);

-- ---------------------------------------------------------------
-- Settings (single row) and daily costs
-- ---------------------------------------------------------------
create table public.cafe_settings (
  id               boolean primary key default true check (id),
  avg_prep_minutes int not null default 7 check (avg_prep_minutes > 0),
  max_slot_orders  int not null default 3 check (max_slot_orders > 0),
  tax_rate         numeric(5,4) not null default 0.05 check (tax_rate >= 0),
  currency         text not null default '₹'
);

create table public.daily_costs (
  cost_date   date primary key default current_date,
  ingredients numeric(10,2) not null default 0 check (ingredients >= 0),
  staff       numeric(10,2) not null default 0 check (staff >= 0)
);

-- ---------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------
create type public.order_status as enum ('Received','Preparing','Ready','Completed');
create type public.order_type   as enum ('Dine-in','Takeaway','Pickup');

create sequence public.order_number_seq start 1001;

create table public.orders (
  id              text primary key default ('EB' || nextval('public.order_number_seq')),
  order_date      date not null default current_date,
  created_at      timestamptz not null default now(),
  notes           text not null default '' check (length(notes) <= 500),
  order_type      public.order_type not null,
  pickup_slot     time,
  status          public.order_status not null default 'Received',
  subtotal        numeric(10,2) not null,
  tax             numeric(10,2) not null,
  total           numeric(10,2) not null,
  estimated_ready timestamptz not null,
  completed_at    timestamptz,
  check ((order_type = 'Pickup') = (pickup_slot is not null))
);

create index orders_date_status_idx on public.orders (order_date, status);

create table public.order_items (
  id           bigint generated always as identity primary key,
  order_id     text not null references public.orders(id) on delete cascade,
  menu_item_id bigint references public.menu_items(id) on delete set null,
  name         text not null,          -- snapshot at time of order
  unit_price   numeric(10,2) not null, -- snapshot at time of order
  qty          int not null check (qty between 1 and 20)
);

create index order_items_order_idx on public.order_items (order_id);

-- ---------------------------------------------------------------
-- Reviews
-- ---------------------------------------------------------------
create table public.reviews (
  id           bigint generated always as identity primary key,
  menu_item_id bigint not null references public.menu_items(id) on delete cascade,
  order_id     text not null references public.orders(id) on delete cascade,
  rating       int not null check (rating between 1 and 5),
  body         text not null default '' check (length(body) <= 300),
  author       text not null default 'Guest',
  hidden       boolean not null default false,
  reply        text,
  created_at   timestamptz not null default now(),
  unique (order_id, menu_item_id)
);

-- ---------------------------------------------------------------
-- Row Level Security
-- Guests: read available menu, events, visible reviews, settings.
-- Guests never read or write orders directly; they use the RPCs below.
-- Staff: full access.
-- ---------------------------------------------------------------
alter table public.staff         enable row level security;
alter table public.menu_items    enable row level security;
alter table public.events        enable row level security;
alter table public.cafe_settings enable row level security;
alter table public.daily_costs   enable row level security;
alter table public.orders        enable row level security;
alter table public.order_items   enable row level security;
alter table public.reviews       enable row level security;

revoke all on all tables in schema public from anon, authenticated;

grant select on public.menu_items, public.events, public.reviews, public.cafe_settings to anon, authenticated;
grant insert, update, delete on public.menu_items, public.events, public.reviews to authenticated;
grant update on public.cafe_settings to authenticated;
grant select, insert, update, delete on public.daily_costs, public.orders, public.order_items to authenticated;
grant select on public.staff to authenticated;

create policy staff_self_read on public.staff for select to authenticated using (user_id = auth.uid());

create policy menu_public_read on public.menu_items for select using (available or public.is_staff());
create policy menu_staff_write on public.menu_items for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy events_public_read on public.events for select using (true);
create policy events_staff_write on public.events for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy settings_public_read on public.cafe_settings for select using (true);
create policy settings_staff_update on public.cafe_settings for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy costs_staff_all on public.daily_costs for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy orders_staff_all on public.orders for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy order_items_staff_all on public.order_items for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy reviews_public_read on public.reviews for select using (not hidden or public.is_staff());
create policy reviews_staff_write on public.reviews for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- ---------------------------------------------------------------
-- RPC: place_order
-- Prices, tax, wait time and slot capacity are computed server-side.
-- p_items: [{"menu_item_id": 2, "qty": 1}, ...]
-- ---------------------------------------------------------------
create or replace function public.place_order(
  p_items jsonb,
  p_type public.order_type,
  p_pickup_slot time default null,
  p_notes text default ''
)
returns table (order_id text, total numeric, estimated_ready timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.cafe_settings;
  v_subtotal numeric(10,2);
  v_prep int;
  v_active int;
  v_ready timestamptz;
  v_id text;
  v_line_count int;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Cart is empty';
  end if;

  select * into v_settings from public.cafe_settings where id;

  -- normalize duplicate lines and validate quantities on the aggregate
  create temp table _cart on commit drop as
    select (e->>'menu_item_id')::bigint as menu_item_id, sum((e->>'qty')::int) as qty
    from jsonb_array_elements(p_items) e
    group by 1;

  if exists (select 1 from _cart where qty is null or qty < 1 or qty > 20) then
    raise exception 'Invalid quantity';
  end if;

  select count(*) into v_line_count
  from _cart c join public.menu_items m on m.id = c.menu_item_id and m.available;
  if v_line_count <> (select count(*) from _cart) then
    raise exception 'One or more items are unavailable';
  end if;

  select sum(m.price * c.qty), max(m.prep_minutes)
    into v_subtotal, v_prep
  from _cart c join public.menu_items m on m.id = c.menu_item_id;

  if p_type = 'Pickup' then
    if p_pickup_slot is null then raise exception 'Pickup slot required'; end if;
    perform pg_advisory_xact_lock(hashtext('slot:' || current_date || p_pickup_slot));
    if (select count(*) from public.orders o
        where o.order_date = current_date and o.pickup_slot = p_pickup_slot and o.status <> 'Completed')
       >= v_settings.max_slot_orders then
      raise exception 'Pickup slot is full';
    end if;
  else
    p_pickup_slot := null;
  end if;

  select count(*) into v_active from public.orders o where o.status <> 'Completed';
  v_ready := now() + make_interval(mins => v_active * v_settings.avg_prep_minutes + v_prep);
  if p_pickup_slot is not null and (current_date + p_pickup_slot)::timestamptz > v_ready then
    v_ready := (current_date + p_pickup_slot)::timestamptz;
  end if;

  insert into public.orders (notes, order_type, pickup_slot, subtotal, tax, total, estimated_ready)
  values (
    left(coalesce(p_notes, ''), 500), p_type, p_pickup_slot,
    v_subtotal, round(v_subtotal * v_settings.tax_rate, 2),
    v_subtotal + round(v_subtotal * v_settings.tax_rate, 2), v_ready
  )
  returning id into v_id;

  insert into public.order_items (order_id, menu_item_id, name, unit_price, qty)
  select v_id, m.id, m.name, m.price, c.qty
  from _cart c join public.menu_items m on m.id = c.menu_item_id;

  return query select o.id, o.total, o.estimated_ready from public.orders o where o.id = v_id;
end;
$$;

-- ---------------------------------------------------------------
-- RPC: track_order — guests look up a single order by its ID
-- ---------------------------------------------------------------
create or replace function public.track_order(p_order_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', o.id, 'type', o.order_type, 'pickup_slot', o.pickup_slot,
    'status', o.status, 'total', o.total, 'estimated_ready', o.estimated_ready,
    'items', (select jsonb_agg(jsonb_build_object('menu_item_id', i.menu_item_id, 'name', i.name, 'qty', i.qty))
              from public.order_items i where i.order_id = o.id)
  )
  from public.orders o
  where o.id = upper(trim(p_order_id));
$$;

-- ---------------------------------------------------------------
-- RPC: submit_review — only for items in a completed order
-- ---------------------------------------------------------------
create or replace function public.submit_review(
  p_order_id text, p_menu_item_id bigint, p_rating int, p_body text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  if not exists (
    select 1 from public.orders o
    join public.order_items i on i.order_id = o.id
    where o.id = p_order_id and o.status = 'Completed' and i.menu_item_id = p_menu_item_id
  ) then
    raise exception 'Reviews are only allowed for items in a completed order';
  end if;

  insert into public.reviews (menu_item_id, order_id, rating, body)
  values (p_menu_item_id, p_order_id, p_rating, left(coalesce(p_body, ''), 300))
  on conflict (order_id, menu_item_id)
  do update set rating = excluded.rating, body = excluded.body
  returning id into v_id;

  return v_id;
end;
$$;

-- Wait-time banner without exposing order rows
create or replace function public.active_order_count()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.orders where status <> 'Completed';
$$;

revoke all on function public.place_order(jsonb, public.order_type, time, text) from public;
revoke all on function public.track_order(text) from public;
revoke all on function public.submit_review(text, bigint, int, text) from public;
revoke all on function public.active_order_count() from public;
grant execute on function public.place_order(jsonb, public.order_type, time, text) to anon, authenticated;
grant execute on function public.track_order(text) to anon, authenticated;
grant execute on function public.submit_review(text, bigint, int, text) to anon, authenticated;
grant execute on function public.active_order_count() to anon, authenticated;
grant execute on function public.is_staff() to anon, authenticated;

commit;
