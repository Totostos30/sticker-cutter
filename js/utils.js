/* Крой — мелкие утилиты */
(function (K) {
  "use strict";

  const U = {};

  U.clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  U.uid = () => Math.random().toString(36).slice(2, 9);
  U.pad = (n, w) => String(n).padStart(w || 2, "0");
  U.byId = (id) => document.getElementById(id);
  U.on = (el, ev, fn, opts) => el.addEventListener(ev, fn, opts);

  U.debounce = (fn, ms) => {
    let t = 0;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  };

  const collator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
  U.naturalCompare = (a, b) => collator.compare(a, b);

  U.extOf = (name) => {
    const i = name.lastIndexOf(".");
    return i < 0 ? "" : name.slice(i + 1).toLowerCase();
  };

  U.stemOf = (name) => name.replace(/\.[^.\\/]+$/, "");

  U.sanitizeFileName = (s) =>
    s
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .slice(0, 120) || "sticker";

  U.fmtPx = (n) => `${Math.round(n)} px`;

  U.fmtDate = (d) => {
    const y = d.getFullYear();
    const m = U.pad(d.getMonth() + 1);
    const day = U.pad(d.getDate());
    return `${y}-${m}-${day}`;
  };

  U.throttleRaf = (fn) => {
    let queued = false;
    return function (...args) {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        fn.apply(this, args);
      });
    };
  };

  K.util = U;
})((window.Kroy = window.Kroy || {}));
