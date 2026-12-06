/* «Крой» — тесты граничных случаев в настоящем Chrome через DevTools Protocol.
   Запуск: node tools/test-more.mjs
   Самодостаточный: свой сервер (15876), свой CDP (15877), свой профиль (tools/.chrome2),
   свой мок File System Access API (файлы отдаются через fetch('/samples/...')).

   Проверяет:
     1) три пропорции + зум/панорама;
     2) выделение от самого угла (0,0) и за границей;
     3) выключенная перезапись → «имя (2).png»;
     4) WebP с прозрачным углом;
     5) 10 областей и паддинг в crop.fileName;
     6) шаблон имени {name}-{i}-{date} и санитайзинг;
     7) вложенная папка ch1/sample-01.png;
     8) 5 отмен подряд и повторный пробел;
     9) Delete на последнем выделении + Ctrl+Z, стрелки у границы;
    10) смена папки на лету (ключи localStorage, потеря работы).

   Каждая проверка печатает PASS/FAIL, в конце «N/M проверок пройдено».
   При провале — process.exitCode = 1.
*/

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 15877;
const HTTP_PORT = 15876;
const BASE = `http://127.0.0.1:${HTTP_PORT}/`;
const PROFILE = path.join(ROOT, "tools", ".chrome2");

/* ------------------------------ проверки ------------------------------ */

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : "  — " + detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 20000, every = 100) {
  const t0 = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      /* ждём */
    }
    if (Date.now() - t0 > timeout) throw new Error("таймаут: " + label);
    await sleep(every);
  }
}

/* ------------------------------ CDP ------------------------------ */

class CDP {
  constructor() {
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.logs = [];
    this.errors = [];
  }
  async open(url) {
    this.ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => this._message(ev));
  }
  _message(ev) {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message + " " + JSON.stringify(msg.error.data || "")));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === "Runtime.exceptionThrown") {
      this.errors.push(msg.params.exceptionDetails?.exception?.description || "exception");
    }
    if (msg.method === "Runtime.consoleAPICalled") {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(" ");
      if (msg.params.type === "error") this.errors.push(text);
      this.logs.push(msg.params.type + ": " + text);
    }
    for (const fn of this.handlers.get(msg.method) || []) fn(msg.params);
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  off(method, fn) {
    const list = this.handlers.get(method) || [];
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  /** Одноразовый обработчик (старые события не должны «срабатывать» повторно). */
  once(method, fn) {
    const wrap = (params) => {
      this.off(method, wrap);
      fn(params);
    };
    this.on(method, wrap);
    return wrap;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "eval");
    }
    return r.result.value;
  }
  async click(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  }
  /** Перетаскивание мышью. opts: { button, buttons, modifiers, steps } */
  async drag(x0, y0, x1, y1, opts = {}) {
    const steps = opts.steps || 8;
    const button = opts.button || "left";
    const buttons = opts.buttons !== undefined ? opts.buttons : button === "left" ? 1 : button === "middle" ? 4 : 2;
    const modifiers = opts.modifiers || 0;
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, buttons: 0, modifiers });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: x0,
      y: y0,
      button,
      buttons,
      clickCount: 1,
      modifiers,
    });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await this.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: x0 + (x1 - x0) * t,
        y: y0 + (y1 - y0) * t,
        button,
        buttons,
        modifiers,
      });
      await sleep(12);
    }
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: x1,
      y: y1,
      button,
      buttons: 0,
      clickCount: 1,
      modifiers,
    });
  }
  async wheel(x, y, deltaY, deltaX = 0) {
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX,
      deltaY,
      button: "none",
      buttons: 0,
    });
    await sleep(40);
  }
  async key(key, code, vk, text, modifiers = 0) {
    await this.send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      text: text || "",
      modifiers,
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      modifiers,
    });
  }
  close() {
    try {
      this.ws.close();
    } catch (err) {
      /* ignore */
    }
  }
}

/* ------------------------------ мок-файловая система ------------------------------ */

/*
  Дерево: { 'имя.png': 'файл-в-samples.png' } | { 'папка': { ... } }
  Выходная папка ведёт себя как настоящая: getFileHandle(name) без create падает,
  если имя ещё не записано, — это нужно для FS.uniqueName («имя (2).png»).
*/
const MOCK = `(() => {
  const sampleUrl = (n) => '/samples/' + n;
  window.__written = [];

  function makeFile(name, sample, st) {
    return {
      kind: 'file',
      name: name,
      async getFile() {
        if (sample) {
          const r = await fetch(sampleUrl(sample));
          if (!r.ok) throw new Error('fetch ' + sample);
          return await r.blob();
        }
        const b = st.blobs.get(name);
        if (!b) { const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e; }
        return b;
      },
    };
  }

  function makeWritableFile(name, st) {
    return {
      kind: 'file',
      name: name,
      async getFile() {
        const b = st.blobs.get(name);
        if (!b) { const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e; }
        return b;
      },
      async createWritable() {
        let data = null;
        return {
          async write(b) { data = b; },
          async close() {
            st.blobs.set(name, data);
            window.__written.push({ dir: st.dirName, name: name, blob: data });
          },
        };
      },
    };
  }

  function makeDir(name, tree, state) {
    const st = state || { tree: tree, blobs: new Map(), writable: false, dirName: name };
    const dir = {
      kind: 'directory',
      name: name,
      async requestPermission() { return 'granted'; },
      async queryPermission() { return 'granted'; },
    };
    dir.entries = async function* () {
      for (const n of Object.keys(tree)) {
        const v = tree[n];
        yield [n, typeof v === 'string' ? makeFile(n, v, st) : makeDir(n, v, st)];
      }
      for (const n of st.blobs.keys()) {
        if (!(n in tree)) {
          yield [n, { kind: 'file', name: n, async getFile() { return st.blobs.get(n) || new Blob(); } }];
        }
      }
    };
    dir.getFileHandle = async function (n, opts) {
      if (typeof tree[n] === 'string') return makeFile(n, tree[n], st);
      const create = !!(opts && opts.create);
      if (!st.writable) {
        const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e;
      }
      if (!create && !st.blobs.has(n)) {
        const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e;
      }
      return makeWritableFile(n, st);
    };
    dir.getDirectoryHandle = async function (n) {
      if (tree[n] && typeof tree[n] === 'object') return makeDir(n, tree[n], st);
      const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e;
    };
    return dir;
  }

  const dirs = {
    comic: makeDir('comic', {
      'sample-01.png': 'sample-01.png',
      'sample-02.png': 'sample-02.png',
      'sample-03.png': 'sample-03.png',
    }),
    nested: makeDir('albumC', {
      ch1: { 'sample-01.png': 'sample-01.png' },
      'sample-02.png': 'sample-02.png',
    }),
    albumA: makeDir('albumA', { 'sample-01.png': 'sample-01.png' }),
    albumB: makeDir('albumB', { 'sample-02.png': 'sample-02.png', 'sample-03.png': 'sample-03.png' }),
    /* другая папка на диске: то же имя и то же число картинок, но другой состав */
    albumA2: makeDir('albumA', { 'shot-01.png': 'sample-01.png' }),
  };

  window.__dirs = dirs;
  window.__out = makeDir('stickers', {}, { tree: {}, blobs: new Map(), writable: true, dirName: 'stickers' });
  window.__written = [];
  window.__readSeq = ['comic'];
  window.__readIdx = 0;
  window.__pickLog = [];

  window.showDirectoryPicker = async function (opts) {
    const mode = opts && opts.mode;
    if (mode === 'readwrite') {
      window.__pickLog.push('out');
      return window.__out;
    }
    const seq = window.__readSeq && window.__readSeq.length ? window.__readSeq : ['comic'];
    const key = seq[Math.min(window.__readIdx, seq.length - 1)];
    window.__readIdx = window.__readIdx + 1;
    window.__pickLog.push('in:' + key);
    return dirs[key];
  };
})();
`;

/* Патчим прототип Stage, чтобы получить доступ к экземпляру (для точных координат
   и косвенной проверки «картинка нарисована»). */
const HOOKS = `(() => {
  if (!window.Kroy || !window.Kroy.Stage) return false;
  if (window.__kroyHooked) return true;
  window.__kroyHooked = true;
  const P = window.Kroy.Stage.prototype;
  for (const name of ['draw', 'setImage', 'clear', 'fit', 'zoomAt', 'setSettings', 'setRatio', 'nudge']) {
    const orig = P[name];
    if (typeof orig !== 'function') continue;
    P[name] = function (...args) {
      window.__stage = this;
      return orig.apply(this, args);
    };
  }
  return true;
})()`;

/* Утилиты внутри страницы. */
const PAGE_HELPERS = `(() => {
  window.__t = {
    stage() {
      const s = window.__stage;
      if (!s) return null;
      const r = s.wrap.getBoundingClientRect();
      const iw = s.imgW * s.view.scale;
      const ih = s.imgH * s.view.scale;
      const x0 = Math.max(0, s.view.x);
      const y0 = Math.max(0, s.view.y);
      const x1 = Math.min(s.w, s.view.x + iw);
      const y1 = Math.min(s.h, s.view.y + ih);
      const px = s.canvas.getContext('2d').getImageData(s.canvas.width >> 1, s.canvas.height >> 1, 1, 1).data;
      return {
        left: r.left, top: r.top, right: r.right, bottom: r.bottom,
        vw: s.w, vh: s.h, iw: s.imgW, ih: s.imgH,
        scale: s.view.scale, vx: s.view.x, vy: s.view.y, dpr: s.dpr,
        cw: s.canvas.width, ch: s.canvas.height,
        sels: s.sels.map((x) => ({ id: x.id, x: x.x, y: x.y, w: x.w, h: x.h })),
        selected: s.selectedId,
        undo: s.page && s.page.undo ? s.page.undo.length : 0,
        redo: s.page && s.page.redo ? s.page.redo.length : 0,
        overlap: Math.max(0, x1 - x0) * Math.max(0, y1 - y0),
        alpha: px[3],
      };
    },
    toScreen(ix, iy) {
      const s = window.__stage;
      const r = s.wrap.getBoundingClientRect();
      return { x: r.left + s.view.x + ix * s.view.scale, y: r.top + s.view.y + iy * s.view.scale };
    },
    /* Точка на холсте, не попавшая ни в одно выделение и ни в один оверлей
       (панель зума и т.п.): драг внутри стикера = перемещение, драг за ручку = ресайз. */
    freePoint() {
      const s = window.__stage;
      const r = s.wrap.getBoundingClientRect();
      const sel = s.getSel(s.selectedId);
      const left = r.left + 40, right = r.right - 130, top = r.top + 40, bottom = r.bottom - 130;
      for (let gy = 10; gy >= 0; gy--) {
        for (let gx = 10; gx >= 0; gx--) {
          const x = left + ((right - left) * gx) / 10;
          const y = top + ((bottom - top) * gy) / 10;
          const el = document.elementFromPoint(x, y);
          if (!el || el !== s.canvas) continue;
          if (s._hitSel(s.toImage(x, y))) continue;
          if (sel && s._hitHandle(sel, x, y)) continue;
          return { x: x, y: y };
        }
      }
      return null;
    },
  };
  return true;
})()`;

/* ------------------------------ обвязка ------------------------------ */

let cdp = null;
let errMark = 0;
const errSections = [];

function watchErrors(label) {
  const fresh = cdp.errors.slice(errMark);
  errMark = cdp.errors.length;
  if (fresh.length) errSections.push(`${label}: ${fresh[0].slice(0, 160)}`);
}

async function navigate(url) {
  /* метка в текущем документе: в новом её не будет — так мы не перепутаем загрузку */
  await cdp.evaluate("window.__staleMark = 1; true").catch(() => {});
  const loaded = new Promise((resolve) => {
    cdp.once("Page.loadEventFired", resolve);
  });
  await cdp.send("Page.navigate", { url });
  await Promise.race([loaded, sleep(12000)]);
  await waitFor(
    () =>
      cdp.evaluate(
        "window.__staleMark === undefined && document.readyState === 'complete' && !!window.Kroy && !!window.Kroy.Stage"
      ),
    "загрузка " + url,
    25000
  );
  await sleep(250);
  await cdp.evaluate(HOOKS);
  await cdp.evaluate(PAGE_HELPERS);
}

async function freshApp() {
  await navigate(BASE);
  await cdp.evaluate("localStorage.clear(); true");
  await navigate(BASE);
}

async function setReadSeq(seq) {
  await cdp.evaluate(`window.__readSeq = ${JSON.stringify(seq)}; window.__readIdx = 0; true`);
}

async function setRatioFree() {
  await cdp.evaluate(`document.querySelector('[data-ratio="free"]').click()`);
  await sleep(120);
}

async function waitStage(timeout = 25000) {
  await waitFor(
    () =>
      cdp.evaluate(`(() => {
        const w = window.Kroy.store.work;
        const s = window.__stage;
        return !!s && !!s.img && !!s.page && !!w.last && s.page === w.pages[w.last];
      })()`),
    "изображение на холсте",
    timeout
  );
}

async function pickIn(name) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const idxBefore = await cdp.evaluate("window.__readIdx || 0").catch(() => 0);
    await cdp.evaluate("document.getElementById('pick-in').click()");
    try {
      await waitFor(
        () => cdp.evaluate(`document.getElementById('in-name').textContent === ${JSON.stringify(name)}`),
        "папка «" + name + "»",
        attempt === 0 ? 25000 : 10000
      );
      await waitStage();
      await sleep(200);
      return;
    } catch (err) {
      lastErr = err;
      /* повторный клик должен открыть ту же папку — откатываем счётчик */
      await cdp.evaluate(`window.__readIdx = ${Number(idxBefore)}; true`).catch(() => {});
      await sleep(400);
    }
  }
  const diag = await cdp
    .evaluate(`(() => ({
      state: document.body.dataset.state,
      inName: document.getElementById('in-name').textContent,
      supported: typeof window.showDirectoryPicker,
      enabled: !document.getElementById('pick-in').disabled,
      seq: (window.__readSeq || []).join(','),
      picks: (window.__pickLog || []).join(','),
      items: document.querySelectorAll('.page-item').length,
      toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()),
      note: document.getElementById('empty-note').textContent,
    }))()`)
    .catch(() => "нет документа");
  console.log("  [диагностика pickIn]", JSON.stringify(diag), "ошибки:", JSON.stringify(cdp.errors.slice(-4)));
  throw lastErr;
}

async function probe() {
  return cdp.evaluate("window.__t.stage()");
}

async function imgDrag(ix0, iy0, ix1, iy1, opts) {
  const pts = await cdp.evaluate(
    `(() => { const a = window.__t.toScreen(${Number(ix0)}, ${Number(iy0)}); const b = window.__t.toScreen(${Number(ix1)}, ${Number(iy1)}); return { a, b }; })()`
  );
  await cdp.drag(pts.a.x, pts.a.y, pts.b.x, pts.b.y, opts || {});
  await sleep(180);
}

/** Выделение от 20%/25% до 55%/60% картинки. */
async function drawOne() {
  const p = await probe();
  await imgDrag(p.iw * 0.2, p.ih * 0.25, p.iw * 0.55, p.ih * 0.6);
  return probe();
}

/**
 * Создаёт новое выделение после зума/панорамы.
 * Точку берём вне существующих выделений (драг внутри стикера = перемещение),
 * а если холст ими занят — сначала отменяем их.
 */
async function newSelAfterView() {
  const points = [];
  const free = await cdp.evaluate("window.__t.freePoint()");
  if (free) points.push([free.x, free.y]);
  if (!points.length) {
    const n = (await probe()).sels.length;
    for (let i = 0; i < n; i++) {
      await cdp.key("z", "KeyZ", 90, "", 2);
      await sleep(130);
    }
    const r = await cdp.evaluate(`(() => { const b = document.getElementById('stage').getBoundingClientRect(); return { cx: b.left + b.width / 2, cy: b.top + b.height / 2 }; })()`);
    points.push([r.cx - 45, r.cy - 40]);
  }
  const tried = [];
  for (const [sx, sy] of points) {
    const before = await probe();
    await cdp.drag(sx, sy, sx + 90, sy + 80);
    await sleep(180);
    const after = await probe();
    const ok = after.sels.length === before.sels.length + 1;
    tried.push({
      point: [Math.round(sx), Math.round(sy)],
      n0: before.sels.length,
      n1: after.sels.length,
      moved: before.sels.length > 0 && Math.abs(after.sels[0].x - before.sels[0].x) > 0.01,
    });
    if (ok) return after.sels[after.sels.length - 1];
  }
  console.log("  [диагностика] новое выделение не создалось:", JSON.stringify(tried), "free:", JSON.stringify(free));
  return null;
}

async function gotoPage(i) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await cdp.evaluate(`document.querySelector('.page-item[data-i="${i}"]').click()`);
    await sleep(400);
    const now = await cdp.evaluate("document.getElementById('counter-now').textContent");
    if (now === String(i + 1).padStart(2, "0")) {
      await waitStage();
      await sleep(150);
      return;
    }
  }
  throw new Error("не удалось перейти на страницу " + i);
}

async function space() {
  await cdp.key(" ", "Space", 32, " ");
}

async function waitWritten(n, timeout = 20000) {
  await waitFor(() => cdp.evaluate(`window.__written.length >= ${n}`), "файлов записано: " + n, timeout);
  await sleep(350);
}

async function writtenNames() {
  return cdp.evaluate("window.__written.map((w) => w.name)");
}

async function decodeWritten() {
  return cdp.evaluate(`(async () => {
    const out = [];
    for (const w of window.__written) {
      const bmp = await createImageBitmap(w.blob);
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const px = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
      out.push({
        name: w.name,
        type: w.blob.type,
        size: w.blob.size,
        w: bmp.width,
        h: bmp.height,
        corner: px(0, 0),
        edge: px(1, Math.floor(bmp.height / 2)),
        centre: px(Math.max(1, bmp.width >> 1), Math.max(1, bmp.height >> 1)),
      });
      bmp.close();
    }
    return out;
  })()`);
}

function within(sel, iw, ih, eps = 0.6) {
  return (
    !!sel &&
    sel.w > 0 &&
    sel.h > 0 &&
    sel.x >= -eps &&
    sel.y >= -eps &&
    sel.x + sel.w <= iw + eps &&
    sel.y + sel.h <= ih + eps
  );
}

function selText(sel) {
  return sel ? `${sel.x.toFixed(1)},${sel.y.toFixed(1)} ${sel.w.toFixed(1)}×${sel.h.toFixed(1)}` : "нет";
}

function localDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Панорама средним перетаскиванием (при неудаче — Alt+ЛКМ). */
async function pan(dx, dy) {
  const before = await probe();
  const center = await cdp.evaluate(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await cdp.drag(center.x, center.y, center.x + dx, center.y + dy, { button: "middle", buttons: 4, steps: 10 });
  await sleep(120);
  let after = await probe();
  if (after.vx === before.vx && after.vy === before.vy) {
    await cdp.drag(center.x, center.y, center.x + dx, center.y + dy, { button: "left", buttons: 1, modifiers: 1, steps: 10 });
    await sleep(120);
    after = await probe();
  }
  return { before, after };
}

/* ------------------------------ сценарии ------------------------------ */

const CASES = [
  { path: "sample-01.png", w: 1240, h: 1754 },
  { path: "sample-02.png", w: 1600, h: 1200 },
  { path: "sample-03.png", w: 1400, h: 1400 },
];

/* 1. Три пропорции: выделение внутри границ, зум + панорама не теряют картинку. */
async function s1_proportions() {
  console.log("\n— 1. Три пропорции, зум и панорама —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");

  for (let i = 0; i < CASES.length; i++) {
    const c = CASES[i];
    await gotoPage(i);
    await setRatioFree();
    const p = await probe();
    check(`пропорция ${c.path}: страница ${c.w}×${c.h}`, p.iw === c.w && p.ih === c.h, `${p.iw}×${p.ih}`);

    const drawn = await drawOne();
    const sel = drawn.sels[drawn.sels.length - 1];
    check(`пропорция ${c.path}: выделение создано`, drawn.sels.length === 1 && !!sel && sel.w > 8, selText(sel));
    check(`пропорция ${c.path}: выделение внутри границ`, within(sel, drawn.iw, drawn.ih), selText(sel));

    /* зум колесом в центр холста + панорама */
    const center = await cdp.evaluate(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const beforeZoom = await probe();
    for (let k = 0; k < 3; k++) await cdp.wheel(center.x, center.y, -260);
    const zoomed = await probe();
    check(
      `пропорция ${c.path}: зум применился`,
      zoomed.scale > beforeZoom.scale * 1.2,
      `${beforeZoom.scale.toFixed(3)} → ${zoomed.scale.toFixed(3)}`
    );

    const { before, after } = await pan(140, 110);
    check(
      `пропорция ${c.path}: панорама сдвинула вид`,
      after.vx !== before.vx || after.vy !== before.vy,
      `vx ${before.vx.toFixed(1)}→${after.vx.toFixed(1)}, vy ${before.vy.toFixed(1)}→${after.vy.toFixed(1)}`
    );
    check(
      `пропорция ${c.path}: картинка видна после зума и панорамы`,
      after.overlap > 1000 && after.alpha > 0,
      `пересечение ${Math.round(after.overlap)}px², альфа в центре ${after.alpha}`
    );
    check(
      `пропорция ${c.path}: выделения не поехали от зума`,
      Math.abs(after.sels[0].x - beforeZoom.sels[0].x) < 0.01 && Math.abs(after.sels[0].w - beforeZoom.sels[0].w) < 0.01,
      selText(after.sels[0])
    );

    /* после зума и панорамы новое выделение всё ещё в координатах картинки */
    const fresh = await newSelAfterView();
    check(`пропорция ${c.path}: после зума/панорамы выделение создаётся`, !!fresh, selText(fresh));
    check(`пропорция ${c.path}: его координаты в пределах 0..ширина/высота`, !!fresh && within(fresh, p.iw, p.ih), selText(fresh));
  }
  watchErrors("1");
}

/* 2. Выделение от самого угла (0,0). */
async function s2_corner() {
  console.log("\n— 2. Выделение от угла (0,0) —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();

  const p = await probe();
  /* тянем из самого угла картинки внутрь */
  await imgDrag(0, 0, p.iw * 0.18, p.ih * 0.14);
  let after = await probe();
  let sel = after.sels[0];
  check("выделение от угла (0,0) создано", after.sels.length === 1, selText(sel));
  check(
    "координаты не отрицательные",
    !!sel && sel.x >= 0 && sel.y >= 0,
    selText(sel)
  );
  check("угол действительно в (0,0)", !!sel && sel.x < 1 && sel.y < 1, selText(sel));
  check("область не выходит за изображение", within(sel, p.iw, p.ih), `${selText(sel)} / ${p.iw}×${p.ih}`);

  /* тянем из угла НАРУЖУ: выделение не должно стать отрицательным */
  const before = (await probe()).sels.length;
  await imgDrag(0, 0, -60, -50);
  after = await probe();
  const bad = after.sels.filter((s) => !within(s, p.iw, p.ih));
  check("потянуть из угла наружу: мусорное выделение не создано", after.sels.length === before, `${before} → ${after.sels.length}`);
  check("потянуть из угла наружу: отрицательных координат нет", bad.length === 0, bad.map(selText).join(" | ") || "ок");

  /* правый-нижний угол: выделение не выходит за кадр */
  const p2 = await probe();
  await imgDrag(p2.iw, p2.ih, p2.iw * 0.75, p2.ih * 0.7);
  const p3 = await probe();
  const corner2 = p3.sels[p3.sels.length - 1];
  check(
    "выделение от правого-нижнего угла не выходит за кадр",
    !!corner2 && within(corner2, p3.iw, p3.ih) && corner2.x + corner2.w > p3.iw - 1 && corner2.y + corner2.h > p3.ih - 1,
    selText(corner2)
  );
  watchErrors("2");
}

/* 3. Отключённая перезапись → «имя (2).png». */
async function s3_overwrite() {
  console.log("\n— 3. Выключенная перезапись —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();

  const toggled = await cdp.evaluate(`(() => {
    const el = document.getElementById('overwrite-on');
    el.click();
    return { checked: el.getAttribute('aria-checked'), setting: window.Kroy.store.settings.overwrite };
  })()`);
  check("тумблер «Перезаписывать файлы» выключен", toggled.checked === "false" && toggled.setting === false, JSON.stringify(toggled));

  await drawOne();
  await space();
  await waitWritten(1);
  let names = await writtenNames();
  check("первое сохранение — sample-01_1.png", names[0] === "sample-01_1.png", names.join(", "));

  await gotoPage(0);
  await space();
  await waitWritten(2);
  names = await writtenNames();
  check("второй файл получил имя вида sample-01_1 (2).png", names[1] === "sample-01_1 (2).png", names.join(", "));

  await gotoPage(0);
  await space();
  await waitWritten(3);
  names = await writtenNames();
  check("третий файл получил имя вида sample-01_1 (3).png", names[2] === "sample-01_1 (3).png", names.join(", "));
  watchErrors("3");
}

/* 4. WebP: тип blob и прозрачный угол. */
async function s4_webp() {
  console.log("\n— 4. WebP —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();

  const fmt = await cdp.evaluate(`(() => {
    const btn = document.querySelector('[data-format="webp"]');
    btn.click();
    return {
      checked: btn.getAttribute('aria-checked'),
      png: document.querySelector('[data-format="png"]').getAttribute('aria-checked'),
      setting: window.Kroy.store.settings.format,
    };
  })()`);
  check("формат переключён на WebP", fmt.checked === "true" && fmt.setting === "webp" && fmt.png === "false", JSON.stringify(fmt));

  await drawOne();
  await space();
  await waitWritten(1);
  const files = await decodeWritten();
  const f = files[0];
  check("WebP: файл записан", !!f, f ? f.name : "нет файла");
  check("WebP: blob.type === image/webp", !!f && f.type === "image/webp", f && f.type);
  check("WebP: расширение .webp", !!f && /\.webp$/i.test(f.name), f && f.name);
  check("WebP: файл декодируется браузером", !!f && f.w > 10 && f.h > 10, f && `${f.w}×${f.h}`);
  check("WebP: угол прозрачный (скругление)", !!f && f.corner[3] === 0, f && JSON.stringify(f.corner));
  check("WebP: середина непрозрачная", !!f && f.centre[3] === 255, f && JSON.stringify(f.centre));
  check(
    "WebP: обводка светлая по краю",
    !!f && f.edge[0] > 235 && f.edge[1] > 235 && f.edge[2] > 235 && f.edge[3] === 255,
    f && JSON.stringify(f.edge)
  );
  watchErrors("4");
}

/* 5. Много выделений: 10+ и паддинг _01.._10. */
async function s5_many() {
  console.log("\n— 5. Десять выделений и паддинг —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();

  const p = await probe();
  const x0 = p.left + p.vx;
  const y0 = p.top + p.vy;
  const w = p.iw * p.scale;
  const h = p.ih * p.scale;
  const cols = 5;
  const rows = 2;
  const cellW = (w * 0.9) / cols;
  const cellH = (h * 0.9) / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sx = x0 + w * 0.05 + c * cellW + cellW * 0.15;
      const sy = y0 + h * 0.05 + r * cellH + cellH * 0.15;
      await cdp.drag(sx, sy, sx + cellW * 0.62, sy + cellH * 0.62);
      await sleep(70);
    }
  }
  await sleep(250);
  const many = await probe();
  check("создано 10 областей", many.sels.length === 10, many.sels.length);
  check("все 10 областей внутри изображения", many.sels.every((s) => within(s, p.iw, p.ih)), many.sels.map(selText).join(" | "));

  await space();
  await waitWritten(10);
  const names = await writtenNames();
  const expected = Array.from({ length: 10 }, (_, i) => `sample-01_${String(i + 1).padStart(2, "0")}.png`);
  check("сохранено 10 файлов", names.length === 10, names.join(", "));
  check("имена получили паддинг _01.._10", JSON.stringify(names) === JSON.stringify(expected), names.join(", "));

  /* фактическое поведение паддинга в crop.fileName */
  const pads = await cdp.evaluate(`(() => {
    const f = window.Kroy.crop.fileName;
    const s = { naming: '{name}_{i}', format: 'png' };
    const mk = (total, index) => f(s, { pageName: 'x', index: index, pageIndex: 1, total: total });
    return {
      t1: mk(1, 1),
      t9: mk(9, 9),
      t10a: mk(10, 1),
      t10b: mk(10, 10),
      t11: mk(11, 11),
      t100: mk(100, 5),
    };
  })()`);
  check("паддинг: total=1 → x_1.png (ширина 1)", pads.t1 === "x_1.png", pads.t1);
  check("паддинг: total=9 → x_9.png (ширина 1)", pads.t9 === "x_9.png", pads.t9);
  check("паддинг: total=10 → x_01.png (ширина 2)", pads.t10a === "x_01.png", pads.t10a);
  check("паддинг: total=10, индекс 10 → x_10.png", pads.t10b === "x_10.png", pads.t10b);
  check("паддинг: total=11, индекс 11 → x_11.png", pads.t11 === "x_11.png", pads.t11);
  check("паддинг: total=100 → x_005.png (ширина 3)", pads.t100 === "x_005.png", pads.t100);
  watchErrors("5");
}

/* 6. Шаблон имени {name}-{i}-{date} и допустимость символов. */
async function s6_template() {
  console.log("\n— 6. Шаблон имени —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();
  await drawOne();

  const setNaming = async (v) =>
    cdp.evaluate(`(() => {
      const el = document.getElementById('naming');
      el.value = ${JSON.stringify(v)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return window.Kroy.store.settings.naming;
    })()`);

  const date = localDate();
  const got1 = await setNaming("{name}-{i}-{date}");
  check("шаблон принят полем имени", got1 === "{name}-{i}-{date}", got1);
  await sleep(200);
  await space();
  await waitWritten(1);
  let names = await writtenNames();
  const expectedA = `sample-01-1-${date}.png`;
  check(
    `подстановка {name}-{i}-{date} → ${expectedA}`,
    names[0] === expectedA,
    names[0]
  );

  /* недопустимые для файловой системы символы */
  await gotoPage(0);
  await setNaming("{name}/{i}:{date}");
  await sleep(200);
  await space();
  await waitWritten(2);
  names = await writtenNames();
  check(
    "символы / и : заменены дефисом (то же имя)",
    names[1] === `sample-01-1-${date}.png`,
    names[1]
  );
  check(
    "в имени нет запрещённых символов",
    !/[<>:"/\\|?*]/.test(names[1]),
    names[1]
  );

  await gotoPage(0);
  await setNaming("{name}_{page}_{i}");
  await sleep(200);
  await space();
  await waitWritten(3);
  names = await writtenNames();
  check("подстановка {page} → sample-01_001_1.png", names[2] === "sample-01_001_1.png", names[2]);
  watchErrors("6");
}

/* 7. Вложенная папка: ch1/sample-01.png. */
async function s7_nested() {
  console.log("\n— 7. Подпапки —");
  await freshApp();
  await setReadSeq(["nested"]);
  await pickIn("albumC");

  const list = await cdp.evaluate("[...document.querySelectorAll('.page-item .page-title')].map((e) => e.textContent)");
  check("сканирование нашло два изображения", list.length === 2, list.join(" | "));
  check("скан нашёл файл во вложенной папке", list.includes("ch1/sample-01.png"), list.join(" | "));

  const idx = list.indexOf("ch1/sample-01.png");
  check("индекс вложенного файла найден", idx >= 0, idx);
  if (idx < 0) return;
  await gotoPage(idx);
  await setRatioFree();
  const file = await cdp.evaluate("document.getElementById('file-name').textContent");
  check("в шапке путь с подпапкой", file === "ch1/sample-01.png", file);

  await drawOne();
  await space();
  await waitWritten(1);
  const names = await writtenNames();
  check("имя стикера без слэша", !/[/\\]/.test(names[0]), names[0]);
  check("имя стикера из пути с подпапкой", names[0] === "ch1-sample-01_1.png", names[0]);
  watchErrors("7");
}

/* 8. Пять отмен подряд и повторный пробел. */
async function s8_undo() {
  console.log("\n— 8. Пять отмен и повторный пробел —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();

  const p = await probe();
  const x0 = p.left + p.vx;
  const y0 = p.top + p.vy;
  const w = p.iw * p.scale;
  const h = p.ih * p.scale;
  for (let i = 0; i < 3; i++) {
    const sx = x0 + w * (0.15 + i * 0.25);
    const sy = y0 + h * 0.2;
    await cdp.drag(sx, sy, sx + w * 0.16, sy + h * 0.2);
    await sleep(120);
  }
  const three = await probe();
  check("подготовлено 3 выделения", three.sels.length === 3, three.sels.length);

  await space();
  await waitWritten(3);
  let names = await writtenNames();
  check("сохранены три файла", names.length === 3, names.join(", "));
  const before = new Set(names);
  check("имена уникальны", before.size === 3, names.join(", "));

  await gotoPage(0);
  const st0 = await probe();
  check("стек отмен содержит 3 шага", st0.undo === 3, st0.undo);

  for (let i = 0; i < 5; i++) {
    await cdp.key("z", "KeyZ", 90, "", 2);
    await sleep(140);
  }
  const afterUndo = await probe();
  check("5 отмен подряд: выделений не осталось", afterUndo.sels.length === 0, afterUndo.sels.length);
  check("5 отмен подряд: стек отмен пуст", afterUndo.undo === 0, afterUndo.undo);
  check("5 отмен подряд: стек повтора заполнен", afterUndo.redo === 3, afterUndo.redo);
  check("5 отмен подряд: ни одной ошибки", cdp.errors.length === errMark, cdp.errors.slice(errMark).join(" | ") || "ок");
  const counter = await cdp.evaluate("document.getElementById('sel-count').textContent.trim()");
  check("5 отмен подряд: счётчик областей обнулился", /ничего не выделено/.test(counter), counter);

  const writtenBefore = await cdp.evaluate("window.__written.length");
  const counterBefore = await cdp.evaluate("document.getElementById('counter-now').textContent");
  await space();
  await sleep(900);
  const writtenAfter = await cdp.evaluate("window.__written.length");
  check("пробел без выделений не пишет файлы", writtenAfter === writtenBefore, `${writtenBefore} → ${writtenAfter}`);

  /* пробел без выделений работает как «Пропустить» — возвращаемся назад,
     чтобы продолжить проверку повтора на том же изображении */
  const counterSkipped = await cdp.evaluate("document.getElementById('counter-now').textContent");
  check(
    "пробел без выделений открывает следующее",
    counterSkipped !== counterBefore,
    `${counterBefore} → ${counterSkipped}`
  );
  await cdp.key("ArrowLeft", "ArrowLeft", 37);
  await sleep(700);

  /* повтор 3 раза возвращает выделения, пробел перезаписывает те же имена */
  for (let i = 0; i < 3; i++) {
    await cdp.key("Z", "KeyZ", 90, "", 10);
    await sleep(140);
  }
  const redone = await probe();
  check("3 повтора вернули 3 выделения", redone.sels.length === 3, redone.sels.length);

  await space();
  await waitWritten(6);
  names = await writtenNames();
  check("после отмен и повтора записано 6 файлов", names.length === 6, names.join(", "));
  check("дублей файлов нет: те же три имени", new Set(names).size === 3, [...new Set(names)].join(", "));
  const ids = await cdp.evaluate("window.__written.map((x) => x.dir + '/' + x.name)");
  check("все файлы попали в одну папку", new Set(ids.map((s) => s.split("/")[0])).size === 1, ids[0]);
  watchErrors("8");
}

/* 9. Delete на последнем выделении + Ctrl+Z; стрелки у самой границы. */
async function s9_delete_arrows() {
  console.log("\n— 9. Delete + Ctrl+Z и стрелки у границы —");
  await freshApp();
  await setReadSeq(["comic"]);
  await pickIn("comic");
  await gotoPage(0);
  await setRatioFree();

  const p = await probe();
  await imgDrag(p.iw * 0.3, p.ih * 0.3, p.iw * 0.48, p.ih * 0.46);
  await imgDrag(p.iw * 0.6, p.ih * 0.6, p.iw * 0.78, p.ih * 0.76);
  const pre = await probe();
  check("подготовлено 2 выделения", pre.sels.length === 2, pre.sels.length);
  const last = pre.sels[1];
  const selectedBefore = pre.selected;
  check("последнее выделение выбрано", selectedBefore === last.id, `${selectedBefore} / ${last.id}`);

  await cdp.key("Delete", "Delete", 46);
  await sleep(250);
  const afterDel = await probe();
  check("Delete удаляет последнее выделение", afterDel.sels.length === 1, afterDel.sels.length);
  check(
    "после удаления осталось первое выделение",
    afterDel.sels.length === 1 && Math.abs(afterDel.sels[0].x - pre.sels[0].x) < 0.01,
    selText(afterDel.sels[0])
  );
  check("после удаления выбран соседний стикер", afterDel.selected === afterDel.sels[0].id, String(afterDel.selected));

  await cdp.key("z", "KeyZ", 90, "", 2);
  await sleep(250);
  const afterUndo = await probe();
  check("Ctrl+Z возвращает удалённое выделение", afterUndo.sels.length === 2, afterUndo.sels.length);
  check(
    "Ctrl+Z восстановил координаты и порядок",
    afterUndo.sels.length === 2 &&
      Math.abs(afterUndo.sels[1].x - last.x) < 0.01 &&
      Math.abs(afterUndo.sels[1].w - last.w) < 0.01,
    selText(afterUndo.sels[1])
  );

  /* выделение в самом углу: стрелки не должны уводить в минус */
  await imgDrag(0, 0, p.iw * 0.06, p.ih * 0.05);
  for (let i = 0; i < 4; i++) {
    await cdp.key("ArrowLeft", "ArrowLeft", 37);
    await cdp.key("ArrowUp", "ArrowUp", 38);
  }
  await sleep(200);
  let q = await probe();
  let corner = q.sels[q.sels.length - 1];
  check("стрелки влево/вверх у угла: x и y остались 0", !!corner && corner.x === 0 && corner.y === 0, selText(corner));
  check("стрелки у угла: отрицательных координат нет", !!corner && within(corner, q.iw, q.ih), selText(corner));

  /* выделение у правого-нижнего края: стрелки не выводят за кадр */
  await imgDrag(q.iw, q.ih, q.iw * 0.94, q.ih * 0.94);
  for (let i = 0; i < 6; i++) {
    await cdp.key("ArrowRight", "ArrowRight", 39, "", 8);
    await cdp.key("ArrowDown", "ArrowDown", 40, "", 8);
  }
  await sleep(200);
  q = await probe();
  corner = q.sels[q.sels.length - 1];
  check(
    "стрелки вправо/вниз: область не выходит за кадр",
    !!corner && within(corner, q.iw, q.ih) && corner.x + corner.w > q.iw - 1 && corner.y + corner.h > q.ih - 1,
    `${selText(corner)} / ${q.iw}×${q.ih}`
  );
  const pageCount = await cdp.evaluate("document.getElementById('counter-now').textContent");
  check("стрелки не переключили изображение", pageCount === "01", pageCount);
  watchErrors("9");
}

/* 10. Смена папки на лету. */
async function s10_folder_switch() {
  console.log("\n— 10. Смена папки на лету —");
  await freshApp();
  await setReadSeq(["albumA", "albumB", "albumA"]);
  await pickIn("albumA");
  await setRatioFree();
  await drawOne();

  /* ключ прогресса = имя папки + число картинок + хэш состава, поэтому ищем его по префиксу */
  const readWork = (prefix) =>
    cdp.evaluate(`(() => {
      const key = Object.keys(localStorage).filter((k) => k.startsWith("kroy:work:${prefix}")).sort()[0] || null;
      return { key: key, work: key ? JSON.parse(localStorage.getItem(key) || "null") : null };
    })()`);

  await sleep(800);
  const savedA = await readWork("albumA|");
  const keyA = savedA.key;
  let workA = savedA.work;
  check(
    "папка A: работа сохранена в свой ключ localStorage",
    !!workA && !!workA.pages["sample-01.png"] && workA.pages["sample-01.png"].sels.length === 1,
    workA ? Object.keys(workA.pages).join(",") + " / " + (workA.pages["sample-01.png"] || {}).sels?.length : "ключа нет"
  );

  /* второе выделение и НЕМЕДЛЕННАЯ смена папки (сохранение отложено на 350 мс) */
  const p = await probe();
  await imgDrag(p.iw * 0.55, p.ih * 0.12, p.iw * 0.9, p.ih * 0.38);
  await sleep(80);
  const beforeSwitch = await probe();
  check("папка A: второе выделение создано", beforeSwitch.sels.length === 2, beforeSwitch.sels.length);

  await pickIn("albumB");
  await sleep(900);

  workA = await cdp.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(keyA)}) || 'null')`);
  const persistedA = workA && workA.pages["sample-01.png"] ? workA.pages["sample-01.png"].sels.length : -1;
  const savedB = await readWork("albumB|");
  const keyB = savedB.key;
  const keyBExists = !!keyB;
  check(
    "папка A: оба выделения доехали до localStorage при быстрой смене папки",
    persistedA === 2,
    `в localStorage ${persistedA} выделение(й), ожидалось 2${keyBExists ? "; при этом ключ папки B создан — отложенная запись ушла в новую папку" : ""}`
  );

  const workB = savedB.work;
  check(
    "папка B: у неё свой ключ работы",
    keyA !== keyB,
    `${keyA} vs ${keyB}`
  );
  const selsB = workB ? Object.values(workB.pages).reduce((n, pg) => n + (pg.sels ? pg.sels.length : 0), 0) : 0;
  check("папка B: прогресс не перепутан (0 стикеров)", selsB === 0, selsB);

  const uiB = await cdp.evaluate(`(() => ({
    folder: window.Kroy.store.folderKey,
    counter: document.getElementById('counter-now').textContent,
    all: document.getElementById('counter-all').textContent,
    progress: document.getElementById('progress-bar').style.width,
    pills: document.getElementById('sel-count').textContent.trim(),
    badge: document.querySelector('.page-item[data-i="0"] .page-badge').textContent,
  }))()`);
  check("папка B: ключ рабочей папки обновился", String(uiB.folder).startsWith("albumB|"), uiB.folder);
  check("папка B: счётчик 01/02", uiB.counter === "01" && uiB.all === "02", `${uiB.counter}/${uiB.all}`);
  check("папка B: полоса прогресса пустая", uiB.progress === "0.0%" || uiB.progress === "0%" || uiB.progress === "", uiB.progress);
  check("папка B: выделения папки A не протекли", /ничего не выделено/.test(uiB.pills) && uiB.badge === "", `${uiB.pills} / badge «${uiB.badge}»`);

  const stageB = await probe();
  check("папка B: на холсте нет чужих выделений", stageB.sels.length === 0, stageB.sels.length);

  /* возвращаемся в папку A — прогресс должен восстановиться */
  await pickIn("albumA");
  await sleep(400);
  const back = await probe();
  const restored = back.sels.length;
  const badge = await cdp.evaluate(`document.querySelector('.page-item[data-i="0"] .page-badge').textContent`);
  check("возврат в A: выделения восстановлены из localStorage", restored === persistedA, `${restored} / ожидалось ${persistedA}`);
  check("возврат в A: бейдж показывает то же число", badge === String(persistedA), badge);

  /* Другая папка с тем же именем и числом картинок, но другим составом:
     ключ прогресса включает хэш списка файлов, поэтому прогресс не перепутается. */
  await setReadSeq(["albumA2"]);
  await cdp.evaluate("window.__prevWork = window.Kroy.store.work; true");
  await cdp.evaluate("document.getElementById('pick-in').click()");
  await waitFor(
    () => cdp.evaluate("window.Kroy.store.work !== window.__prevWork"),
    "работа второй папки с тем же именем",
    25000
  );
  await waitStage();
  await sleep(400);
  const twin = await cdp.evaluate(`(() => ({
    key: window.Kroy.store.folderKey,
    sels: window.__stage.sels.length,
    badge: document.querySelector('.page-item[data-i="0"] .page-badge').textContent,
    pills: document.getElementById('sel-count').textContent.trim(),
  }))()`);
  check(
    "другая папка с тем же именем и числом картинок: прогресс не перепутан",
    twin.sels === 0 && twin.badge === "",
    `ключ «${twin.key}», выделений ${twin.sels}, бейдж «${twin.badge}», ${twin.pills}`
  );
  watchErrors("10");
}

/* ------------------------------ запуск ------------------------------ */

async function rmProfile() {
  for (let i = 0; i < 8; i++) {
    try {
      await fs.rm(PROFILE, { recursive: true, force: true, maxRetries: 2 });
      return true;
    } catch (err) {
      await sleep(250);
    }
  }
  return false;
}

async function main() {
  await rmProfile();

  const server = spawn(process.execPath, [path.join(ROOT, "tools", "serve.js"), String(HTTP_PORT)], {
    stdio: "ignore",
  });

  let chrome = null;
  try {
    await waitFor(async () => (await fetch(BASE)).ok, "http-сервер", 15000);

    chrome = spawn(
      CHROME,
      [
        "--headless=new",
        `--remote-debugging-port=${PORT}`,
        `--user-data-dir=${PROFILE}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-sync",
        "--disable-features=Translate,MediaRouter",
        "--force-device-scale-factor=1",
        "--window-size=1440,900",
        "about:blank",
      ],
      { stdio: "ignore" }
    );

    await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok, "chrome cdp", 25000);
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = list.find((t) => t.type === "page");
    if (!page) throw new Error("нет вкладки для CDP");

    cdp = new CDP();
    await cdp.open(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK });

    await s1_proportions();
    await s2_corner();
    await s3_overwrite();
    await s4_webp();
    await s5_many();
    await s6_template();
    await s7_nested();
    await s8_undo();
    await s9_delete_arrows();
    await s10_folder_switch();

    check("нет ошибок в консоли за весь прогон", cdp.errors.length === 0, (errSections.length ? errSections : cdp.errors).slice(0, 3).join(" | ") || "ок");
  } catch (err) {
    check("прогон без исключений", false, err && err.message);
    console.error("\n!! исключение:", err && (err.stack || err.message));
  } finally {
    if (cdp) cdp.close();
    if (chrome) {
      try {
        chrome.kill();
      } catch (err) {
        /* ignore */
      }
    }
    try {
      server.kill();
    } catch (err) {
      /* ignore */
    }
    await sleep(600);
    await rmProfile();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} проверок пройдено`);
  if (failed.length) {
    console.log("Провалено:");
    for (const f of failed) console.log(" - " + f.name + (f.detail ? "  [" + f.detail + "]" : ""));
    process.exitCode = 1;
  }
}

await main();
