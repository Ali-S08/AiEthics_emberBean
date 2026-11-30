-- Ember & Bean Cafe — seed data (matches sampleMenu / sampleEvents in index.html)

begin;

insert into public.cafe_settings (id, avg_prep_minutes, max_slot_orders, tax_rate, currency)
values (true, 7, 3, 0.05, '₹')
on conflict (id) do nothing;

insert into public.menu_items (name, price, category, diet, moods, prep_minutes, emoji) values
('Espresso',110,'Hot drinks','{Vegan,Gluten-free}','{Tired,Focused}',3,'☕'),
('Cappuccino',160,'Hot drinks','{Veg,Gluten-free}','{Tired,Happy,Focused}',5,'☕'),
('Caramel Cold Coffee',190,'Cold drinks','{Veg,Sweet}','{Happy,Celebrating}',5,'🥤'),
('Chamomile Tea',130,'Hot drinks','{Vegan,Gluten-free}','{Stressed,Cold}',4,'🍵'),
('Masala Chai',100,'Hot drinks','{Veg,Gluten-free}','{Cold,Happy}',5,'🫖'),
('Iced Matcha',180,'Cold drinks','{Veg,Gluten-free}','{Focused,Happy}',5,'🥤'),
('Chocolate Brownie',150,'Desserts','{Veg,Sweet}','{Stressed,Celebrating,Happy}',4,'🍫'),
('Blueberry Cheesecake',220,'Desserts','{Veg,Sweet}','{Celebrating,Happy}',6,'🍰'),
('Vegan Banana Bread',140,'Desserts','{Vegan,Sweet}','{Stressed,Focused}',3,'🍌'),
('Grilled Veg Pesto Sandwich',230,'Snacks','{Veg,Savory}','{Hungry,Focused}',8,'🥪'),
('Chicken Club Sandwich',280,'Snacks','{Non-veg,Savory}','{Hungry}',10,'🥪'),
('Paneer Tikka Wrap',240,'Snacks','{Veg,Savory}','{Hungry,Happy}',9,'🌯'),
('Chicken Croissant',250,'Snacks','{Non-veg,Savory}','{Hungry,Tired}',7,'🥐'),
('Avocado Toast',260,'Snacks','{Vegan,Savory}','{Focused,Hungry}',7,'🥑'),
('Gluten-free Cookie',120,'Desserts','{Veg,Gluten-free,Sweet}','{Happy,Stressed}',2,'🍪'),
('Spicy Potato Wedges',170,'Snacks','{Vegan,Gluten-free,Savory}','{Hungry,Celebrating}',6,'🍟'),
('Lemon Iced Tea',140,'Cold drinks','{Vegan,Gluten-free}','{Happy,Focused}',4,'🍋'),
('Red Velvet Cupcake',160,'Desserts','{Veg,Sweet}','{Celebrating,Happy}',4,'🧁');

insert into public.events (title, event_date, start_time, end_time, description) values
('Morning Brew Offer',current_date,'09:00','11:00','10% off hot drinks before 11 AM.'),
('Coffee Tasting',current_date,'15:00','16:00','Taste three single-origin coffees with our barista.'),
('Acoustic Live Music',current_date,'18:30','20:00','An easy evening of live acoustic music.'),
('Open Mic',current_date,'20:15','21:30','Poetry, music and stories. Sign up at the counter.');

commit;

-- To make someone staff after they sign up through Supabase Auth:
-- insert into public.staff (user_id) select id from auth.users where email = 'you@yourcafe.com';
