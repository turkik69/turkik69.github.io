"use strict";
/* «متجري» v1.0.4 — optional on-device background removal for product photos,
   same approach as «بادلني» v6.9: RMBG-1.4 (q8) via transformers.js pinned
   to a SINGLE WASM thread with no worker proxy (the configuration that runs
   on iPhone Safari without SharedArrayBuffer), IMG.LY ISNet as fallback.
   The photo never leaves the seller's device; only model files download
   once (~44MB) and are cached by the browser. Page CSP in index.html
   allows jsDelivr scripts, wasm compilation, and model downloads from
   Hugging Face / IMG.LY only — without it removal can never run (the
   Badilni v6.8 lesson). Result: transparent cut-out, edges firmed, stray
   blobs dropped, trimmed and centred on a clean frame, encoded small
   enough for the Worker/KV image limit (<260k data-URL chars). */
(function () {
  const MAX_DATA_URL = 240000;
  let segmenterPromise = null, imglyPromise = null, progressHandler = null;

  const isCutout = s => typeof s === "string" && /^data:image\/(webp|png)/.test(s);

  function loadSegmenter() {
    if (!segmenterPromise) {
      segmenterPromise = (async () => {
        const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js");
        env.allowLocalModels = false;
        env.backends.onnx.wasm.numThreads = 1; /* iOS Safari: no SharedArrayBuffer */
        env.backends.onnx.wasm.proxy = false;
        env.backends.onnx.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";
        return pipeline("background-removal", "briaai/RMBG-1.4", {
          dtype: "q8", device: "wasm",
          progress_callback: info => {
            if (!progressHandler) return;
            if (info && info.status === "progress" && info.total > 0)
              progressHandler("fetch:model", info.loaded || 0, info.total);
            else if (info && (info.status === "ready" || info.status === "done"))
              progressHandler("compute", 0, 0);
          },
        });
      })();
      segmenterPromise.catch(() => { segmenterPromise = null; });
    }
    return segmenterPromise;
  }
  function loadImgly() {
    if (!imglyPromise) {
      imglyPromise = import("https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm")
        .then(m => m.removeBackground || m.default);
      imglyPromise.catch(() => { imglyPromise = null; });
    }
    return imglyPromise;
  }
  const withTimeout = (p, ms) => Promise.race([p,
    new Promise((_, reject) => setTimeout(() => reject(new Error("bg-timeout")), ms))]);

  async function removeRmbg(input, onProgress) {
    progressHandler = onProgress || null;
    const segmenter = await withTimeout(loadSegmenter(), 180000);
    if (onProgress) onProgress("compute", 0, 0);
    const url = URL.createObjectURL(input);
    try {
      const out = await withTimeout(segmenter(url), 180000);
      const img = Array.isArray(out) ? out[0] : out;
      if (!img || typeof img.toBlob !== "function") throw new Error("bg-engine");
      return await img.toBlob("image/png");
    } finally { URL.revokeObjectURL(url); }
  }
  async function removeImgly(input, onProgress) {
    const removeBackground = await loadImgly();
    return withTimeout(removeBackground(input, {
      model: "isnet_quint8", device: "cpu",
      output: { format: "image/png", type: "foreground" },
      progress: (key, current, total) => { if (onProgress) onProgress(key, current, total); },
    }), 180000);
  }
  function errorReason(err) {
    const msg = String((err && (err.message || err.name)) || err || "").toLowerCase();
    if (msg.includes("no-subject")) return "subject";
    if (msg.includes("bg-timeout") || msg.includes("timeout")) return "timeout";
    if (msg.includes("memory") || msg.includes("allocation") || msg.includes("oom") || msg.includes("abort")) return "memory";
    if (msg.includes("fetch") || msg.includes("network") || msg.includes("load") || msg.includes("import") || msg.includes("chunk")) return "download";
    return "engine";
  }
  async function scaledBlob(file, maxSide) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch (_) {
      const url = URL.createObjectURL(file);
      try {
        bitmap = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = url;
        });
        bitmap.width = bitmap.naturalWidth; bitmap.height = bitmap.naturalHeight;
      } finally { setTimeout(() => URL.revokeObjectURL(url), 4000); }
    }
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    const blob = await new Promise(r => canvas.toBlob(r, "image/jpeg", 0.9));
    if (!blob) throw new Error("encode");
    return blob;
  }
  const blobToDataUrl = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
  /* Encode the transparent frame small enough for Worker/KV storage:
     WebP first (quality, then size), PNG smaller and smaller as fallback
     for browsers without WebP encoding. Never returns an oversized URL. */
  async function encodeFrame(frame) {
    for (const scale of [1, 0.85, 0.7, 0.55, 0.42]) {
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(frame.width * scale));
      c.height = Math.max(1, Math.round(frame.height * scale));
      const cx = c.getContext("2d");
      cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = "high";
      cx.drawImage(frame, 0, 0, c.width, c.height);
      for (const q of [0.92, 0.85, 0.78, 0.7]) {
        const blob = await new Promise(r => c.toBlob(r, "image/webp", q));
        if (!blob || blob.type !== "image/webp") break;
        const url = await blobToDataUrl(blob);
        if (url.length < MAX_DATA_URL) return url;
      }
      const png = await new Promise(r => c.toBlob(r, "image/png"));
      if (png) {
        const url = await blobToDataUrl(png);
        if (url.length < MAX_DATA_URL) return url;
      }
    }
    throw new Error("encode");
  }
  async function polishCutout(cutBlob, frameW, frameH) {
    const bitmap = await createImageBitmap(cutBlob);
    const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
    const W = Math.max(1, Math.round(bitmap.width * scale));
    const H = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
    const cx = canvas.getContext("2d", { willReadFrequently: true });
    cx.drawImage(bitmap, 0, 0, W, H);
    if (bitmap.close) bitmap.close();
    const img = cx.getImageData(0, 0, W, H), d = img.data;
    let covered = 0;
    for (let i = 3; i < d.length; i += 4) {
      const a = d[i] / 255;
      d[i] = Math.max(0, Math.min(1, (a - 0.32) / 0.45)) * 255; /* firmer, cleaner edges, less halo */
      if (d[i] > 12) covered++;
    }
    const coverage = covered / (W * H);
    if (coverage < 0.01 || coverage > 0.985) throw new Error("no-subject");
    cx.putImageData(img, 0, 0);
    /* Keep substantial connected subjects only; drop stray background blobs.
       Components >=12% of the largest stay, so a pair/set survives. */
    const MW = 256, MH = Math.max(1, Math.round(256 * H / W));
    const mc = document.createElement("canvas"); mc.width = MW; mc.height = MH;
    const mx = mc.getContext("2d", { willReadFrequently: true });
    mx.drawImage(canvas, 0, 0, MW, MH);
    const md = mx.getImageData(0, 0, MW, MH).data;
    const lab = new Int32Array(MW * MH).fill(-1);
    let best = -1, bestSize = 0, cur = 0; const compSizes = [];
    for (let p = 0; p < MW * MH; p++) {
      if (md[p * 4 + 3] < 110 || lab[p] >= 0) continue;
      const stack = [p]; lab[p] = cur; let size = 0;
      while (stack.length) {
        const q = stack.pop(); size++;
        const x = q % MW, y = (q / MW) | 0;
        const nb = [x > 0 ? q - 1 : -1, x < MW - 1 ? q + 1 : -1, y > 0 ? q - MW : -1, y < MH - 1 ? q + MW : -1];
        for (const n of nb) if (n >= 0 && lab[n] < 0 && md[n * 4 + 3] >= 110) { lab[n] = cur; stack.push(n); }
      }
      compSizes[cur] = size;
      if (size > bestSize) { bestSize = size; best = cur; }
      cur++;
    }
    if (best >= 0 && cur > 1) {
      const keep = document.createElement("canvas"); keep.width = MW; keep.height = MH;
      const kx = keep.getContext("2d");
      const kd = kx.createImageData(MW, MH);
      for (let p = 0; p < MW * MH; p++) {
        kd.data[p * 4] = kd.data[p * 4 + 1] = kd.data[p * 4 + 2] = 255;
        kd.data[p * 4 + 3] = (lab[p] >= 0 && compSizes[lab[p]] >= bestSize * 0.12) ? 255 : 0;
      }
      kx.putImageData(kd, 0, 0);
      cx.globalCompositeOperation = "destination-in";
      cx.imageSmoothingEnabled = true;
      cx.drawImage(keep, 0, 0, W, H);
      cx.globalCompositeOperation = "source-over";
    }
    /* Trim transparent margins, centre large on a clean transparent frame;
       the product card's soft sand background shows through. */
    const finalData = cx.getImageData(0, 0, W, H).data;
    let minX = W, minY = H, maxX = -1, maxY = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (finalData[(y * W + x) * 4 + 3] > 12) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) throw new Error("no-subject");
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const pad = 0.055;
    const fit = Math.min(frameW * (1 - pad * 2) / bw, frameH * (1 - pad * 2) / bh);
    const dw = Math.round(bw * fit), dh = Math.round(bh * fit);
    const frame = document.createElement("canvas"); frame.width = frameW; frame.height = frameH;
    const fx = frame.getContext("2d");
    fx.imageSmoothingEnabled = true; fx.imageSmoothingQuality = "high";
    fx.drawImage(canvas, minX, minY, bw, bh, Math.round((frameW - dw) / 2), Math.round((frameH - dh) / 2), dw, dh);
    return encodeFrame(frame);
  }
  async function cleanPhoto(file, onProgress, attempt, frameW, frameH) {
    let input = file;
    try { input = await scaledBlob(file, attempt > 0 ? 768 : 1024); } catch (_) {}
    const engines = [removeRmbg, removeImgly];
    let lastError = null;
    for (let i = 0; i < engines.length; i++) {
      try {
        const cut = await engines[i](input, onProgress);
        return await polishCutout(cut, frameW, frameH);
      } catch (err) {
        lastError = err;
        if (i + 1 < engines.length && onProgress) onProgress("retry-engine", 0, 0);
      }
    }
    throw lastError || new Error("bg-engine");
  }

  /* Ask sheet, like Badilni: remove / keep as photographed / cancel,
     then progress, before-after compare, and a graceful error sheet.
     Resolves {action:"clean", dataUrl} | {action:"original"} | {action:"skip"}.
     On skip/error-keep the caller keeps whatever photo it already had. */
  function ask(file, opts = {}) {
    const isLogo = opts.kind === "logo";
    const frameW = isLogo ? 900 : 1100, frameH = isLogo ? 900 : 825;
    const noun = isLogo ? "شعار متجرك" : "صورة منتجك";
    return new Promise(resolve => {
      const originalUrl = URL.createObjectURL(file);
      let cleanDataUrl = "", settled = false, attempt = 0;
      const overlay = document.createElement("div");
      overlay.className = "bg-choice-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", "تفريغ خلفية " + noun);
      document.body.appendChild(overlay);
      const finish = value => {
        if (settled) return; settled = true;
        overlay.remove();
        URL.revokeObjectURL(originalUrl);
        resolve(value);
      };
      function showAsk() {
        overlay.innerHTML = `<div class="bg-choice-sheet">
          <h3>كيف تريدين عرض ${noun}؟</h3>
          <div class="bg-choice-preview"><img src="${originalUrl}" alt="${noun} كما صُوّرت"></div>
          <button type="button" class="bg-choice-primary" id="bg-remove">✨ تفريغ الخلفية وعرضه نظيفًا</button>
          <button type="button" class="bg-choice-ghost" id="bg-keep">تركها كما صُوّرت</button>
          <p class="bg-choice-note">التفريغ يتم على جهازك، ولا تُرسل صورتك إلى أي خدمة خارجية. أول مرة تُنزَّل أداة التفريغ (نحو ٤٤ ميجا) وتُحفظ على جهازك، فيُفضَّل الواي فاي؛ بعدها تصير أسرع.</p>
          <button type="button" class="bg-choice-skip" id="bg-skip">إلغاء هذه الصورة</button>
        </div>`;
        overlay.querySelector("#bg-keep").onclick = () => finish({ action: "original" });
        overlay.querySelector("#bg-skip").onclick = () => finish({ action: "skip" });
        overlay.querySelector("#bg-remove").onclick = showProcessing;
      }
      async function showProcessing() {
        overlay.innerHTML = `<div class="bg-choice-sheet">
          <h3>جارٍ تفريغ الخلفية…</h3>
          <div class="bg-choice-preview"><img src="${originalUrl}" alt="${noun}"></div>
          <div class="bg-choice-bar"><i id="bg-bar-fill"></i></div>
          <p class="bg-choice-note" id="bg-progress-text">نجهّز أداة التفريغ على جهازك…</p>
        </div>`;
        const fill = overlay.querySelector("#bg-bar-fill");
        const text = overlay.querySelector("#bg-progress-text");
        try {
          cleanDataUrl = await cleanPhoto(file, (key, current, totalBytes) => {
            if (totalBytes > 0) {
              const pct = Math.min(100, Math.round(current / totalBytes * 100));
              if (fill) fill.style.width = pct + "%";
              if (text) text.textContent = String(key).startsWith("fetch")
                ? "ننزّل أداة التفريغ لأول مرة (" + pct + "٪) — بعدها تصير أسرع…"
                : "نفرّغ الخلفية على جهازك (" + pct + "٪)…";
            } else if (text) {
              text.textContent = key === "retry-engine"
                ? "تعذّرت الطريقة الأولى، نجرّب طريقة ثانية على جهازك…"
                : "نفرّغ الخلفية على جهازك، قد تأخذ العملية ثوانٍ… لا تغلقي التطبيق";
            }
          }, attempt, frameW, frameH);
          if (fill) fill.style.width = "100%";
          showCompare();
        } catch (err) { showError(err); }
      }
      function showCompare() {
        overlay.innerHTML = `<div class="bg-choice-sheet">
          <h3>هذه ${noun} بدون خلفية ✨</h3>
          <div class="bg-compare">
            <figure><img src="${originalUrl}" alt="قبل تفريغ الخلفية"><figcaption>قبل</figcaption></figure>
            <figure class="clean"><img src="${cleanDataUrl}" alt="بعد تفريغ الخلفية"><figcaption>بعد</figcaption></figure>
          </div>
          <button type="button" class="bg-choice-primary" id="bg-accept">اعتماد الصورة النظيفة</button>
          <button type="button" class="bg-choice-ghost" id="bg-use-original">استخدام الأصلية كما هي</button>
          <p class="bg-choice-note">إذا لم تعجبك النتيجة، الأصلية ما زالت متاحة ولن تخسريها.</p>
        </div>`;
        overlay.querySelector("#bg-accept").onclick = () => finish({ action: "clean", dataUrl: cleanDataUrl });
        overlay.querySelector("#bg-use-original").onclick = () => finish({ action: "original" });
      }
      function showError(err) {
        const reasons = {
          download: "السبب: تعذّر تنزيل أداة التفريغ. تحققي من الاتصال وجرّبي على الواي فاي، فالتنزيل يحدث أول مرة فقط.",
          memory: "السبب: ذاكرة الجهاز لم تكفِ لهذه الصورة. إعادة المحاولة تصغّر الصورة أكثر قبل المعالجة.",
          timeout: "السبب: العملية أخذت وقتًا أطول من المعتاد على هذا الجهاز. إعادة المحاولة تصغّر الصورة أكثر.",
          subject: "السبب: لم نتمكن من تمييز المنتج عن الخلفية بوضوح. جرّبي صورة يكون فيها المنتج قريبًا ويملأ الإطار.",
          engine: "السبب: تعذّر تشغيل أداة التفريغ على هذا المتصفح هذه المرة. إعادة المحاولة تبدأ من جديد بصورة أصغر.",
        };
        overlay.innerHTML = `<div class="bg-choice-sheet">
          <h3>تعذّر تفريغ الخلفية هذه المرة</h3>
          <div class="bg-choice-preview"><img src="${originalUrl}" alt="${noun}"></div>
          <p class="bg-choice-note">${reasons[errorReason(err)] || reasons.engine} أو استخدمي الأصلية كما هي، فلن تخسري صورتك.</p>
          <button type="button" class="bg-choice-primary" id="bg-retry">إعادة المحاولة</button>
          <button type="button" class="bg-choice-ghost" id="bg-use-original">استخدام الأصلية كما هي</button>
          <button type="button" class="bg-choice-skip" id="bg-skip">إلغاء هذه الصورة</button>
        </div>`;
        overlay.querySelector("#bg-retry").onclick = () => {
          attempt++; segmenterPromise = null; imglyPromise = null; showProcessing();
        };
        overlay.querySelector("#bg-use-original").onclick = () => finish({ action: "original" });
        overlay.querySelector("#bg-skip").onclick = () => finish({ action: "skip" });
      }
      showAsk();
    });
  }

  window.MatjariBg = { ask, isCutout };
})();
