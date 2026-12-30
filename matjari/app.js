"use strict";
const API = "https://matjari-api.turki-k69.workers.dev";
const VERSION = "1.1.4";
const app = document.getElementById("app");
const topbar = document.getElementById("topbar");
const modalRoot = document.getElementById("modal-root");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const omr = n => (Number(n)||0).toFixed(3) + " ر.ع";
const token = () => localStorage.getItem("matjari_token") || "";
const storeSlug = () => localStorage.getItem("matjari_store_slug") || "";
/* Admin flag cached from login/me so the founder/admin never sees seller
   onboarding (open-account / founding / subscription prompts). Unknown
   (null) for sessions from before 1.1.4 until verifySession refreshes it. */
const cachedAdmin = () => { const v = localStorage.getItem("matjari_is_admin");
  return v === null ? null : v === "1"; };
const isAdminUser = () => !!token() && cachedAdmin() === true;
/* Every account is created together with its store, so a live session means a
   registered store. The slug is cached on login/register/me; a session from
   before 1.0.7 has a token but no cached slug, so it is verified once at boot
   and treated as a store owner meanwhile — «افتحي متجرك مجانًا» never flashes
   at a seller who already has a store. */
let sessionChecked = !token() || (!!storeSlug() && cachedAdmin() !== null);
const hasStore = () => !!token() && (sessionChecked ? !!storeSlug() : true);
function setSession(tok, slug, isAdmin) {
  if (tok) localStorage.setItem("matjari_token", tok);
  if (slug) localStorage.setItem("matjari_store_slug", slug);
  if (isAdmin !== undefined && isAdmin !== null)
    localStorage.setItem("matjari_is_admin", isAdmin ? "1" : "0");
  sessionChecked = true;
}
function clearSession() {
  localStorage.removeItem("matjari_token");
  localStorage.removeItem("matjari_store_slug");
  localStorage.removeItem("matjari_is_admin");
  sessionChecked = true;
}
async function verifySession() {
  if (!token() || (storeSlug() && cachedAdmin() !== null)) return;
  const wasAdmin = cachedAdmin();
  try { const me = await api("/api/me");
    setSession("", me.store && me.store.slug, !!me.isAdmin); }
  catch { clearSession(); }
  renderTopbar();
  /* Re-render only where the admin flag changes what is shown, so a
     pre-1.1.4 admin session drops the seller prompts immediately. */
  const h = location.hash || "#/";
  if (wasAdmin !== cachedAdmin() && (h === "#/" || h.startsWith("#/login") ||
      h.startsWith("#/register") || h.startsWith("#/dashboard"))) route();
}
let toastTimer;
function toast(msg, isErr) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "show" + (isErr ? " err" : "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = "", 3400);
}
async function api(path, opts = {}) {
  const r = await fetch(API + path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(token() ? { Authorization: "Bearer " + token() } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok || data.ok === false) throw new Error(data.error || "حدث خطأ، حاول مرة أخرى");
  return data;
}
/* Only https Google Maps links ever render as a pickup-location button. */
const safeMapsUrl = u => /^https:\/\/(maps\.app\.goo\.gl|goo\.gl|maps\.google\.com|(www\.)?google\.[a-z.]+\/maps)/i.test(String(u || "")) ? String(u) : "";
const pickupMapBtnHTML = u => safeMapsUrl(u)
  ? `<a class="btn ghost" href="${esc(safeMapsUrl(u))}" target="_blank" rel="noopener">📍 موقع الاستلام على خرائط جوجل</a>` : "";
function storeUrl(slug) { return location.origin + location.pathname + "#/s/" + slug; }
function renderTopbar() {
  const owner = hasStore();
  topbar.innerHTML = `<div class="topbar-in">
    <a class="brand" href="#/"><span class="bicon">🧺</span> متجري</a>
    <nav>
      <a class="btn small ghost hide-sm" href="#/s/demo">المتجر التجريبي</a>
      ${isAdminUser()
        ? `<a class="btn small primary" href="#/dashboard/admin">🛡️ الإدارة</a>
           <a class="btn small ghost hide-sm" href="#/dashboard/overview">لوحة متجري</a>
           <button class="btn small ghost" id="logout-btn">خروج</button>`
        : owner
        ? `<a class="btn small primary" href="#/dashboard">لوحة متجري</a>
           <button class="btn small ghost" id="logout-btn">خروج</button>`
        : `${token() ? "" : `<a class="btn small ghost" href="#/login">دخول البائعة</a>`}
           <a class="btn small primary" href="#/register">افتحي متجرك</a>
           ${token() ? `<button class="btn small ghost" id="logout-btn">خروج</button>` : ""}`}
    </nav></div>`;
  const lo = document.getElementById("logout-btn");
  if (lo) lo.onclick = () => {
    clearSession(); toast("تم تسجيل الخروج"); renderTopbar();
    if (location.hash === "#/" || !location.hash) route(); else location.hash = "#/";
  };
}
function footer() {
  return `<div class="footer">متجري — صفحة متجر عربية للأسر المنتجة في عُمان 🇴🇲<br>
  للدعم: <a href="mailto:support@byyassmin.com">support@byyassmin.com</a> · النسخة ${VERSION}<br>
  <a href="privacy.html">سياسة الخصوصية</a> · <a href="terms.html">شروط الاستخدام</a> · <a href="support.html">الدعم</a></div>`;
}
function openModal(html) {
  modalRoot.innerHTML = `<div class="modal-bg" id="modal-bg"><div class="modal" role="dialog" aria-modal="true">
    <button class="x" id="modal-x" aria-label="إغلاق">✕</button>${html}</div></div>`;
  document.getElementById("modal-x").onclick = closeModal;
  document.getElementById("modal-bg").addEventListener("click", e => { if (e.target.id === "modal-bg") closeModal(); });
}
function closeModal() { modalRoot.innerHTML = ""; }
function compressImage(file, maxPx, cb) {
  const img = new Image();
  img.onload = () => {
    const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    cb(c.toDataURL("image/jpeg", 0.82));
    URL.revokeObjectURL(img.src);
  };
  img.onerror = () => toast("تعذّرت قراءة الصورة", true);
  img.src = URL.createObjectURL(file);
}

const isCutoutPhoto = s => !!(window.MatjariBg && MatjariBg.isCutout(s));
const cutoutClass = s => isCutoutPhoto(s) ? ' class="cutout"' : "";
const STORE_CATEGORIES = [
  ["sweets", "🍪 حلويات ومخبوزات"], ["perfume", "🪔 عطور وبخور"],
  ["fashion", "🧕 عبايات وأزياء"], ["coffee", "☕ قهوة وضيافة"],
  ["natural", "🍯 منتجات طبيعية وعسل"], ["gifts", "🎁 هدايا وتوزيعات"],
  ["kids", "🧸 أطفال"], ["beauty", "🌸 جمال وعناية"], ["other", "🧺 أخرى"],
];
const categoryLabel = id => (STORE_CATEGORIES.find(c => c[0] === id) || [])[1] || "";
const coverOf = store => store.cover || (store.demo ? "covers/sweets-a.webp" : "");
const isPresetCover = c => !!c && c.startsWith("covers/");
let coversDataPromise = null;
function loadCoversData() {
  if (window.MATJARI_COVERS) return Promise.resolve(window.MATJARI_COVERS);
  if (!coversDataPromise) coversDataPromise = new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = "covers-data.js?v=" + VERSION;
    sc.onload = () => resolve(window.MATJARI_COVERS || {});
    sc.onerror = reject;
    document.head.appendChild(sc);
  });
  return coversDataPromise;
}
async function hydrateCovers() {
  const heads = document.querySelectorAll("[data-cover-preset]");
  const imgs = document.querySelectorAll("[data-cover-img]");
  if (!heads.length && !imgs.length) return;
  try {
    const data = await loadCoversData();
    heads.forEach(el => {
      const url = data[el.dataset.coverPreset];
      if (url) el.style.backgroundImage =
        `linear-gradient(155deg,rgba(64,35,58,.82),rgba(166,61,99,.60)),url('${url}')`;
    });
    imgs.forEach(el => { const url = data[el.dataset.coverImg]; if (url) el.src = url; });
  } catch { /* keep plum gradient / sand placeholders */ }
}
const starsRow = (avg, count) => {
  if (!count) return `<span class="stars none" title="لا تقييمات بعد">☆☆☆☆☆</span> <span class="rate-count">لا تقييمات بعد</span>`;
  const full = Math.round(avg);
  return `<span class="stars" title="متوسط التقييم">${"★".repeat(full)}${"☆".repeat(5 - full)}</span> <b>${avg.toFixed(1)}</b> <span class="rate-count">(${count} تقييم)</span>`;
};
const initialsOf = name => String(name || "متجري").trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("");
function avatarHTML(store, size) {
  const verified = store.trust && store.trust.verified;
  return `<div class="avatar-wrap" style="width:${size}px;height:${size}px">
    ${store.profilePhoto
      ? `<img class="avatar${isCutoutPhoto(store.profilePhoto) ? " cutout" : ""}" src="${store.profilePhoto}" alt="الصورة الشخصية لصاحبة المتجر">`
      : `<div class="avatar initials" aria-hidden="true">${esc(initialsOf(store.name))}</div>`}
    ${verified ? `<span class="verified-dot" title="حساب موثّق بنشاط المتجر">✓</span>` : ""}
  </div>`;
}
function trustLineHTML(store) {
  const t = store.trust;
  if (!t) return "";
  const badges = (t.badges || []).map(b =>
    `<span class="badge-chip" title="شارة مكتسبة: ${esc(b.label)}">${b.icon} ${esc(b.label)}</span>`).join("");
  return `<div class="trust-line">
    <span class="trust-stars">${starsRow(t.rating.avg, t.rating.count)}</span>
    ${t.verified ? `<span class="badge-chip verified">✓ حساب موثّق</span>` : ""}
    ${t.founding ? `<span class="badge-chip founding" title="من أول بائعات متجري المؤسِّسات">🌱 عضوة مؤسِّسة</span>` : ""}
    ${t.membership ? `<span class="badge-chip membership ${t.membership.tier}" title="عضوية مدفوعة، منفصلة عن التوثيق المكتسب">${t.membership.icon} ${esc(t.membership.label)}</span>` : ""}
    ${badges}
  </div>`;
}
function storeHeadHTML(store, compact) {
  const cover = coverOf(store);
  const preset = isPresetCover(cover);
  const bg = cover && !preset
    ? `background-image:linear-gradient(155deg,rgba(64,35,58,.82),rgba(166,61,99,.60)),url('${cover}');`
    : "";
  const presetAttr = preset ? ` data-cover-preset="${cover.slice(7, -5)}"` : "";
  return `<section class="store-head${cover ? " has-cover" : ""}"${presetAttr} style="${compact ? "padding:20px 24px;" : ""}${bg}">
      <div class="head-row">
        ${avatarHTML(store, compact ? 64 : 76)}
        <div class="head-main">
          <h1>${esc(store.name)}</h1>
          ${store.tagline ? `<p class="tag">${esc(store.tagline)}</p>` : ""}
        </div>
        ${store.logo ? `<img class="logo${isCutoutPhoto(store.logo) ? " cutout" : ""}" src="${store.logo}" alt="شعار المتجر">` : ""}
      </div>
      ${trustLineHTML(store)}
      <div class="chips">
        ${store.demo ? `<span class="chip demo">متجر تجريبي — منتجات عيّنة</span>` : ""}
        ${store.category ? `<span class="chip">${esc(categoryLabel(store.category))}</span>` : ""}
        ${store.wilayat ? `<span class="chip">📍 ${esc(store.wilayat)}</span>` : ""}
        ${store.deliveryEnabled !== false ? `<span class="chip">🚚 التوصيل متاح${store.deliveryFee ? " · الرسوم " + omr(store.deliveryFee) : ""}</span>` : ""}
        ${store.deliveryEnabled !== false && store.deliveryNote ? `<span class="chip">${esc(store.deliveryNote)}</span>` : ""}
        ${store.pickupEnabled !== false ? `<span class="chip">🏠 الاستلام من المنزل متاح</span>` : ""}
        ${store.pickupEnabled !== false && store.pickupMapPublic && safeMapsUrl(store.pickupMapUrl) ? `<a class="chip" href="${esc(safeMapsUrl(store.pickupMapUrl))}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">📍 موقع الاستلام على خرائط جوجل</a>` : ""}
      </div>
    </section>`;
}
function compressCover(file, cb) {
  const img = new Image();
  img.onload = () => {
    const targetRatio = 16 / 9;
    let sw = img.width, sh = img.height, sx = 0, sy = 0;
    if (sw / sh > targetRatio) { const w = sh * targetRatio; sx = (sw - w) / 2; sw = w; }
    else { const h = sw / targetRatio; sy = (sh - h) / 2; sh = h; }
    for (const [w, q] of [[1100, .82], [960, .78], [800, .72], [640, .66]]) {
      const c = document.createElement("canvas");
      c.width = w; c.height = Math.round(w / targetRatio);
      c.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
      const url = c.toDataURL("image/jpeg", q);
      if (url.length < 240000) { cb(url); URL.revokeObjectURL(img.src); return; }
    }
    toast("صورة الغلاف كبيرة، جرّبي صورة أصغر", true);
    URL.revokeObjectURL(img.src);
  };
  img.onerror = () => toast("تعذّرت قراءة الصورة", true);
  img.src = URL.createObjectURL(file);
}

function compressAvatar(file, cb) {
  const img = new Image();
  img.onload = () => {
    const side = Math.min(img.width, img.height);
    const sx = (img.width - side) / 2, sy = (img.height - side) / 2;
    for (const [w, q] of [[480, .85], [400, .8], [320, .74]]) {
      const c = document.createElement("canvas");
      c.width = w; c.height = w;
      c.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, w, w);
      const url = c.toDataURL("image/jpeg", q);
      if (url.length < 240000) { cb(url); URL.revokeObjectURL(img.src); return; }
    }
    toast("الصورة الشخصية كبيرة، جرّبي صورة أصغر", true);
    URL.revokeObjectURL(img.src);
  };
  img.onerror = () => toast("تعذّرت قراءة الصورة", true);
  img.src = URL.createObjectURL(file);
}

/* ---------- Landing ---------- */
const arNum = n => Number(n || 0).toLocaleString("ar-OM");
function foundingBannerHTML(f, hasAccount) {
  if (!f || isAdminUser()) return "";
  if (!f.open)
    return `<section class="founding-banner"><h2>🌱 عرض العضوات المؤسِّسات</h2>
      <p>اكتملت مقاعد المؤسِّسات أو انتهت مدة العرض. الباقة المجانية متاحة دائمًا، وأسبوع فضي تجريبي بريال واحد.</p></section>`;
  return `<section class="founding-banner">
    <span class="badge">عرض الإطلاق حتى ${fmtDate(f.endsAt)}</span>
    <h2>🌱 كوني من العضوات المؤسِّسات لمتجري</h2>
    <p class="founding-seats">بقي <b>${arNum(f.seatsLeft)}</b> مقعدًا من ${arNum(f.cap)}</p>
    <p>أول ${arNum(f.cap)} بائعة: <b>عضوية فضية مجانية ٣ أشهر</b> (٢٥ منتجًا نشطًا ومنتجان مميزان)،
    وشارة «🌱 عضوة مؤسِّسة» دائمة على متجرك، وخصم ٥٠٪ على أول شهر فضي مدفوع بعدها.
    القبول حتى ${arNum(f.weeklyPace)} بائعات أسبوعيًا، والباقيات في قائمة انتظار.</p>
    <p><b>شرط الفعالية الحقيقية:</b> أكملي متجرك (صورة ووصف و٥ منتجات على الأقل) قبل احتساب المقعد وتفعيل الفضية،
    وشاركي رابط متجرك، وأرسلي ملاحظاتك الصريحة بعد أسبوعين ورأيًا قصيرًا إن رضيتِ.
    إن لم يكتمل متجرك خلال ٧ أيام من التقديم حُرّر المقعد لبائعة أخرى.</p>
    ${hasAccount
      ? `<a class="btn primary" href="#/dashboard/plans">انضمي للمؤسِّسات من تبويب الاشتراك</a>`
      : `<a class="btn primary" href="#/register?founding=1">افتحي متجرك وانضمي للمؤسِّسات 🌱</a>`}
  </section>`;
}
async function viewHome() {
  if (isAdminUser()) {
    /* Founder/admin landing: straight to إدارة المتجر, no seller
       onboarding, founding offer or subscription prompts at all. Her
       own shop stays one deliberate tap away. */
    app.innerHTML = `
    <section class="hero">
      <span class="badge">🛡️ إدارة المتجر</span>
      <h1>أهلًا بك في إدارة متجري</h1>
      <p>طلبات الاشتراك والمؤسِّسات ورسائل البائعات والإشراف من مكان واحد،
      ومتجرك الخاص تديرينه من لوحته متى أردت.</p>
      <div class="cta">
        <a class="btn primary" href="#/dashboard/admin">🛡️ فتح صفحة الإدارة</a>
        <a class="btn ghost" href="#/dashboard/overview">🧺 لوحة متجري</a>
      </div>
    </section>
    ${footer()}`;
    return;
  }
  app.innerHTML = `
  <section class="hero">
    <span class="badge">للأسر المنتجة وأصحاب الأنشطة المنزلية في عُمان</span>
    <h1>متجرك المنزلي… برابط واحد يصل زبوناتك</h1>
    <p>صفحة عربية بمنتجاتك وأسعارك بالريال، سلة تصنع طلب واتساب منظمًا بلا حساب للزبونة، وفاتورة عربية بضغطة. بلا إعادة كتابة الأسعار في كل محادثة.</p>
    <div class="cta">
      ${hasStore()
        ? `<a class="btn primary" href="#/dashboard">🧺 لوحة متجري</a>`
        : `<a class="btn primary" href="#/register">🧺 افتحي متجرك مجانًا</a>`}
      <a class="btn ghost" href="#/s/demo">جرّبي المتجر التجريبي</a>
    </div>
  </section>
  <div id="founding-slot"></div>
  <h2 class="section-title">كيف يشتغل؟</h2>
  <p class="section-sub">ثلاث خطوات، وطلباتك تصل واتساب مرتبة.</p>
  <div class="steps">
    <div class="step"><h3>أنشئي متجرك</h3><p>الاسم ورقم الواتساب والولاية، ثم أضيفي منتجاتك بصورها وأسعارها بالريال.</p></div>
    <div class="step"><h3>شاركي الرابط أو QR</h3><p>انشري رابط متجرك في إنستغرام وحالة الواتساب، أو اطبعي رمز QR على أكياس التغليف.</p></div>
    <div class="step"><h3>استقبلي طلبًا منظمًا</h3><p>الزبونة تختار وتعبّي اسمها وعنوانها، فيصلك طلب واتساب كامل بالإجمالي، ويُسجَّل عندك مع فاتورة جاهزة.</p></div>
  </div>
  <h2 class="section-title">ليش متجري؟</h2>
  <div class="grid3">
    <div class="card feat"><div class="fic">🛍️</div><h3>طلب بلا حساب</h3><p>الزبونة تطلب من الرابط مباشرة، بلا تسجيل ولا تطبيق.</p></div>
    <div class="card feat"><div class="fic">🧾</div><h3>فاتورة عربية</h3><p>فاتورة مرتبة لكل طلب، تُطبع أو تُحفظ PDF وتُشارك.</p></div>
    <div class="card feat"><div class="fic">📦</div><h3>سجل طلباتك</h3><p>كل طلب محفوظ بحالته: جديد، مؤكد، تم التسليم، ومدفوع أو لا.</p></div>
    <div class="card feat"><div class="fic">🚚</div><h3>توصيل أو استلام</h3><p>رسوم توصيل وملاحظة ولاية من إعداداتك، تُحسب تلقائيًا في الطلب.</p></div>
    <div class="card feat"><div class="fic">🔳</div><h3>رمز QR لمتجرك</h3><p>رمز جاهز للطباعة على التغليف أو بطاقة الشكر.</p></div>
    <div class="card feat"><div class="fic">⭐</div><h3>تقييمات وشارات وتوثيق</h3><p>نجوم لكل منتج من زبونات طلبن فعلًا، وشارات إنجاز، وحساب موثّق بنشاط متجرك.</p></div>
    <div class="card feat"><div class="fic">🇴🇲</div><h3>عربي بالكامل</h3><p>واجهة عربية من اليمين لليسار وأسعار بالريال العُماني.</p></div>
  </div>
  <h2 class="section-title">شوفيه بنفسك</h2>
  <p class="section-sub">متجر تجريبي بمنتجات عيّنة: تصفحي، أضيفي للسلة، واطلبي، وشوفي الفاتورة.</p>
  <div id="demo-preview" class="loading">جارٍ تحميل المتجر التجريبي…</div>
  ${footer()}`;
  try {
    const { founding } = await api("/api/founding");
    document.getElementById("founding-slot").innerHTML = foundingBannerHTML(founding, hasStore());
  } catch {}
  try {
    const { store } = await api("/api/store/demo");
    document.getElementById("demo-preview").outerHTML =
      `<div class="grid">${store.products.map(p => productCard(p, null)).join("")}</div>
       <p style="text-align:center;margin-top:18px"><a class="btn dark" href="#/s/demo">افتحي المتجر التجريبي وجرّبي الطلب ←</a></p>`;
  } catch {
    document.getElementById("demo-preview").innerHTML = "تعذّر تحميل العيّنة الآن، لكن المتجر التجريبي يعمل من الرابط أعلاه.";
  }
}
function productCard(p, cart) {
  const inCart = cart ? (cart[p.id] || 0) : 0;
  return `<article class="product">
    <div class="ph">${p.photo ? `<img${cutoutClass(p.photo)} src="${p.photo}" alt="${esc(p.name)}">` : esc(p.emoji || "🛍️")}
      ${p.featured ? `<span class="featured-tag">⭐ مميز</span>` : ""}
      ${p.available ? "" : `<span class="unavail">غير متاح حاليًا</span>`}</div>
    <div class="body">
      <h3>${esc(p.name)}</h3>
      <div class="card-stars">${starsRow(p.rating ? p.rating.avg : 0, p.rating ? p.rating.count : 0)}</div>
      <p class="desc">${esc(p.desc || "")}</p>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="price">${omr(p.price)}</span>
        ${cart ? (p.available
          ? (inCart
            ? `<span class="qty" style="margin-inline-start:auto"><button data-dec="${p.id}" aria-label="إنقاص">−</button><b>${inCart}</b><button data-inc="${p.id}" aria-label="زيادة">+</button></span>`
            : `<button class="btn small primary" style="margin-inline-start:auto" data-inc="${p.id}">أضيفي للسلة 🧺</button>`)
          : `<span style="margin-inline-start:auto;color:var(--muted)">نفد مؤقتًا</span>`) : ""}
      </div>
    </div></article>`;
}

/* ---------- Storefront + cart + checkout ---------- */
async function viewStore(slug) {
  app.innerHTML = `<div class="loading">جارٍ فتح المتجر… 🧺</div>`;
  let store;
  try { store = (await api("/api/store/" + slug)).store; }
  catch (e) {
    app.innerHTML = `<div class="empty"><div class="eic">🔍</div><h2>المتجر غير موجود</h2>
      ${isAdminUser()
        ? `<p>تأكدي من الرابط.</p>
           <a class="btn primary" href="#/dashboard/admin">🛡️ صفحة الإدارة</a>`
        : hasStore()
        ? `<p>تأكدي من الرابط.</p>
           <a class="btn primary" href="#/dashboard">لوحة متجري</a>`
        : `<p>تأكدي من الرابط، أو افتحي متجرك الخاص.</p>
           <a class="btn primary" href="#/register">افتحي متجرك</a>`}</div>${footer()}`;
    return;
  }
  const cartKey = "matjari_cart_" + slug;
  let cart = {};
  try { cart = JSON.parse(localStorage.getItem(cartKey) || "{}"); } catch {}
  const saveCart = () => localStorage.setItem(cartKey, JSON.stringify(cart));
  const cartItems = () => Object.entries(cart)
    .map(([id, qty]) => ({ p: store.products.find(x => x.id === id), qty }))
    .filter(x => x.p && x.qty > 0);
  const cartTotal = () => cartItems().reduce((a, x) => a + x.p.price * x.qty, 0);
  const cartCount = () => cartItems().reduce((a, x) => a + x.qty, 0);

  function draw() {
    app.innerHTML = `
    ${storeHeadHTML(store)}
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <h2 class="section-title" style="margin-bottom:0">المنتجات</h2>
      <button class="btn small ghost" id="rate-order-btn" style="margin-inline-start:auto">⭐ قيّمي منتجات طلبك</button>
    </div>
    ${store.products.length
      ? `<div class="grid">${store.products.map(p => productCard(p, cart)).join("")}</div>`
      : `<div class="empty"><div class="eic">🧺</div><p>لا منتجات بعد في هذا المتجر.</p></div>`}
    ${footer()}
    <p style="text-align:center"><button type="button" id="report-btn" style="background:none;border:none;color:var(--muted);font-size:14px;cursor:pointer;font-family:inherit;text-decoration:underline">الإبلاغ عن هذا المتجر</button></p>
    ${cartCount() ? `<div class="cartbar"><div class="in">
        <span>🧺 ${cartCount()} منتج</span><span class="tot">${omr(cartTotal())}</span>
        <button class="btn primary" id="checkout-btn">إتمام الطلب ←</button>
      </div></div>` : ""}`;
    hydrateCovers();
    app.querySelectorAll("[data-inc]").forEach(b => b.onclick = () => { cart[b.dataset.inc] = (cart[b.dataset.inc] || 0) + 1; saveCart(); draw(); });
    app.querySelectorAll("[data-dec]").forEach(b => b.onclick = () => {
      cart[b.dataset.dec] = (cart[b.dataset.dec] || 0) - 1;
      if (cart[b.dataset.dec] <= 0) delete cart[b.dataset.dec];
      saveCart(); draw();
    });
    const cb = document.getElementById("checkout-btn");
    if (cb) cb.onclick = checkout;
    const rb = document.getElementById("rate-order-btn");
    if (rb) rb.onclick = () => rateLookupModal(store);
    const repBtn = document.getElementById("report-btn");
    if (repBtn) repBtn.onclick = () => reportStoreModal(store);
  }
  function checkout() {
    const items = cartItems();
    const canDelivery = store.deliveryEnabled !== false;
    const canPickup = store.pickupEnabled !== false;
    let fulfil = canDelivery ? "delivery" : "pickup";
    openModal(`<h2>إتمام الطلب من «${esc(store.name)}»</h2>
      <ul style="margin:0 0 12px;padding-inline-start:20px;color:var(--muted)">
        ${items.map(x => `<li>${esc(x.p.name)} × ${x.qty} — ${omr(x.p.price * x.qty)}</li>`).join("")}
      </ul>
      <form class="form" id="co-form">
        <div class="field"><label>اسمك *</label><input name="name" required autocomplete="name" placeholder="مثال: مريم البلوشي"></div>
        <div class="field"><label>رقم هاتفك *</label><input name="phone" required inputmode="tel" autocomplete="tel" placeholder="9XXXXXXX"></div>
        <div class="field"><label>طريقة الاستلام *</label>
        <div class="seg" id="fulfil-seg">
          ${canDelivery ? `<button type="button" data-f="delivery" class="${fulfil === "delivery" ? "on" : ""}">🚚 التوصيل${store.deliveryFee ? " (+" + omr(store.deliveryFee) + ")" : ""}</button>` : ""}
          ${canPickup ? `<button type="button" data-f="pickup" class="${fulfil === "pickup" ? "on" : ""}">🏠 الاستلام من المنزل</button>` : ""}
        </div></div>
        <div class="field" id="addr-field"><label>عنوان التوصيل *</label><input name="address" placeholder="الولاية، الحي، أقرب علامة"></div>
        <div id="pickup-box" style="display:none">
          <p class="hint" id="pickup-note" style="color:var(--muted);margin:0">🏠 الاستلام من المنزل بلا رسوم${store.pickupNote ? " — " + esc(store.pickupNote) : ""}.${store.pickupMapAvailable ? "" : " العنوان الدقيق تشاركه البائعة معك على واتساب بعد تأكيد الطلب."}</p>
          <div id="pickup-map-slot" style="margin-top:8px">${store.pickupMapPublic ? pickupMapBtnHTML(store.pickupMapUrl) : ""}</div>
        </div>
        <div class="field"><label>ملاحظة (اختياري)</label><textarea name="note" rows="2" placeholder="وقت مناسب، بدون سكر، إهداء…"></textarea></div>
        <div class="card" style="padding:12px 16px" id="co-total"></div>
        <button class="btn wa" type="submit" id="co-submit">📲 إرسال الطلب عبر واتساب</button>
        <p class="hint" style="text-align:center;color:var(--muted);margin:0">بلا حساب وبلا دفع إلكتروني: يصلك تأكيد البائعة على واتساب، والدفع عند الاستلام أو التحويل كما تتفقان.</p>
      </form>`);
    const totalBox = document.getElementById("co-total");
    const drawTotal = () => {
      const sub = cartTotal();
      const del = fulfil === "delivery" ? (store.deliveryFee || 0) : 0;
      const vat = store.vatEnabled ? (sub + del) * 0.05 : 0;
      totalBox.innerHTML = `المجموع الفرعي: <b>${omr(sub)}</b>${fulfil === "delivery" ? `<br>رسوم التوصيل: <b>${omr(del)}</b>` : `<br>الاستلام من المنزل: <b>بلا رسوم</b>`}${vat ? `<br>ضريبة القيمة المضافة ٥٪: <b>${omr(vat)}</b>` : ""}<br>الإجمالي: <b style="color:var(--rose-d);font-size:19px">${omr(sub + del + vat)}</b>`;
      document.getElementById("addr-field").style.display = fulfil === "delivery" ? "" : "none";
      document.getElementById("pickup-box").style.display = fulfil === "pickup" ? "" : "none";
      if (fulfil === "pickup" && store.pickupMapAvailable && !safeMapsUrl(store.pickupMapUrl)) {
        api("/api/pickup-map/" + slug).then(r => {
          store.pickupMapUrl = r.url || "";
          const slot = document.getElementById("pickup-map-slot");
          if (slot) slot.innerHTML = pickupMapBtnHTML(store.pickupMapUrl);
        }).catch(() => {});
      }
    };
    drawTotal();
    document.querySelectorAll("#fulfil-seg button").forEach(b => b.onclick = () => {
      fulfil = b.dataset.f;
      document.querySelectorAll("#fulfil-seg button").forEach(x => x.classList.toggle("on", x === b));
      drawTotal();
    });
    document.getElementById("co-form").onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = document.getElementById("co-submit");
      btn.disabled = true; btn.textContent = "جارٍ إرسال الطلب…";
      try {
        const res = await api("/api/order/" + slug, { method: "POST", body: {
          name: fd.get("name"), phone: fd.get("phone"), fulfil,
          address: fd.get("address") || "", note: fd.get("note") || "",
          items: items.map(x => ({ id: x.p.id, qty: x.qty })),
        }});
        cart = {}; saveCart();
        orderSuccess(store, res);
        draw();
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false; btn.textContent = "📲 إرسال الطلب عبر واتساب";
      }
    };
  }
  draw();
}
function orderSuccess(store, res) {
  const o = res.order;
  openModal(`<h2>✅ تم استلام طلبك ${esc(o.no)}</h2>
    <p>الإجمالي <b>${omr(o.total)}</b>. ${res.waUrl
      ? "اضغطي الزر ليصل طلبك إلى واتساب البائعة جاهزًا، ثم أكّدي معها الدفع والتوصيل."
      : "هذا متجر تجريبي، فلا واتساب حقيقي: هذه هي رسالة الطلب كما ستصل البائعة، والفاتورة جاهزة تحتها."}</p>
    <div class="wa-preview">${esc(res.waText)}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">
      ${res.waUrl ? `<a class="btn wa" href="${res.waUrl}" target="_blank" rel="noopener">📲 إرسال عبر واتساب</a>` : ""}
      ${o.fulfil === "pickup" ? pickupMapBtnHTML(o.pickupMapUrl) : ""}
      <button class="btn ghost" id="copy-order">نسخ نص الطلب</button>
      <button class="btn dark" id="show-invoice">🧾 الفاتورة</button>
    </div>
    <h3 style="color:var(--plum);margin:20px 0 4px">⭐ قيّمي منتجاتك</h3>
    <p class="hint" style="color:var(--muted);margin:0 0 8px">نجومك تساعد زبونات أخريات وتكافئ البائعة المجتهدة.</p>
    <div id="success-rate-items">
      ${o.items.map(i => `<div class="rate-row"><span>${esc(i.name)}</span>${starInputHTML(i.id)}</div>`).join("")}
    </div>`);
  wireStarInputs(document.getElementById("success-rate-items"), (productId, stars) =>
    api("/api/rate/" + store.slug, { method: "POST", body: { orderId: o.id, phone: o.phone, productId, stars } }));
  document.getElementById("copy-order").onclick = async () => {
    try { await navigator.clipboard.writeText(res.waText); toast("نُسخ نص الطلب"); }
    catch { toast("تعذّر النسخ التلقائي", true); }
  };
  document.getElementById("show-invoice").onclick = () => showInvoice(store, o);
}
function starInputHTML(productId) {
  return `<span class="rate-stars" data-rate-for="${productId}">
    ${[1, 2, 3, 4, 5].map(n => `<button type="button" data-stars="${n}" aria-label="${n} نجوم">★</button>`).join("")}
  </span>`;
}
function wireStarInputs(root, onRate) {
  root.querySelectorAll("[data-rate-for]").forEach(box => {
    const btns = [...box.querySelectorAll("[data-stars]")];
    const paint = n => btns.forEach(b => b.classList.toggle("on", +b.dataset.stars <= n));
    btns.forEach(b => {
      b.onmouseenter = () => paint(+b.dataset.stars);
      b.onclick = async () => {
        paint(+b.dataset.stars);
        btns.forEach(x => x.disabled = true);
        try { await onRate(box.dataset.rateFor, +b.dataset.stars); box.outerHTML = `<span class="rated-done">شكرًا لتقييمك 🌸</span>`; }
        catch (e) { toast(e.message, true); btns.forEach(x => x.disabled = false); }
      };
    });
    box.onmouseleave = () => paint(0);
  });
}
function rateLookupModal(store) {
  openModal(`<h2>⭐ تقييم منتجات طلبك</h2>
    <p style="color:var(--muted);margin-top:0">التقييم مرتبط بطلب حقيقي حتى تكون النجوم صادقة. اكتبي رقم طلبك ورقم هاتفك الذي طلبتِ به.</p>
    <form class="form" id="rate-lookup-form">
      <div class="row2">
        <div class="field"><label>رقم الطلب *</label><input name="orderNo" required placeholder="M-0001" dir="ltr" style="text-align:left"></div>
        <div class="field"><label>رقم هاتفك *</label><input name="phone" required inputmode="tel" placeholder="9XXXXXXX"></div>
      </div>
      <button class="btn primary" type="submit">عرض منتجات طلبي</button>
    </form>
    <div id="rate-items"></div>`);
  document.getElementById("rate-lookup-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const box = document.getElementById("rate-items");
    try {
      const res = await api("/api/rate-lookup/" + store.slug, { method: "POST",
        body: { orderNo: fd.get("orderNo"), phone: fd.get("phone") } });
      box.innerHTML = `<h3 style="color:var(--plum)">منتجات طلبك ${esc(res.orderNo)}</h3>` +
        res.items.map(i => `<div class="rate-row"><span>${esc(i.name)}</span>
          ${i.rated ? `<span class="rated-done">قيّمتِه من قبل 🌸</span>` : starInputHTML(i.id)}</div>`).join("");
      wireStarInputs(box, (productId, stars) => api("/api/rate/" + store.slug, { method: "POST",
        body: { orderNo: fd.get("orderNo"), phone: fd.get("phone"), productId, stars } }));
    } catch (err) { toast(err.message, true); }
  };
}
function invoiceHTML(store, o) {
  const date = new Date(o.at).toLocaleString("ar-OM", { dateStyle: "medium", timeStyle: "short" });
  return `<div class="invoice" id="invoice-box">
    <div class="ihead">
      <div><h2>🧾 فاتورة ${esc(o.no)}</h2><div>${esc(store.name)}${store.wilayat ? " · " + esc(store.wilayat) : ""}</div></div>
      <div style="text-align:left;color:var(--muted)">${esc(date)}<br>${o.paid ? "✅ مدفوعة" : "غير مدفوعة بعد"}</div>
    </div>
    <p style="margin:0 0 10px">الزبونة: <b>${esc(o.name)}</b> · ${esc(o.phone)}<br>
    ${o.fulfil === "delivery" ? "🚚 توصيل إلى: " + esc(o.address) : "🏠 الاستلام من المنزل" + (safeMapsUrl(o.pickupMapUrl) ? `<br>📍 موقع الاستلام: <a href="${esc(safeMapsUrl(o.pickupMapUrl))}" target="_blank" rel="noopener">خرائط جوجل</a>` : "")}
    ${o.note ? "<br>ملاحظة: " + esc(o.note) : ""}</p>
    <table><thead><tr><th>المنتج</th><th>السعر</th><th>الكمية</th><th>المجموع</th></tr></thead>
    <tbody>
      ${o.items.map(i => `<tr><td>${esc(i.name)}</td><td>${omr(i.price)}</td><td>${i.qty}</td><td>${omr(i.line)}</td></tr>`).join("")}
      <tr><td colspan="3">المجموع الفرعي</td><td>${omr(o.subtotal)}</td></tr>
      ${o.delivery ? `<tr><td colspan="3">رسوم التوصيل</td><td>${omr(o.delivery)}</td></tr>` : ""}
      ${o.vat ? `<tr><td colspan="3">ضريبة القيمة المضافة ٥٪</td><td>${omr(o.vat)}</td></tr>` : ""}
      <tr class="totrow"><td colspan="3">الإجمالي</td><td>${omr(o.total)}</td></tr>
    </tbody></table>
    <div class="ifoot">شكرًا لطلبك من ${esc(store.name)} 🌸 · أُنشئت عبر متجري</div>
  </div>`;
}
function showInvoice(store, o) {
  openModal(`<h2>فاتورة الطلب ${esc(o.no)}</h2>${invoiceHTML(store, o)}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">
      <button class="btn primary" onclick="window.print()">🖨️ طباعة / حفظ PDF</button>
      <button class="btn ghost" id="share-invoice">مشاركة نص الفاتورة</button>
    </div>`);
  document.getElementById("share-invoice").onclick = async () => {
    const text = `فاتورة ${o.no} من ${store.name}\n` +
      o.items.map(i => `• ${i.name} × ${i.qty} = ${omr(i.line)}`).join("\n") +
      (o.fulfil === "pickup" && safeMapsUrl(o.pickupMapUrl) ? `\n📍 موقع الاستلام على خرائط جوجل: ${safeMapsUrl(o.pickupMapUrl)}` : "") +
      `\nالإجمالي: ${omr(o.total)}${o.paid ? " (مدفوعة)" : ""}`;
    if (navigator.share) { try { await navigator.share({ title: "فاتورة " + o.no, text }); } catch {} }
    else { try { await navigator.clipboard.writeText(text); toast("نُسخ نص الفاتورة"); } catch { toast("تعذّرت المشاركة", true); } }
  };
}

/* ---------- Auth ---------- */
function viewLogin() {
  if (isAdminUser()) { location.hash = "#/dashboard/admin"; return; }
  if (hasStore()) { location.hash = "#/dashboard"; return; }
  app.innerHTML = `<div style="max-width:480px;margin:26px auto">
    <div class="card" style="padding:26px">
      <h1 style="margin:0 0 4px;color:var(--plum)">أهلًا بعودتك 🧺</h1>
      <p style="color:var(--muted);margin:0 0 18px">دخول البائعة إلى لوحة متجرها.</p>
      <form class="form" id="login-form">
        <div class="field"><label>البريد الإلكتروني</label><input name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label>كلمة المرور</label><input name="password" type="password" required autocomplete="current-password"></div>
        <button class="btn primary" type="submit">دخول</button>
      </form>
      <p style="text-align:center"><a href="#/forgot">نسيت كلمة المرور؟</a></p>
      <p style="text-align:center">ما عندك متجر بعد؟ <a href="#/register">افتحي متجرك مجانًا</a></p>
    </div></div>${footer()}`;
  document.getElementById("login-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api("/api/login", { method: "POST", body: { email: fd.get("email"), password: fd.get("password") } });
      setSession(res.token, res.store && res.store.slug, !!res.isAdmin);
      renderTopbar();
      if (res.isAdmin) { toast("أهلًا بك في إدارة متجري 🛡️"); location.hash = "#/dashboard/admin"; }
      else { toast("أهلًا بك في متجرك 🌸"); location.hash = "#/dashboard"; }
    } catch (err) { toast(err.message, true); }
  };
}
/* Password recovery by email (v1.1.3): request a 6-digit code, send it
   from the account email to support@byyassmin.com, إدارة المتجر
   approves after matching it, then set a new password with the code.
   If the server gains an email-sending service the code arrives by
   email instead and step 1 says so. */
function viewForgot() {
  app.innerHTML = `<div style="max-width:480px;margin:26px auto">
    <div class="card" style="padding:26px">
      <h1 style="margin:0 0 4px;color:var(--plum)">استرجاع كلمة المرور 🔐</h1>
      <p style="color:var(--muted);margin:0 0 18px">ببريد حسابك في متجري، دون الحاجة لكلمة المرور القديمة.</p>
      <h3 style="color:var(--plum);margin:0 0 8px">١) اطلبي رمز الاسترجاع</h3>
      <form class="form" id="forgot-form">
        <div class="field"><label>بريد حسابك في متجري</label><input name="email" type="email" required autocomplete="email"></div>
        <button class="btn primary" type="submit">طلب رمز الاسترجاع</button>
      </form>
      <div id="forgot-result"></div>
      <h3 style="color:var(--plum);margin:22px 0 8px">٢) عيّني كلمة مرور جديدة</h3>
      <p class="hint" style="color:var(--muted)">بعد اعتماد إدارة المتجر لطلبك (يصلك إشعار داخل التطبيق إن فعّلتِ الإشعارات)، أدخلي الرمز وكلمة مرور جديدة خلال ٣٠ دقيقة من الاعتماد. ستُلغى كل جلسات دخولك السابقة.</p>
      <form class="form" id="reset-form">
        <div class="field"><label>بريد حسابك في متجري</label><input name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label>رمز الاسترجاع (٦ أرقام)</label><input name="code" required inputmode="numeric" autocomplete="one-time-code" maxlength="6" dir="ltr" style="text-align:center;letter-spacing:4px"></div>
        <div class="field"><label>كلمة المرور الجديدة</label><input name="password" type="password" required minlength="8" autocomplete="new-password">
          <div class="hint">٨ أحرف على الأقل.</div></div>
        <div class="field"><label>تأكيد كلمة المرور الجديدة</label><input name="password2" type="password" required minlength="8" autocomplete="new-password"></div>
        <button class="btn primary" type="submit">تعيين كلمة المرور الجديدة</button>
      </form>
      <p style="text-align:center">تذكرتِها؟ <a href="#/login">سجّلي دخولك</a></p>
    </div></div>${footer()}`;
  document.getElementById("forgot-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const email = String(fd.get("email") || "").trim();
    try {
      const res = await api("/api/password/forgot", { method: "POST", body: { email } });
      const box = document.getElementById("forgot-result");
      const mailto = "mailto:support@byyassmin.com?subject=" +
        encodeURIComponent("استرجاع كلمة مرور متجري") + "&body=" +
        encodeURIComponent("أنا صاحبة الحساب " + email + " في متجري، ورمز استرجاع كلمة مروري هو: " + (res.code || "") + "\nأرسلت هذه الرسالة من بريد حسابي لإثبات ملكيته، بانتظار اعتماد إدارة المتجر.");
      box.innerHTML = `<div class="card" style="margin-top:14px;background:var(--sand)">
        <p style="margin:0 0 8px">${esc(res.message)}</p>
        ${res.code ? `<div dir="ltr" style="text-align:center;font-size:34px;font-weight:700;letter-spacing:8px;color:var(--plum)">${esc(res.code)}</div>
        <p class="hint" style="color:var(--muted)">أرسلي هذا الرمز <b>من بريد حسابك نفسه</b> (${esc(email)}) إلى support@byyassmin.com. الزر التالي يفتح بريدك برسالة جاهزة، تأكدي قبل الإرسال أن المُرسِل هو بريد حسابك في متجري.</p>
        <a class="btn primary" href="${mailto}">✉️ إرسال الرمز من بريدي إلى الدعم</a>` : ""}
      </div>`;
      const resetEmail = document.querySelector("#reset-form input[name=email]");
      if (resetEmail) resetEmail.value = email;
      box.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (err) { toast(err.message, true); }
  };
  document.getElementById("reset-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get("password") !== fd.get("password2")) { toast("كلمتا المرور غير متطابقتين", true); return; }
    try {
      const res = await api("/api/password/reset", { method: "POST",
        body: { email: fd.get("email"), code: fd.get("code"), password: fd.get("password") } });
      clearSession(); renderTopbar();
      toast(res.message); location.hash = "#/login";
    } catch (err) { toast(err.message, true); }
  };
}

function viewRegister() {
  if (isAdminUser()) { location.hash = "#/dashboard/admin"; return; }
  if (hasStore()) { location.hash = "#/dashboard"; return; }
  const q = new URLSearchParams((location.hash.split("?")[1] || ""));
  const refCode = (q.get("ref") || "").toLowerCase();
  const foundingIntent = q.get("founding") === "1";
  app.innerHTML = `<div style="max-width:560px;margin:26px auto">
    <div class="card" style="padding:26px">
      <h1 style="margin:0 0 4px;color:var(--plum)">افتحي متجرك 🧺</h1>
      <p style="color:var(--muted);margin:0 0 18px">دقيقة واحدة، وتصير عندك صفحة متجر برابط تشاركينه مع زبوناتك.</p>
      <form class="form" id="reg-form">
        <div class="field"><label>اسم المتجر *</label><input name="storeName" required placeholder="مثال: مطبخ أم سالم"></div>
        <div class="field"><label>رابط المتجر بالإنجليزية *</label>
          <input name="slug" required dir="ltr" style="text-align:left" placeholder="um-salim" pattern="[a-z0-9][a-z0-9-]{2,29}">
          <div class="hint">أحرف إنجليزية صغيرة وأرقام وشرطة. هذا رابطك الذي تشاركينه.</div></div>
        <div class="row2">
          <div class="field"><label>رقم واتساب الطلبات *</label><input name="whatsapp" required inputmode="tel" placeholder="9XXXXXXX"></div>
          <div class="field"><label>الولاية</label><input name="wilayat" placeholder="مثال: السيب"></div>
        </div>
        <div class="field"><label>نوع متجرك / ماذا تقدمين؟</label>
          <select name="category"><option value="">اختري نوع متجرك (اختياري)</option>
          ${STORE_CATEGORIES.map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}</select>
          <div class="hint">نجهّز لك غلافًا جاهزًا يناسب نوع متجرك، وتقدرين تغييره أو رفع صورتك الخاصة من الإعدادات.</div></div>
        <div class="field"><label>خدمات الاستلام المتاحة لزبوناتك</label>
          <label class="switch"><input type="checkbox" name="deliveryEnabled" checked> 🚚 التوصيل متاح حاليًا</label>
          <label class="switch"><input type="checkbox" name="pickupEnabled" checked> 🏠 الاستلام من المنزل متاح</label>
          <div class="hint">فعّلي واحدة على الأقل؛ الزبونة تختار عند الطلب وتُضاف رسوم التوصيل تلقائيًا إن اختارته.</div></div>
        <div class="row2">
          <div class="field"><label>رسوم التوصيل (ر.ع)</label><input name="deliveryFee" type="number" step="0.001" min="0" value="1"></div>
          <div class="field"><label>ملاحظة التوصيل / المناطق</label><input name="deliveryNote" placeholder="التوصيل داخل الولاية خلال يومين"></div>
        </div>
        <div class="field"><label>ملاحظة الاستلام من المنزل</label><input name="pickupNote" placeholder="المنطقة العامة ومواعيد الاستلام — العنوان الدقيق على واتساب بعد الطلب"></div>
        <div class="field"><label>📍 رابط موقع الاستلام على خرائط جوجل (اختياري)</label>
          <input name="pickupMapUrl" dir="ltr" style="text-align:left" placeholder="https://maps.app.goo.gl/…">
          <div class="hint">من خرائط جوجل: حدّدي موقع الاستلام ثم «مشاركة» والصقي الرابط هنا، أو اكتبي الإحداثيات أو اسم المكان. يظهر لزبونة اختارت الاستلام من المنزل عند الطلب، فينتقل بها لخرائط جوجل. تنبيه: الرابط يكشف موقع الاستلام لمن يصلها، فلا تضيفيه إلا إن رغبت.</div>
          <label class="switch"><input type="checkbox" name="pickupMapPublic"> إظهار الرابط في صفحة المتجر لكل الزائرات</label>
          <div class="hint">بدون تفعيل هذا الخيار لا يظهر الرابط في صفحة متجرك، بل عند إتمام الطلب فقط لمن اختارت الاستلام.</div></div>
        <div class="field"><label>وصف قصير للمتجر</label><input name="tagline" placeholder="حلويات منزلية تُصنع عند الطلب"></div>
        ${foundingIntent ? `<div class="founding-terms">
          <b>🌱 الانضمام للعضوات المؤسِّسات</b>
          <p>فضية مجانية ٣ أشهر وشارة مؤسِّسة دائمة وخصم ٥٠٪ على أول شهر مدفوع، مقابل فعالية حقيقية:
          إكمال متجرك (صورة ووصف و٥ منتجات) قبل احتساب المقعد، مشاركة رابط متجرك،
          وملاحظات صريحة بعد أسبوعين ورأي قصير إن رضيتِ. المقعد يُحرَّر إن لم يكتمل متجرك خلال ٧ أيام،
          والقبول حتى ١٠ بائعات أسبوعيًا والباقيات انتظار.</p>
          <label class="switch"><input type="checkbox" name="foundingAgree" checked> أوافق على شروط المؤسِّسات وأقدّم طلبي بعد إنشاء متجري</label>
          <label class="switch"><input type="checkbox" name="foundingShared"> سأشارك رابط متجري مع زبوناتي</label>
        </div>` : ""}
        <div class="field"><label>رمز دعوة بائعة (اختياري)</label>
          <input name="ref" dir="ltr" style="text-align:left" value="${esc(refCode)}" placeholder="referral-code">
          <div class="hint">إن دعتك بائعة في متجري فاتركي رمزها هنا: عند إكمال متجرك (صورة ووصف و٥ منتجات) تحصلان معًا على شهر فضي مجاني.</div></div>
        <div class="field"><label>البريد الإلكتروني *</label><input name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label>كلمة المرور *</label><input name="password" type="password" required minlength="6" autocomplete="new-password">
          <div class="hint">٨ أحرف على الأقل.</div></div>
        <button class="btn primary" type="submit">إنشاء متجري 🌸</button>
      </form>
      <p style="text-align:center">عندك متجر؟ <a href="#/login">سجّلي دخولك</a></p>
    </div></div>${footer()}`;
  document.getElementById("reg-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api("/api/register", { method: "POST", body: {
        storeName: fd.get("storeName"), slug: fd.get("slug"), whatsapp: fd.get("whatsapp"),
        wilayat: fd.get("wilayat"), deliveryFee: fd.get("deliveryFee"), tagline: fd.get("tagline"),
        deliveryEnabled: !!fd.get("deliveryEnabled"), pickupEnabled: !!fd.get("pickupEnabled"),
        deliveryNote: fd.get("deliveryNote"), pickupNote: fd.get("pickupNote"),
        pickupMapUrl: fd.get("pickupMapUrl"), pickupMapPublic: !!fd.get("pickupMapPublic"),
        email: fd.get("email"), password: fd.get("password"), category: fd.get("category"),
        ref: fd.get("ref"),
      }});
      setSession(res.token, res.store && res.store.slug, false);
      renderTopbar();
      if (foundingIntent && fd.get("foundingAgree")) {
        try {
          const claim = await api("/api/founding/claim", { method: "POST",
            body: { agree: true, sharedLink: !!fd.get("foundingShared") } });
          toast(claim.message);
          location.hash = "#/dashboard/plans"; return;
        } catch (err) { toast(err.message, true); }
      }
      toast("مبارك! متجرك جاهز، أضيفي أول منتج 🌸"); location.hash = "#/dashboard";
    } catch (err) { toast(err.message, true); }
  };
}

/* ---------- Dashboard ---------- */
const STATUS_AR = { new: "جديد", confirmed: "تم التأكيد", delivered: "تم التسليم", cancelled: "ملغي" };
const PLAN_DEFS = [
  { id: "free", icon: "🧺", label: "المجانية", price: 0, per: "دائمًا",
    benefits: ["متجرك برابط وQR", "حتى ٥ منتجات نشطة", "طلبات واتساب وفاتورة عربية", "تقييمات وشارات وتوثيق مكتسب"] },
  { id: "silver", icon: "🥈", label: "العضوية الفضية", price: 5, per: "شهريًا (٣٠ يومًا)",
    benefits: ["حتى ٢٥ منتجًا نشطًا", "منتجان مميزان مثبّتان في الأعلى ⭐", "شارة «🥈 عضوية فضية» على متجرك", "كل مزايا المجانية"] },
  { id: "gold", icon: "👑", label: "العضوية الذهبية", price: 10, per: "شهريًا (٣٠ يومًا)",
    benefits: ["منتجات بلا حد", "٥ منتجات مميزة مثبّتة ⭐", "شارة «👑 عضوية ذهبية» على متجرك", "أولوية ظهور مستقبلًا في دليل المتاجر"] },
];
const planLabel = id => ({ free: "المجانية", silver: "العضوية الفضية", gold: "العضوية الذهبية", trial: "أسبوع تجريبي فضي" })[id] || id;
const fmtDate = iso => iso ? new Date(iso).toLocaleDateString("ar-OM", { dateStyle: "medium" }) : "";
function foundingChecklistHTML(c) {
  if (!c) return "";
  const row = (ok, label) => `<div class="goal-row"><span>${ok ? "✅" : "⬜"} ${label}</span></div>`;
  return `<div class="founding-check">
    ${row(c.photo, "صورة للمتجر (شخصية أو شعار)")}
    ${row(c.description, "وصف قصير للمتجر")}
    ${row(c.products >= 5, "٥ منتجات على الأقل — عندك الآن " + arNum(c.products))}
  </div>`;
}
function foundingCardHTML(me) {
  if (me.isAdmin) return "";
  const fd = me.founding || {};
  const f = fd.program, mine = fd.mine;
  if (!f) return "";
  let inner = "";
  if (mine && mine.status === "approved") {
    inner = `<p><b>🌱 أنت عضوة مؤسِّسة${mine.seatNo ? " — مقعد رقم " + arNum(mine.seatNo) : ""}</b>، وشارتك ظاهرة على متجرك دائمًا.
      فضيتك المجانية حتى ${fmtDate(mine.silverExpiresAt)}، وبعدها خصم ٥٠٪ على أول شهر فضي مدفوع (٢٫٥٠٠ ر.ع بدل ٥)
      ${fd.discountEligible ? "— <b>الخصم جاهز الآن عند اختيار الفضية تحت</b>" : "يُفعَّل قرب انتهاء فترتك"}.
      شاركي رابط متجرك، وملاحظاتك الصريحة بعد أسبوعين تساعدنا نبني متجري معك.</p>
      ${foundingChecklistHTML(fd.checklist)}`;
  } else if (mine && ["pending", "waitlist"].includes(mine.status)) {
    inner = `<p><b>${mine.status === "waitlist" ? "🌱 أنت في قائمة انتظار المؤسِّسات" : "🌱 طلبك للمؤسِّسات بانتظار قرار إدارة المتجر"}</b>
      منذ ${fmtDate(mine.claimedAt)}. المقعد والفضية المجانية يُفعَّلان بعد إكمال متجرك وموافقة الإدارة،
      ويُحرَّر المقعد إن لم يكتمل خلال ٧ أيام من التقديم.</p>
      ${foundingChecklistHTML(fd.checklist)}`;
  } else if (mine && mine.status === "released") {
    inner = `<p>حُرّر مقعدك المؤقت لأن متجرك لم يكتمل خلال ٧ أيام. أكمليه وقدّمي من جديد ما دامت المقاعد متاحة.</p>
      ${foundingChecklistHTML(fd.checklist)}
      ${f.open ? `<label class="switch"><input type="checkbox" id="founding-agree"> أوافق على شروط المؤسِّسات: إكمال متجري ومشاركة رابطه وملاحظات صريحة بعد أسبوعين</label>
      <button class="btn primary" id="founding-claim">انضمي للمؤسِّسات 🌱</button>` : ""}`;
  } else if (f.open) {
    inner = `<p class="founding-seats">بقي <b>${arNum(f.seatsLeft)}</b> مقعدًا من ${arNum(f.cap)} حتى ${fmtDate(f.endsAt)}</p>
      <p>فضية مجانية ٣ أشهر (٢٥ منتجًا ومنتجان مميزان)، شارة «🌱 عضوة مؤسِّسة» دائمة،
      وخصم ٥٠٪ على أول شهر فضي مدفوع بعدها. القبول حتى ${arNum(f.weeklyPace)} أسبوعيًا والباقيات انتظار.</p>
      <p><b>شرط الفعالية الحقيقية:</b> صورة ووصف و٥ منتجات قبل احتساب المقعد وتفعيل الفضية،
      مشاركة رابط متجرك، ملاحظات صريحة بعد أسبوعين ورأي قصير إن رضيتِ، والمقعد يُحرَّر إن لم يكتمل متجرك خلال ٧ أيام.</p>
      ${foundingChecklistHTML(fd.checklist)}
      <label class="switch"><input type="checkbox" id="founding-agree"> أوافق على شروط المؤسِّسات المذكورة</label>
      <label class="switch"><input type="checkbox" id="founding-shared"> سأشارك رابط متجري مع زبوناتي</label>
      <button class="btn primary" id="founding-claim">انضمي للمؤسِّسات 🌱</button>`;
  } else {
    inner = `<p>اكتملت مقاعد المؤسِّسات أو انتهت مدة العرض. باقتك المجانية والأسبوع التجريبي متاحان لك.</p>`;
  }
  return `<div class="card founding-card"><h3 style="margin:0 0 8px;color:var(--plum)">🌱 العضوات المؤسِّسات</h3>${inner}</div>`;
}
function referralCardHTML(me) {
  if (me.isAdmin) return "";
  const r = me.referral || {};
  const link = location.origin + location.pathname + "#/register?ref=" + encodeURIComponent(r.code || "");
  return `<div class="card founding-card"><h3 style="margin:0 0 8px;color:var(--plum)">🎁 ادعي بائعة واكسبا معًا</h3>
    <p>شاركي رابط دعوتك مع صاحبة نشاط منزلي: إذا فتحت متجرها وأكملته (صورة ووصف و٥ منتجات)
    حصلتما معًا على <b>شهر فضي مجاني</b> لكل واحدة. دعوتِ حتى الآن ${arNum(r.invited)}، وكُوفئت ${arNum(r.rewarded)} مرة.</p>
    <div class="linkbox"><span style="flex:1" dir="ltr">${esc(link)}</span></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="btn primary small" id="copy-referral">نسخ رابط الدعوة</button>
      <button class="btn dark small" id="share-referral">مشاركة الدعوة</button>
    </div></div>`;
}
function planBannerHTML(me) {
  if (me.isAdmin) return "";
  const p = me.plan;
  if (!p) return "";
  if (p.state === "grace")
    return `<div class="plan-banner warn">⏳ انتهى اشتراكك ${esc(p.label)} وأنت في فترة سماح ٣ أيام حتى ${fmtDate(p.graceEndsAt)}. جدّدي من تبويب «الاشتراك» حتى لا تُخفى منتجاتك الزائدة.</div>`;
  if (p.state === "expired")
    return `<div class="plan-banner warn">انتهى اشتراكك ورجع متجرك للباقة المجانية، والمنتجات الزائدة عن الحد مخفية لا محذوفة. جدّدي من تبويب «الاشتراك» لتعود كما كانت.</div>`;
  if (p.state === "active" && p.daysLeft <= 3)
    return `<div class="plan-banner warn">🔔 اشتراكك ${esc(p.label)} ينتهي بعد ${p.daysLeft} ${p.daysLeft === 1 ? "يوم" : "أيام"} (${fmtDate(p.expiresAt)}). جدّدي من تبويب «الاشتراك».</div>`;
  return "";
}
async function viewDashboard(tab = "") {
  if (!token()) { location.hash = "#/login"; return; }
  app.innerHTML = `<div class="loading">جارٍ تحميل لوحة متجرك… 🧺</div>`;
  let me;
  try { me = await api("/api/me"); }
  catch (e) {
    clearSession(); renderTopbar();
    toast("انتهت جلستك، سجّلي دخولك من جديد", true); location.hash = "#/login"; return;
  }
  setSession("", me.store && me.store.slug, !!me.isAdmin);
  renderTopbar();
  /* Admin lands on إدارة المتجر; seller-only tabs (subscription,
     messaging إدارة المتجر, founding) never render for her. */
  if (!tab) tab = me.isAdmin ? "admin" : "overview";
  if (me.isAdmin && ["plans", "messages"].includes(tab)) tab = "admin";
  if (!me.isAdmin && tab === "admin") tab = "overview";
  const store = me.store, orders = me.orders || [];
  const sales = orders.filter(o => o.status !== "cancelled").reduce((a, o) => a + o.total, 0);
  const newCount = orders.filter(o => o.status === "new").length;
  const tabs = me.isAdmin
    ? [["admin","🛡️ الإدارة" + (me.adminUnread ? ` ✉️${me.adminUnread}` : "")],
       ["overview","🏠 نظرة عامة"],["products","🛍️ المنتجات"],
       ["orders","📦 الطلبات" + (newCount ? ` (${newCount})` : "")],
       ["share","🔗 المشاركة وQR"],["settings","⚙️ إعدادات المتجر"]]
    : [["overview","🏠 نظرة عامة"],["products","🛍️ المنتجات"],["orders","📦 الطلبات" + (newCount ? ` (${newCount})` : "")],["plans","👑 الاشتراك"],
       ["messages","✉️ مراسلة الإدارة" + (me.unreadMessages ? ` (${me.unreadMessages})` : "")],
       ["share","🔗 المشاركة وQR"],["settings","⚙️ إعدادات المتجر"]];
  let body = "";
  if (tab === "overview") {
    body = `${planBannerHTML(me)}<div class="stats">
        <div class="stat"><div class="n">${store.products.length}</div><div class="l">منتج</div></div>
        <div class="stat"><div class="n">${orders.length}</div><div class="l">طلب</div></div>
        <div class="stat"><div class="n">${newCount}</div><div class="l">طلب جديد</div></div>
        <div class="stat"><div class="n">${omr(sales)}</div><div class="l">مبيعات مسجلة</div></div>
      </div>
      ${store.products.length === 0 ? `<div class="empty"><div class="eic">🌱</div>
        <h3>متجرك جاهز، باقي أول منتج</h3><p>أضيفي منتجًا بصورته وسعره، ثم شاركي رابطك.</p>
        <button class="btn primary" onclick="location.hash='#/dashboard/products'">أضيفي أول منتج</button></div>` : ""}
      ${me.trust && !me.isAdmin ? `<div class="card" style="margin-top:16px">
        <h3 style="margin:0 0 4px;color:var(--plum)">${me.trust.verified ? "✓ حسابك موثّق" : "🏅 شاراتك وتوثيق حسابك"}</h3>
        <p class="hint" style="color:var(--muted);margin:0 0 10px">${me.trust.verified
          ? "حسابك موثّق بنشاط متجرك، وعلامة التوثيق ظاهرة لزبوناتك."
          : "التوثيق يُكتسب بنشاط متجرك الحقيقي، بلا أوراق: أكملي الأهداف التالية وتظهر علامة «حساب موثّق» لزبوناتك تلقائيًا."}</p>
        <div class="trust-stars" style="margin-bottom:10px">${starsRow(me.trust.rating.avg, me.trust.rating.count)}</div>
        ${me.trust.verification.checks.map(c => `
          <div class="goal-row"><span>${c.met ? "✅" : "⬜"} ${esc(c.label)}</span><b>${c.cur}/${c.goal}</b></div>
          <div class="goal-bar"><i style="width:${Math.min(100, c.goal ? (c.cur / c.goal) * 100 : 0)}%"></i></div>`).join("")}
        <h4 style="color:var(--plum);margin:16px 0 8px">شاراتك</h4>
        <div class="badge-grid">${me.trust.badges.map(b => `
          <div class="badge-card ${b.earned ? "earned" : "locked"}" title="${esc(b.desc)}">
            <div class="bic">${b.icon}</div><b>${esc(b.label)}</b>
            <span>${b.earned ? "مكتسبة ✓" : b.cur + "/" + b.goal}</span>
            <small>${esc(b.desc)}</small>
          </div>`).join("")}</div>
      </div>` : ""}
      <div class="card" style="margin-top:16px">
        <h3 style="margin:0 0 8px;color:var(--plum)">رابط متجرك</h3>
        <div class="linkbox"><span style="flex:1">${esc(storeUrl(store.slug))}</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="btn small primary" id="copy-link">نسخ الرابط</button>
          <a class="btn small dark" href="#/s/${esc(store.slug)}">معاينة المتجر</a>
          <button class="btn small ghost" onclick="location.hash='#/dashboard/share'">رمز QR</button>
        </div>
      </div>`;
  } else if (tab === "products") {
    const all = me.allProducts || store.products;
    const p = me.plan || {};
    body = `${planBannerHTML(me)}<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <h2 class="section-title" style="margin:0">منتجاتك</h2>
        <button class="btn primary small" id="add-product" style="margin-inline-start:auto">+ منتج جديد</button></div>
      ${me.isAdmin ? "" : `<p class="hint" style="color:var(--muted)">باقتك ${esc(p.label || "المجانية")}: المنتجات النشطة ${p.activeCount ?? all.filter(x => x.available).length}${p.cap ? " من " + p.cap : " بلا حد"}${p.featuredAllowance ? ` · المميزة المثبّتة ${all.filter(x => x.featuredEffective).length} من ${p.featuredAllowance}` : " · التمييز ⭐ من مزايا الفضية والذهبية"}</p>`}
      <div style="height:6px"></div>
      ${all.length
        ? `<div class="grid">${all.map(pr => `<article class="product">
            <div class="ph">${pr.photo ? `<img${cutoutClass(pr.photo)} src="${pr.photo}" alt="">` : esc(pr.emoji || "🛍️")}
            ${pr.featuredEffective ? `<span class="featured-tag">⭐ مميز</span>` : ""}
            ${pr.available ? "" : `<span class="unavail">غير متاح</span>`}
            ${pr.hiddenByPlan ? `<span class="unavail plan-hidden">مخفي بحد الباقة</span>` : ""}</div>
            <div class="body"><h3>${esc(pr.name)}</h3>
            <div class="card-stars">${starsRow(pr.rating ? pr.rating.avg : 0, pr.rating ? pr.rating.count : 0)}</div>
            <p class="desc">${esc(pr.desc || "")}</p>
            <span class="price">${omr(pr.price)}</span>
            ${pr.hiddenByPlan && !me.isAdmin ? `<p class="hint" style="color:var(--bad);margin:0">هذا المنتج مخفي عن الزبونات لأنك تجاوزت حد باقتك، وهو محفوظ لا محذوف. <a href="#/dashboard/plans">رقّي اشتراكك</a> ليظهر.</p>` : ""}
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
              <button class="btn small ghost" data-edit="${pr.id}">✏️ تعديل</button>
              <button class="btn small ghost" data-feature="${pr.id}">${pr.featured ? "إلغاء التمييز" : "⭐ تمييز"}</button>
              <button class="btn small ghost" data-toggle="${pr.id}">${pr.available ? "إخفاء مؤقتًا" : "إظهار"}</button>
              <button class="btn small danger" data-del="${pr.id}">حذف</button>
            </div></div></article>`).join("")}</div>`
        : `<div class="empty"><div class="eic">🧺</div><p>لا منتجات بعد. أضيفي أول منتج بصورته وسعره.</p></div>`}`;
  } else if (tab === "orders") {
    body = `<h2 class="section-title" style="margin-top:0">طلباتك</h2>` + (orders.length
      ? orders.map(o => `<div class="order">
          <div class="head"><span class="no">${esc(o.no)}</span>
            <span class="status st-${o.status}">${STATUS_AR[o.status]}</span>
            ${o.paid ? `<span class="paid-tag">✅ مدفوع</span>` : ""}
            <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${new Date(o.at).toLocaleString("ar-OM",{dateStyle:"medium",timeStyle:"short"})}</span></div>
          <div><b>${esc(o.name)}</b> · ${esc(o.phone)} · ${o.fulfil === "delivery" ? "🚚 " + esc(o.address) : "🏠 استلام من المنزل"}</div>
          <ul>${o.items.map(i => `<li>${esc(i.name)} × ${i.qty} — ${omr(i.line)}</li>`).join("")}</ul>
          ${o.note ? `<div style="color:var(--muted)">ملاحظة: ${esc(o.note)}</div>` : ""}
          <div>الإجمالي: <b style="color:var(--rose-d)">${omr(o.total)}</b></div>
          <div class="acts">
            <select data-status="${o.id}">${Object.entries(STATUS_AR).map(([k,v]) => `<option value="${k}" ${o.status===k?"selected":""}>${v}</option>`).join("")}</select>
            <button class="btn small ghost" data-paid="${o.id}">${o.paid ? "إلغاء علامة مدفوع" : "تعليم مدفوعًا ✅"}</button>
            <button class="btn small dark" data-invoice="${o.id}">🧾 الفاتورة</button>
            <a class="btn small wa" target="_blank" rel="noopener" href="https://wa.me/${String(o.phone).replace(/\D/g,"").replace(/^0+/,"").replace(/^(?!968)/,"968")}">واتساب الزبونة</a>
          </div></div>`).join("")
      : `<div class="empty"><div class="eic">📦</div><p>لا طلبات بعد. شاركي رابط متجرك وستصل طلباتك هنا وواتساب.</p></div>`);
  } else if (tab === "share") {
    const url = storeUrl(store.slug);
    body = `<h2 class="section-title" style="margin-top:0">شاركي متجرك</h2>
      <div class="card qrwrap">
        <img alt="رمز QR لمتجرك" src="https://api.qrserver.com/v1/create-qr-code/?size=460x460&margin=10&color=40233a&data=${encodeURIComponent(url)}">
        <p style="color:var(--muted)">اطبعي الرمز على أكياس التغليف وبطاقة الشكر،<br>وامسحيه بالكاميرا لتجربته.</p>
        <div class="linkbox"><span style="flex:1">${esc(url)}</span></div>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px">
          <button class="btn primary small" id="copy-link">نسخ الرابط</button>
          <button class="btn dark small" id="share-link">مشاركة الرابط</button>
          <a class="btn ghost small" target="_blank" rel="noopener" href="https://api.qrserver.com/v1/create-qr-code/?size=800x800&margin=16&color=40233a&data=${encodeURIComponent(url)}">تنزيل QR كبيرًا</a>
        </div>
      </div>`;
  } else if (tab === "plans") {
    const p = me.plan || { tier: "free", label: "المجانية", state: "free" };
    const pending = (me.subscriptions || []).find(r => r.status === "pending");
    body = `${planBannerHTML(me)}
      <h2 class="section-title" style="margin-top:0">👑 اشتراك متجرك</h2>
      <div class="card plan-current">
        <div><b>باقتك الحالية: ${esc(p.label)}</b>${p.trial ? " (أسبوع تجريبي)" : ""}
        ${p.state === "active" ? `<div class="hint">ينتهي في ${fmtDate(p.expiresAt)} — باقي ${p.daysLeft} ${p.daysLeft === 1 ? "يوم" : "أيام"}</div>` : ""}
        ${p.state === "grace" ? `<div class="hint">في فترة سماح حتى ${fmtDate(p.graceEndsAt)}</div>` : ""}
        <div class="hint">المنتجات النشطة ${p.activeCount ?? 0}${p.cap ? " من " + p.cap : " بلا حد"}${p.grandfatherCap > 5 && p.tier === "free" ? " — منتجاتك الموجودة قبل الاشتراكات تبقى ظاهرة كلها" : ""}</div></div>
        ${p.tier === "gold" ? `<span class="badge-chip membership gold">👑 عضوية ذهبية</span>`
          : p.tier === "silver" ? `<span class="badge-chip membership silver">🥈 عضوية فضية</span>` : ""}
      </div>
      ${foundingCardHTML(me)}
      ${referralCardHTML(me)}
      ${pending ? `<div class="plan-banner">⏳ طلبك لباقة ${esc(planLabel(pending.package))} (${omr(pending.amount)}) بانتظار موافقة إدارة المتجر منذ ${fmtDate(pending.createdAt)}. سيُفعَّل اشتراكك فور تأكيد وصول التحويل.</div>` : ""}
      <div class="plans-grid">${PLAN_DEFS.map(def => `
        <div class="card plan-card ${p.tier === def.id && p.state !== "expired" ? "current" : ""} ${def.id === "gold" ? "gold" : ""}">
          <div class="plan-icon">${def.icon}</div><h3>${def.label}</h3>
          <div class="plan-price">${def.price ? omr(def.price) : "مجانًا"}<small> ${def.per}</small></div>
          <ul>${def.benefits.map(b => `<li>${b}</li>`).join("")}</ul>
          ${def.id === "free"
            ? `<button class="btn ghost" disabled>${p.tier === "free" ? "باقتك الحالية" : "الأساسية دائمًا"}</button>`
            : `<button class="btn ${def.id === "gold" ? "gold-btn" : "primary"}" data-plan="${def.id}" ${pending ? "disabled" : ""}>${p.tier === def.id && p.state === "active" ? "تجديد " + def.label : "اختيار " + def.label}</button>`}
        </div>`).join("")}
      </div>
      ${!p.trialUsed ? `<div class="card plan-trial">
        <div><b>🎁 أسبوع تجريبي فضي بريال واحد</b><div class="hint">مرة واحدة لكل متجر: ٢٥ منتجًا ومنتجان مميزان لمدة ٧ أيام، بنفس خطوات التحويل والموافقة.</div></div>
        <button class="btn dark" data-plan="trial" ${pending ? "disabled" : ""}>جرّبي أسبوعًا بريال</button></div>` : ""}
      <p class="hint" style="color:var(--muted)">الدفع بتحويل بنكي لإدارة المتجر، وتُفعَّل العضوية بعد تأكيد وصول التحويل. شارة «حساب موثّق» تُكتسب بنشاط متجرك فقط ولا تُشترى، وشارة العضوية منفصلة عنها. عند انتهاء الاشتراك توجد فترة سماح ٣ أيام، ثم ترجع الباقة للمجانية وتُخفى المنتجات الزائدة دون حذفها.</p>
      ${(me.subscriptions || []).length ? `<h3 style="color:var(--plum)">طلبات اشتراكك</h3>
        ${me.subscriptions.map(r => `<div class="order"><div class="head">
          <span class="no">${esc(planLabel(r.package))} — ${omr(r.amount)}</span>
          <span class="status ${r.status === "approved" ? "st-delivered" : r.status === "rejected" ? "st-cancelled" : "st-new"}">${{pending:"بانتظار الموافقة",approved:"مقبولة ✓",rejected:"مرفوضة"}[r.status]}</span>
          <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${fmtDate(r.createdAt)}</span></div>
          ${r.status === "approved" ? `<div class="hint">فعّلت من ${fmtDate(r.planSince)} إلى ${fmtDate(r.planExpiresAt)}</div>` : ""}
          ${r.status === "rejected" ? `<div class="hint" style="color:var(--bad)">سبب الرفض: ${esc(r.rejectReason || "")}</div>` : ""}
        </div>`).join("")}` : ""}`;
  } else if (tab === "messages") {
    body = `<h2 class="section-title" style="margin-top:0">✉️ مراسلة إدارة المتجر</h2>
      <p class="hint" style="color:var(--muted)">اسألي الإدارة عن اشتراكك أو تأكيد تحويلك أو حسابك، وسيصلك الرد هنا داخل التطبيق.</p>
      <div id="thread-box" class="loading">جارٍ تحميل المحادثة…</div>
      <form class="form card" id="msg-form" style="margin-top:14px">
        <div class="field"><label>رسالتك للإدارة</label>
          <textarea name="text" rows="3" required maxlength="1000" placeholder="مثال: حوّلت مبلغ الاشتراك اليوم، متى يُفعَّل؟"></textarea></div>
        <button class="btn primary" type="submit" id="msg-send">إرسال للإدارة</button>
      </form>`;
  } else if (tab === "admin" && me.isAdmin) {
    body = `<h2 class="section-title" style="margin-top:0">🛡️ إدارة المتجر</h2>
      <div id="admin-box" class="loading">جارٍ تحميل الطلبات…</div>`;
  } else if (tab === "settings") {
    body = `<h2 class="section-title" style="margin-top:0">إعدادات المتجر</h2>
      ${pushCardHTML(me)}
      <form class="form card" id="settings-form" style="padding:22px">
        <div class="field"><label>اسم المتجر</label><input name="name" value="${esc(store.name)}" required></div>
        <div class="field"><label>وصف قصير</label><input name="tagline" value="${esc(store.tagline || "")}"></div>
        <div class="field"><label>نوع متجرك / ماذا تقدمين؟</label>
          <select name="category" id="category-select"><option value="">بدون تصنيف</option>
          ${STORE_CATEGORIES.map(([id, label]) => `<option value="${id}" ${store.category === id ? "selected" : ""}>${label}</option>`).join("")}</select></div>
        <div style="display:flex;gap:14px;align-items:center">
          <div id="avatar-prev">${avatarHTML(store, 76)}</div>
          <div class="field" style="flex:1"><label>صورتك الشخصية</label><input type="file" id="avatar-file" accept="image/*">
          <div class="hint">تظهر لزبوناتك بجانب اسم متجرك وتبني الثقة. يمكنك تفريغ خلفيتها على جهازك أو تركها كما هي.</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <span id="avatar-bg-btn"></span>
            ${store.profilePhoto ? `<button type="button" class="btn small ghost" id="avatar-remove">إزالة الصورة</button>` : ""}
          </div></div>
        </div>
        <div class="field"><label>صورة متجرك (الغلاف)</label>
          <div id="cover-preview"></div>
          <p class="hint">ارفعي صورة شخصية لمتجرك، أو اختاري غلافًا جاهزًا حسب نوع متجرك. المعاينة فوق كما تراها الزبونة بالضبط.</p>
          <input type="file" id="cover-file" accept="image/*">
          <div id="cover-gallery" style="margin-top:12px"></div>
          <button type="button" class="btn small ghost" id="cover-remove" style="margin-top:10px">إزالة الغلاف</button>
        </div>
        <div style="display:flex;gap:14px;align-items:center">
          <div id="logo-prev">${store.logo ? `<img${cutoutClass(store.logo)} src="${store.logo}" style="width:72px;height:72px;border-radius:18px;object-fit:${isCutoutPhoto(store.logo) ? "contain" : "cover"};background:var(--sand)">` : `<div style="width:72px;height:72px;border-radius:18px;background:var(--sand);display:grid;place-items:center;font-size:34px">🧺</div>`}</div>
          <div class="field" style="flex:1"><label>شعار المتجر (صورة)</label><input type="file" id="logo-file" accept="image/*">
          <div class="hint">عند اختيار صورة يمكنك تفريغ خلفيتها على جهازك وعرض الشعار نظيفًا.</div>
          <div id="logo-bg-btn"></div></div>
        </div>
        <div class="row2">
          <div class="field"><label>رقم واتساب الطلبات</label><input name="whatsapp" inputmode="tel" value="${esc(store.whatsapp)}" required></div>
          <div class="field"><label>الولاية</label><input name="wilayat" value="${esc(store.wilayat || "")}"></div>
        </div>
        <div class="field"><label>نوع متجرك / ماذا تقدمين؟</label>
          <select name="category"><option value="">اختري نوع متجرك (اختياري)</option>
          ${STORE_CATEGORIES.map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}</select>
          <div class="hint">نجهّز لك غلافًا جاهزًا يناسب نوع متجرك، وتقدرين تغييره أو رفع صورتك الخاصة من الإعدادات.</div></div>
        <div class="field"><label>خدمات الاستلام المتاحة لزبوناتك</label>
          <label class="switch"><input type="checkbox" name="deliveryEnabled" ${store.deliveryEnabled !== false ? "checked" : ""}> 🚚 التوصيل متاح حاليًا</label>
          <label class="switch"><input type="checkbox" name="pickupEnabled" ${store.pickupEnabled !== false ? "checked" : ""}> 🏠 الاستلام من المنزل متاح</label>
          <div class="hint">فعّلي واحدة على الأقل؛ الزبونة تختار عند الطلب وتُضاف رسوم التوصيل تلقائيًا إن اختارته.</div></div>
        <div class="row2">
          <div class="field"><label>رسوم التوصيل (ر.ع)</label><input name="deliveryFee" type="number" step="0.001" min="0" value="${store.deliveryFee || 0}"></div>
          <div class="field"><label>ملاحظة التوصيل / المناطق</label><input name="deliveryNote" value="${esc(store.deliveryNote || "")}" placeholder="توصيل خلال يومين داخل الولاية"></div>
        </div>
        <div class="field"><label>ملاحظة الاستلام من المنزل</label><input name="pickupNote" value="${esc(store.pickupNote || "")}" placeholder="المنطقة العامة ومواعيد الاستلام — العنوان الدقيق على واتساب بعد الطلب"></div>
        <div class="field"><label>📍 رابط موقع الاستلام على خرائط جوجل (اختياري)</label>
          <input name="pickupMapUrl" dir="ltr" style="text-align:left" value="${esc(store.pickupMapUrl || "")}" placeholder="https://maps.app.goo.gl/…">
          <div class="hint">من خرائط جوجل: حدّدي موقع الاستلام ثم «مشاركة» والصقي الرابط هنا، أو اكتبي الإحداثيات أو اسم المكان. يظهر لزبونة اختارت الاستلام من المنزل عند الطلب، فينتقل بها لخرائط جوجل. تنبيه: الرابط يكشف موقع الاستلام لمن يصلها، فلا تضيفيه إلا إن رغبت. اتركيه فارغًا لحذفه.</div>
          ${safeMapsUrl(store.pickupMapUrl) ? `<div style="margin:6px 0">${pickupMapBtnHTML(store.pickupMapUrl)}</div>` : ""}
          <label class="switch"><input type="checkbox" name="pickupMapPublic" ${store.pickupMapPublic ? "checked" : ""}> إظهار الرابط في صفحة المتجر لكل الزائرات</label>
          <div class="hint">بدون تفعيل هذا الخيار لا يظهر الرابط في صفحة متجرك، بل عند إتمام الطلب فقط لمن اختارت الاستلام.</div></div>
        <label class="switch"><input type="checkbox" name="vatEnabled" ${store.vatEnabled ? "checked" : ""}> إضافة ضريبة القيمة المضافة ٥٪ (للمسجلين فقط)</label>
        <button class="btn primary" type="submit">حفظ الإعدادات</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn small ghost" id="export-data">⬇️ تنزيل بيانات متجري وطلباتي</button>
          <button type="button" class="btn small danger" id="delete-account">حذف حسابي ومتجري نهائيًا</button>
        </div>
        <p class="hint" style="color:var(--muted);margin:0">رابط متجرك ثابت: ${esc(storeUrl(store.slug))}</p>
      </form>`;
  }
  app.innerHTML = `
    ${storeHeadHTML(store, true)}
    <p style="color:var(--muted);margin:8px 2px 0"><a href="#/s/${esc(store.slug)}">معاينة متجرك كما تراه الزبونة ←</a></p>
    ${noticeCenterHTML(me)}
    ${(me.notices || []).map(n => `<div class="plan-banner warn" style="margin-top:10px">🛡️ ${esc(n.text)}
      <button class="btn small ghost" data-dismiss-notice="${esc(n.id)}" style="margin-inline-start:8px">فهمت</button></div>`).join("")}
    <div style="height:14px"></div>
    <div class="tabs">${tabs.map(([k,v]) => `<button data-tab="${k}" class="${tab===k?"on":""}">${v}</button>`).join("")}</div>
    ${body}
    ${footer()}`;
  app.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { location.hash = "#/dashboard/" + b.dataset.tab; });
  app.querySelectorAll("[data-dismiss-notice]").forEach(b => b.onclick = async () => {
    try { await api("/api/notices/dismiss", { method: "POST", body: { id: b.dataset.dismissNotice } }); viewDashboard(tab); }
    catch (e) { toast(e.message, true); }
  });
  const copyBtn = document.getElementById("copy-link");
  if (copyBtn) copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(storeUrl(store.slug)); toast("نُسخ رابط متجرك 🌸"); }
    catch { toast("انسخي الرابط يدويًا من المربع", true); }
  };
  const shareBtn = document.getElementById("share-link");
  if (shareBtn) shareBtn.onclick = async () => {
    const url = storeUrl(store.slug);
    if (navigator.share) { try { await navigator.share({ title: store.name, text: "تسوّقي من متجري «" + store.name + "» 🧺", url }); } catch {} }
    else { try { await navigator.clipboard.writeText(url); toast("نُسخ الرابط"); } catch { toast("تعذّرت المشاركة", true); } }
  };
  if (tab === "products") {
    const all = me.allProducts || store.products;
    document.getElementById("add-product").onclick = () => productForm(store, null);
    app.querySelectorAll("[data-edit]").forEach(b => b.onclick = () =>
      productForm(store, all.find(p => p.id === b.dataset.edit)));
    app.querySelectorAll("[data-feature]").forEach(b => b.onclick = async () => {
      const p = all.find(x => x.id === b.dataset.feature);
      try { await api("/api/products/" + p.id, { method: "PUT", body: { featured: !p.featured } });
        toast(p.featured ? "أُلغي تمييز المنتج" : "⭐ صار المنتج مميزًا مثبّتًا في الأعلى"); viewDashboard("products"); }
      catch (e) { toast(e.message, true); }
    });
    app.querySelectorAll("[data-toggle]").forEach(b => b.onclick = async () => {
      const p = all.find(x => x.id === b.dataset.toggle);
      try { await api("/api/products/" + p.id, { method: "PUT", body: { available: !p.available } }); viewDashboard("products"); }
      catch (e) { toast(e.message, true); }
    });
    app.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const p = all.find(x => x.id === b.dataset.del);
      if (!confirm("حذف «" + p.name + "» نهائيًا؟")) return;
      try { await api("/api/products/" + p.id, { method: "DELETE", body: {} });
        toast("حُذف «" + p.name + "» من متجرك"); viewDashboard("products"); }
      catch (e) { toast(e.message, true); }
    });
  }
  if (tab === "orders") {
    app.querySelectorAll("[data-status]").forEach(sel => sel.onchange = async () => {
      try { await api("/api/orders/" + sel.dataset.status, { method: "PATCH", body: { status: sel.value } }); toast("حُدّثت حالة الطلب"); viewDashboard("orders"); }
      catch (e) { toast(e.message, true); }
    });
    app.querySelectorAll("[data-paid]").forEach(b => b.onclick = async () => {
      const o = orders.find(x => x.id === b.dataset.paid);
      try { await api("/api/orders/" + o.id, { method: "PATCH", body: { paid: !o.paid } }); viewDashboard("orders"); }
      catch (e) { toast(e.message, true); }
    });
    app.querySelectorAll("[data-invoice]").forEach(b => b.onclick = () =>
      showInvoice(store, orders.find(x => x.id === b.dataset.invoice)));
  }
  if (tab === "plans") {
    app.querySelectorAll("[data-plan]").forEach(b => b.onclick = () => subscriptionRequestModal(b.dataset.plan, me));
    const claimBtn = document.getElementById("founding-claim");
    if (claimBtn) claimBtn.onclick = async () => {
      if (!document.getElementById("founding-agree")?.checked)
        return toast("وافقي على شروط المؤسِّسات أولًا", true);
      claimBtn.disabled = true;
      try {
        const r = await api("/api/founding/claim", { method: "POST",
          body: { agree: true, sharedLink: !!document.getElementById("founding-shared")?.checked } });
        toast(r.message); viewDashboard("plans");
      } catch (e) { toast(e.message, true); claimBtn.disabled = false; }
    };
    const refLink = location.origin + location.pathname + "#/register?ref=" + encodeURIComponent((me.referral || {}).code || "");
    const copyRef = document.getElementById("copy-referral");
    if (copyRef) copyRef.onclick = async () => {
      try { await navigator.clipboard.writeText(refLink); toast("نُسخ رابط دعوتك 🎁"); }
      catch { toast(refLink); }
    };
    const shareRef = document.getElementById("share-referral");
    if (shareRef) shareRef.onclick = async () => {
      const text = "افتحي متجرك المنزلي في متجري برابط واحد وطلبات واتساب منظمة، وإن أكملت متجرك حصلنا معًا على شهر فضي مجاني: " + refLink;
      if (navigator.share) { try { await navigator.share({ text }); } catch {} }
      else { try { await navigator.clipboard.writeText(text); toast("نُسخت الدعوة، الصقيها أين تريدين 🎁"); } catch { toast(text); } }
    };
  }
  if (tab === "messages") loadThread();
  if (tab === "admin" && me.isAdmin) loadAdminBox();
  if (tab === "settings") wirePushCard(me, tab);
  syncPushSubscription();
  const readAll = document.getElementById("notif-read-all");
  if (readAll) readAll.onclick = async () => {
    try { await api("/api/notifications/read", { method: "POST", body: {} }); viewDashboard(tab); }
    catch (e) { toast(e.message, true); }
  };
  app.querySelectorAll("[data-notif]").forEach(b => b.onclick = async () => {
    try { await api("/api/notifications/read", { method: "POST", body: { id: b.dataset.notif } }); } catch {}
    location.hash = b.dataset.notifUrl || "#/dashboard";
  });
  hydrateCovers();
  if (tab === "settings") {
    let logoData;
    let coverData = store.cover || "";
    const drawCover = () => {
      const previewStore = { ...store, cover: coverData,
        category: document.getElementById("category-select")?.value || store.category };
      document.getElementById("cover-preview").innerHTML = storeHeadHTML(previewStore);
      const cat = previewStore.category;
      const ordered = [...STORE_CATEGORIES.filter(c => c[0] !== "other")]
        .sort((a, b) => (b[0] === cat) - (a[0] === cat));
      document.getElementById("cover-gallery").innerHTML =
        ordered.map(([id, label]) => `
          <p class="hint" style="font-weight:700;color:var(--plum);margin:10px 0 6px">${label}${id === cat ? " — مقترح لمتجرك ⭐" : ""}</p>
          <div class="cover-gallery">${["a", "b"].map(v => {
            const path = `covers/${id}-${v}.webp`;
            return `<button type="button" data-cover="${path}" class="${coverData === path ? "on" : ""}" aria-label="غلاف ${label} ${v === "a" ? "١" : "٢"}">
              <img loading="lazy" data-cover-img="${id}-${v}" alt="">${coverData === path ? `<span class="cover-check">✓</span>` : ""}</button>`;
          }).join("")}</div>`).join("");
      document.querySelectorAll("[data-cover]").forEach(b => b.onclick = () => {
        coverData = b.dataset.cover; drawCover();
        toast("اخترت الغلاف، اضغطي حفظ الإعدادات 🌸");
      });
      hydrateCovers();
    };
    drawCover();
    document.getElementById("category-select").onchange = drawCover;
    document.getElementById("cover-file").onchange = e => {
      const file = e.target.files[0]; e.target.value = "";
      if (file) compressCover(file, d => { coverData = d; drawCover(); toast("جهز غلافك الشخصي، اضغطي حفظ 🌸"); });
    };
    document.getElementById("cover-remove").onclick = () => { coverData = ""; drawCover(); };
    let avatarData;
    const drawAvatarPrev = d => {
      document.getElementById("avatar-prev").innerHTML = avatarHTML({ ...store, profilePhoto: d }, 76);
      const btnBox = document.getElementById("avatar-bg-btn");
      btnBox.innerHTML = d && !isCutoutPhoto(d)
        ? `<button type="button" class="btn small ghost" id="avatar-bg-remove">✨ تفريغ خلفية الصورة</button>` : "";
      const b = document.getElementById("avatar-bg-remove");
      if (b) b.onclick = async () => {
        const blob = await (await fetch(d)).blob();
        const choice = await MatjariBg.ask(blob, { kind: "logo" });
        if (choice.action === "clean") { avatarData = choice.dataUrl; drawAvatarPrev(avatarData); toast("فُرّغت خلفية صورتك، اضغطي حفظ 🌸"); }
      };
    };
    if (store.profilePhoto) drawAvatarPrev(store.profilePhoto);
    document.getElementById("avatar-file").onchange = async e => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      const choice = await MatjariBg.ask(file, { kind: "logo" });
      if (choice.action === "skip") return;
      if (choice.action === "clean") { avatarData = choice.dataUrl; drawAvatarPrev(avatarData); toast("جهزت صورتك النظيفة، اضغطي حفظ 🌸"); }
      else compressAvatar(file, d => { avatarData = d; drawAvatarPrev(d); toast("جهزت صورتك الشخصية، اضغطي حفظ 🌸"); });
    };
    const avatarRemove = document.getElementById("avatar-remove");
    if (avatarRemove) avatarRemove.onclick = () => { avatarData = ""; drawAvatarPrev(""); toast("ستُزال الصورة عند الحفظ"); };
    document.getElementById("export-data").onclick = () => {
      const blob = new Blob([JSON.stringify({ store, orders, trust: me.trust || null, ratings: me.ratings || [],
        plan: me.plan || null, subscriptions: me.subscriptions || [], messages: me.messages || [],
        notifications: me.notifications || [],
        notificationSettings: { pushEnabled: !!(me.push && me.push.enabled), devices: (me.push && me.push.devices) || 0 } }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "matjari-" + store.slug + ".json"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    document.getElementById("delete-account").onclick = async () => {
      if (!confirm("حذف حسابك ومتجرك وطلباتك نهائيًا؟ لا يمكن التراجع.")) return;
      const password = prompt("أكّدي بكلمة المرور:");
      if (!password) return;
      try {
        await api("/api/account", { method: "DELETE", body: { password } });
        clearSession(); renderTopbar();
        toast("حُذف حسابك ومتجرك"); location.hash = "#/";
      } catch (err) { toast(err.message, true); }
    };
    const drawLogoPrev = d => {
      document.getElementById("logo-prev").innerHTML =
        `<img${cutoutClass(d)} src="${d}" style="width:72px;height:72px;border-radius:18px;object-fit:${isCutoutPhoto(d) ? "contain" : "cover"};background:var(--sand)">`;
      const btnBox = document.getElementById("logo-bg-btn");
      btnBox.innerHTML = isCutoutPhoto(d) ? "" :
        `<button type="button" class="btn small ghost" id="logo-bg-remove" style="margin-top:8px">✨ تفريغ خلفية الشعار</button>`;
      const b = document.getElementById("logo-bg-remove");
      if (b) b.onclick = async () => {
        const blob = await (await fetch(d)).blob();
        const choice = await MatjariBg.ask(blob, { kind: "logo" });
        if (choice.action === "clean") { logoData = choice.dataUrl; drawLogoPrev(logoData); toast("فُرّغت خلفية الشعار، اضغطي حفظ 🌸"); }
      };
    };
    if (store.logo) drawLogoPrev(store.logo);
    document.getElementById("logo-file").onchange = async e => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      const choice = await MatjariBg.ask(file, { kind: "logo" });
      if (choice.action === "skip") return;
      if (choice.action === "clean") { logoData = choice.dataUrl; drawLogoPrev(logoData); toast("جهز الشعار النظيف، اضغطي حفظ 🌸"); }
      else compressImage(file, 420, d => { logoData = d; drawLogoPrev(d); toast("جهز الشعار، اضغطي حفظ"); });
    };
    document.getElementById("settings-form").onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/api/store", { method: "PUT", body: {
          name: fd.get("name"), tagline: fd.get("tagline"), whatsapp: fd.get("whatsapp"),
          wilayat: fd.get("wilayat"), deliveryFee: fd.get("deliveryFee"),
          deliveryNote: fd.get("deliveryNote"), vatEnabled: !!fd.get("vatEnabled"),
          deliveryEnabled: !!fd.get("deliveryEnabled"), pickupEnabled: !!fd.get("pickupEnabled"),
          pickupNote: fd.get("pickupNote"),
          pickupMapUrl: fd.get("pickupMapUrl"), pickupMapPublic: !!fd.get("pickupMapPublic"),
          ...(logoData !== undefined ? { logo: logoData } : {}),
          ...(avatarData !== undefined ? { profilePhoto: avatarData } : {}),
          category: fd.get("category"), cover: coverData,
        }});
        toast("حُفظت إعدادات متجرك 🌸"); viewDashboard("settings");
      } catch (err) { toast(err.message, true); }
    };
  }
}
/* ---------- Subscriptions ---------- */
async function subscriptionRequestModal(pkg, me) {
  const base = pkg === "trial"
    ? { label: "الأسبوع التجريبي الفضي", price: 1 }
    : PLAN_DEFS.find(d => d.id === pkg);
  const discount = pkg === "silver" && me && me.founding && me.founding.discountEligible;
  const def = discount ? { ...base, price: 2.5 } : base;
  openModal(`<h2>طلب ${esc(def.label)} — ${omr(def.price)}${discount ? " 🌱 خصم مؤسِّسات ٥٠٪" : ""}</h2>
    <div class="loading" id="transfer-box">جارٍ جلب بيانات التحويل…</div>`);
  let instructions = "";
  try { instructions = (await api("/api/subscription/transfer-info")).transferInstructions; }
  catch (e) { toast(e.message, true); closeModal(); return; }
  const box = document.getElementById("transfer-box");
  if (!box) return;
  box.outerHTML = `
    <ol class="sub-steps">
      <li>حوّلي <b>${omr(def.price)}</b> إلى إدارة المتجر حسب البيانات التالية:</li>
    </ol>
    <div class="wa-preview" style="white-space:pre-wrap">${esc(instructions)}</div>
    <ol class="sub-steps" start="2">
      <li>بعد التحويل، اكتبي ملاحظة التحويل أو مرجعه، وأرفقي صورة الإيصال إن رغبت.</li>
      <li>تقدّمين الطلب هنا، وتفعّله المسؤولة بعد تأكيد وصول التحويل، ويصلك التفعيل في لوحتك.</li>
    </ol>
    <form class="form" id="sub-form">
      <div class="field"><label>ملاحظة التحويل / المرجع *</label>
        <textarea name="note" rows="2" required placeholder="مثال: حوّلت من حسابي باسمي، مرجع التحويل …"></textarea></div>
      <div class="field"><label>صورة الإيصال (اختياري)</label><input type="file" id="receipt-file" accept="image/*">
        <div class="hint">تُضغط تلقائيًا، ولا يراها إلا أنت وإدارة المتجر.</div></div>
      <div id="receipt-prev"></div>
      <button class="btn primary" type="submit" id="sub-submit">تقديم طلب الاشتراك</button>
    </form>`;
  let receiptData = "";
  document.getElementById("receipt-file").onchange = e => {
    const file = e.target.files[0]; e.target.value = "";
    if (file) compressImage(file, 900, d => {
      receiptData = d;
      document.getElementById("receipt-prev").innerHTML =
        `<div class="photo-prev-box"><img src="${d}" alt="إيصال التحويل"></div>`;
    });
  };
  document.getElementById("sub-form").onsubmit = async e => {
    e.preventDefault();
    const btn = document.getElementById("sub-submit");
    btn.disabled = true; btn.textContent = "جارٍ تقديم الطلب…";
    try {
      await api("/api/subscription/request", { method: "POST", body: {
        package: pkg, note: new FormData(e.target).get("note"), receipt: receiptData } });
      closeModal();
      toast("وصل طلبك لإدارة المتجر، يُفعَّل بعد تأكيد التحويل 🌸");
      viewDashboard("plans");
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false; btn.textContent = "تقديم طلب الاشتراك";
    }
  };
}
const msgTime = iso => new Date(iso).toLocaleString("ar-OM", { dateStyle: "medium", timeStyle: "short" });
function threadHTML(messages, mineFrom) {
  if (!messages.length)
    return `<div class="empty"><div class="eic">✉️</div><p>لا رسائل بعد. اكتبي استفسارك للإدارة تحت.</p></div>`;
  return `<div class="thread">${messages.map(x => `
    <div class="bubble ${x.from === mineFrom ? "mine" : "theirs"}">
      <div class="bubble-who">${x.from === "admin" ? "🛡️ إدارة المتجر" : "أنت"}</div>
      <div>${esc(x.text)}</div><div class="bubble-at">${msgTime(x.at)}</div>
    </div>`).join("")}</div>`;
}
async function loadThread() {
  const box = document.getElementById("thread-box");
  if (!box) return;
  try {
    const { messages } = await api("/api/messages");
    box.className = "";
    box.innerHTML = threadHTML(messages, "seller");
    box.scrollIntoView({ block: "end" });
  } catch (e) { box.innerHTML = esc(e.message); }
  const form = document.getElementById("msg-form");
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const btn = document.getElementById("msg-send");
    btn.disabled = true; btn.textContent = "جارٍ الإرسال…";
    try {
      const { messages } = await api("/api/messages", { method: "POST",
        body: { text: new FormData(e.target).get("text") } });
      e.target.reset();
      box.innerHTML = threadHTML(messages, "seller");
      toast("وصلت رسالتك للإدارة 🌸");
    } catch (err) { toast(err.message, true); }
    btn.disabled = false; btn.textContent = "إرسال للإدارة";
  };
}
async function loadAdminBox() {
  const box = document.getElementById("admin-box");
  if (!box) return;
  let data, inbox = { threads: [] }, moderation = { stores: [], audit: [], reasons: [] },
    founding = null, identity = null, pwResets = null;
  try {
    data = await api("/api/admin/subscriptions");
    inbox = await api("/api/admin/messages");
    moderation = await api("/api/admin/moderation");
    founding = await api("/api/admin/founding").catch(() => null);
    identity = await api("/api/admin/identity").catch(() => null);
    pwResets = await api("/api/admin/password-resets").catch(() => null);
  } catch (e) { box.innerHTML = esc(e.message); return; }
  const foundingHTML = founding ? (() => {
    const st = founding.stats, prog = founding.program;
    const statusAr = { pending: "بانتظار القرار", waitlist: "قائمة انتظار", approved: "مؤسِّسة ✓", rejected: "مرفوضة", released: "حُرّر المقعد" };
    const claimHTML = c => {
      const k = c.checklist;
      return `<div class="order">
        <div class="head"><span class="no">🌱 ${esc(c.storeName)}</span>
          <span class="status ${c.status === "approved" ? "st-delivered" : c.status === "pending" ? "st-new" : "st-cancelled"}">${statusAr[c.status] || c.status}</span>
          <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${fmtDate(c.claimedAt)}</span></div>
        <div class="hint">رابط المتجر: ${esc(c.slug)}${c.seatNo ? " · مقعد " + arNum(c.seatNo) : ""}${c.silverExpiresAt ? " · فضية مجانية حتى " + fmtDate(c.silverExpiresAt) : ""}${c.converted ? " · تحوّلت لمدفوعة 💰" : ""}</div>
        <div class="founding-check">
          <div class="goal-row"><span>${k.photo ? "✅" : "⬜"} صورة المتجر</span><span>${k.description ? "✅" : "⬜"} الوصف</span><span>${k.products >= 5 ? "✅" : "⬜"} المنتجات ${arNum(k.products)}/٥</span></div>
          <div class="goal-row"><span>📦 طلبات حقيقية: ${arNum(k.orders)}</span><span>${k.sharedLink ? "✅" : "⬜"} شاركت رابطها</span><span>${k.feedback ? "✅" : "⬜"} ملاحظات أسبوعين</span><span>${k.testimonial ? "✅" : "⬜"} رأي قصير</span></div>
        </div>
        ${["pending", "waitlist"].includes(c.status) ? `<div class="acts">
          <button class="btn small primary" data-founding-approve="${esc(c.slug)}" ${k.complete ? "" : "disabled title='متجرها لم يكتمل'"}>✅ قبول وتفعيل فضية ٣ أشهر</button>
          <button class="btn small ghost" data-founding-wait="${esc(c.slug)}">قائمة انتظار</button>
          <button class="btn small danger" data-founding-reject="${esc(c.slug)}">رفض</button></div>
          ${k.complete ? "" : `<div class="hint">لا يُحتسب مقعدها ولا تُفعَّل فضيتها حتى يكتمل متجرها، ويُحرَّر مقعدها تلقائيًا بعد ٧ أيام من التقديم إن بقي ناقصًا.</div>`}` : ""}
        ${c.status === "approved" ? `<div class="acts">
          <button class="btn small ghost" data-founding-act="${esc(c.slug)}" data-field="sharedLink" data-on="${k.sharedLink ? 1 : 0}">${k.sharedLink ? "✓ شاركت رابطها" : "تعليم: شاركت رابطها"}</button>
          <button class="btn small ghost" data-founding-act="${esc(c.slug)}" data-field="feedback" data-on="${k.feedback ? 1 : 0}">${k.feedback ? "✓ وصلت ملاحظاتها" : "تعليم: وصلت ملاحظاتها"}</button>
          <button class="btn small ghost" data-founding-act="${esc(c.slug)}" data-field="testimonial" data-on="${k.testimonial ? 1 : 0}">${k.testimonial ? "✓ رأي قصير" : "تعليم: رأي قصير"}</button>
        </div>` : ""}
      </div>`;
    };
    return `<div class="card" style="margin-bottom:16px">
      <h3 style="margin:0 0 8px;color:var(--plum)">🌱 العضوات المؤسِّسات</h3>
      <p class="hint" style="color:var(--muted)">بقي <b>${arNum(prog.seatsLeft)}</b> مقعدًا من ${arNum(prog.cap)} حتى ${fmtDate(prog.endsAt)} ·
      مؤسِّسات ${arNum(st.approved)} (نشطة فضيتهن ${arNum(st.active)}، تحوّلن لمدفوعة ${arNum(st.converted)}) ·
      بانتظار القرار ${arNum(st.pending)} · انتظار ${arNum(st.waitlist)} ·
      قُبل هذا الأسبوع ${arNum(st.approvedThisWeek)} من ${arNum(prog.weeklyPace)}</p>
      <form class="form" id="founding-settings-form">
        <div class="row2">
          <div class="field"><label>سقف المؤسِّسات</label><input name="cap" type="number" min="1" max="500" value="${prog.cap}"></div>
          <div class="field"><label>القبول أسبوعيًا</label><input name="weeklyPace" type="number" min="1" max="100" value="${prog.weeklyPace}"></div>
        </div>
        <div class="field"><label>نهاية العرض</label><input name="endsAt" type="date" value="${String(prog.endsAt).slice(0, 10)}"></div>
        <button class="btn ghost" type="submit">حفظ إعدادات المؤسِّسات</button>
        <div class="hint">تقدرين تخفضين السقف أي وقت (مثلًا إلى ٣٠) ويتحدث عدّاد المقاعد فورًا، أو تمددين النهاية إن كان الإقبال بطيئًا بدل خفض السقف علنًا.</div>
      </form>
      ${founding.claims.length ? founding.claims.map(claimHTML).join("") : `<div class="empty"><div class="eic">🌱</div><p>لا طلبات مؤسِّسات بعد.</p></div>`}
      ${founding.referrals.length ? `<h4 style="color:var(--plum)">🎁 الإحالات</h4>
        ${founding.referrals.map(r => `<div class="goal-row"><span>«${esc(r.storeName)}» بدعوة ${esc(r.by)} — ${r.complete ? "متجر مكتمل" : "لم يكتمل بعد"}</span><b>${r.rewarded ? "كُوفئتا ✓" : "بانتظار الإكمال"}</b></div>`).join("")}` : ""}
    </div>`;
  })() : "";
  const identityHTML = identity ? `<div class="card" style="margin-bottom:16px">
    <h3 style="margin:0 0 8px;color:var(--plum)">🔐 اسم وبيانات وبريد المسؤول</h3>
    <p class="hint" style="color:var(--muted)">هذه بيانات حساب الإدارة الداخلية فقط؛ المستخدمات يرينك دائمًا باسم «إدارة المتجر» ولا يظهر اسمك أو بريدك لهن أبدًا.
    بريد الدخول الحالي: <b dir="ltr">${esc(identity.email)}</b>${identity.pendingEmail ? ` · طلب تغيير معلق إلى <b dir="ltr">${esc(identity.pendingEmail)}</b>` : ""}</p>
    <form class="form" id="identity-form">
      <div class="field"><label>اسم المسؤول (داخلي)</label><input name="displayName" value="${esc(identity.displayName || "")}" placeholder="الاسم الذي تريدينه لحساب الإدارة"></div>
      <div class="field"><label>بيانات إضافية (داخلية)</label><input name="details" value="${esc(identity.details || "")}" placeholder="أي بيانات تريدين حفظها مع حساب الإدارة"></div>
      <div class="field"><label>كلمة المرور الحالية للتأكيد *</label><input name="password" type="password" required autocomplete="current-password"></div>
      <button class="btn primary" type="submit">حفظ الاسم والبيانات</button>
    </form>
    <form class="form" id="identity-email-form" style="margin-top:16px">
      <div class="field"><label>بريد دخول جديد</label><input name="newEmail" type="email" required placeholder="new-email@example.com"></div>
      <div class="field"><label>كلمة المرور الحالية للتأكيد *</label><input name="password" type="password" required autocomplete="current-password"></div>
      <button class="btn ghost" type="submit">طلب رمز تأكيد البريد الجديد</button>
      <div class="hint">لن يتغير بريدك إلا بعد إدخال رمز التأكيد. صلاحية الإدارة ومتجرك وطلبات الاشتراك والرسائل تنتقل كلها للبريد الجديد، وتُلغى جلساتك الأخرى.</div>
    </form>
    <div id="identity-code-box"></div>
  </div>` : "";
  const pwResetHTML = pwResets ? `<div class="card" style="margin-bottom:16px">
    <h3 style="margin:0 0 8px;color:var(--plum)">🔐 طلبات استرجاع كلمة المرور (${arNum(pwResets.requests.filter(r => r.status === "pending").length)} بانتظار الاعتماد)</h3>
    <p class="hint" style="color:var(--muted)">البائعة ترسل رمزها من بريد حسابها إلى support@byyassmin.com. افتحي بريد الدعم، تأكدي أن الرسالة من بريد حسابها نفسه، ثم اكتبي الرمز الوارد فيها هنا للاعتماد. الرمز لا يظهر في هذه الشاشة أبدًا، وبعد الاعتماد عندها ٣٠ دقيقة لتعيين كلمة مرور جديدة.</p>
    ${pwResets.requests.length ? pwResets.requests.map(r => `<div class="order">
      <div class="head"><span class="no">🔐 ${esc(r.storeName)}</span>
        <span class="status ${r.status === "approved" ? "st-delivered" : "st-new"}">${r.status === "approved" ? "معتمد — بانتظار تعيين كلمة جديدة" : "بانتظار اعتمادك"}</span>
        <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${fmtDate(r.requestedAt)}</span></div>
      <div class="hint">بريد الحساب: <b dir="ltr">${esc(r.email)}</b> · رابط المتجر: ${esc(r.slug)} · ينتهي ${fmtDate(r.expiresAt)}</div>
      ${r.status === "pending" ? `<form class="form" data-pwreset="${esc(r.email)}" style="margin-top:8px">
        <div class="field"><label>الرمز الوارد في رسالتها من بريد حسابها</label>
          <input name="code" required inputmode="numeric" maxlength="6" dir="ltr" style="text-align:center;letter-spacing:4px" placeholder="000000"></div>
        <div class="acts">
          <button class="btn small primary" type="submit">✅ اعتماد الاسترجاع</button>
          <button class="btn small danger" type="button" data-pwreset-reject="${esc(r.email)}">رفض الطلب</button>
        </div></form>` : ""}
    </div>`).join("") : `<div class="empty"><div class="eic">🔐</div><p>لا طلبات استرجاع كلمة مرور الآن.</p></div>`}
  </div>` : "";
  const pending = data.requests.filter(r => r.status === "pending");
  const decided = data.requests.filter(r => r.status !== "pending");
  const reqHTML = r => `<div class="order">
    <div class="head"><span class="no">${esc(r.storeName)}</span>
      <span class="status ${r.status === "approved" ? "st-delivered" : r.status === "rejected" ? "st-cancelled" : "st-new"}">${{pending:"بانتظار القرار",approved:"مقبولة ✓",rejected:"مرفوضة"}[r.status]}</span>
      <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${fmtDate(r.createdAt)}</span></div>
    <div>${esc(planLabel(r.package))} — <b>${omr(r.amount)}</b> · رابط المتجر: ${esc(r.slug)}</div>
    ${r.note ? `<div style="color:var(--muted)">ملاحظة التحويل: ${esc(r.note)}</div>` : ""}
    ${r.receipt ? `<button type="button" class="btn small ghost" data-receipt="${r.id}" style="margin-top:8px">🧾 عرض صورة الإيصال</button>` : ""}
    ${r.status === "approved" ? `<div class="hint">فعّلت من ${fmtDate(r.planSince)} إلى ${fmtDate(r.planExpiresAt)}</div>` : ""}
    ${r.status === "rejected" ? `<div class="hint" style="color:var(--bad)">سبب الرفض: ${esc(r.rejectReason || "")}</div>` : ""}
    ${r.status === "pending" ? `<div class="acts">
      <button class="btn small primary" data-approve="${r.id}">✅ تأكيد التحويل وتفعيل العضوية</button>
      <button class="btn small danger" data-reject="${r.id}">رفض</button></div>` : ""}
  </div>`;
  box.className = "";
  box.innerHTML = `
    ${identityHTML}
    ${pwResetHTML}
    ${foundingHTML}
    <div class="card" style="margin-bottom:16px">
      <h3 style="margin:0 0 8px;color:var(--plum)">بيانات التحويل التي تراها البائعات</h3>
      <p class="hint" style="color:var(--muted);margin:0 0 10px">تظهر فقط للبائعة المسجلة بعد اختيارها باقة، ولا تُنشر علنًا. اكتبي اسم البنك واسم صاحبة الحساب ورقم الحساب أو الآيبان أو رقم الهاتف للتحويل.</p>
      <form class="form" id="admin-settings-form">
        <div class="field"><textarea name="transferInstructions" rows="4" placeholder="مثال: بنك … — باسم … — آيبان …">${esc(data.transferInstructions || "")}</textarea></div>
        <button class="btn primary" type="submit">حفظ بيانات التحويل</button>
      </form>
    </div>
    <h3 style="color:var(--plum)">✉️ رسائل البائعات (${inbox.threads.reduce((a, t) => a + t.unread, 0)} غير مقروءة)</h3>
    ${inbox.threads.length ? inbox.threads.map(t => `<div class="card" style="margin-bottom:12px">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <b style="color:var(--plum)">${esc(t.storeName)}</b>
        ${t.unread ? `<span class="status st-new">${t.unread} جديدة</span>` : ""}
        <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${msgTime(t.lastAt)}</span></div>
      <div style="margin-top:10px">${threadHTML(t.messages.slice(-6), "admin")}</div>
      <form class="form" data-reply="${esc(t.slug)}" style="margin-top:10px">
        <div class="field"><textarea name="text" rows="2" required maxlength="1000" placeholder="ردك على ${esc(t.storeName)}…"></textarea></div>
        <button class="btn primary small" type="submit">إرسال الرد</button>
      </form></div>`).join("")
      : `<div class="empty"><div class="eic">✉️</div><p>لا رسائل من البائعات بعد.</p></div>`}
    <h3 style="color:var(--plum)">بانتظار القرار (${pending.length})</h3>
    ${pending.length ? pending.map(reqHTML).join("") : `<div class="empty"><div class="eic">✅</div><p>لا طلبات معلقة الآن.</p></div>`}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:16px 0">
      <button class="btn small dark" id="csv-btn">⬇️ تنزيل سجل الاشتراكات المقبولة CSV</button>
    </div>
    ${decided.length ? `<h3 style="color:var(--plum)">طلبات محسومة</h3>${decided.map(reqHTML).join("")}` : ""}
    <div class="card" style="margin-top:16px">
      <h3 style="margin:0 0 8px;color:var(--plum)">منح صلاحية إدارة أخرى</h3>
      <p class="hint" style="color:var(--muted);margin:0 0 10px">تسجّل أولًا حسابًا عاديًا في متجري، ثم اكتبي بريدها هنا لتصبح من إدارة المتجر مثلِك.</p>
      <form class="form" id="promote-form"><div class="field"><input name="email" type="email" required placeholder="بريد حسابها في متجري"></div>
      <button class="btn ghost" type="submit">منح الصلاحية</button></form>
    </div>
    <h3 style="color:var(--plum)">🛡️ إشراف الإعلانات — حذف إعلان مخالف</h3>
    <p class="hint" style="color:var(--muted)">ابحثي عن متجر أو منتج، واحذفي أي إعلان مخالف بسبب واضح يصل البائعة داخل التطبيق باسم «إدارة المتجر» فقط. بلاغات الزبونات عن المتاجر تصلك هنا وداخل التطبيق فورًا، ومن هنا يكون الحذف.</p>
    ${(moderation.reports || []).length ? `<h3 style="color:var(--plum)">🚩 بلاغات المتاجر (${moderation.reports.length})</h3>
      <div class="card" style="margin-bottom:16px">${moderation.reports.slice(0, 30).map(r => `<div class="goal-row"><span>بلاغ عن «${esc(r.storeName)}» (${esc(r.slug)}) — ${esc(r.reason)}${r.note ? " · " + esc(r.note) : ""}</span><b>${fmtDate(r.at)}</b></div>`).join("")}</div>` : ""}
    <div class="field" style="margin-bottom:12px"><input id="mod-search" type="search" placeholder="ابحثي باسم المتجر أو المنتج أو رابط المتجر…"></div>
    <div id="mod-list"></div>
    ${(moderation.audit || []).length ? `<h3 style="color:var(--plum)">سجل حذف الإعلانات المخالفة</h3>
      <div class="card">${moderation.audit.slice(0, 30).map(e => `<div class="goal-row"><span>حذف «${esc(e.productName || "")}» من ${esc(e.storeName || "")} — ${esc(e.reason || "")}${e.note ? " · " + esc(e.note) : ""}</span><b>${fmtDate(e.at)}</b></div>`).join("")}</div>` : ""}
    ${(data.audit || []).length ? `<h3 style="color:var(--plum)">سجل القرارات</h3>
      <div class="card">${data.audit.slice(0, 30).map(e => `<div class="goal-row"><span>${esc({request:"طلب جديد",approved:"موافقة",rejected:"رفض",settings:"تحديث بيانات التحويل",promote:"منح صلاحية","orphan-cleaned":"تنظيف طلب محذوف","founding-claim":"طلب مؤسِّسة","founding-approved":"قبول مؤسِّسة","founding-rejected":"رفض مؤسِّسة","founding-waitlist":"انتظار مؤسِّسة","founding-settings":"إعدادات المؤسِّسات","referral-reward":"مكافأة إحالة","identity-update":"تحديث اسم/بيانات المسؤول","identity-email-request":"طلب تغيير بريد المسؤول","identity-email-changed":"تغيّر بريد المسؤول","password-reset-request":"طلب استرجاع كلمة مرور","password-reset-approved":"اعتماد استرجاع كلمة مرور","password-reset-rejected":"رفض استرجاع كلمة مرور","password-reset-completed":"اكتمل استرجاع كلمة مرور"}[e.action] || e.action)} — ${esc(e.storeName || "")}${e.package ? " · " + esc(planLabel(e.package)) : ""}</span><b>${fmtDate(e.at)}</b></div>`).join("")}</div>` : ""}`;
  box.querySelectorAll("[data-pwreset]").forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    try {
      await api("/api/admin/password-resets/decision", { method: "POST",
        body: { email: f.dataset.pwreset, decision: "approved", code: new FormData(f).get("code") } });
      toast("اعتُمد طلب الاسترجاع، عندها ٣٠ دقيقة لتعيين كلمة مرور جديدة 🌸"); loadAdminBox();
    } catch (err) { toast(err.message, true); }
  });
  box.querySelectorAll("[data-pwreset-reject]").forEach(b => b.onclick = async () => {
    if (!confirm("رفض طلب استرجاع كلمة المرور هذا؟")) return;
    try {
      await api("/api/admin/password-resets/decision", { method: "POST",
        body: { email: b.dataset.pwresetReject, decision: "rejected" } });
      toast("رُفض طلب الاسترجاع"); loadAdminBox();
    } catch (err) { toast(err.message, true); }
  });
  box.querySelectorAll("[data-reply]").forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    try { await api("/api/admin/messages/" + f.dataset.reply, { method: "POST",
      body: { text: new FormData(f).get("text") } });
      toast("أُرسل الرد للبائعة 🌸"); loadAdminBox(); }
    catch (err) { toast(err.message, true); }
  });
  box.querySelectorAll("[data-receipt]").forEach(b => b.onclick = () => {
    const r = data.requests.find(x => x.id === b.dataset.receipt);
    openModal(`<h2>إيصال تحويل ${esc(r.storeName)}</h2><img src="${r.receipt}" alt="إيصال التحويل" style="width:100%;border-radius:16px">`);
  });
  box.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
    if (!confirm("تأكيد وصول التحويل وتفعيل العضوية؟")) return;
    try { const r = await api("/api/admin/subscriptions/" + b.dataset.approve + "/decision",
      { method: "POST", body: { decision: "approved" } });
      toast(r.cleaned ? r.message : "فُعّلت العضوية ✅"); loadAdminBox(); }
    catch (e) { toast(e.message, true); }
  });
  box.querySelectorAll("[data-reject]").forEach(b => b.onclick = async () => {
    const reason = prompt("سبب الرفض كما سيظهر للبائعة:", "لم يُؤكَّد وصول التحويل بعد");
    if (reason === null) return;
    try { const r = await api("/api/admin/subscriptions/" + b.dataset.reject + "/decision",
      { method: "POST", body: { decision: "rejected", reason } });
      toast(r.cleaned ? r.message : "رُفض الطلب"); loadAdminBox(); }
    catch (e) { toast(e.message, true); }
  });
  document.getElementById("admin-settings-form").onsubmit = async e => {
    e.preventDefault();
    try { await api("/api/admin/settings", { method: "PUT",
      body: { transferInstructions: new FormData(e.target).get("transferInstructions") } });
      toast("حُفظت بيانات التحويل 🌸"); }
    catch (err) { toast(err.message, true); }
  };
  const foundingSettingsForm = document.getElementById("founding-settings-form");
  if (foundingSettingsForm) foundingSettingsForm.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api("/api/admin/founding/settings", { method: "PUT", body: {
        cap: fd.get("cap"), weeklyPace: fd.get("weeklyPace"),
        endsAt: fd.get("endsAt") ? new Date(fd.get("endsAt") + "T20:00:00Z").toISOString() : undefined } });
      toast("حُفظت إعدادات المؤسِّسات وتحدّث العدّاد 🌱"); loadAdminBox();
    } catch (err) { toast(err.message, true); }
  };
  box.querySelectorAll("[data-founding-approve]").forEach(b => b.onclick = async () => {
    if (!confirm("قبولها عضوة مؤسِّسة وتفعيل الفضية مجانًا ٣ أشهر؟")) return;
    try {
      await api("/api/admin/founding/" + b.dataset.foundingApprove + "/decision",
        { method: "POST", body: { decision: "approved" } });
      toast("صارت عضوة مؤسِّسة وفعّلت فضيتها 🌱"); loadAdminBox();
    } catch (err) {
      if (/إيقاع قبول/.test(err.message) && confirm(err.message + "\n\nالموافقة استثناءً رغم اكتمال إيقاع الأسبوع؟")) {
        try {
          await api("/api/admin/founding/" + b.dataset.foundingApprove + "/decision",
            { method: "POST", body: { decision: "approved", force: true } });
          toast("قُبلت استثناءً وفعّلت فضيتها 🌱"); loadAdminBox();
        } catch (e2) { toast(e2.message, true); }
      } else toast(err.message, true);
    }
  });
  box.querySelectorAll("[data-founding-wait]").forEach(b => b.onclick = async () => {
    try {
      await api("/api/admin/founding/" + b.dataset.foundingWait + "/decision",
        { method: "POST", body: { decision: "waitlist" } });
      toast("نُقلت لقائمة الانتظار وأُشعرت"); loadAdminBox();
    } catch (err) { toast(err.message, true); }
  });
  box.querySelectorAll("[data-founding-reject]").forEach(b => b.onclick = async () => {
    const reason = prompt("سبب الرفض كما سيظهر للبائعة:", "لم تكتمل شروط الفعالية الحقيقية بعد");
    if (reason === null) return;
    try {
      await api("/api/admin/founding/" + b.dataset.foundingReject + "/decision",
        { method: "POST", body: { decision: "rejected", reason } });
      toast("رُفض الطلب وأُشعرت البائعة"); loadAdminBox();
    } catch (err) { toast(err.message, true); }
  });
  box.querySelectorAll("[data-founding-act]").forEach(b => b.onclick = async () => {
    try {
      await api("/api/admin/founding/" + b.dataset.foundingAct + "/activity",
        { method: "POST", body: { [b.dataset.field]: b.dataset.on !== "1" } });
      loadAdminBox();
    } catch (err) { toast(err.message, true); }
  });
  const identityForm = document.getElementById("identity-form");
  if (identityForm) identityForm.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api("/api/admin/identity", { method: "PUT", body: {
        displayName: fd.get("displayName"), details: fd.get("details"),
        password: fd.get("password") } });
      toast("حُفظ اسم وبيانات المسؤول 🔐"); loadAdminBox();
    } catch (err) { toast(err.message, true); }
  };
  const identityEmailForm = document.getElementById("identity-email-form");
  if (identityEmailForm) identityEmailForm.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const r = await api("/api/admin/identity/email", { method: "POST", body: {
        newEmail: fd.get("newEmail"), password: fd.get("password") } });
      document.getElementById("identity-code-box").innerHTML = `
        <div class="plan-banner" style="margin-top:12px">${esc(r.message)}
        ${r.code ? `<div style="font-size:26px;font-weight:800;letter-spacing:4px;margin:8px 0" dir="ltr">${esc(r.code)}</div>` : ""}</div>
        <form class="form" id="identity-confirm-form" style="margin-top:12px">
          <div class="field"><label>رمز التأكيد *</label><input name="code" inputmode="numeric" required placeholder="٦ أرقام"></div>
          <div class="field"><label>كلمة المرور الحالية *</label><input name="password" type="password" required autocomplete="current-password"></div>
          <button class="btn primary" type="submit">تأكيد تغيير البريد</button>
        </form>`;
      document.getElementById("identity-confirm-form").onsubmit = async ev => {
        ev.preventDefault();
        const cfd = new FormData(ev.target);
        try {
          const done = await api("/api/admin/identity/email/confirm", { method: "POST",
            body: { code: cfd.get("code"), password: cfd.get("password") } });
          toast("تغيّر بريد دخولك إلى " + done.email + " ✅ وصلاحيتك ومتجرك كما هما");
          loadAdminBox();
        } catch (err) { toast(err.message, true); }
      };
    } catch (err) { toast(err.message, true); }
  };
  document.getElementById("promote-form").onsubmit = async e => {
    e.preventDefault();
    try { const r = await api("/api/admin/promote", { method: "POST",
      body: { email: new FormData(e.target).get("email") } });
      toast("صارت من إدارة المتجر: " + r.promoted); }
    catch (err) { toast(err.message, true); }
  };
  document.getElementById("csv-btn").onclick = async () => {
    try {
      const r = await fetch(API + "/api/admin/subscriptions.csv",
        { headers: { Authorization: "Bearer " + token() } });
      if (!r.ok) throw new Error("تعذّر تنزيل السجل");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = "matjari-subscriptions.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { toast(e.message, true); }
  };
  const modList = document.getElementById("mod-list");
  const drawMod = q => {
    const needle = String(q || "").trim().toLowerCase();
    const rows = [];
    for (const st of moderation.stores) {
      for (const p of st.products) {
        const hay = (st.name + " " + st.slug + " " + p.name).toLowerCase();
        if (needle && !hay.includes(needle)) continue;
        rows.push({ st, p });
      }
    }
    modList.innerHTML = rows.length ? rows.slice(0, 100).map(({ st, p }) => `
      <div class="order">
        <div class="head"><span class="no">${esc(p.name)}</span>
          <span class="status ${p.available ? "st-delivered" : "st-cancelled"}">${p.available ? "ظاهر" : "مخفي"}</span>
          <span style="margin-inline-start:auto;color:var(--muted);font-size:14px">${omr(p.price)}</span></div>
        <div style="color:var(--muted)">متجر «${esc(st.name)}» (${esc(st.slug)})${st.wilayat ? " · " + esc(st.wilayat) : ""}${st.violations ? ` · ⚠️ مخالفات سابقة: ${st.violations}` : ""}</div>
        ${p.desc ? `<div style="color:var(--muted)">${esc(p.desc)}</div>` : ""}
        <div class="acts"><a class="btn small ghost" href="#/s/${esc(st.slug)}">معاينة المتجر</a>
          <button class="btn small danger" data-mod-del="${esc(st.slug)}|${esc(p.id)}">🛡️ حذف إعلان مخالف</button></div>
      </div>`).join("")
      : `<div class="empty"><div class="eic">🛡️</div><p>لا إعلانات مطابقة للبحث.</p></div>`;
    modList.querySelectorAll("[data-mod-del]").forEach(b => b.onclick = () => {
      const [slug, pid] = b.dataset.modDel.split("|");
      const st = moderation.stores.find(x => x.slug === slug);
      const p = st && st.products.find(x => x.id === pid);
      if (!st || !p) return;
      openModal(`<h2>حذف إعلان مخالف 🛡️</h2>
        <p>ستحذفين «<b>${esc(p.name)}</b>» من متجر «<b>${esc(st.name)}</b>» نهائيًا، وسيصل البائعة إشعار داخل التطبيق من «إدارة المتجر» بالسبب. طلباتها وفواتيرها السابقة محفوظة.</p>
        <form class="form" id="mod-del-form">
          <div class="field"><label>سبب الحذف *</label>
            <select name="reason" required>${(moderation.reasons || []).map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join("")}</select></div>
          <div class="field"><label>ملاحظة للبائعة (اختيارية)</label>
            <textarea name="note" rows="2" maxlength="500" placeholder="مثال: الصورة أو الوصف يحتاج تعديلًا قبل إعادة النشر بصورة صحيحة"></textarea></div>
          <button class="btn danger" type="submit">تأكيد حذف «${esc(p.name)}» من «${esc(st.name)}»</button>
        </form>`);
      document.getElementById("mod-del-form").onsubmit = async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api("/api/admin/moderation/" + slug + "/products/" + pid + "/delete",
            { method: "POST", body: { reason: fd.get("reason"), note: fd.get("note") } });
          closeModal(); toast("حُذف الإعلان المخالف وأُشعرت البائعة 🛡️"); loadAdminBox();
        } catch (err) { toast(err.message, true); }
      };
    });
  };
  const modSearch = document.getElementById("mod-search");
  if (modSearch) { drawMod(""); modSearch.oninput = () => drawMod(modSearch.value); }
}
function productForm(store, p) {
  let photoData = p ? p.photo : "";
  openModal(`<h2>${p ? "تعديل منتج" : "منتج جديد 🛍️"}</h2>
    <form class="form" id="product-form">
      <div class="field"><label>اسم المنتج *</label><input name="name" required value="${esc(p?.name || "")}" placeholder="مثال: علبة معمول تمر ١٢ حبة"></div>
      <div class="row2">
        <div class="field"><label>السعر بالريال *</label><input name="price" type="number" step="0.001" min="0.001" required value="${p?.price ?? ""}" placeholder="4.500"></div>
        <div class="field"><label>رمز تعبيري (إن بلا صورة)</label><input name="emoji" maxlength="4" value="${esc(p?.emoji || "🧺")}"></div>
      </div>
      <div class="field"><label>وصف قصير</label><textarea name="desc" rows="2" placeholder="المكونات، الحجم، مدة التحضير…">${esc(p?.desc || "")}</textarea></div>
      <div class="field"><label>صورة المنتج</label><input type="file" id="photo-file" accept="image/*">
        <div class="hint">صورة واضحة تبيع أكثر. عند اختيارها يمكنك تفريغ خلفيتها على جهازك وعرض المنتج نظيفًا، أو تركها كما صُوّرت. تُضغط تلقائيًا.</div></div>
      <div id="photo-prev"></div>
      <label class="switch"><input type="checkbox" name="available" ${!p || p.available ? "checked" : ""}> متاح للطلب الآن</label>
      <button class="btn primary" type="submit">${p ? "حفظ التعديل" : "إضافة المنتج"}</button>
    </form>`);
  const drawPhotoPrev = () => {
    const box = document.getElementById("photo-prev");
    if (!box) return;
    box.innerHTML = photoData
      ? `<div class="photo-prev-box"><img${cutoutClass(photoData)} src="${photoData}" alt="صورة المنتج"></div>
         ${isCutoutPhoto(photoData)
           ? `<p class="hint" style="color:var(--ok);font-weight:700">✨ صورة مفرّغة الخلفية، ستظهر نظيفة على بطاقة المنتج</p>`
           : `<button type="button" class="btn small ghost" id="photo-bg-remove" style="margin-top:8px">✨ تفريغ خلفية هذه الصورة</button>`}`
      : "";
    const b = document.getElementById("photo-bg-remove");
    if (b) b.onclick = async () => {
      const blob = await (await fetch(photoData)).blob();
      const choice = await MatjariBg.ask(blob, { kind: "product" });
      if (choice.action === "clean") { photoData = choice.dataUrl; drawPhotoPrev(); toast("فُرّغت خلفية الصورة 🌸"); }
    };
  };
  drawPhotoPrev();
  document.getElementById("photo-file").onchange = async e => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    const choice = await MatjariBg.ask(file, { kind: "product" });
    if (choice.action === "skip") return; /* keep whatever photo was there */
    if (choice.action === "clean") { photoData = choice.dataUrl; drawPhotoPrev(); }
    else compressImage(file, 760, d => { photoData = d; drawPhotoPrev(); });
  };
  document.getElementById("product-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = { name: fd.get("name"), price: fd.get("price"), emoji: fd.get("emoji"),
      desc: fd.get("desc"), available: !!fd.get("available"), photo: photoData || "" };
    try {
      if (p) await api("/api/products/" + p.id, { method: "PUT", body });
      else await api("/api/products", { method: "POST", body });
      closeModal(); toast(p ? "حُفظ التعديل 🌸" : "أُضيف المنتج إلى متجرك 🌸");
      viewDashboard("products");
    } catch (err) { toast(err.message, true); }
  };
}

/* ---------- Push notifications (v1.0.8) ---------- */
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const pushSupported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
function urlB64ToUint8(base64) {
  const pad = "=".repeat((4 - base64.length % 4) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
/* Permission is requested only from the seller's tap on the enable
   button — never on page load. On iPhone, Web Push works only from
   the home-screen installed icon, so guidance says that plainly. */
async function enablePush() {
  if (!pushSupported()) throw new Error("هذا المتصفح لا يدعم إشعارات الشاشة. على آيفون: افتحي متجري من أيقونته على الشاشة الرئيسية بعد إضافتها من سفاري.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("لم يُسمح بالإشعارات. فعّليها من إعدادات هاتفك لتطبيق متجري ثم حاولي مرة أخرى.");
  const reg = await navigator.serviceWorker.ready;
  const cfg = await api("/api/push/config");
  if (!cfg.publicKey) throw new Error("الإشعارات غير مهيأة في الخادم بعد، حاولي لاحقًا.");
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: urlB64ToUint8(cfg.publicKey) });
  await api("/api/push/subscribe", { method: "POST", body: { subscription: sub.toJSON() } });
}
/* Silent re-registration when permission was already granted (device
   rotation, reinstall): no prompt, keeps the server copy current. */
async function syncPushSubscription() {
  try {
    if (!token() || !pushSupported() || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await api("/api/push/subscribe", { method: "POST", body: { subscription: sub.toJSON() } });
  } catch {}
}
function pushCardHTML(me) {
  const p = me.push || { enabled: false, devices: 0, configured: true };
  const who = me.isAdmin
    ? "تصلك على شاشتك فورًا: طلبات زبونات متجرك، ورسائل البائعات، وطلبات الاشتراك الجديدة، وبلاغات المتاجر، وردود إدارة المتجر وقرارات الاشتراك وتنبيه انتهائه."
    : "تصلك على شاشتك فورًا: طلبات زبوناتك الجديدة، وردود إدارة المتجر، وقرارات اشتراكك وتنبيه انتهائه قبل ٣ أيام.";
  let state;
  if (!pushSupported() && isIOS() && !isStandalone())
    state = `<p class="hint" style="color:var(--bad);font-weight:700">📱 على آيفون تصل الإشعارات فقط من أيقونة «متجري» على الشاشة الرئيسية: افتحي الرابط في سفاري ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية»، ثم افتحي متجري من الأيقونة وفعّلي الإشعارات من هنا.</p>`;
  else if (!pushSupported())
    state = `<p class="hint" style="color:var(--bad);font-weight:700">هذا المتصفح لا يدعم إشعارات الشاشة، وستصلك التنبيهات داخل التطبيق عند فتحه.</p>`;
  else if (Notification.permission === "denied")
    state = `<p class="hint" style="color:var(--bad);font-weight:700">الإشعارات محظورة لهذا التطبيق في إعدادات هاتفك. اسمحي بها من إعدادات الإشعارات ثم ارجعي هنا وفعّليها.</p>`;
  else if (p.enabled && p.devices)
    state = `<p class="hint" style="color:var(--ok);font-weight:700">✅ الإشعارات مفعّلة على ${p.devices} ${p.devices === 1 ? "جهاز" : "أجهزة"}.</p>`;
  else
    state = `<p class="hint" style="color:var(--muted)">الإشعارات غير مفعّلة بعد على هذا الجهاز.</p>`;
  return `<div class="card" style="margin-bottom:16px" id="push-card">
    <h3 style="margin:0 0 8px;color:var(--plum)">🔔 إشعارات الشاشة</h3>
    <p class="hint" style="color:var(--muted);margin:0 0 8px">${who}</p>
    ${state}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button type="button" class="btn primary small" id="push-enable">تفعيل الإشعارات على هذا الجهاز</button>
      <button type="button" class="btn small ghost" id="push-test">إرسال إشعار تجريبي</button>
      ${p.enabled ? `<button type="button" class="btn small danger" id="push-disable">إيقاف الإشعارات</button>` : ""}
    </div>
  </div>`;
}
function wirePushCard(me, tab) {
  const en = document.getElementById("push-enable");
  if (en) en.onclick = async () => {
    en.disabled = true; en.textContent = "جارٍ التفعيل…";
    try { await enablePush(); toast("فُعّلت الإشعارات على هذا الجهاز 🔔"); viewDashboard(tab); }
    catch (e) { toast(e.message, true); en.disabled = false; en.textContent = "تفعيل الإشعارات على هذا الجهاز"; }
  };
  const te = document.getElementById("push-test");
  if (te) te.onclick = async () => {
    te.disabled = true;
    try { await api("/api/push/test", { method: "POST", body: {} }); toast("أُرسل الإشعار التجريبي، انظري شاشتك 🔔"); }
    catch (e) { toast(e.message, true); }
    te.disabled = false;
  };
  const di = document.getElementById("push-disable");
  if (di) di.onclick = async () => {
    if (!confirm("إيقاف إشعارات الشاشة على كل أجهزتك؟ ستبقى التنبيهات داخل التطبيق.")) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe().catch(() => {});
      await api("/api/push/unsubscribe", { method: "POST", body: { all: true } });
      toast("أُوقفت إشعارات الشاشة"); viewDashboard(tab);
    } catch (e) { toast(e.message, true); }
  };
}
function noticeCenterHTML(me) {
  const list = (me.notifications || []).filter(n => !n.read);
  if (!list.length) return "";
  return `<div class="card" style="margin-top:10px;border-color:var(--gold)">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="color:var(--plum)">🔔 تنبيهات جديدة (${list.length})</b>
      <button type="button" class="btn small ghost" id="notif-read-all" style="margin-inline-start:auto">تعليم الكل كمقروء</button>
    </div>
    ${list.slice(0, 10).map(n => `<button type="button" data-notif="${esc(n.id)}" data-notif-url="${esc(n.url || "#/dashboard")}"
      style="display:block;width:100%;text-align:start;background:#fff8ec;border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin-top:8px;cursor:pointer;font-family:inherit">
      <b>${esc(n.title)}</b><div style="color:var(--muted);font-size:14px">${esc(n.body)}</div>
      <small style="color:var(--muted)">${msgTime(n.at)}</small></button>`).join("")}
  </div>`;
}
function reportStoreModal(store) {
  openModal(`<h2>الإبلاغ عن متجر «${esc(store.name)}»</h2>
    <p class="hint" style="color:var(--muted)">يصل بلاغك لإدارة المتجر داخل التطبيق فورًا وتراجعه، دون ظهور اسمك للبائعة.</p>
    <form class="form" id="report-form">
      <div class="field"><label>سبب البلاغ</label>
        <select name="reason" required>
          <option value="">اختاري السبب…</option>
          <option>محتوى مخالف</option><option>منتج ممنوع</option>
          <option>إعلان مضلل</option><option>أخرى</option>
        </select></div>
      <div class="field"><label>تفاصيل إضافية (اختياري)</label>
        <textarea name="note" rows="3" maxlength="500" placeholder="ما الذي لاحظتِه؟"></textarea></div>
      <button class="btn primary" type="submit">إرسال البلاغ لإدارة المتجر</button>
    </form>`);
  document.getElementById("report-form").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api("/api/report/" + store.slug, { method: "POST",
        body: { reason: fd.get("reason"), note: fd.get("note") } });
      closeModal(); toast("وصل بلاغك لإدارة المتجر، شكرًا لك 🌸");
    } catch (err) { toast(err.message, true); }
  };
}

/* ---------- Router ---------- */
function route() {
  closeModal();
  const hash = location.hash || "#/";
  const parts = hash.replace(/^#\//, "").split("?")[0].split("/");
  window.scrollTo(0, 0);
  if (parts[0] === "" ) viewHome();
  else if (parts[0] === "s" && parts[1]) viewStore(parts[1]);
  else if (parts[0] === "login") viewLogin();
  else if (parts[0] === "forgot") viewForgot();
  else if (parts[0] === "register") viewRegister();
  else if (parts[0] === "dashboard") viewDashboard(parts[1] || "");
  else viewHome();
}
window.addEventListener("hashchange", route);
renderTopbar();
route();
verifySession();
setTimeout(() => document.getElementById("splash").classList.add("hide"), 1100);
document.getElementById("splash").addEventListener("click", e => e.currentTarget.classList.add("hide"));
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", e => {
    if (e.data && e.data.type === "matjari-open" && e.data.url) {
      const hash = new URL(e.data.url).hash;
      if (hash) { if (location.hash === hash) route(); else location.hash = hash; }
    }
  });
}
