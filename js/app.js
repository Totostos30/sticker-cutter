/* Крой — сборка экрана и вся логика сохранения */
(function (K) {
  "use strict";

  const U = K.util;
  const store = K.store;
  const fs = K.fs;
  const crop = K.crop;
  const images = K.images;

  const d = (id) => document.getElementById(id);

  const dom = {
    stage: d("stage"),
    wrap: d("stage-wrap"),
    hint: d("stage-hint"),
    empty: d("empty"),
    emptyNote: d("empty-note"),
    emptyPick: d("empty-pick"),
    loadDemo: d("load-demo"),
    resume: d("resume"),
    pickIn: d("pick-in"),
    pickOut: d("pick-out"),
    inName: d("in-name"),
    outName: d("out-name"),
    counterNow: d("counter-now"),
    counterAll: d("counter-all"),
    progress: d("progress-bar"),
    togglePages: d("toggle-pages"),
    toggleFormat: d("toggle-format"),
    openHelp: d("open-help"),
    help: d("dlg-help"),
    panelFormat: d("panel-format"),
    panelPages: d("panel-pages"),
    list: d("page-list"),
    pagesEmpty: d("pages-empty"),
    saveAll: d("save-all"),
    selCount: d("sel-count"),
    saveNext: d("save-next"),
    skip: d("skip"),
    fileName: d("file-name"),
    fileSize: d("file-size"),
    zoomIn: d("zoom-in"),
    zoomOut: d("zoom-out"),
    zoomFit: d("zoom-fit"),
    zoomLabel: d("zoom-label"),
    previewPlate: d("preview-plate"),
    previewList: d("preview-list"),
    stopServer: d("stop-server"),
    radius: d("radius"),
    radiusValue: d("radius-value"),
    outlineOn: d("outline-on"),
    outlineDetail: d("outline-detail"),
    outlineColors: d("outline-colors"),
    outlineWidth: d("outline-width"),
    outlineValue: d("outline-value"),
    outlineCustom: d("outline-custom"),
    pad: d("pad"),
    padValue: d("pad-value"),
    ratios: d("ratios"),
    sizeMode: d("size-mode"),
    sizeValue: d("size-value"),
    formatSeg: d("format"),
    naming: d("naming"),
    shadowOn: d("shadow-on"),
    overwriteOn: d("overwrite-on"),
    toasts: d("toasts"),
  };

  const state = {
    entries: [],
    index: -1,
    inputHandle: null,
    outputHandle: null,
    bitmap: null,
    busy: false,
    seenDraw: false,
    demo: false,
    folderKey: null,
  };

  let stage = null;
  let pickFailed = false;
  let previewQueued = false;
  let lastPreviewAt = 0;
  let chromeQueued = false;

  /* ------------------------------ мелочи ------------------------------ */

  const settings = store.settings;

  function pageName(entry) {
    return U.sanitizeFileName(U.stemOf(entry.path).replace(/[\\/]+/g, "-"));
  }

  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }

  function toast(text, kind, ms) {
    const el = document.createElement("div");
    el.className = "toast" + (kind === "warn" ? " is-warn" : kind === "error" ? " is-error" : "");
    const dot = document.createElement("i");
    dot.className = "tdot";
    const span = document.createElement("span");
    span.textContent = text;
    el.append(dot, span);
    dom.toasts.appendChild(el);
    while (dom.toasts.children.length > 3) dom.toasts.firstElementChild.remove();
    const life = ms === undefined ? 2800 : ms;
    if (life > 0) {
      setTimeout(() => {
        el.classList.add("is-out");
        setTimeout(() => el.remove(), 220);
      }, life);
    }
    return el;
  }

  function toastProgress(text) {
    const el = toast(text, "ok", 0);
    return {
      set(value) {
        el.lastElementChild.textContent = value;
      },
      close() {
        el.classList.add("is-out");
        setTimeout(() => el.remove(), 220);
      },
    };
  }

  function setSliderFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const v = Number(input.value) || 0;
    const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--fill", pct.toFixed(1) + "%");
  }

  function setChecked(container, btn) {
    for (const b of container.querySelectorAll('[role="radio"]')) {
      b.setAttribute("aria-checked", String(b === btn));
    }
  }

  const radioGroups = [];

  function syncRoving(group, selector) {
    if (!group) return;
    const items = [...group.querySelectorAll(selector)];
    if (!items.length) return;
    const checked = items.find((b) => b.getAttribute("aria-checked") === "true") || items[0];
    for (const b of items) b.tabIndex = b === checked ? 0 : -1;
  }

  function wireRadioGroup(group, selector) {
    if (!group) return;
    radioGroups.push([group, selector]);
    syncRoving(group, selector);
    group.addEventListener("keydown", (e) => {
      const items = [...group.querySelectorAll(selector)];
      const i = items.indexOf(document.activeElement);
      if (i < 0) return;
      const dir =
        e.key === "ArrowRight" || e.key === "ArrowDown"
          ? 1
          : e.key === "ArrowLeft" || e.key === "ArrowUp"
            ? -1
            : 0;
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      const next = items[(i + dir + items.length) % items.length];
      next.focus();
      next.click();
      syncRoving(group, selector);
    });
    group.addEventListener("click", () => syncRoving(group, selector), true);
  }

  function ratioValue() {
    if (!settings.ratio || settings.ratio === "free") return null;
    const parts = String(settings.ratio).split(":");
    const w = Number(parts[0]);
    const h = Number(parts[1]);
    if (!w || !h) return null;
    return w / h;
  }

  /* ------------------------------ настройки ------------------------------ */

  function renderSettings() {
    for (const btn of dom.ratios.querySelectorAll("[data-ratio]")) {
      btn.setAttribute("aria-checked", String(btn.dataset.ratio === settings.ratio));
    }
    dom.radius.value = settings.radius;
    dom.radiusValue.textContent = U.fmtPx(settings.radius);

    dom.outlineOn.setAttribute("aria-checked", String(!!settings.outline));
    dom.outlineDetail.classList.toggle("is-off", !settings.outline);
    dom.outlineWidth.value = settings.outlineWidth;
    dom.outlineWidth.disabled = !settings.outline;
    dom.outlineValue.textContent = U.fmtPx(settings.outlineWidth);

    for (const sw of dom.outlineColors.querySelectorAll("[data-color]")) {
      const picked = String(settings.outlineColor).toLowerCase() === sw.dataset.color.toLowerCase();
      sw.setAttribute("aria-checked", String(picked));
      sw.classList.toggle("is-picked", picked);
    }
    const customSwatch = dom.outlineCustom.closest(".swatch");
    const isPreset = ["#ffffff", "#14171a"].includes(String(settings.outlineColor).toLowerCase());
    customSwatch.classList.toggle("is-picked", !isPreset);
    customSwatch.style.setProperty("--c", settings.outlineColor);
    if (!isPreset) dom.outlineCustom.value = settings.outlineColor;

    dom.pad.value = settings.pad;
    dom.padValue.textContent = U.fmtPx(settings.pad);

    for (const btn of dom.sizeMode.querySelectorAll("[data-size]")) {
      btn.setAttribute("aria-checked", String(btn.dataset.size === (settings.sizeMode || "auto")));
    }
    for (const btn of dom.formatSeg.querySelectorAll("[data-format]")) {
      btn.setAttribute("aria-checked", String(btn.dataset.format === settings.format));
    }

    dom.sizeValue.value = settings.sizeValue || "";
    dom.sizeValue.disabled = (settings.sizeMode || "auto") === "auto";
    dom.naming.value = settings.naming;
    dom.shadowOn.setAttribute("aria-checked", String(!!settings.shadow));
    dom.overwriteOn.setAttribute("aria-checked", String(!!settings.overwrite));

    setSliderFill(dom.radius);
    setSliderFill(dom.outlineWidth);
    setSliderFill(dom.pad);

    for (const [group, selector] of radioGroups) syncRoving(group, selector);
    stage.setSettings(settings);
    stage.setRatio(ratioValue());
    schedulePreview();
  }

  function settingsChanged() {
    store.save();
    renderSettings();
  }

  function wireSettings() {
    wireRadioGroup(dom.ratios, "[data-ratio]");
    wireRadioGroup(dom.outlineColors, "[data-color]");
    wireRadioGroup(dom.sizeMode, "[data-size]");
    wireRadioGroup(dom.formatSeg, "[data-format]");

    dom.ratios.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ratio]");
      if (!btn) return;
      setChecked(dom.ratios, btn);
      settings.ratio = btn.dataset.ratio;
      stage.setRatio(ratioValue());
      settingsChanged();
    });

    dom.radius.addEventListener("input", () => {
      settings.radius = Number(dom.radius.value);
      dom.radiusValue.textContent = U.fmtPx(settings.radius);
      setSliderFill(dom.radius);
      stage.setSettings(settings);
      schedulePreview();
      store.save();
    });

    dom.outlineOn.addEventListener("click", () => {
      settings.outline = !settings.outline;
      settingsChanged();
    });

    dom.outlineWidth.addEventListener("input", () => {
      settings.outlineWidth = Number(dom.outlineWidth.value);
      dom.outlineValue.textContent = U.fmtPx(settings.outlineWidth);
      setSliderFill(dom.outlineWidth);
      schedulePreview();
      store.save();
    });

    dom.outlineColors.addEventListener("click", (e) => {
      const sw = e.target.closest("[data-color]");
      if (!sw) return;
      settings.outlineColor = sw.dataset.color;
      settingsChanged();
    });

    dom.outlineCustom.addEventListener("input", () => {
      settings.outlineColor = dom.outlineCustom.value;
      settingsChanged();
    });

    dom.pad.addEventListener("input", () => {
      settings.pad = Number(dom.pad.value);
      dom.padValue.textContent = U.fmtPx(settings.pad);
      setSliderFill(dom.pad);
      schedulePreview();
      store.save();
    });

    dom.sizeMode.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-size]");
      if (!btn) return;
      setChecked(dom.sizeMode, btn);
      settings.sizeMode = btn.dataset.size;
      settingsChanged();
    });

    dom.formatSeg.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-format]");
      if (!btn) return;
      setChecked(dom.formatSeg, btn);
      settings.format = btn.dataset.format;
      settingsChanged();
    });

    dom.sizeValue.addEventListener("change", () => {
      const v = Math.round(Number(dom.sizeValue.value) || 0);
      settings.sizeValue = v > 0 ? U.clamp(v, 16, 4096) : 512;
      dom.sizeValue.value = settings.sizeValue;
      settingsChanged();
    });

    dom.naming.addEventListener("change", () => {
      settings.naming = dom.naming.value.trim() || "{name}_{i}";
      dom.naming.value = settings.naming;
      settingsChanged();
    });

    dom.shadowOn.addEventListener("click", () => {
      settings.shadow = !settings.shadow;
      settingsChanged();
    });

    dom.overwriteOn.addEventListener("click", () => {
      settings.overwrite = !settings.overwrite;
      settingsChanged();
    });
  }

  /* ------------------------------ предпросмотр ------------------------------ */

  /** Каждое действие продлевает жизнь серверу: раз в 25 секунд, не чаще. */
  function startHeartbeat() {
    if (!location.protocol.startsWith("http")) return;
    let last = 0;
    const ping = () => {
      const now = Date.now();
      if (now - last < 25000) return;
      last = now;
      fetch("/ping", { cache: "no-store" }).catch(() => {});
    };
    ping();
    for (const name of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) {
      window.addEventListener(name, ping, { passive: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        last = 0;
        ping();
      }
    });
  }

  function schedulePreview() {
    if (previewQueued) return;
    previewQueued = true;
    const run = () => {
      previewQueued = false;
      lastPreviewAt = performance.now();
      updatePreview();
    };
    const wait = Math.max(0, 60 - (performance.now() - lastPreviewAt));
    if (wait > 0) setTimeout(run, wait);
    else requestAnimationFrame(run);
  }

  /* Все области страницы — столбиком, каждая в том виде, в каком уйдёт в файл. */
  function updatePreview() {
    const page = currentPage();
    const sels = page ? page.sels : [];
    const usable = sels.filter((s) => s.w > 2 && s.h > 2);
    if (!state.bitmap || !usable.length) {
      if (dom.previewList.childElementCount) dom.previewList.replaceChildren();
      dom.previewPlate.classList.remove("is-filled");
      return;
    }

    const items = new Map([...dom.previewList.children].map((el) => [el.dataset.id, el]));
    for (const [id, el] of items) {
      if (!usable.some((s) => s.id === id)) {
        el.remove();
        items.delete(id);
      }
    }

    usable.forEach((sel, index) => {
      let item = items.get(sel.id);
      if (!item) {
        item = document.createElement("div");
        item.className = "preview-item";
        item.dataset.id = sel.id;
        item.setAttribute("role", "listitem");
        item.innerHTML = '<span class="preview-number"></span><canvas></canvas>';
        items.set(sel.id, item);
      }
      dom.previewList.appendChild(item);
      item.classList.toggle("is-active", sel.id === stage.selectedId);
      item.querySelector(".preview-number").textContent = String(index + 1);

      const signature = [
        sel.x, sel.y, sel.w, sel.h,
        settings.radius, settings.pad, settings.outline, settings.outlineWidth,
        settings.outlineColor, settings.sizeMode, settings.sizeValue, settings.shadow,
      ].join("|");
      if (item.dataset.signature === signature) return;
      item.dataset.signature = signature;

      const rendered = crop.render(state.bitmap, sel, settings, 96);
      const canvas = item.querySelector("canvas");
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(rendered, 0, 0);
      item.setAttribute("aria-label", "Стикер " + (index + 1) + ": " + rendered.width + " на " + rendered.height + " пикселей");
    });

    dom.previewPlate.classList.add("is-filled");
  }

  /* ------------------------------ папки ------------------------------ */

  function setChip(button, valueEl, name) {
    button.classList.toggle("is-set", !!name);
    valueEl.textContent = name || "не выбрана";
  }

  async function pickInput() {
    if (!fs.supported) {
      noApiMessage();
      return;
    }
    try {
      const handle = await fs.pick("read");
      await fs.remember({ in: handle });
      await openFolder(handle);
    } catch (err) {
      if (err.code === "abort" || err.code === "AbortError") return;
      if (location.protocol === "file:") {
        noApiMessage();
        return;
      }
      toast("Не удалось открыть папку: " + (err.message || err.name), "error", 4200);
    }
  }

  async function pickOutput() {
    if (!fs.supported) {
      noApiMessage();
      pickFailed = true;
      return false;
    }
    try {
      const handle = await fs.pick("readwrite");
      state.outputHandle = handle;
      setChip(dom.pickOut, dom.outName, handle.name);
      await fs.remember({ out: handle });
      return true;
    } catch (err) {
      if (err.code === "abort" || err.code === "AbortError") return false;
      pickFailed = true;
      toast("Не удалось выбрать папку для стикеров: " + (err.message || err.name), "error", 4200);
      return false;
    }
  }

  function noApiMessage() {
    dom.emptyNote.classList.remove("is-hint");
    const text = location.protocol === "file:"
      ? "Браузер не даёт доступ к папкам с file://. Запустите start.cmd — откроется тот же сайт по адресу 127.0.0.1, где всё работает."
      : "Этот браузер не умеет работать с папками. Откройте сайт в Chrome или Edge.";
    dom.emptyNote.textContent = text;
    toast(text, "warn", 6000);
  }

  function folderKeyFor(handle, entries) {
    const signature = entries.map((e) => e.path).join("\u0001");
    let hash = 0;
    for (let i = 0; i < signature.length; i++) hash = (hash * 31 + signature.charCodeAt(i)) | 0;
    return handle.name + "|" + entries.length + "|" + (hash >>> 0).toString(36);
  }

  async function openFolder(handle) {
    const entries = await fs.scan(handle);
    state.inputHandle = handle;
    state.demo = false;
    setChip(dom.pickIn, dom.inName, handle.name);
    if (!entries.length) {
      dom.emptyNote.textContent = "В этой папке нет изображений: нужен PNG, JPG, WebP, GIF, BMP или AVIF. Выберите другую.";
      toast("В папке нет изображений", "warn");
      return;
    }
    await setEntries(entries, folderKeyFor(handle, entries));
    toast(`Открыто ${entries.length} ${plural(entries.length, "изображение", "изображения", "изображений")}`);
  }

  async function setEntries(entries, key) {
    state.entries = entries;
    state.folderKey = key;
    store.loadWork(key);
    document.body.dataset.state = entries.length ? "pages" : "empty";
    dom.pagesEmpty.hidden = entries.length > 0;
    renderPageList();
    let start = 0;
    if (store.work.last) {
      const i = entries.findIndex((e) => e.path === store.work.last);
      if (i > 0) start = i;
    }
    await goTo(start);
    updateChrome();
    dom.stage.focus({ preventScroll: true });
  }

  function demoEntries() {
    const names = ["sample-01.png", "sample-02.png", "sample-03.png"];
    return names.map((name) => ({ path: name, name, url: "samples/" + name }));
  }

  async function loadDemo() {
    state.demo = true;
    state.inputHandle = null;
    state.outputHandle = null;
    setChip(dom.pickIn, dom.inName, "Пример");
    setChip(dom.pickOut, dom.outName, "");
    await setEntries(demoEntries(), "demo");
    toast("Это пример: полоса комикса, афиша и лист наклеек. Свою папку с изображениями можно выбрать в шапке.");
  }

  /* ------------------------------ страницы ------------------------------ */

  function currentEntry() {
    return state.entries[state.index] || null;
  }

  function currentPage() {
    const entry = currentEntry();
    if (!entry) return null;
    return store.page(entry.path);
  }

  async function goTo(index) {
    if (!state.entries.length) return;
    const i = U.clamp(index, 0, state.entries.length - 1);
    const entry = state.entries[i];
    state.index = i;
    store.work.last = entry.path;
    store.saveWork();

    stage.clear();
    if (state.bitmap && state.bitmap.close) state.bitmap.close();
    state.bitmap = null;

    dom.fileName.textContent = entry.path;
    dom.fileSize.textContent = "";

    const page = store.page(entry.path);
    dom.wrap.classList.add("is-loading");
    try {
      const bmp = await images.loadBitmap(entry);
      state.bitmap = bmp;
      stage.setImage(bmp, {
        width: bmp.width,
        height: bmp.height,
        sels: page.sels,
        page,
      });
      stage.setRatio(ratioValue());
      dom.fileSize.textContent = `${bmp.width} × ${bmp.height}`;
      dom.stage.setAttribute(
        "aria-label",
        `Изображение ${entry.path}, ${bmp.width} на ${bmp.height} пикселей. Протяните мышью, чтобы выделить область, или нажмите N`
      );
    } catch (err) {
      toast("Не удалось открыть «" + entry.name + "»", "error");
    } finally {
      dom.wrap.classList.remove("is-loading");
    }

    updateChrome();
    schedulePreview();
    const row = dom.list.children[i];
    if (row) {
      row.scrollIntoView({ block: "nearest" });
    }
    const sel = stage.getSel(stage.selectedId);
    dom.hint.classList.toggle("is-hidden", !!(page.sels.length || sel || state.seenDraw));
  }

  async function next() {
    if (state.index >= state.entries.length - 1) {
      toast("Это последнее изображение");
      return;
    }
    await goTo(state.index + 1);
  }

  /** Пропустить изображение: отметить обработанным и перейти дальше. */
  async function skipCurrent() {
    const page = currentPage();
    if (page && !page.done) {
      page.skipped = true;
      store.saveWork();
      updateRow(state.index);
      updateChrome();
    }
    await next();
  }

  async function prev() {
    if (state.index <= 0) return;
    await goTo(state.index - 1);
  }

  function updateChrome() {
    if (chromeQueued) return;
    chromeQueued = true;
    requestAnimationFrame(() => {
      chromeQueued = false;
      paintChrome();
    });
  }

  function paintChrome() {
    const total = state.entries.length;
    const now = total ? state.index + 1 : 0;
    dom.counterNow.textContent = total ? U.pad(now, 2) : "—";
    dom.counterAll.textContent = total ? U.pad(total, 2) : "—";

    const counts = store.counts();
    let processed = 0;
    for (const item of state.entries) {
      const p = store.work.pages[item.path];
      if (p && (p.done || p.skipped)) processed++;
    }
    const ratio = total ? processed / total : 0;
    dom.progress.style.width = (ratio * 100).toFixed(1) + "%";
    const bar = dom.progress.closest(".progress");
    if (bar) bar.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    const counter = dom.counterNow.closest(".counter");
    if (counter) {
      counter.setAttribute("aria-label", total ? `Изображение ${now} из ${total}` : "Изображение не открыто");
    }

    const page = currentPage();
    const n = page ? page.sels.length : 0;
    const pill = dom.selCount;
    pill.classList.toggle("has", n > 0);
    pill.lastElementChild.textContent = n
      ? `${n} ${plural(n, "область", "области", "областей")}`
      : "ничего не выделено";

    dom.saveNext.disabled = !page || state.busy;
    dom.skip.disabled = !state.entries.length || state.busy;
    dom.saveAll.hidden = !counts.pending;

    const row = dom.list.querySelector(`.page-item[data-i="${state.index}"]`);
    for (const el of dom.list.querySelectorAll(".page-item.is-current")) {
      el.classList.remove("is-current");
      el.removeAttribute("aria-current");
    }
    if (row) {
      row.classList.add("is-current");
      row.setAttribute("aria-current", "true");
    }
    updateRow(state.index);
  }

  function renderPageList() {
    dom.list.innerHTML = "";
    const frag = document.createDocumentFragment();
    state.entries.forEach((entry, i) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "page-item";
      btn.dataset.i = String(i);
      btn.innerHTML =
        '<span class="page-thumb"><img alt="" loading="lazy"></span>' +
        '<span class="page-meta"><span class="page-title"></span><span class="page-sub"></span></span>' +
        '<span class="page-badge"></span>';
      btn.querySelector(".page-title").textContent = entry.path;
      li.appendChild(btn);
      frag.appendChild(li);
    });
    dom.list.appendChild(frag);
    dom.pagesEmpty.hidden = state.entries.length > 0;
    state.entries.forEach((entry, i) => updateRow(i));
    observeThumbs();
  }

  function updateRow(i) {
    const row = dom.list.querySelector(`.page-item[data-i="${i}"]`);
    const entry = state.entries[i];
    if (!row || !entry) return;
    const page = store.work.pages[entry.path];
    const n = page && page.sels ? page.sels.length : 0;
    const done = !!(page && page.done);
    const skipped = !!(page && page.skipped);
    const badge = row.querySelector(".page-badge");
    const sub = row.querySelector(".page-sub");
    badge.textContent = n ? String(n) : "";
    badge.hidden = !n;
    row.classList.toggle("is-done", done);
    sub.classList.toggle("is-pending", n > 0 && !done && !skipped);
    sub.textContent = done
      ? "сохранено"
      : skipped
        ? "пропущено"
        : n
          ? "не сохранено"
          : "нет выделений";
  }

  /* ------------------------------ миниатюры ------------------------------ */

  let thumbObserver = null;
  let thumbQueue = [];
  let thumbActive = 0;

  function observeThumbs() {
    if (!window.IntersectionObserver) {
      state.entries.forEach((entry, i) => queueThumb(i));
      return;
    }
    if (thumbObserver) thumbObserver.disconnect();
    thumbObserver = new IntersectionObserver(
      (records) => {
        for (const rec of records) {
          if (!rec.isIntersecting) continue;
          const row = rec.target;
          thumbObserver.unobserve(row);
          queueThumb(Number(row.dataset.i));
        }
      },
      { root: dom.list, rootMargin: "120px" }
    );
    for (const row of dom.list.querySelectorAll(".page-item")) thumbObserver.observe(row);
  }

  function queueThumb(i) {
    if (thumbQueue.includes(i)) return;
    thumbQueue.push(i);
    pumpThumbs();
  }

  function pumpThumbs() {
    if (thumbActive >= 2 || !thumbQueue.length) return;
    const i = thumbQueue.shift();
    thumbActive++;
    const entry = state.entries[i];
    const row = dom.list.querySelector(`.page-item[data-i="${i}"]`);
    const img = row && row.querySelector("img");
    if (!entry || !img) {
      thumbActive--;
      pumpThumbs();
      return;
    }
    images
      .thumbOf(entry, 96)
      .then((url) => {
        if (!url) return;
        img.onload = () => {
          img.classList.add("is-loaded");
          const thumb = img.closest(".page-thumb");
          if (thumb) thumb.classList.add("is-ready");
        };
        img.src = url;
      })
      .finally(() => {
        thumbActive--;
        pumpThumbs();
      });
  }

  /* ------------------------------ сохранение ------------------------------ */

  async function ensureOutput() {
    if (state.demo) return true;
    if (state.outputHandle) {
      if (typeof state.outputHandle.queryPermission !== "function") return true;
      const perm = await fs.permission(state.outputHandle, "readwrite");
      if (perm === "granted") return true;
      if (typeof state.outputHandle.requestPermission === "function") {
        try {
          const granted = await state.outputHandle.requestPermission({ mode: "readwrite" });
          if (granted === "granted") return true;
        } catch (err) {
          /* доступ не выдан — попросим папку заново */
        }
      }
      state.outputHandle = null;
      setChip(dom.pickOut, dom.outName, "");
    }
    const ok = await pickOutput();
    if (!ok && !pickFailed) {
      toast("Сохранение отменено: папка для стикеров не выбрана", "warn", 3200);
    }
    pickFailed = false;
    return ok;
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function renderSelection(bitmap, sel, ctxInfo) {
    const canvas = crop.render(bitmap, sel, settings);
    const blob = await crop.toBlob(canvas, settings.format);
    const name = crop.fileName(settings, ctxInfo);
    return { blob, name, width: canvas.width, height: canvas.height };
  }

  async function saveCurrent(advance) {
    if (state.busy) return;
    const entry = currentEntry();
    const page = currentPage();
    if (!entry || !page || !state.bitmap) return;
    if (!page.sels.length) {
      toast("Сначала выделите область на изображении", "warn");
      dom.hint.classList.remove("is-hidden");
      return;
    }

    state.busy = true;
    updateChrome();
    const ids = page.sels.map((s) => s.id);
    try {
      if (!(await ensureOutput())) return;
      let ok = 0;
      for (let i = 0; i < page.sels.length; i++) {
        const sel = page.sels[i];
        const out = await renderSelection(state.bitmap, sel, {
          pageName: pageName(entry),
          index: i + 1,
          pageIndex: state.index + 1,
          total: page.sels.length,
        });
        if (state.demo) {
          download(out.blob, out.name);
        } else {
          await fs.writeFile(state.outputHandle, out.name, out.blob, settings.overwrite);
        }
        ok++;
      }
      page.done = true;
      store.saveWork();
      stage.flash(ids);
      updateRow(state.index);
      const where = state.demo ? "в папку загрузок" : `в «${state.outputHandle.name}»`;
      toast(
        `${ok} ${plural(ok, "стикер", "стикера", "стикеров")} сохранён${ok === 1 ? "" : "о"} ${where}`
      );
      if (advance) {
        await new Promise((resolve) => setTimeout(resolve, 240));
        if (state.index >= state.entries.length - 1) {
          toast("Готово: это было последнее изображение");
        } else {
          await next();
        }
      }
    } catch (err) {
      toast("Не удалось сохранить: " + (err.message || err.name || err), "error", 5000);
    } finally {
      state.busy = false;
      updateChrome();
      dom.stage.focus({ preventScroll: true });
    }
  }

  async function saveAll() {
    if (state.busy) return;
    const targets = state.entries
      .map((entry, i) => ({ entry, i }))
      .filter(({ entry }) => {
        const page = store.work.pages[entry.path];
        return page && page.sels && page.sels.length && !page.done;
      });
    if (!targets.length) {
      toast("Все изображения уже сохранены", "warn");
      return;
    }
    if (state.demo) {
      toast("В примере «Сохранить всё» недоступно — сохраняйте по одному изображению", "warn", 4200);
      return;
    }

    state.busy = true;
    updateChrome();
    let progress = null;
    let stickers = 0;
    let files = 0;
    try {
      if (!(await ensureOutput())) return;
      progress = toastProgress("Сохраняю изображения…");
      for (let t = 0; t < targets.length; t++) {
        const { entry, i } = targets[t];
        const page = store.page(entry.path);
        const bitmap = state.bitmap && state.index === i ? state.bitmap : await images.loadBitmap(entry);
        for (let k = 0; k < page.sels.length; k++) {
          const out = await renderSelection(bitmap, page.sels[k], {
            pageName: pageName(entry),
            index: k + 1,
            pageIndex: i + 1,
            total: page.sels.length,
          });
          await fs.writeFile(state.outputHandle, out.name, out.blob, settings.overwrite);
          files++;
        }
        stickers += page.sels.length;
        page.done = true;
        if (bitmap !== state.bitmap && bitmap.close) bitmap.close();
        updateRow(i);
        progress.set(`Изображение ${t + 1} из ${targets.length} · ${files} ${plural(files, "файл", "файла", "файлов")}`);
      }
      store.saveWork();
      progress.close();
      toast(files === 1 ? `Файл сохранён в «${state.outputHandle.name}»` : `Сохранено ${files} ${plural(files, "файл", "файла", "файлов")} в «${state.outputHandle.name}»`);
    } catch (err) {
      toast("Не удалось сохранить всё: " + (err.message || err.name || err), "error", 5000);
    } finally {
      if (progress) progress.close();
      state.busy = false;
      updateChrome();
    }
  }

  /* ------------------------------ холст ------------------------------ */

  function wireStage() {
    stage = new K.Stage(dom.stage, dom.wrap);

    stage.on("change", (payload) => {
      if (payload && payload.source === "create") state.seenDraw = true;
      if (!payload || !payload.live) {
        store.saveWork();
        const page = currentPage();
        if (page) {
          if (payload && payload.changed && (page.done || page.skipped)) {
            page.done = false;
            page.skipped = false;
            store.saveWork();
          }
          updateRow(state.index);
          dom.hint.classList.toggle("is-hidden", page.sels.length > 0);
        }
      }
      schedulePreview();
      updateChrome();
    });

    stage.on("select", () => {
      schedulePreview();
      updateChrome();
    });

    stage.on("view", ({ scale }) => {
      const pct = Math.round(scale * 100);
      dom.zoomLabel.textContent = pct + "%";
      dom.zoomFit.setAttribute("aria-label", "Вписать изображение, масштаб " + pct + "%");
    });

    dom.zoomIn.addEventListener("click", () => stage.zoomBy(1.25));
    dom.zoomOut.addEventListener("click", () => stage.zoomBy(1 / 1.25));
    dom.zoomFit.addEventListener("click", () => stage.fit());
  }

  /* ------------------------------ клавиатура ------------------------------ */

  function isNativeControl(e) {
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return false;
    return !!el.closest(
      'button, a[href], summary, input, select, textarea, [role="radio"], [role="switch"], [role="button"], [role="slider"]'
    );
  }

  function isTyping(e) {
    const el = e.target;
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  function wireKeyboard() {
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (dom.help.open) {
          dom.help.close();
          return;
        }
        if (window.innerWidth <= 1160 && layout.pages) {
          toggleLayout("pages", false);
          return;
        }
        if (window.innerWidth <= 900 && layout.format) {
          toggleLayout("format", false);
          return;
        }
        stage.select(null);
        return;
      }
      if (isTyping(e)) return;
      if (dom.help.open) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === "z" || e.key === "Z" || e.key === "я" || e.key === "Я")) {
        e.preventDefault();
        const moved = e.shiftKey ? stage.redo() : stage.undo();
        if (!moved) toast(e.shiftKey ? "Нечего возвращать" : "Нечего отменять", "warn", 1600);
        return;
      }

      const entry = currentEntry();
      const hasSel = !!stage.getSel(stage.selectedId);

      switch (e.key) {
        case " ":
        case "Spacebar":
        case "Enter": {
          // Пробел — главное действие программы: он срабатывает, даже если фокус
          // остался на кнопке настройки после клика. Иначе он «съедался» кнопкой
          // и выглядел как «ничего не происходит». Enter оставляем кнопкам и
          // ссылкам — им он нужен, чтобы нажаться.
          const space = e.key === " " || e.key === "Spacebar";
          if (!space && isNativeControl(e)) return;
          if (e.repeat) return;
          e.preventDefault();
          const page = currentPage();
          if (page && page.sels.length) saveCurrent(true);
          else skipCurrent();
          return;
        }
        case "ArrowRight":
          e.preventDefault();
          if (hasSel && !e.shiftKey) stage.nudge(1, 0, e.altKey);
          else if (hasSel) stage.nudge(10, 0, e.altKey);
          else next();
          return;
        case "ArrowLeft":
          e.preventDefault();
          if (hasSel) stage.nudge(e.shiftKey ? -10 : -1, 0, e.altKey);
          else prev();
          return;
        case "PageUp":
          e.preventDefault();
          prev();
          return;
        case "PageDown":
          e.preventDefault();
          next();
          return;
        case "ArrowDown":
          e.preventDefault();
          if (hasSel) stage.nudge(0, e.shiftKey ? 10 : 1, e.altKey);
          return;
        case "ArrowUp":
          e.preventDefault();
          if (hasSel) stage.nudge(0, e.shiftKey ? -10 : -1, e.altKey);
          return;
        case "Delete":
        case "Backspace":
          if (hasSel) {
            e.preventDefault();
            stage.deleteSelected();
          }
          return;
        case "n":
        case "N":
        case "т":
        case "Т":
          if (mod || e.altKey) return;
          if (!state.bitmap) return;
          e.preventDefault();
          stage.createAtCenter(240);
          return;
        case "0":
          e.preventDefault();
          stage.fit();
          return;
        case "+":
        case "=":
          e.preventDefault();
          stage.zoomBy(1.25);
          return;
        case "-":
        case "_":
          e.preventDefault();
          stage.zoomBy(1 / 1.25);
          return;
        case "f":
        case "F":
        case "а":
        case "А":
          e.preventDefault();
          toggleLayout("format");
          return;
        case "l":
        case "L":
        case "д":
        case "Д":
          e.preventDefault();
          toggleLayout("pages");
          return;
        case "?":
          e.preventDefault();
          dom.help.showModal();
          return;
        default:
          break;
      }
      if (!entry) return;
    });
  }

  /* ------------------------------ раскладка ------------------------------ */

  const layout = { format: true, pages: true };

  function toggleLayout(part, force) {
    const next = typeof force === "boolean" ? force : !layout[part];
    if (layout[part] === next) return;
    layout[part] = next;
    document.body.dataset[part] = next ? "open" : "closed";
    (part === "format" ? dom.toggleFormat : dom.togglePages).setAttribute("aria-pressed", String(next));
  }

  const autoLayout = U.debounce(function () {
    if (window.innerWidth <= 1160) toggleLayout("pages", false);
    if (window.innerWidth <= 900) toggleLayout("format", false);
  }, 160);

  /* ------------------------------ запуск ------------------------------ */

  async function tryRestore() {
    if (!fs.supported) return;
    const remembered = await fs.recall();
    if (remembered.out) {
      state.outputHandle = remembered.out;
      setChip(dom.pickOut, dom.outName, remembered.out.name);
    }
    if (!remembered.in) return;
    const perm = await fs.permission(remembered.in, "read");
    if (perm === "granted") {
      await openFolder(remembered.in);
      return;
    }
    dom.resume.hidden = false;
    dom.resume.textContent = `Продолжить работу с «${remembered.in.name}»`;
    dom.resume.onclick = async () => {
      try {
        const res = await remembered.in.requestPermission({ mode: "read" });
        if (res === "granted") {
          dom.resume.hidden = true;
          await openFolder(remembered.in);
        }
      } catch (err) {
        toast("Доступ к папке не выдан", "warn");
      }
    };
  }

  function wireUI() {
    dom.pickIn.addEventListener("click", pickInput);
    dom.pickOut.addEventListener("click", pickOutput);
    dom.emptyPick.addEventListener("click", pickInput);
    dom.loadDemo.addEventListener("click", loadDemo);
    dom.saveNext.addEventListener("click", () => saveCurrent(true));
    dom.skip.addEventListener("click", skipCurrent);
    dom.saveAll.addEventListener("click", saveAll);

    dom.list.addEventListener("click", (e) => {
      const btn = e.target.closest(".page-item");
      if (!btn) return;
      goTo(Number(btn.dataset.i));
    });

    dom.previewList.addEventListener("click", (e) => {
      const item = e.target.closest(".preview-item");
      if (item && item.dataset.id) stage.select(item.dataset.id);
    });

    dom.openHelp.addEventListener("click", () => dom.help.showModal());

    dom.stopServer.addEventListener("click", async () => {
      dom.help.close();
      try {
        await fetch("/shutdown", { method: "POST" });
      } catch (err) {
        /* сервер уже закрылся */
      }
      toast("Остановлено. Запустите «Крой» заново, чтобы вернуться.", "warn", 7000);
    });
    for (const btn of document.querySelectorAll("[data-close-dialog]")) {
      btn.addEventListener("click", () => dom.help.close());
    }
    dom.help.addEventListener("click", (e) => {
      if (e.target === dom.help) dom.help.close();
    });

    dom.toggleFormat.addEventListener("click", () => toggleLayout("format"));
    dom.togglePages.addEventListener("click", () => toggleLayout("pages"));

    /* панели-оверлеи закрываются тапом мимо */
    document.addEventListener(
      "pointerdown",
      (e) => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        if (
          window.innerWidth <= 1160 &&
          layout.pages &&
          !dom.panelPages.contains(t) &&
          !dom.togglePages.contains(t)
        ) {
          toggleLayout("pages", false);
        }
        if (
          window.innerWidth <= 900 &&
          layout.format &&
          !dom.panelFormat.contains(t) &&
          !dom.toggleFormat.contains(t)
        ) {
          toggleLayout("format", false);
        }
      },
      true
    );
  }

  function boot() {
    store.load();
    document.body.dataset.format = "open";
    document.body.dataset.pages = "open";

    wireUI();
    wireStage();
    wireSettings();
    wireKeyboard();
    renderSettings();

    if (!fs.supported) {
      dom.emptyNote.textContent =
        "Этот браузер не даёт сайту доступ к папкам. Откройте «Крой» в Chrome или Edge. Запустите start.cmd — он откроет сайт в браузере.";
      dom.pickIn.disabled = true;
      dom.emptyPick.disabled = true;
    } else if (location.protocol === "file:") {
      dom.emptyNote.textContent =
        "Сайт открыт как файл, а браузер не даёт такому адресу доступ к папкам. Запустите start.cmd — тот же экран откроется по адресу 127.0.0.1, и выбор папок заработает. Пример в этом режиме тоже работает.";
    }

    document.body.dataset.state = "empty";
    autoLayout();
    window.addEventListener("resize", autoLayout);
    window.addEventListener("beforeunload", () => store.flushWork());
    startHeartbeat();
    dom.stopServer.hidden = !location.protocol.startsWith("http");
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => stage.draw());
    }
    tryRestore().catch(() => {});
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})((window.Kroy = window.Kroy || {}));
