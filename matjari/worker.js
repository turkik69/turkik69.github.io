// متجري Matjari API — Cloudflare Worker + KV. Own clean implementation.
const VERSION = "matjari-v1.1.4";
/* CORS: only the app's own origins may call the API from a browser.
   Bearer tokens (not cookies) are used, so CSRF does not apply, but an
   open "*" let any website drive login/order attempts from visitors'
   browsers. */
const ALLOWED_ORIGINS = ["https://byyassmin.com", "https://www.byyassmin.com", "https://turkik69.github.io"];
let reqOrigin = "";
function corsHeaders() {
  const h = { "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization", "Vary": "Origin" };
  if (ALLOWED_ORIGINS.includes(reqOrigin)) h["Access-Control-Allow-Origin"] = reqOrigin;
  return h;
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", ...corsHeaders() } });
}
function err(msg, status = 400) { return json({ ok: false, error: msg }, status); }
const enc = new TextEncoder();
async function sha256hex(s) {
  const b = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const PBKDF2_ITERATIONS = 100000; /* Cloudflare Workers cap */
async function hashPassword(password, salt, iterations = PBKDF2_ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function uid(p) { return p + Date.now().toString(36) + [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(16).padStart(2, "0")).join(""); }
/* Session tokens and password salts must be cryptographically random,
   never Math.random (predictable PRNG). */
function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function passwordOk(seller, password) {
  const hash = await hashPassword(String(password || ""), seller.salt, seller.iterations || 60000);
  return timingSafeEqual(hash, seller.passHash);
}
/* KV-backed rate limit counter. KV is eventually consistent, so this is
   a strong brake on abuse, not an exact lock. Returns true if allowed. */
async function rateLimit(env, key, max, ttlSeconds) {
  const k = "rl:" + await sha256hex(key);
  const count = Number(await env.MATJARI.get(k)) || 0;
  if (count >= max) return false;
  await env.MATJARI.put(k, String(count + 1), { expirationTtl: ttlSeconds });
  return true;
}
function clean(s, max = 200) { return String(s ?? "").trim().slice(0, max); }
function money(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
function validSlug(s) { return /^[a-z0-9][a-z0-9-]{2,29}$/.test(s) && !["demo","api","admin","login","register","matjari"].includes(s); }
function validImage(s) { return !s || (typeof s === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(s) && s.length < 260000); }
const STORE_CATEGORIES = ["sweets","perfume","fashion","coffee","natural","gifts","kids","beauty","other"];
function validCategory(s) { return STORE_CATEGORIES.includes(s) ? s : ""; }
function validCover(s) {
  if (!s) return true;
  if (typeof s !== "string") return false;
  if (/^covers\/(sweets|perfume|fashion|coffee|natural|gifts|kids|beauty)-[ab]\.webp$/.test(s)) return true;
  return validImage(s);
}
function defaultCover(category) {
  return STORE_CATEGORIES.includes(category) && category !== "other" ? "covers/" + category + "-a.webp" : "";
}

/* ---- subscriptions (v1.0.6): manual transfer + admin activation ----
   Free: 5 active products. Silver 5 OMR/30d: 25 + 2 featured.
   Gold 10 OMR/30d: unlimited + 5 featured. One-time 1 OMR Silver trial week.
   Verification stays earned by activity; paid badges are separate.
   Grandfathering: stores existing before subscriptions keep every product
   they already had visible (grandfatherCap = active count at first
   subscription-aware load); caps only block adding beyond the cap. */
const PLANS = {
  free:   { tier: "free",   label: "المجانية",        price: 0,  days: 0,  cap: 5,    featured: 0 },
  trial:  { tier: "silver", label: "أسبوع تجريبي فضي", price: 1,  days: 7,  cap: 25,   featured: 2 },
  silver: { tier: "silver", label: "العضوية الفضية",  price: 5,  days: 30, cap: 25,   featured: 2 },
  gold:   { tier: "gold",   label: "العضوية الذهبية", price: 10, days: 30, cap: null, featured: 5 },
};
const GRACE_DAYS = 3;
const DAY = 864e5;
function planState(store, now = Date.now()) {
  const plan = store.plan || { tier: "free" };
  const paid = plan.tier === "silver" || plan.tier === "gold";
  const expiresAt = plan.expiresAt ? new Date(plan.expiresAt).getTime() : 0;
  let state = "free", tier = "free";
  if (paid && expiresAt > now) { state = "active"; tier = plan.tier; }
  else if (paid && expiresAt && expiresAt + GRACE_DAYS * DAY > now) { state = "grace"; tier = plan.tier; }
  else if (paid && expiresAt) state = "expired";
  const def = PLANS[tier];
  const grandfatherCap = Number(plan.grandfatherCap) || 0;
  const cap = def.cap === null ? null : Math.max(def.cap, grandfatherCap);
  return {
    tier, state, label: def.label, cap, featuredAllowance: def.featured,
    since: plan.since || null, expiresAt: plan.expiresAt || null,
    graceEndsAt: paid && expiresAt ? new Date(expiresAt + GRACE_DAYS * DAY).toISOString() : null,
    daysLeft: paid && expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / DAY)) : 0,
    trial: !!plan.trial, trialUsed: !!plan.trialUsed, grandfatherCap,
    founding: !!(store.founding && store.founding.status === "approved"),
  };
}
function activeProducts(store) { return (store.products || []).filter(p => p.available); }
/* Returns true when the store record changed and must be saved. */
function ensurePlan(store) {
  if (store.demo) return false;
  store.plan = store.plan || { tier: "free", since: store.createdAt || new Date().toISOString() };
  if (store.plan.grandfatheredAt === undefined) {
    store.plan.grandfatherCap = activeProducts(store).length;
    store.plan.grandfatheredAt = new Date().toISOString();
    return true;
  }
  return false;
}
function membershipBadge(ps) {
  if (ps.tier === "gold") return { tier: "gold", icon: "👑", label: "عضوية ذهبية" };
  if (ps.tier === "silver") return { tier: "silver", icon: "🥈", label: "عضوية فضية" };
  return null;
}
/* ---- founding members (v1.1.0): first 50 sellers, Silver free 90 days,
   permanent founding badge, 10/week acceptance pace, completion gate
   (photo + description + >=5 products) before a seat counts or Silver
   activates, seat released if still incomplete after 7 days, 50% off the
   first paid Silver month after the founding period. Cap/pace/end date
   are admin settings so the cap can change without a rebuild. ---- */
const FOUNDING_DEFAULTS = { cap: 50, weeklyPace: 10, endsAt: "2027-02-15T20:00:00.000Z" };
async function foundingSettings(env) {
  const st = (await getJSON(env, "settings:founding")) || {};
  return {
    cap: Math.max(1, Math.min(500, parseInt(st.cap) || FOUNDING_DEFAULTS.cap)),
    weeklyPace: Math.max(1, Math.min(100, parseInt(st.weeklyPace) || FOUNDING_DEFAULTS.weeklyPace)),
    endsAt: st.endsAt || FOUNDING_DEFAULTS.endsAt,
  };
}
function foundingChecklist(store, orders) {
  const products = (store.products || []).length;
  const photo = !!(store.profilePhoto || store.logo);
  const description = !!clean(store.tagline, 140);
  const validOrders = (orders || []).filter(o => o.status !== "cancelled").length;
  const f = store.founding || {};
  return {
    photo, description, products, productsGoal: 5,
    complete: photo && description && products >= 5,
    orders: validOrders,
    sharedLink: !!f.sharedLink, feedback: !!f.feedback, testimonial: !!f.testimonial,
  };
}
async function listStores(env) {
  const listed = await env.MATJARI.list({ prefix: "store:" });
  const stores = [];
  for (const k of listed.keys.slice(0, 500)) {
    const slug = k.name.slice(6);
    if (slug === "demo") continue;
    const st = await getJSON(env, k.name);
    if (st) stores.push(st);
  }
  return stores;
}
async function foundingStats(env) {
  const settings = await foundingSettings(env);
  const stores = await listStores(env);
  const claims = stores.filter(st => st.founding && st.founding.status)
    .map(st => ({ store: st, f: st.founding }));
  const approved = claims.filter(c => c.f.status === "approved");
  const pending = claims.filter(c => c.f.status === "pending");
  const waitlist = claims.filter(c => c.f.status === "waitlist");
  const weekAgo = Date.now() - 7 * DAY;
  const approvedThisWeek = approved.filter(c => Date.parse(c.f.approvedAt || 0) >= weekAgo).length;
  const seatsTaken = approved.length;
  return {
    settings, stores, claims, approved, pending, waitlist,
    cap: settings.cap, weeklyPace: settings.weeklyPace, endsAt: settings.endsAt,
    seatsTaken, seatsLeft: Math.max(0, settings.cap - seatsTaken),
    approvedThisWeek, paceLeft: Math.max(0, settings.weeklyPace - approvedThisWeek),
    open: Date.now() < Date.parse(settings.endsAt) && seatsTaken < settings.cap,
    active: approved.filter(c => planState(c.store).state === "active").length,
    converted: approved.filter(c => c.f.converted).length,
  };
}
function foundingPublic(stats) {
  return { cap: stats.cap, seatsTaken: stats.seatsTaken, seatsLeft: stats.seatsLeft,
    pending: stats.pending.length, waitlist: stats.waitlist.length,
    weeklyPace: stats.weeklyPace, endsAt: stats.endsAt, open: stats.open,
    silverDays: 90, discountPercent: 50 };
}
/* Release provisional seats whose store is still incomplete 7 days after
   claiming, so inactive claims never block real sellers. */
async function sweepFounding(env) {
  let released = 0;
  try {
    const stores = await listStores(env);
    for (const st of stores) {
      const f = st.founding;
      if (!f || !["pending", "waitlist"].includes(f.status)) continue;
      if (Date.now() - (Date.parse(f.claimedAt) || 0) < 7 * DAY) continue;
      if (foundingChecklist(st).complete) continue;
      f.status = "released"; f.releasedAt = new Date().toISOString();
      await saveStore(env, st); released++;
      if (st.owner) await notifyAccount(env, st.owner, { kind: "founding-released",
        title: "🌱 حُرّر مقعدك المؤسِّس المؤقت",
        body: "مرّت ٧ أيام ومتجرك لم يكتمل بعد (صورة ووصف و٥ منتجات)، فحُرّر المقعد لبائعة أخرى. أكملي متجرك وقدّمي من جديد ما دامت المقاعد متاحة.",
        url: "#/dashboard/plans", eventKey: "founding-released:" + st.slug + ":" + f.claimedAt });
    }
  } catch (e) { console.error("founding sweep failed"); }
  return released;
}
function grantPlanDays(store, tier, days) {
  ensurePlan(store);
  const cur = store.plan || {};
  const now = Date.now();
  const curExpiry = cur.expiresAt ? Date.parse(cur.expiresAt) : 0;
  const keepGold = cur.tier === "gold" && curExpiry > now && tier === "silver";
  const base = curExpiry > now ? curExpiry : now;
  store.plan = { ...cur, tier: keepGold ? "gold" : tier,
    since: curExpiry > now ? (cur.since || new Date(now).toISOString()) : new Date(now).toISOString(),
    expiresAt: new Date(base + days * DAY).toISOString() };
  return store.plan;
}
function foundingDiscountEligible(store) {
  const f = store.founding || {};
  if (f.status !== "approved" || f.discountUsed) return false;
  const ps = planState(store);
  return ps.state === "expired" || ps.state === "grace" ||
    (ps.state === "active" && ps.daysLeft <= 14);
}
/* Referral (v1.1.0): seller invites seller; when the invitee completes
   her store (photo + description + >=5 products) both get a free Silver
   month. One reward per invitee, no self-referral. */
async function maybeReferralReward(env, seller, store) {
  try {
    if (!seller || !store || store.demo) return false;
    const ref = store.referral || {};
    if (!ref.by || ref.rewarded || ref.by === store.slug) return false;
    if (!foundingChecklist(store).complete) return false;
    const referrerStore = await loadStore(env, ref.by);
    if (!referrerStore || referrerStore.demo || !referrerStore.owner) return false;
    grantPlanDays(store, "silver", 30);
    store.referral = { ...ref, rewarded: true, rewardedAt: new Date().toISOString() };
    await saveStore(env, store);
    grantPlanDays(referrerStore, "silver", 30);
    referrerStore.referralStats = referrerStore.referralStats || { rewarded: 0 };
    referrerStore.referralStats.rewarded = (referrerStore.referralStats.rewarded || 0) + 1;
    await saveStore(env, referrerStore);
    await notifyAccount(env, store.owner, { kind: "referral-reward",
      title: "🎁 شهر فضي مجاني من الإحالة",
      body: "أكملتِ متجرك، ففُعّلت لك العضوية الفضية شهرًا مجانًا، وحصلت من دعتك على شهر أيضًا.",
      url: "#/dashboard/plans", eventKey: "referral:" + store.slug });
    await notifyAccount(env, referrerStore.owner, { kind: "referral-reward",
      title: "🎁 شهر فضي مجاني من إحالتك",
      body: "البائعة التي دعوتِها أكملت متجرها، فأُضيف لاشتراكك شهر فضي مجاني.",
      url: "#/dashboard/plans", eventKey: "referral-by:" + store.slug });
    await auditLog(env, { action: "referral-reward", slug: store.slug,
      storeName: store.name, package: "silver", amount: 0 });
    return true;
  } catch (e) { console.error("referral reward failed"); return false; }
}

/* Products as customers see them: featured first (within allowance),
   available products up to the cap, unavailable ones still listed.
   Excess available products are hidden, never deleted. */
function visibleProducts(store, ps) {
  const all = store.products || [];
  const featuredIds = new Set(all.filter(p => p.featured).slice(0, ps.featuredAllowance).map(p => p.id));
  const sorted = [...all].sort((a, b) =>
    (featuredIds.has(b.id) ? 1 : 0) - (featuredIds.has(a.id) ? 1 : 0));
  let shownActive = 0;
  const out = [];
  for (const p of sorted) {
    if (p.available) {
      if (ps.cap !== null && shownActive >= ps.cap) continue;
      shownActive++;
    }
    out.push({ ...p, featured: featuredIds.has(p.id) });
  }
  return out;
}
async function listSubRequests(env) {
  /* Index key first (KV list is eventually consistent and can lag a
     just-submitted request); merge with list for older records. */
  const ids = new Set((await getJSON(env, "subreq-index")) || []);
  const listed = await env.MATJARI.list({ prefix: "subreq:" });
  for (const k of listed.keys) ids.add(k.name.slice(7));
  const reqs = [];
  for (const id of ids) {
    const r = await getJSON(env, "subreq:" + id);
    if (r) reqs.push(r);
  }
  return reqs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
async function auditLog(env, entry) {
  const log = (await getJSON(env, "subaudit")) || [];
  log.unshift({ ...entry, at: new Date().toISOString() });
  await putJSON(env, "subaudit", log.slice(0, 500));
}

/* Orphan sweep (v1.0.9): account deletion cascades, but KV eventual
   consistency (or a manual KV cleanup) can leave subscription requests,
   admin message threads and store reports whose store/account is gone.
   Those must never sit in the admin queue undecidable. A record is an
   orphan only when BOTH its store and its seller account are missing
   and it is older than the consistency window, so a just-registered
   seller is never swept by a lagging read. */
const ORPHAN_MIN_AGE_MS = 10 * 60 * 1000;
async function storeExists(env, slug) {
  if (!slug || slug === "demo") return true;
  return !!(await getJSON(env, "store:" + slug));
}
async function removeSubRequest(env, id) {
  await env.MATJARI.delete("subreq:" + id);
  const idx = (await getJSON(env, "subreq-index")) || [];
  if (idx.includes(id)) await putJSON(env, "subreq-index", idx.filter(x => x !== id));
}
async function sweepOrphans(env) {
  const removed = { requests: 0, threads: 0, reports: 0 };
  try {
    const now = Date.now();
    for (const r of await listSubRequests(env)) {
      const age = now - (Date.parse(r.createdAt) || 0);
      if (age < ORPHAN_MIN_AGE_MS) continue;
      if (await storeExists(env, r.slug)) continue;
      if (r.email && await getJSON(env, "seller:" + r.email)) continue;
      await removeSubRequest(env, r.id);
      removed.requests++;
    }
    const listed = await env.MATJARI.list({ prefix: "msgs:" });
    for (const k of listed.keys) {
      const slug = k.name.slice(5);
      if (await storeExists(env, slug)) continue;
      const t = await getJSON(env, k.name);
      const lastAt = t?.list?.length ? Date.parse(t.list[t.list.length - 1].at) || 0 : 0;
      if (now - lastAt < ORPHAN_MIN_AGE_MS) continue;
      await env.MATJARI.delete(k.name);
      removed.threads++;
    }
    const reports = (await getJSON(env, "reports")) || [];
    if (reports.length) {
      const keep = [];
      for (const r of reports) {
        if (await storeExists(env, r.slug)) keep.push(r);
        else removed.reports++;
      }
      if (keep.length !== reports.length) await putJSON(env, "reports", keep);
    }
    for (const email of await pwResetIndex(env)) {
      const rec = await getJSON(env, "pwreset:" + email);
      if (!rec || Date.parse(rec.expiresAt) < now || !(await getJSON(env, "seller:" + email)))
        await pwResetRemove(env, email);
    }
    /* Anonymize audit entries pointing at stores that no longer exist. */
    for (const key of ["subaudit", "modaudit"]) {
      const log = (await getJSON(env, key)) || [];
      let changed = false;
      for (const e of log) {
        if (e.slug && e.slug !== "(محذوف)" && !(await storeExists(env, e.slug))) {
          e.slug = "(محذوف)"; e.storeName = "(حُذف الحساب)"; changed = true;
        }
      }
      if (changed) await putJSON(env, key, log);
    }
  } catch (e) { console.error("orphan sweep failed"); }
  return removed;
}

const DEMO_STORE = {
  slug: "demo", name: "متجر تجريبي — حلويات البيت", owner: "demo", demo: true,
  whatsapp: "", wilayat: "مسقط", deliveryNote: "توصيل داخل مسقط خلال يومين (تجريبي)",
  deliveryFee: 1.5, deliveryEnabled: true, pickupEnabled: true, pickupNote: "الاستلام من المنزل بالتنسيق على واتساب (تجريبي)", vatEnabled: false, logo: "", profilePhoto: "", category: "sweets", cover: "covers/sweets-a.webp", tagline: "منتجات تجريبية للتجربة فقط — ليست للبيع الحقيقي",
  rating: { sum: 0, count: 0, items: {} }, plan: { tier: "free" },
  createdAt: "2026-12-28T00:00:00.000Z",
};
const DEMO_PRODUCTS = [
  { id: "demo-p1", name: "علبة معمول تمر (تجريبي)", price: 4.5, desc: "١٢ حبة معمول بالتمر العُماني — منتج تجريبي", photo: "", available: true, emoji: "🍪" },
  { id: "demo-p2", name: "حلوى عُمانية بالزعفران (تجريبي)", price: 6, desc: "علبة ٥٠٠ غرام — منتج تجريبي", photo: "", available: true, emoji: "🍯" },
  { id: "demo-p3", name: "قهوة عربية مطحونة (تجريبي)", price: 3.25, desc: "٢٥٠ غرام مع الهيل — منتج تجريبي", photo: "", available: true, emoji: "☕" },
  { id: "demo-p4", name: "تمر خلاص فاخر (تجريبي)", price: 5.75, desc: "كيلو تمر خلاص — منتج تجريبي", photo: "", available: false, emoji: "🌴" },
];

async function getJSON(env, key) { const v = await env.MATJARI.get(key); return v ? JSON.parse(v) : null; }
async function putJSON(env, key, val, ttl) { await env.MATJARI.put(key, JSON.stringify(val), ttl ? { expirationTtl: ttl } : undefined); }

async function authSeller(env, req) {
  const h = req.headers.get("Authorization") || "";
  const token = h.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const sess = await getJSON(env, "session:" + await sha256hex(token));
  if (!sess) return null;
  const seller = await getJSON(env, "seller:" + sess.email);
  return seller ? { ...seller, token } : null;
}
function publicStore(s, ownerView = false) {
  const { owner, rating, verifiedOverride, plan, notices, removedListings, founding, referral, referralStats, ...rest } = s;
  /* Existing stores predate the toggles: both methods on, fee preserved. */
  rest.deliveryEnabled = s.deliveryEnabled !== false;
  rest.pickupEnabled = s.pickupEnabled !== false;
  rest.pickupNote = s.pickupNote || "";
  /* Pickup map link privacy: the link itself is exposed on the public
     storefront only when the seller opted in (pickupMapPublic). Otherwise
     buyers choosing pickup fetch it at checkout via /api/pickup-map, and
     the owner always sees her own link in her dashboard. */
  rest.pickupMapPublic = !!s.pickupMapPublic;
  rest.pickupMapAvailable = !!(s.pickupMapUrl && rest.pickupEnabled);
  if (!ownerView && !rest.pickupMapPublic) delete rest.pickupMapUrl;
  else rest.pickupMapUrl = s.pickupMapUrl || "";
  return rest;
}

/* Pickup location link (v1.0.12): seller pastes a Google Maps link, or plain
   coordinates / address text which becomes a Google Maps search link.
   Only https Google Maps hosts are stored — never javascript:/data:/other
   sites. Returns {url} ("" when cleared) or {error} with an Arabic message. */
const MAPS_LINK_ERROR = "رابط موقع الاستلام غير صحيح: الصقي رابطًا من خرائط جوجل (زر المشاركة في الخرائط)، أو اكتبي الإحداثيات أو اسم المكان";
function normalizePickupMapUrl(input) {
  const raw = String(input ?? "").trim().slice(0, 600);
  if (!raw) return { url: "" };
  if (/^(javascript|data|vbscript|file):/i.test(raw)) return { error: MAPS_LINK_ERROR };
  const coord = raw.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,،]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (coord) {
    const lat = parseFloat(coord[1]), lng = parseFloat(coord[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
      return { url: "https://www.google.com/maps/search/?api=1&query=" + lat + "," + lng };
    return { error: MAPS_LINK_ERROR };
  }
  const looksLikeUrl = /^https?:\/\//i.test(raw) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw);
  if (!looksLikeUrl) {
    /* Plain place name / address text -> Google Maps search link. */
    if (raw.length < 3) return { error: MAPS_LINK_ERROR };
    return { url: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(raw) };
  }
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw); }
  catch { return { error: MAPS_LINK_ERROR }; }
  const host = u.hostname.toLowerCase();
  const isMapsHost =
    host === "maps.app.goo.gl" || host === "goo.gl" ||
    host === "maps.google.com" ||
    (/^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host) && u.pathname.startsWith("/maps"));
  if (!isMapsHost) return { error: MAPS_LINK_ERROR };
  u.protocol = "https:";
  return { url: u.toString() };
}
function fulfilOptions(store) {
  return { delivery: store.deliveryEnabled !== false,
           pickup: store.pickupEnabled !== false };
}
/* Deleting a product also removes its ratings from the store aggregate so
   no orphan rating inflates the store average. Order/invoice history keeps
   its own name/price snapshot and is untouched. */
function removeProductRatings(store, productId) {
  const r = store.rating;
  if (!r || !r.items || !r.items[productId]) return;
  r.sum = Math.max(0, (r.sum || 0) - (r.items[productId].sum || 0));
  r.count = Math.max(0, (r.count || 0) - (r.items[productId].count || 0));
  delete r.items[productId];
}
const listingKey = (name, price) =>
  String(name || "").trim().toLowerCase().replace(/\s+/g, " ") + "|" + money(price).toFixed(3);
const MOD_REASONS = ["محتوى مخالف", "منتج ممنوع", "إعلان مضلل", "أخرى"];
async function loadStore(env, slug) {
  if (slug === "demo") {
    const saved = await getJSON(env, "store:demo");
    return saved || { ...DEMO_STORE, products: DEMO_PRODUCTS };
  }
  return getJSON(env, "store:" + slug);
}
async function saveStore(env, store) { await putJSON(env, "store:" + store.slug, store); }

/* ---- trust: item ratings, badges, activity-based verification ----
   Verification is earned by real store activity (transparent criteria shown
   in-app), never by documents in this version. Manual override for the
   platform owner: set "verifiedOverride": true on the store:<slug> KV record.
   Future membership tiers attach to store.plan {tier, since, expiresAt};
   subscriptions are deliberately not built yet. */
const VERIFY_GOAL = { orders: 10, ratings: 5, avg: 4.0 };
const digitsOf = s => String(s || "").replace(/\D/g, "");
const phoneKey = s => digitsOf(s).slice(-8);
function ratingSummary(store) {
  const r = store.rating || { sum: 0, count: 0, items: {} };
  const avg1 = (sum, count) => count ? Math.round((sum / count) * 10) / 10 : 0;
  return {
    avg: avg1(r.sum || 0, r.count || 0), count: r.count || 0,
    items: Object.fromEntries(Object.entries(r.items || {})
      .map(([k, v]) => [k, { avg: avg1(v.sum || 0, v.count || 0), count: v.count || 0 }])),
  };
}
function profileComplete(store) {
  return !!(store.profilePhoto && (store.cover || store.logo) && store.tagline &&
    store.wilayat && (store.products || []).length >= 3);
}
function computeTrust(store, orders) {
  const valid = (orders || []).filter(o => o.status !== "cancelled");
  const rs = ratingSummary(store);
  const since30 = Date.now() - 30 * 864e5;
  const recent = valid.filter(o => new Date(o.at).getTime() >= since30).length;
  const complete = profileComplete(store);
  const profileParts = [store.profilePhoto, store.cover || store.logo, store.tagline, store.wilayat]
    .filter(Boolean).length + Math.min(3, (store.products || []).length);
  const badges = [
    { id: "profile", icon: "📋", label: "ملف مكتمل", desc: "صورة شخصية وغلاف أو شعار ووصف وولاية و٣ منتجات على الأقل", earned: complete, cur: profileParts, goal: 7 },
    { id: "first-order", icon: "🎉", label: "أول طلب", desc: "استقبال أول طلب حقيقي", earned: valid.length >= 1, cur: Math.min(valid.length, 1), goal: 1 },
    { id: "ten-orders", icon: "📦", label: "١٠ طلبات", desc: "١٠ طلبات غير ملغية", earned: valid.length >= 10, cur: Math.min(valid.length, 10), goal: 10 },
    { id: "fifty-orders", icon: "🚀", label: "٥٠ طلبًا", desc: "٥٠ طلبًا غير ملغي", earned: valid.length >= 50, cur: Math.min(valid.length, 50), goal: 50 },
    { id: "active", icon: "🔥", label: "بائعة نشطة", desc: "٥ طلبات خلال آخر ٣٠ يومًا", earned: recent >= 5, cur: Math.min(recent, 5), goal: 5 },
    { id: "top-rated", icon: "⭐", label: "تقييم عالٍ", desc: "متوسط ٤٫٥ نجوم على الأقل من ٥ تقييمات", earned: rs.count >= 5 && rs.avg >= 4.5, cur: Math.min(rs.count, 5), goal: 5 },
  ];
  const checks = [
    { id: "profile", label: "ملف مكتمل: صورة شخصية وغلاف أو شعار ووصف وولاية و٣ منتجات", met: complete, cur: complete ? 1 : 0, goal: 1 },
    { id: "orders", label: VERIFY_GOAL.orders + " طلبات غير ملغية", met: valid.length >= VERIFY_GOAL.orders, cur: Math.min(valid.length, VERIFY_GOAL.orders), goal: VERIFY_GOAL.orders },
    { id: "ratings", label: VERIFY_GOAL.ratings + " تقييمات بمتوسط " + VERIFY_GOAL.avg + " نجوم على الأقل", met: rs.count >= VERIFY_GOAL.ratings && rs.avg >= VERIFY_GOAL.avg, cur: Math.min(rs.count, VERIFY_GOAL.ratings), goal: VERIFY_GOAL.ratings },
  ];
  const verified = !!store.verifiedOverride || checks.every(c => c.met);
  return { badges, verified, verification: { goal: VERIFY_GOAL, checks }, rating: rs, ordersValid: valid.length };
}

/* ---- push notifications (v1.0.8): Web Push (RFC 8291 aes128gcm + VAPID)
   for sellers and platform admin. Secrets are Worker bindings only:
   VAPID_PRIVATE_JWK (secret_text), VAPID_PUBLIC_KEY (plain_text).
   Every event also lands in an in-app notice center (notices:<email>) so
   nothing is lost when push is off/unsupported. Admin identity in any
   member-facing text is always «إدارة المتجر», never her name/account. */
const b64u = b => { let t = ""; const u = new Uint8Array(b);
  for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192));
  return btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const b64uDec = s => { s = String(s).replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "="; const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const concatBytes = (...arrs) => { const n = arrs.reduce((a, x) => a + x.length, 0);
  const out = new Uint8Array(n); let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
async function hkdfExpand(prk, info, len) {
  const out = []; let prev = new Uint8Array(0), done = 0;
  for (let i = 1; done < len; i++) {
    const k = await crypto.subtle.importKey("raw", prk, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    prev = new Uint8Array(await crypto.subtle.sign("HMAC", k, concatBytes(prev, info, new Uint8Array([i]))));
    out.push(prev); done += prev.length;
  }
  return concatBytes(...out).slice(0, len);
}
async function hkdfExtract(salt, ikm) {
  const k = await crypto.subtle.importKey("raw", salt, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, ikm));
}
async function encryptPushPayload(sub, payloadObj) {
  const uaPublic = b64uDec(sub.keys.p256dh);
  const authSecret = b64uDec(sub.keys.auth);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const prkKey = await hkdfExtract(authSecret, ecdh);
  const ikm = await hkdfExpand(prkKey, concatBytes(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpand(prk, enc.encode("Content-Encoding: nonce\0"), 12);
  const plain = concatBytes(enc.encode(JSON.stringify(payloadObj)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plain));
  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}
/* Only real browser push services may be stored/fetched — an arbitrary
   https endpoint would let a seller make the Worker POST to any URL. */
function validPushEndpoint(endpoint) {
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  return h === "fcm.googleapis.com" || h.endsWith(".push.apple.com") ||
    h === "updates.push.services.mozilla.com" || h.endsWith(".notify.windows.com");
}
async function vapidAuth(env, endpoint) {
  const aud = new URL(endpoint).origin;
  const header = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(enc.encode(JSON.stringify({ aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:support@byyassmin.com" })));
  const unsigned = header + "." + claims;
  const key = await crypto.subtle.importKey("jwk", JSON.parse(env.VAPID_PRIVATE_JWK),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned));
  return "vapid t=" + unsigned + "." + b64u(sig) + ", k=" + env.VAPID_PUBLIC_KEY;
}
async function sendPush(env, sub, payloadObj) {
  const body = await encryptPushPayload(sub, payloadObj);
  if (!validPushEndpoint(sub.endpoint)) return 410;
  const r = await fetch(sub.endpoint, { method: "POST", headers: {
    "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
    "TTL": "86400", "Urgency": "high",
    "Authorization": await vapidAuth(env, sub.endpoint) }, body });
  return r.status;
}
/* One event -> one in-app notice + one push per device, deduped by
   eventKey so retries never double-notify. Dead endpoints (404/410)
   are pruned. Never throws: notification failure must not break the
   order/message that triggered it. */
async function notifyAccount(env, email, ev) {
  try {
    if (!email || !ev || !ev.eventKey) return { sent: 0, deduped: false };
    const claimKey = "pushevent:" + email + ":" + ev.eventKey;
    if (await env.MATJARI.get(claimKey)) return { sent: 0, deduped: true };
    await env.MATJARI.put(claimKey, "1", { expirationTtl: 60 * 60 * 24 * 30 });
    const notice = { id: uid("ntf_"), kind: ev.kind || "info", title: ev.title,
      body: ev.body || "", url: ev.url || "#/dashboard", at: new Date().toISOString(), read: false };
    const list = (await getJSON(env, "notices:" + email)) || [];
    list.unshift(notice);
    await putJSON(env, "notices:" + email, list.slice(0, 50));
    const rec = (await getJSON(env, "pushsubs:" + email)) || { enabled: false, subs: [] };
    if (!rec.enabled || !rec.subs.length || !env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY)
      return { sent: 0, deduped: false, notice };
    let sent = 0; const keep = [];
    for (const sub of rec.subs) {
      try {
        const st = await sendPush(env, sub,
          { title: ev.title, body: ev.body || "", url: "./" + (ev.url || "#/dashboard"),
            tag: "matjari-" + ev.eventKey });
        if (st >= 200 && st < 300) { sent++; keep.push(sub); }
        else if (st === 404 || st === 410) { /* dead endpoint: prune */ }
        else keep.push(sub);
      } catch { keep.push(sub); }
    }
    if (keep.length !== rec.subs.length) {
      rec.subs = keep;
      await putJSON(env, "pushsubs:" + email, rec);
    }
    return { sent, deduped: false, notice };
  } catch (e) { console.error("notify failed", ev && ev.kind); return { sent: 0, deduped: false }; }
}
async function adminEmails(env) {
  const idx = new Set((await getJSON(env, "admin-emails")) || []);
  /* Merge a seller scan while the platform is small so an admin granted
     outside the app (the first admin) is never missed because the index
     was seeded with someone else; beyond that the index is authoritative
     (promote/delete maintain it). */
  const listed = await env.MATJARI.list({ prefix: "seller:" });
  if (listed.keys.length <= 200) {
    for (const k of listed.keys) {
      const s = await getJSON(env, k.name);
      if (s && s.role === "admin") idx.add(s.email);
    }
    await putJSON(env, "admin-emails", [...idx]);
  }
  return [...idx];
}
async function notifyAdmins(env, ev, exceptEmail) {
  const emails = await adminEmails(env);
  let sent = 0;
  for (const email of emails) {
    if (exceptEmail && email === exceptEmail) continue;
    sent += (await notifyAccount(env, email, ev)).sent;
  }
  return sent;
}
/* Subscription expiry lifecycle notices: reminder 3 days before, grace
   start, downgrade after grace. Each fires once per expiry date; the
   daily cron runs this for every store, and /api/me runs it for the
   signed-in seller so the in-app notice appears even without cron. */
async function checkPlanNotices(env, store) {
  try {
    if (!store || store.demo || !store.owner) return;
    const ps = planState(store);
    if (!ps.expiresAt) return;
    store.plan = store.plan || {};
    const flags = store.plan.notified = store.plan.notified || {};
    let changed = false;
    const fire = async (kind, title, body) => {
      await notifyAccount(env, store.owner, { kind, title, body,
        url: "#/dashboard/plans", eventKey: "plan:" + store.slug + ":" + kind + ":" + ps.expiresAt });
    };
    if (ps.state === "active" && ps.daysLeft <= 3 && flags.expiryFor !== ps.expiresAt) {
      flags.expiryFor = ps.expiresAt; changed = true;
      await fire("plan-expiry", "🔔 اشتراكك يقترب من الانتهاء",
        "اشتراكك " + ps.label + " ينتهي بعد " + ps.daysLeft + (ps.daysLeft === 1 ? " يوم" : " أيام") + ". جدّدي من تبويب الاشتراك.");
    } else if (ps.state === "grace" && flags.graceFor !== ps.expiresAt) {
      flags.graceFor = ps.expiresAt; changed = true;
      await fire("plan-grace", "⏳ انتهى اشتراكك وأنت في فترة السماح",
        "عندك ٣ أيام سماح، جدّدي اشتراكك " + ps.label + " حتى لا تُخفى منتجاتك الزائدة.");
    } else if (ps.state === "expired" && flags.expiredFor !== ps.expiresAt) {
      flags.expiredFor = ps.expiresAt; changed = true;
      await fire("plan-expired", "رجع متجرك للباقة المجانية",
        "انتهى اشتراكك وتُخفى المنتجات الزائدة عن حد المجانية دون حذفها. جدّدي لتعود كما كانت.");
    }
    if (store.founding && store.founding.status === "approved" &&
        !store.founding.discountUsed && ps.state === "active" && ps.daysLeft <= 14 &&
        flags.foundingDiscountFor !== ps.expiresAt) {
      flags.foundingDiscountFor = ps.expiresAt; changed = true;
      await notifyAccount(env, store.owner, { kind: "founding-discount",
        title: "🌱 خصم المؤسِّسات ٥٠٪ جاهز لك",
        body: "فترتك المؤسِّسة الفضية المجانية تقترب من الانتهاء، وأول شهر فضي مدفوع لك بـ٢٫٥٠٠ ر.ع بدل ٥. جدّدي من تبويب الاشتراك.",
        url: "#/dashboard/plans", eventKey: "founding-discount:" + store.slug + ":" + ps.expiresAt });
    }
    if (changed) await saveStore(env, store);
  } catch (e) { console.error("plan notices failed"); }
}

/* ---- password recovery by email (v1.1.2) ----
   No outbound email service is configured on the domain yet (Cloudflare
   Email Routing only receives/forwards; Email Sending needs a paid
   Workers plan + an onboarded sending subdomain). Until an EMAIL
   binding exists, recovery proves mailbox ownership the same way the
   admin email change does: the seller requests a 6-digit code in the
   app, sends it FROM her account email to support@byyassmin.com, and
   إدارة المتجر approves in the admin queue by typing the code from
   that email (the server stores only its hash and never shows it to
   the admin). Once approved she has 30 minutes to set a new password
   with the code. If an EMAIL binding is added later, the code is
   emailed automatically and no admin approval is needed — same
   endpoints, same UI. */
const PWRESET_PENDING_MS = 24 * 60 * 60 * 1000;
const PWRESET_APPROVED_MS = 30 * 60 * 1000;
function pwResetCode() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(n).padStart(6, "0");
}
async function pwResetIndex(env) { return (await getJSON(env, "pwreset-index")) || []; }
async function pwResetSave(env, rec) {
  await putJSON(env, "pwreset:" + rec.email, rec);
  const idx = await pwResetIndex(env);
  if (!idx.includes(rec.email)) { idx.push(rec.email); await putJSON(env, "pwreset-index", idx.slice(-200)); }
}
async function pwResetRemove(env, email) {
  await env.MATJARI.delete("pwreset:" + email);
  const idx = await pwResetIndex(env);
  if (idx.includes(email)) await putJSON(env, "pwreset-index", idx.filter(e => e !== email));
}
async function sendRecoveryEmail(env, email, code) {
  if (!env.EMAIL || !env.EMAIL.send) return false;
  try {
    await env.EMAIL.send({ to: email, from: "support@byyassmin.com",
      subject: "رمز استرجاع كلمة مرور متجري",
      text: "رمز استرجاع كلمة مرور حسابك في متجري هو: " + code + "\nأدخليه في صفحة «نسيت كلمة المرور» مع كلمة مرور جديدة خلال ٣٠ دقيقة.\nإن لم تطلبي الاسترجاع فتجاهلي هذه الرسالة، كلمة مرورك لم تتغير." });
    return true;
  } catch (e) { console.error("recovery email send failed"); return false; }
}

async function publicStoreFull(env, store, ownerView = false) {
  const orders = (await getJSON(env, "orders:" + store.slug)) || [];
  const trust = computeTrust(store, orders);
  const pub = publicStore(store, ownerView);
  const ps = planState(store);
  pub.products = visibleProducts(store, ps)
    .map(p => ({ ...p, rating: trust.rating.items[p.id] || { avg: 0, count: 0 } }));
  pub.trust = {
    verified: trust.verified,
    rating: { avg: trust.rating.avg, count: trust.rating.count },
    badges: trust.badges.filter(b => b.earned).map(({ id, icon, label }) => ({ id, icon, label })),
    membership: membershipBadge(ps),
    founding: !!(store.founding && store.founding.status === "approved"),
  };
  return pub;
}


const ICONS = {"192": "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", "512": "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"};

async function handle(env, req) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  reqOrigin = req.headers.get("Origin") || "";
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });
  const iconMatch = path.match(/^\/icon-(192|512)\.png$/);
  if (iconMatch) {
    const bytes = Uint8Array.from(atob(ICONS[iconMatch[1]]), c => c.charCodeAt(0));
    return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800", ...corsHeaders() } });
  }
  if (path === "/health") return json({ ok: true, version: VERSION, kv: !!env.MATJARI, push: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK) });
  let body = {};
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const raw = await req.text();
    if (raw.length > 2000000) return err("الطلب كبير جدًا، جرّبي صورة أصغر", 413);
    if (raw.trim()) {
      try { body = JSON.parse(raw); }
      catch {
        console.error("invalid JSON body", req.method, path);
        return err("تعذّرت قراءة الطلب، حدّثي الصفحة وحاولي مرة أخرى");
      }
    }
  }

  // ---- founding members: public seats counter ----
  if (path === "/api/founding" && req.method === "GET") {
    await sweepFounding(env);
    return json({ ok: true, founding: foundingPublic(await foundingStats(env)) });
  }

  // ---- public storefront ----
  let m = path.match(/^\/api\/store\/([a-z0-9-]+)$/);
  if (m && req.method === "GET") {
    const store = await loadStore(env, m[1]);
    if (!store) return err("المتجر غير موجود", 404);
    if (ensurePlan(store)) await saveStore(env, store);
    return json({ ok: true, store: await publicStoreFull(env, store) });
  }
  /* Pickup map link for a buyer who chose home pickup at checkout.
     Not part of the storefront payload unless the seller made it public. */
  m = path.match(/^\/api\/pickup-map\/([a-z0-9-]+)$/);
  if (m && req.method === "GET") {
    const store = await loadStore(env, m[1]);
    if (!store) return err("المتجر غير موجود", 404);
    const url = store.pickupEnabled !== false ? (store.pickupMapUrl || "") : "";
    return json({ ok: true, url });
  }
  // ---- item ratings: tied to a real order + the customer's phone ----
  m = path.match(/^\/api\/rate-lookup\/([a-z0-9-]+)$/);
  if (m && req.method === "POST") {
    const store = await loadStore(env, m[1]);
    if (!store) return err("المتجر غير موجود", 404);
    const orderNo = clean(body.orderNo, 20).toUpperCase();
    const orders = (await getJSON(env, "orders:" + store.slug)) || [];
    const order = orders.find(o => o.no === orderNo && phoneKey(o.phone) === phoneKey(body.phone) && phoneKey(body.phone).length === 8);
    if (!order) return err("لم نجد طلبًا بهذا الرقم ورقم الهاتف، تأكدي منهما", 404);
    const record = (await getJSON(env, "ratings:" + store.slug)) || { list: [], byOrder: {} };
    const rated = record.byOrder[order.id] || [];
    return json({ ok: true, orderNo: order.no,
      items: order.items.map(i => ({ id: i.id, name: i.name, rated: rated.includes(i.id) })) });
  }
  m = path.match(/^\/api\/rate\/([a-z0-9-]+)$/);
  if (m && req.method === "POST") {
    const store = await loadStore(env, m[1]);
    if (!store) return err("المتجر غير موجود", 404);
    const stars = parseInt(body.stars);
    if (!(stars >= 1 && stars <= 5)) return err("اختاري من نجمة إلى خمس نجوم");
    const orders = (await getJSON(env, "orders:" + store.slug)) || [];
    const order = orders.find(o =>
      (o.id === body.orderId || o.no === clean(body.orderNo, 20).toUpperCase()) &&
      phoneKey(o.phone) === phoneKey(body.phone) && phoneKey(body.phone).length === 8);
    if (!order) return err("التقييم مرتبط بطلب حقيقي: لم نجد طلبك بهذا الرقم والهاتف", 404);
    if (order.status === "cancelled") return err("هذا الطلب ملغي، لا يمكن تقييم منتجاته");
    const item = order.items.find(i => i.id === body.productId);
    if (!item) return err("هذا المنتج ليس في طلبك");
    const record = (await getJSON(env, "ratings:" + store.slug)) || { list: [], byOrder: {} };
    const rated = record.byOrder[order.id] || [];
    if (rated.includes(item.id)) return err("قيّمتِ هذا المنتج من قبل، شكرًا لك 🌸", 409);
    const phoneHash = await sha256hex(phoneKey(body.phone));
    const today = new Date().toISOString().slice(0, 10);
    if (record.list.filter(r => r.phoneHash === phoneHash && r.at.slice(0, 10) === today).length >= 20)
      return err("وصلتِ حد التقييمات اليوم، شكرًا لك", 429);
    record.list.unshift({ id: uid("rate_"), orderId: order.id, productId: item.id, stars, phoneHash, at: new Date().toISOString() });
    record.list = record.list.slice(0, 2000);
    record.byOrder[order.id] = [...rated, item.id];
    await putJSON(env, "ratings:" + store.slug, record);
    store.rating = store.rating || { sum: 0, count: 0, items: {} };
    store.rating.sum += stars; store.rating.count += 1;
    const it = store.rating.items[item.id] || { sum: 0, count: 0 };
    it.sum += stars; it.count += 1; store.rating.items[item.id] = it;
    await saveStore(env, store);
    const rs = ratingSummary(store);
    return json({ ok: true, item: rs.items[item.id], storeRating: { avg: rs.avg, count: rs.count } });
  }
  // ---- public order ----
  m = path.match(/^\/api\/order\/([a-z0-9-]+)$/);
  if (m && req.method === "POST") {
    const store = await loadStore(env, m[1]);
    if (!store) return err("المتجر غير موجود", 404);
    const orderIp = req.headers.get("cf-connecting-ip") || "unknown";
    if (!await rateLimit(env, "order:" + store.slug + ":" + orderIp, 15, 60 * 60))
      return err("طلبات كثيرة من هذا الجهاز خلال ساعة، انتظري قليلًا أو تواصلي مع المتجر واتساب", 429);
    const name = clean(body.name, 80), phone = clean(body.phone, 20).replace(/[^\d+]/g, "");
    const fulfil = body.fulfil === "pickup" ? "pickup" : "delivery";
    const note = clean(body.note, 300), address = clean(body.address, 200);
    if (!name) return err("اكتب اسمك");
    if (phone.replace(/\D/g, "").length < 8) return err("اكتب رقم هاتف صحيح");
    const opts = fulfilOptions(store);
    if (fulfil === "delivery" && !opts.delivery)
      return err("التوصيل غير متاح حاليًا في هذا المتجر، اختر الاستلام من المنزل");
    if (fulfil === "pickup" && !opts.pickup)
      return err("الاستلام من المنزل غير متاح في هذا المتجر، اختر التوصيل");
    if (fulfil === "delivery" && !address) return err("اكتب عنوان التوصيل");
    const itemsIn = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    if (!itemsIn.length) return err("السلة فارغة");
    const items = [];
    const orderable = visibleProducts(store, planState(store));
    for (const it of itemsIn) {
      const p = orderable.find(x => x.id === it.id);
      if (!p) return err("أحد المنتجات لم يعد موجودًا، حدّث الصفحة");
      if (!p.available) return err("المنتج «" + p.name + "» غير متاح حاليًا");
      const qty = Math.max(1, Math.min(99, parseInt(it.qty) || 1));
      items.push({ id: p.id, name: p.name, price: money(p.price), qty, line: money(p.price * qty) });
    }
    const subtotal = money(items.reduce((a, i) => a + i.line, 0));
    const delivery = fulfil === "delivery" ? money(store.deliveryFee || 0) : 0;
    const vat = store.vatEnabled ? money((subtotal + delivery) * 0.05) : 0;
    const total = money(subtotal + delivery + vat);
    const orders = (await getJSON(env, "orders:" + store.slug)) || [];
    const order = {
      id: uid("ord_"), no: "M-" + String(orders.length + 1).padStart(4, "0"),
      slug: store.slug, storeName: store.name, at: new Date().toISOString(),
      name, phone, fulfil, address, note, items, subtotal, delivery, vat, total,
      pickupMapUrl: fulfil === "pickup" ? (store.pickupMapUrl || "") : "",
      status: "new", paid: false, demo: !!store.demo,
    };
    orders.unshift(order);
    await putJSON(env, "orders:" + store.slug, orders.slice(0, 500));
    const lines = [
      "طلب جديد من متجر «" + store.name + "» 🛍️",
      "رقم الطلب: " + order.no,
      "الاسم: " + name,
      "الهاتف: " + phone,
      fulfil === "delivery" ? "طريقة الاستلام: التوصيل إلى: " + address : "طريقة الاستلام: الاستلام من المنزل" + (store.pickupNote ? " — " + store.pickupNote : ""),
      ...(fulfil === "pickup" && store.pickupMapUrl ? ["📍 موقع الاستلام على خرائط جوجل: " + store.pickupMapUrl] : []),
      "—",
      ...items.map(i => "• " + i.name + " × " + i.qty + " = " + i.line.toFixed(3) + " ر.ع"),
      "—",
      "المجموع الفرعي: " + subtotal.toFixed(3) + " ر.ع",
    ];
    if (fulfil === "delivery") lines.push("رسوم التوصيل: " + delivery.toFixed(3) + " ر.ع");
    if (vat) lines.push("ضريبة القيمة المضافة ٥٪: " + vat.toFixed(3) + " ر.ع");
    lines.push("الإجمالي: " + total.toFixed(3) + " ر.ع");
    if (note) lines.push("ملاحظة: " + note);
    const waText = lines.join("\n");
    const waNumber = String(store.whatsapp || "").replace(/\D/g, "");
    const waUrl = waNumber ? "https://wa.me/" + waNumber + "?text=" + encodeURIComponent(waText) : "";
    if (!store.demo && store.owner)
      await notifyAccount(env, store.owner, { kind: "new-order",
        title: "🛍️ طلب جديد في متجرك",
        body: "طلب " + order.no + " بقيمة " + total.toFixed(3) + " ر.ع — افتحي طلباتك للتفاصيل",
        url: "#/dashboard/orders", eventKey: "order:" + order.id });
    return json({ ok: true, order, waText, waUrl });
  }

  // ---- public store report -> admin notice + push ----
  m = path.match(/^\/api\/report\/([a-z0-9-]+)$/);
  if (m && req.method === "POST") {
    const store = await loadStore(env, m[1]);
    if (!store || store.demo) return err("المتجر غير موجود", 404);
    const reason = clean(body.reason, 60), note = clean(body.note, 500);
    if (!["محتوى مخالف", "منتج ممنوع", "إعلان مضلل", "أخرى"].includes(reason))
      return err("اختاري سبب البلاغ أولًا");
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    const rlKey = "reportrl:" + await sha256hex(ip + ":" + store.slug + ":" + new Date().toISOString().slice(0, 10));
    const rl = Number(await env.MATJARI.get(rlKey)) || 0;
    if (rl >= 5) return err("وصل بلاغك من قبل، شكرًا لك. إدارة المتجر تراجعه.", 429);
    await env.MATJARI.put(rlKey, String(rl + 1), { expirationTtl: 60 * 60 * 24 });
    const report = { id: uid("rep_"), slug: store.slug, storeName: store.name,
      reason, note, at: new Date().toISOString(), status: "new" };
    const reports = (await getJSON(env, "reports")) || [];
    reports.unshift(report);
    await putJSON(env, "reports", reports.slice(0, 200));
    await notifyAdmins(env, { kind: "store-report",
      title: "🚩 بلاغ جديد عن متجر",
      body: "بلاغ عن متجر «" + store.name + "» لسبب: " + reason,
      url: "#/dashboard/admin", eventKey: "report:" + report.id });
    return json({ ok: true, reported: true });
  }

  // ---- register ----
  if (path === "/api/register" && req.method === "POST") {
    const regIp = req.headers.get("cf-connecting-ip") || "unknown";
    if (!await rateLimit(env, "register:" + regIp, 10, 60 * 60 * 24))
      return err("محاولات إنشاء حسابات كثيرة من هذا الجهاز اليوم، حاولي غدًا أو راسلي الدعم", 429);
    const email = clean(body.email, 120).toLowerCase();
    const password = String(body.password || "");
    const slug = clean(body.slug, 30).toLowerCase();
    const storeName = clean(body.storeName, 80);
    const whatsapp = clean(body.whatsapp, 20).replace(/\D/g, "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("اكتب بريدًا إلكترونيًا صحيحًا");
    if (password.length < 8) return err("كلمة المرور ٨ أحرف على الأقل");
    if (!storeName) return err("اكتب اسم المتجر");
    if (!validSlug(slug)) return err("رابط المتجر: أحرف إنجليزية صغيرة وأرقام وشرطة، ٣–٣٠ حرفًا");
    if (whatsapp.length < 8) return err("اكتب رقم واتساب صحيحًا مع رمز الدولة");
    const deliveryEnabled = body.deliveryEnabled !== false;
    const pickupEnabled = body.pickupEnabled !== false;
    if (!deliveryEnabled && !pickupEnabled)
      return err("فعّلي خدمة واحدة على الأقل: التوصيل أو الاستلام من المنزل");
    const pickupMap = normalizePickupMapUrl(body.pickupMapUrl);
    if (pickupMap.error) return err(pickupMap.error);
    if (await getJSON(env, "seller:" + email)) return err("هذا البريد مسجل من قبل، سجّل دخولك");
    if (await getJSON(env, "store:" + slug)) return err("رابط المتجر مستخدم، جرّب رابطًا آخر");
    const refCode = clean(body.ref, 30).toLowerCase();
    let referredBy = "";
    if (refCode && refCode !== slug) {
      const referrer = await loadStore(env, refCode);
      if (referrer && !referrer.demo) referredBy = refCode;
    }
    const salt = randomHex(16);
    const seller = { email, slug, salt, iterations: PBKDF2_ITERATIONS, passHash: await hashPassword(password, salt),
      displayName: clean(body.displayName, 80), referredBy,
      createdAt: new Date().toISOString() };
    const store = {
      slug, name: storeName, owner: email, whatsapp: whatsapp.startsWith("968") ? whatsapp : "968" + whatsapp.replace(/^0+/, ""),
      wilayat: clean(body.wilayat, 60), deliveryNote: clean(body.deliveryNote, 200),
      deliveryFee: money(body.deliveryFee), deliveryEnabled, pickupEnabled,
      pickupNote: clean(body.pickupNote, 200), pickupMapUrl: pickupMap.url,
      pickupMapPublic: !!body.pickupMapPublic, vatEnabled: !!body.vatEnabled,
      logo: validImage(body.logo) ? (body.logo || "") : "", tagline: clean(body.tagline, 140),
      profilePhoto: validImage(body.profilePhoto) ? (body.profilePhoto || "") : "",
      rating: { sum: 0, count: 0, items: {} },
      plan: { tier: "free", since: new Date().toISOString(), grandfatherCap: 0, grandfatheredAt: new Date().toISOString() },
      category: validCategory(body.category),
      cover: validCover(body.cover) && body.cover ? body.cover : defaultCover(validCategory(body.category)),
      products: [], createdAt: new Date().toISOString(),
      referral: referredBy ? { by: referredBy, rewarded: false } : undefined,
    };
    await putJSON(env, "seller:" + email, seller);
    await saveStore(env, store);
    const token = "tok_" + randomHex(32);
    await putJSON(env, "session:" + await sha256hex(token), { email }, 60 * 60 * 24 * 90);
    return json({ ok: true, token, isAdmin: false, store: publicStore(store, true) });
  }
  // ---- login ----
  if (path === "/api/login" && req.method === "POST") {
    const email = clean(body.email, 120).toLowerCase();
    const loginIp = req.headers.get("cf-connecting-ip") || "unknown";
    const failKey = "loginfail:" + email + ":" + loginIp;
    if ((Number(await env.MATJARI.get("rl:" + await sha256hex(failKey))) || 0) >= 10) {
      console.error("suspicious: login lockout", path);
      return err("محاولات دخول كثيرة غير ناجحة، انتظري ١٥ دقيقة ثم حاولي", 429);
    }
    const seller = await getJSON(env, "seller:" + email);
    if (!seller || !await passwordOk(seller, body.password)) {
      await rateLimit(env, failKey, 10, 60 * 15);
      return err("البريد أو كلمة المرور غير صحيحة", 401);
    }
    await env.MATJARI.delete("rl:" + await sha256hex(failKey));
    /* Transparently upgrade older password hashes to current strength. */
    if ((seller.iterations || 60000) < PBKDF2_ITERATIONS) {
      seller.salt = randomHex(16);
      seller.iterations = PBKDF2_ITERATIONS;
      seller.passHash = await hashPassword(String(body.password || ""), seller.salt);
      await putJSON(env, "seller:" + email, seller);
    }
    const token = "tok_" + randomHex(32);
    await putJSON(env, "session:" + await sha256hex(token), { email }, 60 * 60 * 24 * 90);
    const store = await loadStore(env, seller.slug);
    return json({ ok: true, token, isAdmin: seller.role === "admin", store: store ? publicStore(store, true) : null });
  }

  // ---- password recovery by email (v1.1.2) ----
  if (path === "/api/password/forgot" && req.method === "POST") {
    const email = clean(body.email, 120).toLowerCase();
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (!await rateLimit(env, "pwforgot-ip:" + ip, 10, 60 * 60) ||
        !await rateLimit(env, "pwforgot:" + email + ":" + ip, 3, 60 * 60))
      return err("طلبات استرجاع كثيرة، انتظري ساعة ثم حاولي من جديد", 429);
    const seller = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      ? await getJSON(env, "seller:" + email) : null;
    const code = pwResetCode();
    let mode = "manual";
    if (seller) {
      const store = await loadStore(env, seller.slug);
      const rec = { email, slug: seller.slug, storeName: store ? store.name : "",
        codeHash: await sha256hex(code + ":" + email), status: "pending",
        attempts: 0, requestedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + PWRESET_PENDING_MS).toISOString() };
      if (await sendRecoveryEmail(env, email, code)) {
        mode = "email"; rec.status = "approved";
        rec.approvedAt = rec.requestedAt;
        rec.expiresAt = new Date(Date.now() + PWRESET_APPROVED_MS).toISOString();
      }
      await pwResetSave(env, rec);
      await auditLog(env, { action: "password-reset-request", slug: seller.slug, storeName: rec.storeName });
      await notifyAdmins(env, { kind: "password-reset-request",
        title: "🔐 طلب استرجاع كلمة مرور",
        body: "طلبت صاحبة متجر «" + rec.storeName + "» استرجاع كلمة مرورها" +
          (mode === "email" ? " وأُرسل الرمز إلى بريدها." : ". ستُرسل رمزها من بريد حسابها إلى support@byyassmin.com؛ تحققي منه في تبويب الإدارة واعتمدي الطلب."),
        url: "#/dashboard/admin", eventKey: "pwreset:" + email + ":" + rec.requestedAt });
    }
    /* Same response whether or not the email is registered: the code
       shown in manual mode is a decoy for unknown emails and proves
       nothing until إدارة المتجر matches it against an email sent
       from the account mailbox. */
    return json({ ok: true, mode, code: mode === "manual" ? code : undefined,
      message: mode === "email"
        ? "إن كان هذا البريد مسجلًا في متجري فقد أُرسل إليه رمز استرجاع من ٦ أرقام، أدخليه مع كلمة مرور جديدة خلال ٣٠ دقيقة."
        : "إن كان هذا البريد مسجلًا في متجري فهذا رمز الاسترجاع: أرسليه من بريد حسابك نفسه إلى support@byyassmin.com بعنوان «استرجاع كلمة مرور متجري»، وبعد اعتماد إدارة المتجر أدخليه هنا مع كلمة مرور جديدة. الطلب صالح ٢٤ ساعة، وبعد الاعتماد عندك ٣٠ دقيقة." });
  }
  if (path === "/api/password/reset" && req.method === "POST") {
    const email = clean(body.email, 120).toLowerCase();
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (!await rateLimit(env, "pwreset:" + email + ":" + ip, 10, 60 * 15))
      return err("محاولات كثيرة، انتظري ١٥ دقيقة ثم حاولي", 429);
    const password = String(body.password || "");
    if (password.length < 8) return err("كلمة المرور الجديدة ٨ أحرف على الأقل");
    const generic = () => err("الرمز غير صحيح أو انتهت صلاحيته أو لم تعتمد إدارة المتجر طلبك بعد. تأكدي من الرمز، وإن أرسلتِه من بريدك انتظري الاعتماد ثم حاولي.", 401);
    const rec = await getJSON(env, "pwreset:" + email);
    if (!rec) return generic();
    if (Date.parse(rec.expiresAt) < Date.now()) { await pwResetRemove(env, email); return generic(); }
    if (rec.status !== "approved") return generic();
    if (!timingSafeEqual(await sha256hex(clean(body.code, 10) + ":" + email), rec.codeHash)) {
      rec.attempts = (rec.attempts || 0) + 1;
      if (rec.attempts >= 5) await pwResetRemove(env, email);
      else await putJSON(env, "pwreset:" + email, rec);
      return generic();
    }
    const seller = await getJSON(env, "seller:" + email);
    if (!seller) { await pwResetRemove(env, email); return generic(); }
    seller.salt = randomHex(16);
    seller.iterations = PBKDF2_ITERATIONS;
    seller.passHash = await hashPassword(password, seller.salt);
    seller.passwordChangedAt = new Date().toISOString();
    await putJSON(env, "seller:" + email, seller);
    await pwResetRemove(env, email);
    /* Revoke every session: whoever held the old password is out. */
    const sessListed = await env.MATJARI.list({ prefix: "session:" });
    for (const k of sessListed.keys) {
      const sess = await getJSON(env, k.name);
      if (sess && sess.email === email) await env.MATJARI.delete(k.name);
    }
    await env.MATJARI.delete("rl:" + await sha256hex("loginfail:" + email + ":" + ip));
    await auditLog(env, { action: "password-reset-completed", slug: seller.slug, storeName: rec.storeName });
    await notifyAccount(env, email, { kind: "password-reset-completed",
      title: "✅ تغيّرت كلمة مرور حسابك",
      body: "تم استرجاع كلمة مرور متجرك وتعيين كلمة جديدة، وأُلغيت كل جلسات الدخول السابقة. إن لم تكوني أنت فراسلي support@byyassmin.com فورًا.",
      url: "#/login", eventKey: "pwreset-done:" + email + ":" + seller.passwordChangedAt });
    await notifyAdmins(env, { kind: "password-reset-completed",
      title: "✅ اكتمل استرجاع كلمة مرور",
      body: "عيّنت صاحبة متجر «" + rec.storeName + "» كلمة مرور جديدة وأُلغيت جلساتها السابقة.",
      url: "#/dashboard/admin", eventKey: "pwreset-done-admin:" + email + ":" + seller.passwordChangedAt }, email);
    return json({ ok: true, message: "تم تعيين كلمة مرورك الجديدة 🌸 سجّلي دخولك بها الآن." });
  }

  // ---- authenticated seller ----
  const seller = await authSeller(env, req);
  if (path.startsWith("/api/") && !seller) return err("سجّل دخولك أولًا", 401);
  if (!seller) return err("غير موجود", 404);
  const store = await loadStore(env, seller.slug);
  if (!store) return err("المتجر غير موجود", 404);
  if (ensurePlan(store)) await saveStore(env, store);
  const isAdmin = seller.role === "admin";

  if (path === "/api/account" && req.method === "DELETE") {
    if (!await passwordOk(seller, body.password))
      return err("كلمة المرور غير صحيحة", 401);
    const myReqs = (await listSubRequests(env)).filter(r => r.slug === seller.slug);
    const myIds = new Set(myReqs.map(r => r.id));
    /* Per-slug request list survives KV list lag at deletion time. */
    for (const id of (await getJSON(env, "subreqs:" + seller.slug)) || []) myIds.add(id);
    for (const id of myIds) await env.MATJARI.delete("subreq:" + id);
    const idx = (await getJSON(env, "subreq-index")) || [];
    await putJSON(env, "subreq-index", idx.filter(id => !myIds.has(id)));
    await env.MATJARI.delete("subreqs:" + seller.slug);
    await env.MATJARI.delete("msgs:" + seller.slug);
    const allReports = (await getJSON(env, "reports")) || [];
    const keptReports = allReports.filter(r => r.slug !== seller.slug);
    if (keptReports.length !== allReports.length) await putJSON(env, "reports", keptReports);
    const sessListed = await env.MATJARI.list({ prefix: "session:" });
    for (const k of sessListed.keys) {
      const sess = await getJSON(env, k.name);
      if (sess && sess.email === seller.email) await env.MATJARI.delete(k.name);
    }
    await env.MATJARI.delete("pushsubs:" + seller.email);
    await env.MATJARI.delete("notices:" + seller.email);
    const peListed = await env.MATJARI.list({ prefix: "pushevent:" + seller.email + ":" });
    for (const k of peListed.keys) await env.MATJARI.delete(k.name);
    const adminIdx = (await getJSON(env, "admin-emails")) || [];
    if (adminIdx.includes(seller.email))
      await putJSON(env, "admin-emails", adminIdx.filter(e => e !== seller.email));
    const log = (await getJSON(env, "subaudit")) || [];
    await putJSON(env, "subaudit", log.map(e =>
      e.slug === seller.slug ? { ...e, slug: "(محذوف)", storeName: "(محذوف)" } : e));
    const modlog = (await getJSON(env, "modaudit")) || [];
    await putJSON(env, "modaudit", modlog.map(e =>
      e.slug === seller.slug ? { ...e, slug: "(محذوف)", storeName: "(محذوف)" } : e));
    await env.MATJARI.delete("emailchange:" + seller.email);
    await pwResetRemove(env, seller.email);
    await env.MATJARI.delete("store:" + seller.slug);
    await env.MATJARI.delete("orders:" + seller.slug);
    await env.MATJARI.delete("ratings:" + seller.slug);
    await env.MATJARI.delete("seller:" + seller.email);
    await env.MATJARI.delete("session:" + await sha256hex(seller.token));
    return json({ ok: true, deleted: true });
  }
  if (path === "/api/me" && req.method === "GET") {
    await sweepFounding(env);
    await maybeReferralReward(env, seller, store);
    await checkPlanNotices(env, store);
    const orders = (await getJSON(env, "orders:" + seller.slug)) || [];
    const record = (await getJSON(env, "ratings:" + seller.slug)) || { list: [], byOrder: {} };
    const ps = planState(store);
    /* Admin identity is never exposed to members: strip who decided. */
    const subscriptions = (await listSubRequests(env)).filter(r => r.slug === seller.slug)
      .map(({ decidedBy, email, ...r }) => r);
    const myThread = (await getJSON(env, "msgs:" + seller.slug)) || { list: [] };
    let adminUnread = 0;
    if (isAdmin) {
      const listed = await env.MATJARI.list({ prefix: "msgs:" });
      for (const k of listed.keys) {
        const t = await getJSON(env, k.name);
        adminUnread += (t?.list || []).filter(x => x.from === "seller" && !x.readByAdmin).length;
      }
    }
    const visibleIds = new Set(visibleProducts(store, ps).map(p => p.id));
    const featuredIds = new Set((store.products || []).filter(p => p.featured)
      .slice(0, ps.featuredAllowance).map(p => p.id));
    const rs = ratingSummary(store);
    return json({ ok: true, email: seller.email, isAdmin,
      store: await publicStoreFull(env, store, true), orders,
      allProducts: (store.products || []).map(p => ({ ...p,
        rating: rs.items[p.id] || { avg: 0, count: 0 },
        featuredEffective: featuredIds.has(p.id),
        hiddenByPlan: p.available && !visibleIds.has(p.id) })),
      trust: computeTrust(store, orders), ratings: record.list,
      notices: store.notices || [],
      plan: { ...ps, activeCount: activeProducts(store).length,
        featuredCount: (store.products || []).filter(p => p.featured).length },
      subscriptions,
      messages: myThread.list,
      unreadMessages: myThread.list.filter(x => x.from === "admin" && !x.readBySeller).length,
      adminUnread,
      notifications: ((await getJSON(env, "notices:" + seller.email)) || []).slice(0, 30),
      unreadNotifications: ((await getJSON(env, "notices:" + seller.email)) || []).filter(n => !n.read).length,
      push: await (async () => { const r = (await getJSON(env, "pushsubs:" + seller.email)) || { enabled: false, subs: [] };
        return { enabled: !!r.enabled, devices: (r.subs || []).length,
          configured: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK) }; })(),
      plans: Object.entries(PLANS).map(([id, p]) => ({ id, ...p })),
      founding: isAdmin ? null : { program: foundingPublic(await foundingStats(env)),
        mine: store.founding || null,
        checklist: foundingChecklist(store, orders),
        discountEligible: foundingDiscountEligible(store) },
      referral: isAdmin ? null : { code: seller.slug,
        invited: (await listStores(env)).filter(st => st.referral && st.referral.by === seller.slug).length,
        rewarded: (store.referralStats && store.referralStats.rewarded) || 0,
        referredBy: seller.referredBy || "" },
      account: { email: seller.email, displayName: seller.displayName || "",
        details: seller.details || "",
        pendingEmail: seller.pendingEmailChange ? seller.pendingEmailChange.newEmail : "" } });
  }

  if (path === "/api/notices/dismiss" && req.method === "POST") {
    store.notices = (store.notices || []).filter(n => n.id !== clean(body.id, 60));
    await saveStore(env, store);
    return json({ ok: true, notices: store.notices });
  }

  /* ---- push notifications: seller/admin devices ---- */
  if (path === "/api/push/config" && req.method === "GET") {
    const rec = (await getJSON(env, "pushsubs:" + seller.email)) || { enabled: false, subs: [] };
    return json({ ok: true, publicKey: env.VAPID_PUBLIC_KEY || "",
      enabled: !!rec.enabled, devices: (rec.subs || []).length });
  }
  if (path === "/api/push/subscribe" && req.method === "POST") {
    const sub = body.subscription || {};
    const endpoint = clean(sub.endpoint, 1000);
    const p256dh = clean(sub.keys && sub.keys.p256dh, 200);
    const auth = clean(sub.keys && sub.keys.auth, 100);
    if (!validPushEndpoint(endpoint) || p256dh.length < 80 || auth.length < 20)
      return err("تعذّر تسجيل هذا الجهاز للإشعارات، حدّثي الصفحة وحاولي مرة أخرى");
    const rec = (await getJSON(env, "pushsubs:" + seller.email)) || { enabled: false, subs: [] };
    rec.subs = (rec.subs || []).filter(x => x.endpoint !== endpoint);
    rec.subs.push({ endpoint, keys: { p256dh, auth }, at: new Date().toISOString() });
    rec.subs = rec.subs.slice(-5);
    rec.enabled = true;
    await putJSON(env, "pushsubs:" + seller.email, rec);
    return json({ ok: true, enabled: true, devices: rec.subs.length });
  }
  if (path === "/api/push/unsubscribe" && req.method === "POST") {
    const rec = (await getJSON(env, "pushsubs:" + seller.email)) || { enabled: false, subs: [] };
    if (body.all) { rec.subs = []; rec.enabled = false; }
    else {
      rec.subs = (rec.subs || []).filter(x => x.endpoint !== clean(body.endpoint, 1000));
      if (!rec.subs.length) rec.enabled = false;
    }
    await putJSON(env, "pushsubs:" + seller.email, rec);
    return json({ ok: true, enabled: !!rec.enabled, devices: rec.subs.length });
  }
  if (path === "/api/push/test" && req.method === "POST") {
    if (!await rateLimit(env, "pushtest:" + seller.email, 10, 60 * 60)) return err("جرّبت الإشعار مرات كثيرة، انتظري ساعة", 429);
    const rec = (await getJSON(env, "pushsubs:" + seller.email)) || { enabled: false, subs: [] };
    if (!rec.enabled || !rec.subs.length)
      return err("فعّلي الإشعارات على هذا الجهاز أولًا ثم جرّبي الإشعار التجريبي");
    let sent = 0; const keep = [];
    for (const sub of rec.subs) {
      try {
        const st = await sendPush(env, sub, { title: "🔔 إشعارات متجري تعمل",
          body: "هذا إشعار تجريبي — ستصلك الطلبات والرسائل على هذه الشاشة فور وصولها.",
          url: "./#/dashboard", tag: "matjari-test-" + Date.now() });
        if (st >= 200 && st < 300) { sent++; keep.push(sub); }
        else if (st === 404 || st === 410) { /* prune */ }
        else keep.push(sub);
      } catch { keep.push(sub); }
    }
    if (keep.length !== rec.subs.length) { rec.subs = keep; await putJSON(env, "pushsubs:" + seller.email, rec); }
    if (!sent) return err("لم يصل الإشعار التجريبي لهذا الجهاز، تأكدي من سماح الإشعارات في إعدادات هاتفك ثم حاولي");
    return json({ ok: true, sent });
  }
  if (path === "/api/notifications/read" && req.method === "POST") {
    const list = (await getJSON(env, "notices:" + seller.email)) || [];
    const id = clean(body.id, 60);
    for (const n of list) if (!id || n.id === id) n.read = true;
    await putJSON(env, "notices:" + seller.email, list);
    return json({ ok: true, unread: list.filter(n => !n.read).length });
  }

  /* ---- founding members: seller claim ---- */
  if (path === "/api/founding/claim" && req.method === "POST") {
    if (isAdmin) return err("حساب إدارة المتجر لا يقدّم على عرض المؤسِّسات", 403);
    if (!body.agree) return err("وافقي على شروط العضوات المؤسِّسات أولًا: إكمال متجرك ومشاركة رابطه وملاحظاتك الصريحة");
    await sweepFounding(env);
    const stats = await foundingStats(env);
    const existing = store.founding || {};
    if (["approved", "pending", "waitlist"].includes(existing.status))
      return err(existing.status === "approved"
        ? "أنت عضوة مؤسِّسة بالفعل 🌱" : "طلبك للمؤسِّسات مسجل بالفعل وبانتظار قرار إدارة المتجر", 409);
    if (Date.now() >= Date.parse(stats.endsAt))
      return err("انتهت مدة عرض العضوات المؤسِّسات، لكن الباقة المجانية والأسبوع التجريبي متاحان لك", 409);
    if (stats.seatsTaken + stats.pending.length >= stats.cap)
      return err("اكتملت مقاعد العضوات المؤسِّسات، شكرًا لاهتمامك. الباقة المجانية متاحة لك دائمًا", 409);
    const waitlisted = stats.paceLeft <= 0;
    store.founding = { status: waitlisted ? "waitlist" : "pending",
      claimedAt: new Date().toISOString(), sharedLink: !!body.sharedLink,
      feedback: false, testimonial: false, discountUsed: false, converted: false };
    await saveStore(env, store);
    await auditLog(env, { action: "founding-claim", slug: seller.slug, storeName: store.name });
    await notifyAdmins(env, { kind: "founding-claim",
      title: "🌱 طلب عضوة مؤسِّسة جديد",
      body: "متجر «" + store.name + "» طلب الانضمام للمؤسِّسات" + (waitlisted ? " (قائمة انتظار — اكتمل إيقاع هذا الأسبوع)" : "") + " — راجعي نشاطه في إدارة المتجر",
      url: "#/dashboard/admin", eventKey: "founding-claim:" + seller.slug + ":" + store.founding.claimedAt }, seller.email);
    return json({ ok: true, founding: store.founding,
      checklist: foundingChecklist(store),
      program: foundingPublic(await foundingStats(env)),
      message: waitlisted
        ? "أنت في قائمة انتظار المؤسِّسات: اكتمل قبول هذا الأسبوع، وسيصلك القرار تباعًا. أكملي متجرك (صورة ووصف و٥ منتجات) حتى لا يُحرَّر مقعدك بعد ٧ أيام."
        : "وصل طلبك لإدارة المتجر. أكملي متجرك (صورة ووصف و٥ منتجات على الأقل) فالمقعد والفضية المجانية يُفعَّلان بعد الإكمال وموافقة الإدارة، ويُحرَّر المقعد إن لم يكتمل خلال ٧ أيام." });
  }

  /* ---- subscriptions: seller side ---- */
  if (path === "/api/subscription/transfer-info" && req.method === "GET") {
    const settings = (await getJSON(env, "settings:subscriptions")) || {};
    return json({ ok: true,
      transferInstructions: settings.transferInstructions || "بيانات التحويل تُرسل عند الطلب — تواصلي مع الدعم support@byyassmin.com قبل التحويل." });
  }
  if (path === "/api/subscription/request" && req.method === "POST") {
    if (isAdmin) return err("حساب إدارة المتجر لا يطلب اشتراكًا لنفسه", 403);
    if (!await rateLimit(env, "subreq:" + seller.email, 10, 60 * 60 * 24)) return err("طلبات اشتراك كثيرة اليوم، انتظري غدًا أو راسلي إدارة المتجر", 429);
    const pkg = clean(body.package, 20);
    const def = PLANS[pkg];
    if (!def || pkg === "free") return err("اختاري باقة صحيحة");
    const note = clean(body.note, 500);
    if (!note && !body.receipt) return err("اكتبي ملاحظة التحويل أو مرجعه، أو أرفقي صورة الإيصال");
    if (body.receipt && !validImage(body.receipt)) return err("صورة الإيصال كبيرة، جرّبي صورة أصغر");
    const mine = (await listSubRequests(env)).filter(r => r.slug === seller.slug);
    if (mine.some(r => r.status === "pending"))
      return err("عندك طلب اشتراك بانتظار موافقة المسؤولة، انتظري قرارها قبل طلب جديد", 409);
    if (pkg === "trial" && (store.plan.trialUsed || mine.some(r => r.package === "trial" && r.status !== "rejected")))
      return err("الأسبوع التجريبي بريال واحد مرة واحدة لكل متجر، وقد استُخدم", 409);
    const foundingDiscount = pkg === "silver" && foundingDiscountEligible(store);
    const amount = foundingDiscount ? money(def.price / 2) : def.price;
    const request = {
      id: uid("sub_"), slug: seller.slug, storeName: store.name, email: seller.email,
      package: pkg, amount, foundingDiscount, note, receipt: body.receipt || "",
      status: "pending", rejectReason: "", createdAt: new Date().toISOString(),
      decidedAt: null, decidedBy: null, planSince: null, planExpiresAt: null,
    };
    await putJSON(env, "subreq:" + request.id, request);
    const index = (await getJSON(env, "subreq-index")) || [];
    index.unshift(request.id);
    await putJSON(env, "subreq-index", index.slice(0, 1000));
    const mineIds = (await getJSON(env, "subreqs:" + seller.slug)) || [];
    mineIds.unshift(request.id);
    await putJSON(env, "subreqs:" + seller.slug, mineIds.slice(0, 100));
    await auditLog(env, { action: "request", slug: seller.slug, storeName: store.name,
      package: pkg, amount, requestId: request.id });
    await notifyAdmins(env, { kind: "subscription-request",
      title: "👑 طلب اشتراك جديد",
      body: "متجر «" + store.name + "» طلب " + def.label + " (" + amount.toFixed(3) + " ر.ع" + (foundingDiscount ? " — خصم مؤسِّسات ٥٠٪" : "") + ") — بانتظار تأكيد التحويل",
      url: "#/dashboard/admin", eventKey: "subreq:" + request.id }, seller.email);
    const { decidedBy, email, ...safeRequest } = request;
    return json({ ok: true, request: safeRequest });
  }

  /* ---- seller <-> platform admin messaging (inquiries) ---- */
  if (path === "/api/messages" && req.method === "GET") {
    const thread = (await getJSON(env, "msgs:" + seller.slug)) || { list: [] };
    let changed = false;
    for (const x of thread.list) if (x.from === "admin" && !x.readBySeller) { x.readBySeller = true; changed = true; }
    if (changed) await putJSON(env, "msgs:" + seller.slug, thread);
    return json({ ok: true, messages: thread.list });
  }
  if (path === "/api/messages" && req.method === "POST") {
    if (isAdmin) return err("إدارة المتجر ترد على البائعات من صندوق وارد الإدارة", 403);
    const text = clean(body.text, 1000);
    if (!text) return err("اكتبي رسالتك أولًا");
    const thread = (await getJSON(env, "msgs:" + seller.slug)) || { list: [] };
    const today = new Date().toISOString().slice(0, 10);
    if (thread.list.filter(x => x.from === "seller" && x.at.slice(0, 10) === today).length >= 20)
      return err("وصلتِ حد رسائل اليوم للإدارة، انتظري ردها أو راسلي الدعم", 429);
    const msg = { id: uid("msg_"), from: "seller", text, at: new Date().toISOString(),
      readByAdmin: false, readBySeller: true };
    thread.list.push(msg);
    thread.list = thread.list.slice(-200);
    await putJSON(env, "msgs:" + seller.slug, thread);
    await notifyAdmins(env, { kind: "seller-message",
      title: "✉️ رسالة جديدة من بائعة",
      body: "وصلتك رسالة من متجر «" + store.name + "» — افتحي إدارة المتجر للرد",
      url: "#/dashboard/admin", eventKey: "msg:" + msg.id }, seller.email);
    return json({ ok: true, message: msg, messages: thread.list });
  }

  /* ---- subscriptions: admin (مسؤولة النظام) ---- */
  if (path.startsWith("/api/admin/")) {
    if (!isAdmin) { console.error("suspicious: non-admin admin route", path, seller.slug); return err("هذه الصفحة لمسؤولة النظام فقط", 403); }
    if (path === "/api/admin/founding" && req.method === "GET") {
      await sweepFounding(env);
      const stats = await foundingStats(env);
      const claims = [];
      for (const c of stats.claims) {
        const orders = (await getJSON(env, "orders:" + c.store.slug)) || [];
        claims.push({ slug: c.store.slug, storeName: c.store.name, status: c.f.status,
          claimedAt: c.f.claimedAt, approvedAt: c.f.approvedAt || null,
          seatNo: c.f.seatNo || null, silverExpiresAt: c.f.silverExpiresAt || null,
          discountUsed: !!c.f.discountUsed, converted: !!c.f.converted,
          checklist: foundingChecklist(c.store, orders) });
      }
      claims.sort((a, b) => String(a.claimedAt).localeCompare(String(b.claimedAt)));
      const referrals = stats.stores.filter(st => st.referral && st.referral.by)
        .map(st => ({ slug: st.slug, storeName: st.name, by: st.referral.by,
          rewarded: !!st.referral.rewarded, complete: foundingChecklist(st).complete }));
      return json({ ok: true, program: foundingPublic(stats),
        stats: { approved: stats.approved.length, pending: stats.pending.length,
          waitlist: stats.waitlist.length, active: stats.active,
          converted: stats.converted, approvedThisWeek: stats.approvedThisWeek,
          paceLeft: stats.paceLeft },
        settings: stats.settings, claims, referrals });
    }
    if (path === "/api/admin/founding/settings" && req.method === "PUT") {
      const cap = Math.max(1, Math.min(500, parseInt(body.cap) || 50));
      const weeklyPace = Math.max(1, Math.min(100, parseInt(body.weeklyPace) || 10));
      const endsAt = body.endsAt && !isNaN(Date.parse(body.endsAt))
        ? new Date(body.endsAt).toISOString() : FOUNDING_DEFAULTS.endsAt;
      await putJSON(env, "settings:founding", { cap, weeklyPace, endsAt,
        updatedAt: new Date().toISOString(), updatedBy: seller.email });
      await auditLog(env, { action: "founding-settings", slug: seller.slug, storeName: store.name });
      return json({ ok: true, settings: { cap, weeklyPace, endsAt },
        program: foundingPublic(await foundingStats(env)) });
    }
    m = path.match(/^\/api\/admin\/founding\/([a-z0-9-]+)\/decision$/);
    if (m && req.method === "POST") {
      await sweepFounding(env);
      const target = await loadStore(env, m[1]);
      if (!target || target.demo || !target.founding) return err("طلب المؤسِّسات غير موجود", 404);
      const decision = body.decision;
      if (!["approved", "rejected", "waitlist"].includes(decision)) return err("قرار غير صحيح");
      if (!["pending", "waitlist"].includes(target.founding.status))
        return err("هذا الطلب حُسم من قبل", 409);
      if (decision === "approved") {
        const orders = (await getJSON(env, "orders:" + target.slug)) || [];
        const check = foundingChecklist(target, orders);
        if (!check.complete)
          return err("متجرها لم يكتمل بعد: يلزم صورة ووصف و٥ منتجات قبل احتساب المقعد وتفعيل الفضية. الحالي: صورة " +
            (check.photo ? "✓" : "✗") + "، وصف " + (check.description ? "✓" : "✗") +
            "، منتجات " + check.products + "/٥", 409);
        const stats = await foundingStats(env);
        if (stats.seatsTaken >= stats.cap) return err("اكتملت مقاعد المؤسِّسات (" + stats.cap + ")", 409);
        if (stats.paceLeft <= 0 && !body.force)
          return err("اكتمل إيقاع قبول هذا الأسبوع (" + stats.weeklyPace + " بائعات). أبقيها في قائمة الانتظار أو وافقي استثناءً.", 409);
        grantPlanDays(target, "silver", 90);
        target.founding = { ...target.founding, status: "approved",
          approvedAt: new Date().toISOString(), seatNo: stats.seatsTaken + 1,
          silverExpiresAt: target.plan.expiresAt };
        await saveStore(env, target);
        await auditLog(env, { action: "founding-approved", slug: target.slug,
          storeName: target.name, package: "silver", amount: 0 });
        if (target.owner && target.owner !== seller.email)
          await notifyAccount(env, target.owner, { kind: "founding-approved",
            title: "🌱 مبارك، أنت عضوة مؤسِّسة",
            body: "فعّلت إدارة المتجر عضويتك الفضية مجانًا ٣ أشهر، وشارة «عضوة مؤسِّسة» ظاهرة في متجرك. شاركي رابط متجرك، ونتطلع لملاحظاتك بعد أسبوعين.",
            url: "#/dashboard/plans", eventKey: "founding-approved:" + target.slug });
        return json({ ok: true, founding: target.founding });
      }
      target.founding = { ...target.founding,
        status: decision === "rejected" ? "rejected" : "waitlist",
        decidedAt: new Date().toISOString(),
        rejectReason: decision === "rejected" ? (clean(body.reason, 300) || "لم تكتمل شروط الفعالية الحقيقية") : "" };
      await saveStore(env, target);
      await auditLog(env, { action: "founding-" + decision, slug: target.slug, storeName: target.name });
      if (target.owner && target.owner !== seller.email)
        await notifyAccount(env, target.owner, decision === "rejected"
          ? { kind: "founding-rejected", title: "طلب المؤسِّسات لم يُقبل",
              body: "من إدارة المتجر: " + target.founding.rejectReason,
              url: "#/dashboard/plans", eventKey: "founding-rejected:" + target.slug + ":" + target.founding.decidedAt }
          : { kind: "founding-waitlist", title: "🌱 أنت في قائمة انتظار المؤسِّسات",
              body: "اكتمل قبول هذا الأسبوع، وسيصلك قرار إدارة المتجر تباعًا. أكملي متجرك وشاركي رابطه.",
              url: "#/dashboard/plans", eventKey: "founding-waitlist:" + target.slug + ":" + target.founding.decidedAt });
      return json({ ok: true, founding: target.founding });
    }
    m = path.match(/^\/api\/admin\/founding\/([a-z0-9-]+)\/activity$/);
    if (m && req.method === "POST") {
      const target = await loadStore(env, m[1]);
      if (!target || !target.founding) return err("طلب المؤسِّسات غير موجود", 404);
      if (body.sharedLink !== undefined) target.founding.sharedLink = !!body.sharedLink;
      if (body.feedback !== undefined) target.founding.feedback = !!body.feedback;
      if (body.testimonial !== undefined) target.founding.testimonial = !!body.testimonial;
      await saveStore(env, target);
      return json({ ok: true, founding: target.founding });
    }
    /* ---- admin identity: name/details/email change (v1.1.0) ----
       Users always see «إدارة المتجر» regardless of these values. */
    if (path === "/api/admin/identity" && req.method === "GET") {
      return json({ ok: true, email: seller.email,
        displayName: seller.displayName || "", details: seller.details || "",
        pendingEmail: seller.pendingEmailChange ? seller.pendingEmailChange.newEmail : "" });
    }
    if (path === "/api/admin/identity" && req.method === "PUT") {
      if (!await passwordOk(seller, body.password))
        return err("كلمة المرور غير صحيحة", 401);
      const rec = await getJSON(env, "seller:" + seller.email);
      rec.displayName = clean(body.displayName, 80);
      rec.details = clean(body.details, 300);
      await putJSON(env, "seller:" + seller.email, rec);
      await auditLog(env, { action: "identity-update", slug: seller.slug, storeName: store.name });
      return json({ ok: true, displayName: rec.displayName, details: rec.details });
    }
    if (path === "/api/admin/identity/email" && req.method === "POST") {
      if (!await passwordOk(seller, body.password))
        return err("كلمة المرور غير صحيحة", 401);
      const newEmail = clean(body.newEmail, 120).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return err("اكتب بريدًا إلكترونيًا صحيحًا");
      if (newEmail === seller.email) return err("هذا بريدك الحالي نفسه");
      if (await getJSON(env, "seller:" + newEmail)) return err("هذا البريد مسجل لحساب آخر في متجري", 409);
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      const rec = await getJSON(env, "seller:" + seller.email);
      rec.pendingEmailChange = { newEmail, codeHash: await sha256hex(code + ":" + seller.email),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), attempts: 0 };
      await putJSON(env, "seller:" + seller.email, rec);
      /* Deliver by email when an Email Service binding exists; otherwise
         the code is shown once in this admin screen and she proves the
         new mailbox by sending it from the new address to support. */
      let delivered = false;
      if (env.EMAIL && env.EMAIL.send) {
        try {
          await env.EMAIL.send({ to: newEmail, from: "support@byyassmin.com",
            subject: "رمز تأكيد تغيير بريد إدارة متجري",
            text: "رمز تأكيد تغيير بريد حساب إدارة متجري هو: " + code + "\nينتهي خلال ٣٠ دقيقة. إن لم تطلبي هذا التغيير فتجاهلي الرسالة." });
          delivered = true;
        } catch (e) { console.error("email change send failed"); }
      }
      await notifyAccount(env, seller.email, { kind: "identity-email-pending",
        title: "🔐 طلب تغيير بريد حساب الإدارة",
        body: "طُلب تغيير بريد حسابك إلى " + newEmail + ". إن لم تكوني أنت، غيّري كلمة مرورك فورًا.",
        url: "#/dashboard/admin", eventKey: "identity-email:" + seller.email + ":" + rec.pendingEmailChange.expiresAt });
      await auditLog(env, { action: "identity-email-request", slug: seller.slug, storeName: store.name });
      return json({ ok: true, delivered, newEmail,
        code: delivered ? undefined : code,
        message: delivered
          ? "أُرسل رمز التأكيد إلى بريدك الجديد، أدخليه هنا خلال ٣٠ دقيقة."
          : "لا توجد خدمة إرسال بريد مهيأة في الخادم بعد، فهذا رمز التأكيد يظهر مرة واحدة هنا: أرسليه من بريدك الجديد إلى support@byyassmin.com لإثبات ملكيته، ثم أدخليه هنا مع كلمة مرورك خلال ٣٠ دقيقة." });
    }
    if (path === "/api/admin/identity/email/confirm" && req.method === "POST") {
      if (!await passwordOk(seller, body.password))
        return err("كلمة المرور غير صحيحة", 401);
      const rec = await getJSON(env, "seller:" + seller.email);
      const pend = rec.pendingEmailChange;
      if (!pend) return err("لا طلب تغيير بريد معلق، ابدئي من جديد", 409);
      if (Date.parse(pend.expiresAt) < Date.now()) {
        delete rec.pendingEmailChange;
        await putJSON(env, "seller:" + seller.email, rec);
        return err("انتهت صلاحية الرمز، اطلبي رمزًا جديدًا", 409);
      }
      if (await sha256hex(clean(body.code, 10) + ":" + seller.email) !== pend.codeHash) {
        pend.attempts = (pend.attempts || 0) + 1;
        if (pend.attempts >= 5) delete rec.pendingEmailChange;
        await putJSON(env, "seller:" + seller.email, rec);
        return err("رمز التأكيد غير صحيح", 401);
      }
      const oldEmail = seller.email, newEmail = pend.newEmail;
      if (await getJSON(env, "seller:" + newEmail)) return err("هذا البريد صار مسجلًا لحساب آخر", 409);
      delete rec.pendingEmailChange;
      rec.email = newEmail;
      rec.emailChangedAt = new Date().toISOString();
      await putJSON(env, "seller:" + newEmail, rec);
      await env.MATJARI.delete("seller:" + oldEmail);
      await pwResetRemove(env, oldEmail);
      store.owner = newEmail;
      await saveStore(env, store);
      const adminIdx = (await getJSON(env, "admin-emails")) || [];
      await putJSON(env, "admin-emails",
        [...new Set(adminIdx.map(e => e === oldEmail ? newEmail : e).concat(newEmail))]);
      for (const prefix of ["notices:", "pushsubs:"]) {
        const v = await getJSON(env, prefix + oldEmail);
        if (v) { await putJSON(env, prefix + newEmail, v); await env.MATJARI.delete(prefix + oldEmail); }
      }
      const peListed = await env.MATJARI.list({ prefix: "pushevent:" + oldEmail + ":" });
      for (const k of peListed.keys) {
        await env.MATJARI.put("pushevent:" + newEmail + ":" + k.name.slice(("pushevent:" + oldEmail + ":").length),
          "1", { expirationTtl: 60 * 60 * 24 * 30 });
        await env.MATJARI.delete(k.name);
      }
      for (const r of await listSubRequests(env)) {
        if (r.email === oldEmail) { r.email = newEmail; await putJSON(env, "subreq:" + r.id, r); }
      }
      /* Sessions: keep this one (moved to the new email), revoke others. */
      const mySessionKey = "session:" + await sha256hex(seller.token);
      const sessListed = await env.MATJARI.list({ prefix: "session:" });
      for (const k of sessListed.keys) {
        const sess = await getJSON(env, k.name);
        if (sess && sess.email === oldEmail) {
          if (k.name === mySessionKey)
            await putJSON(env, k.name, { email: newEmail }, 60 * 60 * 24 * 90);
          else await env.MATJARI.delete(k.name);
        }
      }
      await auditLog(env, { action: "identity-email-changed", slug: seller.slug, storeName: store.name });
      await notifyAccount(env, newEmail, { kind: "identity-email-changed",
        title: "✅ تغيّر بريد حساب الإدارة",
        body: "صار بريد دخولك " + newEmail + "، وأُلغيت جلساتك الأخرى. صلاحية الإدارة ومتجرك وقوائمك كما هي، وتظهرين للمستخدمين باسم «إدارة المتجر» فقط.",
        url: "#/dashboard/admin", eventKey: "identity-email-changed:" + newEmail + ":" + rec.emailChangedAt });
      return json({ ok: true, email: newEmail });
    }

    /* ---- password-reset queue (v1.1.2): approve only against the code
       in an email sent from the account mailbox to support. The code
       itself is never shown here; the admin types what she received. */
    if (path === "/api/admin/password-resets" && req.method === "GET") {
      const requests = [];
      for (const email of await pwResetIndex(env)) {
        const rec = await getJSON(env, "pwreset:" + email);
        if (!rec || Date.parse(rec.expiresAt) < Date.now()) { await pwResetRemove(env, email); continue; }
        requests.push({ email: rec.email, slug: rec.slug, storeName: rec.storeName,
          status: rec.status, requestedAt: rec.requestedAt, expiresAt: rec.expiresAt,
          approvedAt: rec.approvedAt || null });
      }
      requests.sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
      return json({ ok: true, requests });
    }
    if (path === "/api/admin/password-resets/decision" && req.method === "POST") {
      const email = clean(body.email, 120).toLowerCase();
      const rec = await getJSON(env, "pwreset:" + email);
      if (!rec) return err("طلب الاسترجاع غير موجود أو انتهى. إن وصلتك رسالتها للتو فحدّثي القائمة وحاولي بعد دقيقة.", 404);
      if (Date.parse(rec.expiresAt) < Date.now()) {
        await pwResetRemove(env, email);
        return err("انتهت صلاحية طلب الاسترجاع، اطلبي منها تقديم طلب جديد", 409);
      }
      if (body.decision === "rejected") {
        await pwResetRemove(env, email);
        await auditLog(env, { action: "password-reset-rejected", slug: rec.slug, storeName: rec.storeName });
        if (email !== seller.email) await notifyAccount(env, email, { kind: "password-reset-rejected",
          title: "طلب استرجاع كلمة المرور لم يُعتمد",
          body: "لم تعتمد إدارة المتجر طلب استرجاع كلمة مرورك. تأكدي أنك أرسلت الرمز من بريد حسابك نفسه إلى support@byyassmin.com، ثم قدّمي طلبًا جديدًا من صفحة «نسيت كلمة المرور».",
          url: "#/forgot", eventKey: "pwreset-rejected:" + email + ":" + rec.requestedAt });
        return json({ ok: true, rejected: true });
      }
      if (body.decision !== "approved") return err("قرار غير صحيح");
      if (rec.status === "approved")
        return err("هذا الطلب معتمد من قبل، وبانتظار تعيينها كلمة مرور جديدة", 409);
      if (!timingSafeEqual(await sha256hex(clean(body.code, 10) + ":" + email), rec.codeHash))
        return err("الرمز لا يطابق طلبها. تأكدي أن الرسالة وصلت من بريد حسابها نفسه وأن الرمز مكتوب كما أرسلته.", 401);
      rec.status = "approved";
      rec.approvedAt = new Date().toISOString();
      rec.expiresAt = new Date(Date.now() + PWRESET_APPROVED_MS).toISOString();
      rec.attempts = 0;
      await putJSON(env, "pwreset:" + email, rec);
      await auditLog(env, { action: "password-reset-approved", slug: rec.slug, storeName: rec.storeName });
      if (email !== seller.email) await notifyAccount(env, email, { kind: "password-reset-approved",
        title: "✅ اعتُمد طلب استرجاع كلمة مرورك",
        body: "تحققت إدارة المتجر من بريدك. افتحي صفحة «نسيت كلمة المرور» وأدخلي رمزك مع كلمة مرور جديدة خلال ٣٠ دقيقة.",
        url: "#/forgot", eventKey: "pwreset-approved:" + email + ":" + rec.approvedAt });
      return json({ ok: true, approved: true, expiresAt: rec.expiresAt });
    }
    if (path === "/api/admin/subscriptions" && req.method === "GET") {
      await sweepOrphans(env);
      const settings = (await getJSON(env, "settings:subscriptions")) || {};
      return json({ ok: true, requests: await listSubRequests(env),
        audit: (await getJSON(env, "subaudit")) || [],
        transferInstructions: settings.transferInstructions || "" });
    }
    if (path === "/api/admin/settings" && req.method === "PUT") {
      const transferInstructions = clean(body.transferInstructions, 2000);
      await putJSON(env, "settings:subscriptions",
        { transferInstructions, updatedAt: new Date().toISOString(), updatedBy: seller.email });
      await auditLog(env, { action: "settings", slug: seller.slug, storeName: store.name });
      return json({ ok: true, transferInstructions });
    }
    if (path === "/api/admin/promote" && req.method === "POST") {
      const email = clean(body.email, 120).toLowerCase();
      const target = await getJSON(env, "seller:" + email);
      if (!target) return err("لا حساب بهذا البريد، يجب أن تسجّل أولًا في متجري", 404);
      target.role = "admin";
      await putJSON(env, "seller:" + email, target);
      const idx = (await getJSON(env, "admin-emails")) || [];
      if (!idx.includes(email)) { idx.push(email); await putJSON(env, "admin-emails", idx); }
      await auditLog(env, { action: "promote", slug: seller.slug, storeName: store.name, promotedSlug: target.slug });
      return json({ ok: true, promoted: target.slug });
    }
    if (path === "/api/admin/subscriptions.csv" && req.method === "GET") {
      const rows = (await listSubRequests(env)).filter(r => r.status === "approved");
      const csvCell = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
      const csv = "﻿" + ["رقم الطلب","المتجر","رابط المتجر","الباقة","المبلغ ر.ع","تاريخ الطلب","تاريخ الموافقة","بداية الاشتراك","انتهاء الاشتراك","ملاحظة التحويل"]
        .map(csvCell).join(",") + "\n" + rows.map(r =>
        [r.id, r.storeName, r.slug, PLANS[r.package]?.label || r.package, r.amount,
         r.createdAt, r.decidedAt, r.planSince, r.planExpiresAt, r.note].map(csvCell).join(",")).join("\n");
      return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=matjari-subscriptions.csv", ...corsHeaders() } });
    }
    m = path.match(/^\/api\/admin\/subscriptions\/([\w-]+)\/decision$/);
    if (m && req.method === "POST") {
      let request = await getJSON(env, "subreq:" + m[1]);
      if (!request) { /* KV eventual consistency right after submission */
        await new Promise(r => setTimeout(r, 700));
        request = await getJSON(env, "subreq:" + m[1]);
      }
      if (!request) return err("طلب الاشتراك غير موجود", 404);
      if (request.status !== "pending") return err("هذا الطلب حُسم من قبل", 409);
      /* Store/account deleted after submitting: remove the request from
         the queue with a clear message instead of a dead-end error. */
      if (!(await storeExists(env, request.slug)) &&
          !(request.email && await getJSON(env, "seller:" + request.email))) {
        await removeSubRequest(env, request.id);
        await auditLog(env, { action: "orphan-cleaned", slug: "(محذوف)",
          storeName: "(حُذف الحساب)", package: request.package,
          amount: request.amount, requestId: request.id });
        return json({ ok: true, cleaned: true,
          message: "حُذف حساب هذا المتجر، فأُزيل طلبه من قائمة الانتظار." });
      }
      const decision = body.decision;
      if (!["approved", "rejected"].includes(decision)) return err("قرار غير صحيح");
      request.status = decision;
      request.decidedAt = new Date().toISOString();
      request.decidedBy = seller.email;
      if (decision === "rejected") {
        request.rejectReason = clean(body.reason, 300) || "لم يُؤكَّد وصول التحويل";
      } else {
        const target = await loadStore(env, request.slug);
        if (!target) return err("حُذف حساب هذا المتجر، فلا يمكن تفعيل اشتراكه.", 404);
        ensurePlan(target);
        const def = PLANS[request.package];
        const now = Date.now();
        const cur = target.plan || {};
        const curExpiry = cur.expiresAt ? new Date(cur.expiresAt).getTime() : 0;
        const sameTierActive = cur.tier === def.tier && curExpiry > now;
        const since = sameTierActive ? (cur.since || new Date(now).toISOString()) : new Date(now).toISOString();
        const expires = (sameTierActive ? curExpiry : now) + def.days * DAY;
        target.plan = { ...cur, tier: def.tier, since,
          expiresAt: new Date(expires).toISOString(),
          trial: request.package === "trial",
          trialUsed: !!cur.trialUsed || request.package === "trial" };
        if (request.foundingDiscount && target.founding) {
          target.founding.discountUsed = true;
          target.founding.converted = true;
          target.founding.convertedAt = new Date().toISOString();
          await saveStore(env, target);
        }
        request.planSince = since;
        request.planExpiresAt = target.plan.expiresAt;
      }
      await putJSON(env, "subreq:" + request.id, request);
      await auditLog(env, { action: decision, slug: request.slug, storeName: request.storeName,
        package: request.package, amount: request.amount, requestId: request.id,
        reason: request.rejectReason || "" });
      await notifyAccount(env, request.email, decision === "approved"
        ? { kind: "subscription-approved", title: "✅ فعّلت إدارة المتجر اشتراكك",
            body: "عضويتك " + PLANS[request.package].label + " مفعّلة الآن حتى " +
              new Date(request.planExpiresAt).toLocaleDateString("ar-OM", { dateStyle: "medium" }),
            url: "#/dashboard/plans", eventKey: "subdec:" + request.id + ":approved" }
        : { kind: "subscription-rejected", title: "طلب اشتراكك لم يُقبل",
            body: "من إدارة المتجر: " + request.rejectReason + " — راسلي الإدارة من تبويب مراسلة الإدارة إن احتجت.",
            url: "#/dashboard/plans", eventKey: "subdec:" + request.id + ":rejected" });
      return json({ ok: true, request });
    }
    if (path === "/api/admin/messages" && req.method === "GET") {
      await sweepOrphans(env);
      const listed = await env.MATJARI.list({ prefix: "msgs:" });
      const threads = [];
      for (const k of listed.keys) {
        const slug = k.name.slice(5);
        const t = await getJSON(env, k.name);
        if (!t?.list?.length) continue;
        const st = await loadStore(env, slug);
        threads.push({ slug, storeName: st ? st.name : slug, messages: t.list,
          unread: t.list.filter(x => x.from === "seller" && !x.readByAdmin).length,
          lastAt: t.list[t.list.length - 1].at });
      }
      threads.sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
      return json({ ok: true, threads });
    }
    m = path.match(/^\/api\/admin\/messages\/([a-z0-9-]+)$/);
    if (m && req.method === "POST") {
      const text = clean(body.text, 1000);
      if (!text) return err("اكتبي الرد أولًا");
      const target = await loadStore(env, m[1]);
      if (!target) return err("المتجر غير موجود", 404);
      const thread = (await getJSON(env, "msgs:" + m[1])) || { list: [] };
      for (const x of thread.list) if (x.from === "seller") x.readByAdmin = true;
      const msg = { id: uid("msg_"), from: "admin", text, at: new Date().toISOString(),
        readByAdmin: true, readBySeller: false };
      thread.list.push(msg);
      thread.list = thread.list.slice(-200);
      await putJSON(env, "msgs:" + m[1], thread);
      if (target.owner && target.owner !== seller.email)
        await notifyAccount(env, target.owner, { kind: "admin-message",
          title: "✉️ رد من إدارة المتجر",
          body: "وصلتك رسالة من إدارة المتجر — افتحي مراسلة الإدارة لقراءتها",
          url: "#/dashboard/messages", eventKey: "msg:" + msg.id });
      return json({ ok: true, message: msg, messages: thread.list });
    }
    m = path.match(/^\/api\/admin\/messages\/([a-z0-9-]+)\/read$/);
    if (m && req.method === "POST") {
      const thread = (await getJSON(env, "msgs:" + m[1])) || { list: [] };
      for (const x of thread.list) if (x.from === "seller") x.readByAdmin = true;
      await putJSON(env, "msgs:" + m[1], thread);
      return json({ ok: true });
    }
    /* ---- moderation: admin may delete any violating listing ---- */
    if (path === "/api/admin/moderation" && req.method === "GET") {
      await sweepOrphans(env);
      const listed = await env.MATJARI.list({ prefix: "store:" });
      const audit = (await getJSON(env, "modaudit")) || [];
      const violations = {};
      for (const e of audit) violations[e.slug] = (violations[e.slug] || 0) + 1;
      const stores = [];
      for (const k of listed.keys.slice(0, 200)) {
        const slug = k.name.slice(6);
        if (slug === "demo") continue;
        const st = await getJSON(env, k.name);
        if (!st) continue;
        stores.push({ slug: st.slug, name: st.name, wilayat: st.wilayat || "",
          category: st.category || "", violations: violations[st.slug] || 0,
          products: (st.products || []).map(p => ({ id: p.id, name: p.name, price: p.price,
            desc: p.desc || "", photo: p.photo || "", emoji: p.emoji || "🛍️",
            available: !!p.available, featured: !!p.featured })) });
      }
      stores.sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
      return json({ ok: true, stores, audit: audit.slice(0, 100), reasons: MOD_REASONS,
        reports: ((await getJSON(env, "reports")) || []).slice(0, 50) });
    }
    m = path.match(/^\/api\/admin\/moderation\/([a-z0-9-]+)\/products\/([\w-]+)\/delete$/);
    if (m && req.method === "POST") {
      const reason = clean(body.reason, 60);
      const note = clean(body.note, 500);
      if (!MOD_REASONS.includes(reason)) return err("اختاري سبب حذف الإعلان أولًا");
      const target = await loadStore(env, m[1]);
      if (!target || target.demo) return err("المتجر غير موجود", 404);
      const i = (target.products || []).findIndex(x => x.id === m[2]);
      if (i < 0) return err("المنتج غير موجود، ربما حُذف من قبل", 404);
      const [removed] = target.products.splice(i, 1);
      removeProductRatings(target, removed.id);
      target.removedListings = [...(target.removedListings || []),
        { key: listingKey(removed.name, removed.price), name: removed.name,
          price: removed.price, reason, at: new Date().toISOString() }].slice(-100);
      const notice = { id: uid("ntc_"), kind: "listing-removed",
        text: "حذفت إدارة المتجر إعلان «" + removed.name + "» من متجرك لسبب: " + reason +
          (note ? " — " + note : "") +
          ". لا يمكن إعادة نشر نفس الإعلان دون تغيير؛ عدّليه بما يزيل المخالفة أو راسلي الإدارة من تبويب «مراسلة الإدارة».",
        at: new Date().toISOString() };
      target.notices = [...(target.notices || []), notice].slice(-20);
      await saveStore(env, target);
      const thread = (await getJSON(env, "msgs:" + target.slug)) || { list: [] };
      thread.list.push({ id: uid("msg_"), from: "admin", text: notice.text,
        at: notice.at, readByAdmin: true, readBySeller: false });
      thread.list = thread.list.slice(-200);
      await putJSON(env, "msgs:" + target.slug, thread);
      const audit = (await getJSON(env, "modaudit")) || [];
      audit.unshift({ action: "delete-listing", byRole: "admin", slug: target.slug,
        storeName: target.name, productId: removed.id, productName: removed.name,
        reason, note, at: notice.at });
      await putJSON(env, "modaudit", audit.slice(0, 500));
      if (target.owner && target.owner !== seller.email)
        await notifyAccount(env, target.owner, { kind: "listing-removed",
          title: "🛡️ حذفت إدارة المتجر إعلانًا مخالفًا",
          body: "حُذف إعلان «" + removed.name + "» لسبب: " + reason + " — التفاصيل في مراسلة الإدارة",
          url: "#/dashboard/messages", eventKey: "mod:" + notice.id });
      return json({ ok: true, removed: { id: removed.id, name: removed.name } });
    }
    return err("غير موجود", 404);
  }
  if (path === "/api/store" && req.method === "PUT") {
    if (body.name !== undefined) store.name = clean(body.name, 80) || store.name;
    if (body.whatsapp !== undefined) {
      const w = clean(body.whatsapp, 20).replace(/\D/g, "");
      if (w.length < 8) return err("اكتب رقم واتساب صحيحًا");
      store.whatsapp = w.startsWith("968") ? w : "968" + w.replace(/^0+/, "");
    }
    if (body.wilayat !== undefined) store.wilayat = clean(body.wilayat, 60);
    if (body.deliveryNote !== undefined) store.deliveryNote = clean(body.deliveryNote, 200);
    if (body.tagline !== undefined) store.tagline = clean(body.tagline, 140);
    if (body.deliveryFee !== undefined) store.deliveryFee = money(body.deliveryFee);
    if (body.deliveryEnabled !== undefined || body.pickupEnabled !== undefined) {
      const nextDelivery = body.deliveryEnabled !== undefined ? !!body.deliveryEnabled : store.deliveryEnabled !== false;
      const nextPickup = body.pickupEnabled !== undefined ? !!body.pickupEnabled : store.pickupEnabled !== false;
      if (!nextDelivery && !nextPickup)
        return err("فعّلي خدمة واحدة على الأقل: التوصيل أو الاستلام من المنزل");
      store.deliveryEnabled = nextDelivery;
      store.pickupEnabled = nextPickup;
    }
    if (body.pickupNote !== undefined) store.pickupNote = clean(body.pickupNote, 200);
    if (body.pickupMapUrl !== undefined) {
      const pickupMap = normalizePickupMapUrl(body.pickupMapUrl);
      if (pickupMap.error) return err(pickupMap.error);
      store.pickupMapUrl = pickupMap.url;
    }
    if (body.pickupMapPublic !== undefined) store.pickupMapPublic = !!body.pickupMapPublic;
    if (body.vatEnabled !== undefined) store.vatEnabled = !!body.vatEnabled;
    if (body.logo !== undefined) { if (!validImage(body.logo)) return err("الصورة كبيرة، جرّب صورة أصغر"); store.logo = body.logo || ""; }
    if (body.profilePhoto !== undefined) { if (!validImage(body.profilePhoto)) return err("الصورة الشخصية كبيرة، جرّبي صورة أصغر"); store.profilePhoto = body.profilePhoto || ""; }
    if (body.category !== undefined) store.category = validCategory(body.category);
    if (body.cover !== undefined) { if (!validCover(body.cover)) return err("صورة الغلاف كبيرة، جرّبي صورة أصغر"); store.cover = body.cover || ""; }
    await saveStore(env, store);
    await maybeReferralReward(env, seller, store);
    return json({ ok: true, store: publicStore(store, true) });
  }
  if (path === "/api/products" && req.method === "POST") {
    const name = clean(body.name, 100), price = money(body.price);
    if (!name) return err("اكتب اسم المنتج");
    if (!(price > 0)) return err("اكتب سعرًا صحيحًا بالريال");
    if (!validImage(body.photo)) return err("الصورة كبيرة، جرّب صورة أصغر");
    const ps = planState(store);
    store.products = store.products || [];
    if (body.available !== false && ps.cap !== null && activeProducts(store).length >= ps.cap)
      return err("وصلتِ حد باقتك (" + ps.cap + " منتجات نشطة في " + ps.label + "). رقّي اشتراكك من تبويب «الاشتراك» لعرض منتجات أكثر، أو أخفي منتجًا أولًا.", 403);
    if ((store.removedListings || []).some(r => r.key === listingKey(name, price)))
      return err("هذا الإعلان حذفته إدارة المتجر من قبل لمخالفة (" +
        (store.removedListings.find(r => r.key === listingKey(name, price)) || {}).reason +
        ")، فلا يمكن إعادة نشره كما هو. غيّري المنتج بما يزيل المخالفة أو راسلي الإدارة من تبويب «مراسلة الإدارة».", 403);
    const wantFeatured = !!body.featured;
    if (wantFeatured && store.products.filter(x => x.featured).length >= ps.featuredAllowance)
      return err(ps.featuredAllowance
        ? "باقتك تسمح بـ" + ps.featuredAllowance + " منتجات مميزة مثبّتة، ألغي تمييز منتج أولًا أو رقّي للذهبية."
        : "المنتجات المميزة المثبّتة من مزايا الفضية والذهبية، رقّي اشتراكك من تبويب «الاشتراك».", 403);
    const p = { id: uid("p_"), name, price, desc: clean(body.desc, 300), photo: body.photo || "", available: body.available !== false, emoji: clean(body.emoji, 4) || "🛍️", featured: wantFeatured };
    if (store.products.length >= 500) return err("وصلت حد المنتجات");
    store.products.push(p);
    await saveStore(env, store);
    await maybeReferralReward(env, seller, store);
    return json({ ok: true, product: p, store: publicStore(store) });
  }
  m = path.match(/^\/api\/products\/([\w-]+)$/);
  if (m && (req.method === "PUT" || req.method === "DELETE")) {
    const i = (store.products || []).findIndex(x => x.id === m[1]);
    if (i < 0) return err("المنتج غير موجود", 404);
    if (req.method === "DELETE") {
      const [removed] = store.products.splice(i, 1);
      removeProductRatings(store, removed.id);
    }
    else {
      const p = store.products[i];
      if (body.name !== undefined) p.name = clean(body.name, 100) || p.name;
      if (body.price !== undefined) { const pr = money(body.price); if (!(pr > 0)) return err("اكتب سعرًا صحيحًا"); p.price = pr; }
      if (body.desc !== undefined) p.desc = clean(body.desc, 300);
      if (body.available !== undefined && !!body.available && !p.available) {
        const ps = planState(store);
        if (ps.cap !== null && activeProducts(store).length >= ps.cap)
          return err("وصلتِ حد باقتك (" + ps.cap + " منتجات نشطة في " + ps.label + "). رقّي اشتراكك من تبويب «الاشتراك» لإظهار منتجات أكثر.", 403);
      }
      if (body.available !== undefined) p.available = !!body.available;
      if (body.featured !== undefined && !!body.featured && !p.featured) {
        const ps = planState(store);
        if (store.products.filter(x => x.featured).length >= ps.featuredAllowance)
          return err(ps.featuredAllowance
            ? "باقتك تسمح بـ" + ps.featuredAllowance + " منتجات مميزة مثبّتة، ألغي تمييز منتج أولًا أو رقّي للذهبية."
            : "المنتجات المميزة المثبّتة من مزايا الفضية والذهبية، رقّي اشتراكك من تبويب «الاشتراك».", 403);
      }
      if (body.featured !== undefined) p.featured = !!body.featured;
      if (body.emoji !== undefined) p.emoji = clean(body.emoji, 4) || p.emoji;
      if (body.photo !== undefined) { if (!validImage(body.photo)) return err("الصورة كبيرة"); p.photo = body.photo || ""; }
    }
    await saveStore(env, store);
    return json({ ok: true, store: publicStore(store) });
  }
  m = path.match(/^\/api\/orders\/([\w-]+)$/);
  if (m && req.method === "PATCH") {
    const orders = (await getJSON(env, "orders:" + seller.slug)) || [];
    const o = orders.find(x => x.id === m[1]);
    if (!o) return err("الطلب غير موجود", 404);
    if (body.status !== undefined) {
      if (!["new", "confirmed", "delivered", "cancelled"].includes(body.status)) return err("حالة غير صحيحة");
      o.status = body.status;
    }
    if (body.paid !== undefined) o.paid = !!body.paid;
    await putJSON(env, "orders:" + seller.slug, orders);
    return json({ ok: true, order: o, orders });
  }
  return err("غير موجود", 404);
}

export default {
  async fetch(req, env) {
    try { return await handle(env, req); }
    catch (e) { return err("حدث خطأ في الخادم، حاول مرة أخرى", 500); }
  },
  /* Daily cron: subscription expiry/grace/downgrade push notices. */
  async scheduled(event, env) {
    await sweepFounding(env);
    const listed = await env.MATJARI.list({ prefix: "store:" });
    for (const k of listed.keys.slice(0, 200)) {
      const slug = k.name.slice(6);
      if (slug === "demo") continue;
      const st = await getJSON(env, k.name);
      if (st) await checkPlanNotices(env, st);
    }
  },
};
