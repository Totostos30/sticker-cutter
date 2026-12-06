/* Крой — настройки и работа по страницам (localStorage) */
(function (K) {
  "use strict";

  const U = K.util;
  const KEY_SETTINGS = "kroy:settings:v1";
  const KEY_WORK = "kroy:work:";

  const DEFAULTS = {
    ratio: "1:1",
    radius: 24,
    outline: true,
    outlineWidth: 10,
    outlineColor: "#ffffff",
    pad: 12,
    sizeMode: "auto",
    sizeValue: 512,
    format: "png",
    naming: "{name}_{i}",
    shadow: false,
    overwrite: true,
  };

  const store = {
    settings: { ...DEFAULTS },
    folderKey: null,
    work: { pages: {} },
    ui: { formatOpen: true, pagesOpen: true },
  };

  function read(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* переполнение или приватный режим — не критично */
    }
  }

  store.load = function () {
    const saved = read(KEY_SETTINGS);
    if (saved && typeof saved === "object") {
      for (const k of Object.keys(DEFAULTS)) {
        if (saved[k] !== undefined) store.settings[k] = saved[k];
      }
    }
    return store.settings;
  };

  store.save = U.debounce(function () {
    write(KEY_SETTINGS, store.settings);
  }, 250);

  store.loadWork = function (folderKey) {
    store.flushWork();
    store.folderKey = folderKey;
    const data = read(KEY_WORK + folderKey);
    store.work = data && data.pages ? data : { pages: {} };
    return store.work;
  };

  /* Отложенная запись: копим по ключу папки, чтобы быстрая смена папки
     не теряла правки предыдущей и не перезаписывала чужой прогресс. */
  const pendingWork = new Map();
  let workTimer = 0;

  store.flushWork = function () {
    if (workTimer) {
      clearTimeout(workTimer);
      workTimer = 0;
    }
    for (const [key, work] of pendingWork) write(KEY_WORK + key, work);
    pendingWork.clear();
  };

  store.saveWork = function () {
    if (!store.folderKey) return;
    pendingWork.set(store.folderKey, store.work);
    if (workTimer) clearTimeout(workTimer);
    workTimer = setTimeout(() => {
      workTimer = 0;
      for (const [key, work] of pendingWork) write(KEY_WORK + key, work);
      pendingWork.clear();
    }, 350);
  };

  store.page = function (path) {
    let page = store.work.pages[path];
    if (!page) {
      page = { sels: [], done: false };
      store.work.pages[path] = page;
    }
    if (!Array.isArray(page.sels)) page.sels = [];
    return page;
  };

  store.reset = function () {
    store.work = { pages: {} };
    store.saveWork();
  };

  store.counts = function () {
    let done = 0;
    let withSels = 0;
    let stickers = 0;
    let pending = 0;
    for (const key of Object.keys(store.work.pages)) {
      const p = store.work.pages[key];
      const n = p.sels ? p.sels.length : 0;
      stickers += n;
      if (n) {
        withSels++;
        if (!p.done) pending++;
      }
      if (p.done) done++;
    }
    return { done, withSels, stickers, pending };
  };

  store.DEFAULTS = DEFAULTS;
  store.write = write;
  store.read = read;
  K.store = store;
})((window.Kroy = window.Kroy || {}));
