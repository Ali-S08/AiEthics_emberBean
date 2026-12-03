/* Ember & Bean — Supabase layer
 * Adds phone-number OTP login for customers and stores menu, orders, reviews,
 * events and settings in Supabase instead of in-memory state.
 * Load AFTER the main inline <script> in index.html (see the 2 edits in the instructions).
 */
(function () {
  const SUPABASE_URL = "https://ynvrqmbktuervjwmbphf.supabase.co";
  // Public "anon" key: safe in the browser. Row-level security protects the data.
  const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludnJxbWJrdHVlcnZqd21icGhmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM1NDg1ODUsImV4cCI6MjEwOTEyNDU4NX0.O0bT7oqVb0756MIFkUuCvb-9McJ8ruD2eCzdCMy_BqQ";

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const $ = (id) => document.getElementById(id);
  const num = Number;
  let me = null, isAdmin = false, pendingPhone = null, resendTimer = null;

  state.queue = { active: 0, slots: {} };
  state.menu = []; state.events = []; state.reviews = []; state.orders = [];

  // ---------- mappers (database row -> shape the existing UI expects) ----------
  const mapMenu = (r) => ({ id: num(r.id), name: r.name, price: num(r.price), category: r.category, diet: r.diet || [], moods: r.moods || [], prep: r.prep, available: r.available, emoji: r.emoji });
  const mapEvent = (r) => ({ id: num(r.id), title: r.title, date: r.event_date, start: r.start_time, end: r.end_time, description: r.description });
  const mapOrder = (r) => ({ id: r.id, date: r.order_date, createdAt: r.created_at, items: r.items, notes: r.notes, type: r.order_type, pickupSlot: r.pickup_slot, status: r.status, subtotal: num(r.subtotal), tax: num(r.tax), total: num(r.total), estimatedReady: r.estimated_ready, completedAt: r.completed_at });
  const mapReview = (r) => ({ id: num(r.id), itemId: num(r.item_id), orderId: r.order_id, rating: r.rating, text: r.text, author: me && r.user_id === me.id ? "You" : "Guest", date: r.created_at, hidden: r.hidden, reply: r.reply || "" });

  // ---------- loading ----------
  async function loadQueue() { const q = await sb.rpc("get_queue_info"); if (q.data) state.queue = q.data; }
  async function loadPublic() {
    const [m, e, s, r] = await Promise.all([
      sb.from("menu_items").select("*").order("id"),
      sb.from("events").select("*"),
      sb.from("settings").select("*").eq("id", 1).single(),
      sb.from("reviews").select("*").order("created_at", { ascending: false }),
    ]);
    if (m.data) state.menu = m.data.map(mapMenu);
    if (e.data) state.events = e.data.map(mapEvent);
    if (s.data) {
      state.settings = { avgPrep: s.data.avg_prep, maxSlotOrders: s.data.max_slot_orders };
      state.costs = { ingredients: num(s.data.ingredient_cost), staff: num(s.data.staff_cost) };
      CONFIG.taxRate = num(s.data.tax_rate);
    }
    if (r.data) state.reviews = r.data.map(mapReview);
    await loadQueue();
  }
  async function loadOrders() {
    if (!me) { state.orders = []; return; }
    const { data } = await sb.from("orders").select("*").order("created_at", { ascending: false });
    if (data) state.orders = data.map(mapOrder);
  }

  // ---------- rendering helpers ----------
  function renderCartKeep() {
    const sel = $("pickupSlot"), v = sel && sel.value;
    renderCart();
    if (v && [...$("pickupSlot").options].some((o) => o.value === v && !o.disabled)) $("pickupSlot").value = v;
  }
  function renderMood() {
    if (!state.selectedMood) return;
    const b = [...document.querySelectorAll(".mood-btn")].find((x) => x.textContent === state.selectedMood);
    chooseMood(state.selectedMood, b);
  }
  function renderTrackingIfAny() {
    const o = state.orders.find((x) => x.id === $("trackId").value.trim().toUpperCase());
    if (o) renderTracking(o);
  }
  function adminOpen() { return isAdmin && !$("adminPanel").classList.contains("hidden"); }
  function renderLive() {
    renderMenu(); renderMood(); renderEvents(); renderReviews(); updateWait();
    renderCartKeep(); renderMyOrders(); renderTrackingIfAny();
    if (adminOpen()) { renderKanban(); renderRevenue(); }
  }
  function renderAll() {
    renderLive();
    if (adminOpen()) renderAdminAll();
  }

  // Overrides: queue info (wait time + pickup slot capacity) now comes from the server
  window.updateWait = function () {
    const a = state.queue.active || 0;
    $("waitTime").textContent = `${a * state.settings.avgPrep} min`;
    $("activeOrdersText").textContent = a ? `${a} active order${a > 1 ? "s" : ""}` : "No active orders";
  };
  window.slotCount = (s) => num((state.queue.slots || {})[s] || 0);

  // ---------- auth UI ----------
  document.body.insertAdjacentHTML("beforeend", `
<dialog id="loginDialog"><div class="dialog-inner">
  <div class="drawer-head"><h2>Log in</h2><button class="icon-btn" aria-label="Close" onclick="document.getElementById('loginDialog').close()">×</button></div>
  <div id="loginStep1">
    <p class="subtle">Enter your mobile number. We'll text you a 6-digit code.</p>
    <div class="field"><label for="loginPhone">Mobile number</label><input id="loginPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+91 98765 43210"></div>
    <div id="otpMsg1"></div>
    <button class="primary" style="width:100%;margin-top:10px" id="sendOtpBtn">Send code</button>
  </div>
  <div id="loginStep2" class="hidden">
    <p class="subtle" id="otpSentTo"></p>
    <div class="field"><label for="loginOtp">6-digit code</label><input id="loginOtp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456"></div>
    <div id="otpMsg2"></div>
    <button class="primary" style="width:100%;margin-top:10px" id="verifyOtpBtn">Verify &amp; log in</button>
    <div class="actions" style="margin-top:10px"><button id="resendBtn">Resend code</button><button id="changeNumBtn">Change number</button></div>
  </div>
</div></dialog>`);
  $("track").querySelector(".card").insertAdjacentHTML("beforeend", `<div id="myOrders" style="margin-top:14px"></div>`);
  document.querySelector(".nav").insertAdjacentHTML("beforeend", `<button id="authBtn" onclick="authClick()">Login</button>`);

  function normPhone(v) {
    const d = v.replace(/[\s\-()]/g, "");
    if (/^\d{10}$/.test(d)) return "+91" + d;
    if (/^91\d{10}$/.test(d)) return "+" + d;
    if (/^0\d{10}$/.test(d)) return "+91" + d.slice(1);
    return /^\+\d{10,15}$/.test(d) ? d : null;
  }
  window.openLogin = function () {
    $("loginStep1").classList.remove("hidden"); $("loginStep2").classList.add("hidden");
    clearMessage("otpMsg1"); clearMessage("otpMsg2"); $("loginOtp").value = "";
    if (!$("loginDialog").open) $("loginDialog").showModal();
  };
  window.authClick = async function () {
    if (me) { await sb.auth.signOut(); return; }
    openLogin();
  };
  function updateAuthBtn() {
    const b = $("authBtn");
    b.textContent = me ? "Log out" : "Login";
    b.title = me && me.phone ? "Signed in as +" + me.phone : (me && me.email ? "Signed in as " + me.email : "");
  }
  function startResendCooldown() {
    let s = 30; const b = $("resendBtn"); b.disabled = true; clearInterval(resendTimer);
    resendTimer = setInterval(() => {
      s--; b.textContent = s > 0 ? `Resend code (${s}s)` : "Resend code";
      if (s <= 0) { b.disabled = false; clearInterval(resendTimer); }
    }, 1000);
    b.textContent = "Resend code (30s)";
  }
  async function sendOtp() {
    clearMessage("otpMsg1"); clearMessage("otpMsg2");
    const p = pendingPhone && !$("loginStep2").classList.contains("hidden") ? pendingPhone : normPhone($("loginPhone").value);
    if (!p) return showMessage("otpMsg1", "Enter a valid mobile number, e.g. 98765 43210 or +91 98765 43210.");
    const btn = $("sendOtpBtn"); btn.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ phone: p });
    btn.disabled = false;
    if (error) return showMessage($("loginStep2").classList.contains("hidden") ? "otpMsg1" : "otpMsg2", "We couldn't send the code. Please check the number and try again in a moment.");
    pendingPhone = p;
    $("otpSentTo").textContent = "We sent a code to " + p + ".";
    $("loginStep1").classList.add("hidden"); $("loginStep2").classList.remove("hidden");
    $("loginOtp").focus(); startResendCooldown();
  }
  async function verifyOtp() {
    clearMessage("otpMsg2");
    const token = $("loginOtp").value.trim();
    if (!/^\d{6}$/.test(token)) return showMessage("otpMsg2", "Enter the 6-digit code from your SMS.");
    const btn = $("verifyOtpBtn"); btn.disabled = true;
    const { error } = await sb.auth.verifyOtp({ phone: pendingPhone, token, type: "sms" });
    btn.disabled = false;
    if (error) return showMessage("otpMsg2", "That code didn't work. Check it and try again, or request a new one.");
    $("loginDialog").close();
  }
  $("sendOtpBtn").onclick = sendOtp;
  $("resendBtn").onclick = sendOtp;
  $("verifyOtpBtn").onclick = verifyOtp;
  $("changeNumBtn").onclick = () => { $("loginStep2").classList.add("hidden"); $("loginStep1").classList.remove("hidden"); };
  $("loginPhone").addEventListener("keydown", (e) => { if (e.key === "Enter") sendOtp(); });
  $("loginOtp").addEventListener("keydown", (e) => { if (e.key === "Enter") verifyOtp(); });

  async function refreshAuth() {
    me = (await sb.auth.getSession()).data.session?.user || null;
    isAdmin = me ? (await sb.rpc("is_admin")).data === true : false;
    await Promise.all([loadPublic(), loadOrders()]);
    updateAuthBtn(); renderAll();
    if (!$("adminView").classList.contains("hidden")) applyAdminState();
    if (me && !$("trackId").value) { const a = state.orders.find((o) => o.status !== "Completed"); if (a) { $("trackId").value = a.id; trackOrder(); } }
  }
  sb.auth.onAuthStateChange((evt) => {
    if (["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(evt)) {
      if (evt === "SIGNED_OUT") { $("trackId").value = ""; $("trackingResult").innerHTML = ""; clearMessage("trackMessage"); }
      setTimeout(refreshAuth, 0); // never await supabase calls inside this callback
    }
  });

  // ---------- customer: my orders / tracking ----------
  function renderMyOrders() {
    const box = $("myOrders"); if (!box) return;
    if (!me) { box.innerHTML = `<div class="notice small">Log in with your mobile number to see and track your orders. <button class="ghost small" style="margin-left:6px" onclick="openLogin()">Log in</button></div>`; return; }
    const mine = state.orders.slice(0, 8);
    box.innerHTML = mine.length
      ? `<div class="small" style="font-weight:800;margin-bottom:6px">${isAdmin ? "Recent orders" : "My orders"}</div><div class="chips">${mine.map((o) => `<button class="chip" onclick="trackMy('${o.id}')">${o.id} • ${o.status} • ${money(o.total)}</button>`).join("")}</div>`
      : `<div class="subtle small">You haven't placed any orders yet.</div>`;
  }
  window.trackMy = (id) => { $("trackId").value = id; trackOrder(); };
  window.trackOrder = function () {
    const id = $("trackId").value.trim().toUpperCase();
    if (!me) { $("trackingResult").innerHTML = ""; return showMessage("trackMessage", "Log in with your mobile number to track your orders."); }
    const o = state.orders.find((x) => x.id === id);
    if (!o) { $("trackingResult").innerHTML = ""; return showMessage("trackMessage", "We couldn't find that order on your account."); }
    clearMessage("trackMessage"); renderTracking(o);
  };

  // ---------- customer: checkout ----------
  window.checkout = async function () {
    clearMessage("checkoutMsg");
    if (!state.cart.length) return showMessage("checkoutMsg", "Your cart is empty.");
    if (!me) { showMessage("checkoutMsg", "Please log in with your mobile number to place your order."); return openLogin(); }
    const type = $("orderType").value; let slot = null;
    if (type === "Pickup") { slot = $("pickupSlot").value; if (!slot) return showMessage("checkoutMsg", "Please choose an available pickup time."); }
    const { data, error } = await sb.rpc("place_order", { p_items: state.cart.map((l) => ({ id: l.id, qty: l.qty })), p_notes: $("orderNotes").value.trim(), p_type: type, p_slot: slot });
    if (error) { await loadPublic(); renderCartKeep(); return showMessage("checkoutMsg", error.message); }
    state.cart = []; $("orderNotes").value = "";
    await Promise.all([loadOrders(), loadQueue()]);
    renderCart(); updateWait(); renderMyOrders();
    toggleCart(false);
    $("trackId").value = data.id; trackOrder(); scrollToId("track");
  };

  // ---------- customer: reviews ----------
  window.saveReview = async function () {
    const itemId = num($("reviewItem").value), text = $("reviewText").value.trim();
    if (!me) return showMessage("reviewMsg", "Please log in first.");
    if (text.length < 3) return showMessage("reviewMsg", "Please write at least a few words about the item.");
    const { error } = await sb.from("reviews").upsert({ item_id: itemId, order_id: state.reviewOrderId, user_id: me.id, rating: state.reviewRating, text }, { onConflict: "order_id,item_id" });
    if (error) return showMessage("reviewMsg", "Couldn't save your review: " + error.message);
    await loadPublic(); renderReviews(); renderMenu(); if (adminOpen()) renderReviewAdmin();
    showMessage("reviewMsg", "Review saved. You can edit or delete it below.", "success");
    setTimeout(() => $("reviewDialog").close(), 700);
  };
  window.deleteOwnReview = async function (id) {
    if (!confirm("Delete your review?")) return;
    const { error } = await sb.from("reviews").delete().eq("id", id);
    if (error) return alert(error.message);
    await loadPublic(); renderReviews(); renderMenu(); if (adminOpen()) renderReviewAdmin();
  };

  // ---------- admin: access ----------
  window.adminPasswordLogin = async function () {
    const emailEl = $("adminStaffEmail"), pwEl = $("adminStaffPassword");
    const email = (emailEl ? emailEl.value.trim() : "") || "admin@emberbean.com";
    const pw = pwEl ? pwEl.value : "";
    clearMessage("adminLoginMsg");
    if (!pw) return showMessage("adminLoginMsg", "Enter your staff password.");
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    if (error) return showMessage("adminLoginMsg", "Incorrect staff email or password.");
    await refreshAuth();
  };
  async function applyAdminState() {
    const box = $("adminLogin"), panel = $("adminPanel");
    if (me && isAdmin) {
      box.classList.add("hidden"); panel.classList.remove("hidden");
      const sub = panel.querySelector(".subtle");
      if (sub) sub.textContent = `Signed in as ${me.email || ("+" + me.phone)} • Orders, menu, events, reviews and cafe settings.`;
      await loadOrders(); renderAdminAll(); return;
    }
    panel.classList.add("hidden"); box.classList.remove("hidden");
    const notice = me
      ? `<p class="subtle">This account isn't set up as staff. Sign in with a staff email &amp; password, or ask the owner to add your number.</p>`
      : `<p class="subtle">Sign in with your staff email &amp; password, or use mobile OTP.</p>`;
    box.innerHTML = `<h2>Staff dashboard</h2>${notice}
      <div class="field"><label for="adminStaffEmail">Staff email</label><input id="adminStaffEmail" type="email" autocomplete="username" placeholder="staff1@emberbean.com"></div>
      <div class="field"><label for="adminStaffPassword">Password</label><input id="adminStaffPassword" type="password" autocomplete="current-password" placeholder="Enter your password"></div>
      <div id="adminLoginMsg"></div>
      <button class="primary" style="width:100%;margin-top:10px" onclick="adminPasswordLogin()">Sign in with password</button>
      <button class="ghost" style="width:100%;margin-top:8px" onclick="openLogin()">Log in with mobile OTP</button>`;
    const onEnter = (e) => { if (e.key === "Enter") adminPasswordLogin(); };
    if ($("adminStaffEmail")) $("adminStaffEmail").addEventListener("keydown", onEnter);
    if ($("adminStaffPassword")) $("adminStaffPassword").addEventListener("keydown", onEnter);
  }
  const _showAdmin = window.showAdmin;
  window.showAdmin = function () { _showAdmin(); applyAdminState(); };
  window.adminLogout = async function () { await sb.auth.signOut(); showCustomer(); };

  // ---------- admin: orders ----------
  window.moveOrder = async function (id, status) {
    const { error } = await sb.from("orders").update({ status }).eq("id", id);
    if (error) alert(error.message);
    await Promise.all([loadOrders(), loadQueue()]);
    renderKanban(); updateWait(); renderRevenue(); renderMyOrders(); renderTrackingIfAny();
  };

  // ---------- admin: events ----------
  window.addEvent = async function () {
    const title = $("evTitle").value.trim(), date = $("evDate").value, start = $("evStart").value, end = $("evEnd").value, description = $("evDesc").value.trim();
    if (!title || !date || !start || !end || !description) return showMessage("evMsg", "Please complete every event field.");
    if (end <= start) return showMessage("evMsg", "End time must be after the start time.");
    const { error } = await sb.from("events").insert({ title, event_date: date, start_time: start, end_time: end, description });
    if (error) return showMessage("evMsg", error.message);
    await loadPublic(); renderEventsAdmin(); renderEvents();
  };
  window.editEvent = async function (id) {
    const e = state.events.find((x) => x.id === id); if (!e) return;
    const title = prompt("Event title:", e.title); if (title === null) return;
    const date = prompt("Date (YYYY-MM-DD):", e.date); if (date === null) return;
    const start = prompt("Start time (HH:MM):", e.start); if (start === null) return;
    const end = prompt("End time (HH:MM):", e.end); if (end === null) return;
    const description = prompt("Description:", e.description); if (description === null) return;
    if (!title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || end <= start || !description.trim()) return alert("Please enter valid event details.");
    const { error } = await sb.from("events").update({ title: title.trim(), event_date: date, start_time: start, end_time: end, description: description.trim() }).eq("id", id);
    if (error) return alert(error.message);
    await loadPublic(); renderEventsAdmin(); renderEvents();
  };
  window.deleteEvent = async function (id) {
    if (!confirm("Delete this event?")) return;
    const { error } = await sb.from("events").delete().eq("id", id);
    if (error) return alert(error.message);
    await loadPublic(); renderEventsAdmin(); renderEvents();
  };

  // ---------- admin: menu ----------
  const CATS = ["Hot drinks", "Cold drinks", "Snacks", "Desserts"];
  const csv = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
  async function afterMenuChange() { await loadPublic(); renderMenuAdmin(); renderMenu(); renderMood(); renderReviews(); renderCartKeep(); }
  window.addMenuItem = async function () {
    const name = $("miName").value.trim(), price = num($("miPrice").value), category = $("miCategory").value, prep = num($("miPrep").value);
    if (!name || !(price > 0) || !(prep > 0)) return showMessage("miMsg", "Enter a name, valid price and preparation time.");
    const { error } = await sb.from("menu_items").insert({ name, price, category, prep, diet: csv($("miDiet").value), moods: csv($("miMoods").value) });
    if (error) return showMessage("miMsg", error.message);
    afterMenuChange();
  };
  window.toggleAvailability = async function (id, v) {
    const { error } = await sb.from("menu_items").update({ available: v }).eq("id", id);
    if (error) alert(error.message);
    afterMenuChange();
  };
  window.editMenuItem = async function (id) {
    const i = itemById(id); if (!i) return;
    const name = prompt("Item name:", i.name); if (name === null) return;
    const price = prompt("Price:", i.price); if (price === null) return;
    const category = prompt("Category (Hot drinks, Cold drinks, Snacks, Desserts):", i.category); if (category === null) return;
    const prep = prompt("Prep time in minutes:", i.prep); if (prep === null) return;
    const diet = prompt("Diet tags, comma separated:", i.diet.join(", ")); if (diet === null) return;
    const moods = prompt("Mood tags, comma separated:", i.moods.join(", ")); if (moods === null) return;
    if (!name.trim() || !(num(price) > 0) || !(num(prep) > 0)) return alert("Name, price and prep time must be valid.");
    if (!CATS.includes(category.trim())) return alert("Category must be one of: " + CATS.join(", "));
    const { error } = await sb.from("menu_items").update({ name: name.trim(), price: num(price), category: category.trim(), prep: num(prep), diet: csv(diet), moods: csv(moods) }).eq("id", id);
    if (error) return alert(error.message);
    afterMenuChange();
  };
  window.deleteMenuItem = async function (id) {
    if (state.orders.some((o) => o.items.some((l) => num(l.id) === id))) return alert("This item appears in an order history, so it cannot be deleted. Mark it unavailable instead.");
    if (!confirm("Delete this menu item?")) return;
    const { error } = await sb.from("menu_items").delete().eq("id", id);
    if (error) return alert(error.message);
    afterMenuChange();
  };

  // ---------- admin: reviews ----------
  window.replyReview = async function (id) {
    const r = state.reviews.find((x) => x.id === id); if (!r) return;
    const x = prompt("Cafe reply:", r.reply || ""); if (x === null) return;
    const { error } = await sb.from("reviews").update({ reply: x.trim() || null }).eq("id", id);
    if (error) return alert(error.message);
    await loadPublic(); renderReviewAdmin(); renderReviews();
  };
  window.toggleReviewHidden = async function (id) {
    const r = state.reviews.find((x) => x.id === id); if (!r) return;
    const { error } = await sb.from("reviews").update({ hidden: !r.hidden }).eq("id", id);
    if (error) return alert(error.message);
    await loadPublic(); renderReviewAdmin(); renderReviews(); renderMenu();
  };

  // ---------- admin: settings & costs ----------
  window.saveSettings = async function () {
    const a = num($("avgPrep").value), m = num($("maxSlots").value);
    if (!(a >= 1) || !(m >= 1)) return showMessage("settingsMsg", "Both settings must be at least 1.");
    const { error } = await sb.from("settings").update({ avg_prep: a, max_slot_orders: m }).eq("id", 1);
    if (error) return showMessage("settingsMsg", error.message);
    state.settings.avgPrep = a; state.settings.maxSlotOrders = m;
    updateWait(); renderPickupSlots(); showMessage("settingsMsg", "Settings saved.", "success");
  };
  // The cost inputs update state.costs inline; persist whenever one changes.
  $("revenue").addEventListener("change", (e) => {
    if (e.target.type === "number") sb.from("settings").update({ ingredient_cost: state.costs.ingredients, staff_cost: state.costs.staff }).eq("id", 1).then(() => {});
  });

  // ---------- start ----------
  refreshAuth();
  setInterval(async () => {
    if (document.hidden) return;
    await Promise.all([loadPublic(), loadOrders()]);
    renderLive();
  }, 20000);
})();
