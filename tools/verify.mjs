/* Проверка «Кроя» в настоящем Chrome через DevTools Protocol.
   Запуск: node tools/verify.mjs   (сервер стартует сам) */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 15875;
const HTTP_PORT = 15874;
const BASE = `http://127.0.0.1:${HTTP_PORT}/`;
const PROFILE = path.join(ROOT, "tools", ".chrome");
const SHOTS = path.join(ROOT, "shots");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  — " + detail : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 20000, every = 120) {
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
  async shot(name) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(path.join(SHOTS, name), Buffer.from(data, "base64"));
  }
  async click(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  }
  async drag(x0, y0, x1, y1, steps = 8) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, buttons: 0 });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await this.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: x0 + (x1 - x0) * t,
        y: y0 + (y1 - y0) * t,
        button: "left",
        buttons: 1,
      });
      await sleep(12);
    }
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1 });
  }
  async key(key, code, vk, text) {
    await this.send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      text: text || "",
    });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }
  close() {
    try {
      this.ws.close();
    } catch (err) {
      /* ignore */
    }
  }
}

const MOCK = `(() => {
  const names = ['sample-01.png', 'sample-02.png', 'sample-03.png'];
  const fileHandle = (n) => ({
    kind: 'file', name: n,
    async getFile() { const r = await fetch('/samples/' + n); const b = await r.blob(); b.name = n; return b; },
  });
  const dirHandle = (name, writable) => ({
    kind: 'directory', name,
    async requestPermission() { window.__permCalls = (window.__permCalls || 0) + 1; return 'granted'; },
    async queryPermission() { return 'granted'; },
    async *entries() { for (const n of names) yield [n, fileHandle(n)]; },
    async getFileHandle(n, opts) {
      if (!writable) {
        if (names.includes(n)) return fileHandle(n);
        const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e;
      }
      return {
        kind: 'file', name: n,
        async createWritable() {
          let data = null;
          return {
            async write(b) { data = b; },
            async close() { (window.__written = window.__written || []).push({ name: n, blob: data }); },
          };
        },
      };
    },
    async getDirectoryHandle() { const e = new Error('NotFoundError'); e.name = 'NotFoundError'; throw e; },
  });
  window.__written = [];
  window.__permCalls = 0;
  window.showDirectoryPicker = async (opts) =>
    (opts && opts.mode === 'readwrite') ? dirHandle('stickers', true) : dirHandle('comic', false);
})();
`;

async function fileProbe() {
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1200,800",
      "about:blank",
    ],
    { stdio: "ignore" }
  );
  const cdp = new CDP();
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok, "chrome cdp");
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = list.find((t) => t.type === "page");
    await cdp.open(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.navigate", { url: "file:///C:/Sticker_cutter/index.html" });
    await waitFor(() => cdp.evaluate("document.readyState === 'complete'"), "load");
    await sleep(800);
    console.log(
      "file:// окружение:",
      JSON.stringify(
        await cdp.evaluate(`({
          fsa: typeof window.showDirectoryPicker,
          secure: isSecureContext,
          note: document.getElementById('empty-note').textContent,
          state: document.body.dataset.state,
          scriptOk: typeof window.Kroy === 'object' && !!window.Kroy.Stage,
          font: document.fonts.check('14px Golos'),
          samples: typeof fetch,
        })`)
      )
    );
    const box = await cdp.evaluate(`(() => { const b = document.getElementById('empty-pick').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await cdp.click(box.x, box.y);
    await sleep(1800);
    console.log(
      "после клика:",
      JSON.stringify(
        await cdp.evaluate(`({
          toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()),
          note: document.getElementById('empty-note').textContent,
          state: document.body.dataset.state,
        })`)
      )
    );
    await cdp.shot("09-file-protocol.png");
  } finally {
    cdp.close();
    chrome.kill();
  }
}

async function main() {
  await fs.mkdir(SHOTS, { recursive: true });
  await fs.rm(PROFILE, { recursive: true, force: true });

  const server = spawn(process.execPath, [path.join(ROOT, "tools", "serve.js"), String(HTTP_PORT)], {
    stdio: "ignore",
  });

  if (process.argv.includes("--file-probe")) {
    await fileProbe();
    server.kill();
    return;
  }

  const chrome = spawn(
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

  const cdp = new CDP();
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok, "chrome cdp");
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = list.find((t) => t.type === "page");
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

    const navigate = async (url) => {
      const loaded = new Promise((resolve) => cdp.on("Page.loadEventFired", resolve));
      await cdp.send("Page.navigate", { url });
      await Promise.race([loaded, sleep(10000)]);
      await waitFor(
        () =>
          cdp.evaluate(
            "document.readyState === 'complete' && !!window.Kroy && !!window.Kroy.Stage && !!document.getElementById('empty')"
          ),
        "загрузка " + url
      );
      await sleep(500);
    };

    await navigate(BASE);
    if (cdp.errors.length) console.log("!! ошибки после загрузки:", cdp.errors);
    const probe = await cdp.evaluate(`(() => ({
      canvasW: document.getElementById('stage').width,
      stageCtor: typeof window.Kroy.Stage,
      storeKeys: Object.keys(window.Kroy),
      state: document.body.dataset.state,
      wrapped: getComputedStyle(document.getElementById('stage-wrap')).position,
    }))()`);
    console.log("проба:", JSON.stringify(probe));

    /* ---------- пустое состояние ---------- */
    const empty = await cdp.evaluate(`(() => {
      const b = document.getElementById('empty').getBoundingClientRect();
      const inner = document.querySelector('.empty-inner').getBoundingClientRect();
      const cs = getComputedStyle(document.getElementById('empty'));
      const stage = document.getElementById('stage-wrap').getBoundingClientRect();
      return {
        state: document.body.dataset.state,
        visible: b.width > 100 && b.height > 100,
        opacity: cs.opacity,
        visibility: cs.visibility,
        note: document.getElementById('empty-note').textContent.trim(),
        font: document.fonts.check('14px Golos'),
        title: document.querySelector('.empty-title').textContent.trim(),
        inner: { x: Math.round(inner.x), y: Math.round(inner.y), w: Math.round(inner.width), h: Math.round(inner.height) },
        stage: { x: Math.round(stage.x), y: Math.round(stage.y), w: Math.round(stage.width), h: Math.round(stage.height) },
        hint: getComputedStyle(document.getElementById('stage-hint')).opacity,
      };
    })()`);
    check("пустое состояние показано", empty.state === "empty" && empty.visible, empty.state);
    check("пустое состояние не скрыто", empty.opacity === "1" && empty.visibility !== "hidden", `${empty.opacity}/${empty.visibility}`);
    check(
      "пустое состояние по центру холста",
      Math.abs(empty.inner.x + empty.inner.w / 2 - (empty.stage.x + empty.stage.w / 2)) < 30 &&
        empty.inner.y > empty.stage.y + 100 &&
        empty.inner.y + empty.inner.h < empty.stage.y + empty.stage.h,
      JSON.stringify({ inner: empty.inner, stage: empty.stage })
    );
    check("подсказка скрыта без изображения", Number(empty.hint) === 0, empty.hint);
    check("шрифт Golos загружен", empty.font, String(empty.font));
    const actions = await cdp.evaluate(`[...document.querySelectorAll('.empty-actions .btn')]
      .filter((b) => !b.hidden)
      .map((b) => ({ y: Math.round(b.getBoundingClientRect().y), w: Math.round(b.getBoundingClientRect().width) }))`);
    check("кнопки пустого состояния в один ряд", new Set(actions.map((a) => a.y)).size === 1, JSON.stringify(actions));
    const lead = await cdp.evaluate("Math.round(document.querySelector('.empty-lead').getBoundingClientRect().width)");
    check("лид не шире 80 знаков", lead <= 620, lead);
    check("демо-заметка пустая", empty.note === "", JSON.stringify(empty.note));

    const brand = await cdp.evaluate(`(() => {
      const header = document.querySelector('.brand-mark');
      const hero = document.querySelector('.empty-mark');
      return {
        header: header ? header.naturalWidth : 0,
        hero: hero ? hero.naturalWidth : 0,
        headerSize: header ? Math.round(header.getBoundingClientRect().width) : 0,
      };
    })()`);
    check("знак в шапке загрузился", brand.header > 0, brand.header);
    check("знак в пустом состоянии загрузился", brand.hero > 0, brand.hero);
    check("знак в шапке нужного размера", brand.headerSize === 22, brand.headerSize);
    await cdp.shot("01-empty.png");

    const heartbeat = await cdp.evaluate(
      "performance.getEntriesByType('resource').filter((e) => e.name.indexOf('/ping') >= 0).length"
    );
    check("страница отмечается на сервере (ping)", heartbeat >= 1, heartbeat);
    const stopVisible = await cdp.evaluate("!document.getElementById('stop-server').hidden");
    check("кнопка остановки сервера доступна", stopVisible === true, String(stopVisible));

    /* ---------- открытие папки с клавиатуры (Enter по кнопке) ---------- */
    await cdp.evaluate("document.getElementById('empty-pick').focus()");
    await cdp.key("Enter", "Enter", 13, "\r");
    await waitFor(() => cdp.evaluate("document.body.dataset.state === 'pages'"), "папка открыта с клавиатуры");
    await waitFor(
      () => cdp.evaluate("[...document.querySelectorAll('.page-thumb img')].filter(i => i.classList.contains('is-loaded')).length === 3"),
      "миниатюры",
      8000
    );
    await sleep(300);

    const opened = await cdp.evaluate(`(() => ({
      state: document.body.dataset.state,
      pages: document.querySelectorAll('.page-item').length,
      name: document.getElementById('in-name').textContent,
      file: document.getElementById('file-name').textContent,
      size: document.getElementById('file-size').textContent,
      counter: document.getElementById('counter-now').textContent + '/' + document.getElementById('counter-all').textContent,
      canvas: (() => { const c = document.getElementById('stage'); return { w: c.width, h: c.height, cssW: c.getBoundingClientRect().width }; })(),
      thumbs: [...document.querySelectorAll('.page-thumb img')].filter(i => i.naturalWidth > 0).length,
      hint: !document.getElementById('stage-hint').classList.contains('is-hidden'),
    }))()`);
    check("три изображения в списке", opened.pages === 3, opened.pages);
    check("имя папки в шапке", opened.name === "comic", opened.name);
    check("счётчик изображений", opened.counter === "01/03", opened.counter);
    check("холст заполнен", opened.canvas.cssW > 600 && opened.canvas.h > 500, JSON.stringify(opened.canvas));
    check("миниатюры отрисованы", opened.thumbs === 3, opened.thumbs);
    check("подсказка видна", opened.hint === true, String(opened.hint));
    await cdp.shot("02-opened.png");

    /* ---------- выделение с клавиатуры (N) ---------- */
    await cdp.evaluate("document.getElementById('stage').focus()");
    await cdp.key("n", "KeyN", 78);
    await sleep(250);
    const kbCreate = await cdp.evaluate(
      "(window.Kroy.store.work.pages['sample-01.png'] || { sels: [] }).sels.length"
    );
    check("клавиша N создаёт область", kbCreate === 1, kbCreate);
    await cdp.key("Delete", "Delete", 46);
    await sleep(250);
    const kbDelete = await cdp.evaluate(
      "(window.Kroy.store.work.pages['sample-01.png'] || { sels: [] }).sels.length"
    );
    check("Delete убирает область с клавиатуры", kbDelete === 0, kbDelete);

    /* ---------- пробел без выделений = пропуск ---------- */
    await cdp.evaluate("document.getElementById('stage').focus()");
    await cdp.key(" ", "Space", 32, " ");
    await sleep(700);
    const skipState = await cdp.evaluate(`(() => ({
      counter: document.getElementById('counter-now').textContent,
      skipped: !!(window.Kroy.store.work.pages['sample-01.png'] || {}).skipped,
      sub: (document.querySelector('.page-item[data-i="0"] .page-sub') || {}).textContent,
    }))()`);
    check("пробел без выделений открывает следующее", skipState.counter === "02", skipState.counter);
    check("пропуск отмечен в прогрессе", skipState.skipped === true, String(skipState.skipped));
    check("строка списка показывает «пропущено»", skipState.sub === "пропущено", skipState.sub);
    await cdp.key("ArrowLeft", "ArrowLeft", 37);
    await sleep(600);

    /* ---------- пробел после клика по настройке (фокус на кнопке) ---------- */
    const ratioBox = await cdp.evaluate(`(() => {
      const r = document.querySelector('.ratio[data-ratio="4:5"]').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await cdp.click(ratioBox.x, ratioBox.y);
    await sleep(250);
    const focused = await cdp.evaluate("document.activeElement ? document.activeElement.className : ''");
    check("клик по настройке оставляет фокус на ней", focused === "ratio", focused);
    const counterBefore = await cdp.evaluate("document.getElementById('counter-now').textContent");
    await cdp.key(" ", "Space", 32, " ");
    await sleep(700);
    const counterAfter = await cdp.evaluate("document.getElementById('counter-now').textContent");
    check("пробел работает с фокусом на настройке", counterAfter !== counterBefore, counterBefore + " -> " + counterAfter);
    await cdp.evaluate("document.querySelector('.ratio[data-ratio=\"1:1\"]').click()");
    await cdp.evaluate("document.getElementById('stage').focus()");
    await cdp.key("ArrowLeft", "ArrowLeft", 37);
    await sleep(600);

    /* ---------- выделение мышью ---------- */
    const geo = await cdp.evaluate(`(() => {
      const r = document.getElementById('stage').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    await cdp.drag(geo.cx - 90, geo.cy - 90, geo.cx + 80, geo.cy + 70);
    await sleep(260);

    const sel1 = await cdp.evaluate(`(() => {
      const p = window.Kroy.store.work.pages['sample-01.png'];
      const sel = p && p.sels && p.sels[0];
      return sel ? { n: p.sels.length, w: sel.w, h: sel.h, ratio: sel.w / sel.h, x: sel.x, y: sel.y } : { n: 0 };
    })()`);
    check("выделение создано", sel1.n === 1, JSON.stringify(sel1));
    check("пропорции 1:1 соблюдены", sel1.n === 1 && Math.abs(sel1.ratio - 1) < 0.02, sel1.ratio && sel1.ratio.toFixed(4));

    const ui1 = await cdp.evaluate(`(() => ({
      count: document.getElementById('sel-count').textContent.trim(),
      saveEnabled: !document.getElementById('save-next').disabled,
      preview: document.getElementById('preview-plate').classList.contains('is-filled'),
      badge: document.querySelector('.page-item[data-i="0"] .page-badge').textContent,
    }))()`);
    check("счётчик областей", ui1.count.startsWith("1 "), ui1.count);
    check("кнопка сохранения активна", ui1.saveEnabled === true, String(ui1.saveEnabled));
    check("предпросмотр заполнен", ui1.preview === true, String(ui1.preview));
    check("бейдж изображения показывает 1", ui1.badge === "1", ui1.badge);

    /* второе выделение — свободные пропорции */
    await cdp.evaluate(`document.querySelector('[data-ratio="free"]').click()`);
    await cdp.drag(geo.cx - 40, geo.cy + 120, geo.cx + 120, geo.cy + 200);
    await sleep(220);
    const sel2 = await cdp.evaluate(`(() => {
      const p = window.Kroy.store.work.pages['sample-01.png'];
      return { n: p.sels.length, second: p.sels[1] ? { w: p.sels[1].w, h: p.sels[1].h } : null };
    })()`);
    check("второе выделение добавлено", sel2.n === 2, JSON.stringify(sel2));

    const previewStack = await cdp.evaluate(`(() => {
      const items = [...document.querySelectorAll('.preview-item')];
      const plate = document.getElementById('preview-plate');
      const clipped = items.filter((i) => {
        const c = i.querySelector('canvas').getBoundingClientRect();
        const b = i.getBoundingClientRect();
        return c.height > b.height - 1 || c.width > b.width - 1;
      }).length;
      return {
        count: items.length,
        ready: items.filter((i) => i.querySelector('canvas').width > 4).length,
        numbers: items.map((i) => i.querySelector('.preview-number').textContent).join(','),
        clipped: clipped,
        overflow: plate.scrollWidth > plate.clientWidth + 1,
      };
    })()`);
    check("предпросмотр не обрезает стикеры", previewStack.clipped === 0, previewStack.clipped);
    check("предпросмотр не выезжает по ширине", previewStack.overflow === false, String(previewStack.overflow));
    check("предпросмотр показывает все области", previewStack.count === 2, JSON.stringify(previewStack));
    check("у каждого стикера в предпросмотре своя картинка", previewStack.ready === 2, previewStack.ready);
    check("в предпросмотре есть номера", previewStack.numbers === "1,2", previewStack.numbers);

    /* растягивание за ручку с зафиксированными пропорциями */
    await cdp.evaluate(`document.querySelector('[data-ratio="1:1"]').click()`);
    const firstScreen = await cdp.evaluate(`(() => {
      const r = document.getElementById('stage').getBoundingClientRect();
      const imgW = 1240, imgH = 1754, pad = 26;
      const scale = Math.min((r.width - pad * 2) / imgW, (r.height - pad * 2) / imgH);
      const ox = Math.round((r.width - imgW * scale) / 2);
      const oy = Math.round((r.height - imgH * scale) / 2);
      const sel = window.Kroy.store.work.pages['sample-01.png'].sels[0];
      const to = (ix, iy) => ({ x: r.left + ox + ix * scale, y: r.top + oy + iy * scale });
      return { corner: to(sel.x + sel.w, sel.y + sel.h), inside: to(sel.x + sel.w / 2, sel.y + sel.h / 2), sel };
    })()`);
    await cdp.click(firstScreen.inside.x, firstScreen.inside.y);
    await sleep(150);
    await cdp.drag(firstScreen.corner.x, firstScreen.corner.y, firstScreen.corner.x - 46, firstScreen.corner.y - 46);
    await sleep(220);
    const resized = await cdp.evaluate(`(() => {
      const s = window.Kroy.store.work.pages['sample-01.png'].sels[0];
      return { x: s.x, y: s.y, w: s.w, h: s.h, ratio: s.w / s.h, right: s.x + s.w, bottom: s.y + s.h };
    })()`);
    check("ручка сохранила пропорции", Math.abs(resized.ratio - 1) < 0.02, resized.ratio.toFixed(4));
    check("ручка уменьшила область", resized.w < firstScreen.sel.w - 20, `${firstScreen.sel.w} → ${resized.w}`);
    check(
      "область осталась внутри изображения",
      resized.x >= 0 && resized.y >= 0 && resized.right <= 1240.5 && resized.bottom <= 1754.5,
      JSON.stringify(resized)
    );
    await cdp.shot("03-selections.png");

    /* ---------- сохранение по пробелу ---------- */
    await cdp.evaluate("document.getElementById('stage').focus()");
    await cdp.key(" ", "Space", 32, " ");
    await waitFor(() => cdp.evaluate("window.__written.length >= 2"), "файлы записаны", 15000);
    await sleep(400);

    const saved = await cdp.evaluate(`(async () => {
      const out = [];
      for (const w of window.__written) {
        const bmp = await createImageBitmap(w.blob);
        const cv = document.createElement('canvas');
        cv.width = bmp.width; cv.height = bmp.height;
        const ctx = cv.getContext('2d');
        ctx.drawImage(bmp, 0, 0);
        const px = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
        out.push({
          name: w.name, type: w.blob.type, w: bmp.width, h: bmp.height,
          corner: px(0, 0), edge: px(1, Math.floor(bmp.height / 2)),
          centre: px(Math.floor(bmp.width / 2), Math.floor(bmp.height / 2)),
        });
      }
      return {
        files: out,
        index: window.Kroy.store.work.last,
        count: document.getElementById('counter-now').textContent,
        fileName: document.getElementById('file-name').textContent,
        state: document.body.dataset.state,
        toast: (document.querySelector('.toast:last-child span') || {}).textContent || '',
      };
    })()`);
    if (saved.count !== "02") console.log("диагностика сохранения:", JSON.stringify(saved));

    check("записано два файла", saved.files.length === 2, saved.files.map((f) => f.name).join(", "));
    check("имя по шаблону", saved.files[0] && saved.files[0].name === "sample-01_1.png", saved.files[0] && saved.files[0].name);
    check("второй файл пронумерован", saved.files[1] && saved.files[1].name === "sample-01_2.png", saved.files[1] && saved.files[1].name);
    check("формат PNG", saved.files[0] && saved.files[0].type === "image/png", saved.files[0] && saved.files[0].type);
    check(
      "угол прозрачный (скругление)",
      saved.files[0] && saved.files[0].corner[3] === 0,
      saved.files[0] && JSON.stringify(saved.files[0].corner)
    );
    check(
      "середина непрозрачная",
      saved.files[0] && saved.files[0].centre[3] === 255,
      saved.files[0] && JSON.stringify(saved.files[0].centre)
    );
    check(
      "белая обводка по краю",
      saved.files[0] && saved.files[0].edge[0] > 240 && saved.files[0].edge[1] > 240 && saved.files[0].edge[3] === 255,
      saved.files[0] && JSON.stringify(saved.files[0].edge)
    );
    check("квадратные пропорции в выводе", saved.files[0] && Math.abs(saved.files[0].w / saved.files[0].h - 1) < 0.03,
      saved.files[0] && `${saved.files[0].w}×${saved.files[0].h}`);
    check("изображение сменилось после сохранения", saved.count === "02", saved.count);

    const sizes = await cdp.evaluate(`(() => {
      const base = Object.assign({}, window.Kroy.store.settings);
      const sel = { x: 0, y: 0, w: 400, h: 600 };
      const frame = 2 * base.pad + 2 * (base.outline ? base.outlineWidth : 0);
      const width = window.Kroy.crop.geometry(sel, Object.assign({}, base, { sizeMode: 'width', sizeValue: 320 }));
      const height = window.Kroy.crop.geometry(sel, Object.assign({}, base, { sizeMode: 'height', sizeValue: 512 }));
      const auto = window.Kroy.crop.geometry(sel, Object.assign({}, base, { sizeMode: 'auto' }));
      return {
        widthTotal: width.w,
        heightTotal: height.h,
        widthInnerAspect: width.W / width.H,
        autoOk: auto.w === 400 + frame && auto.h === 600 + frame,
        autoSize: auto.w + '×' + auto.h,
      };
    })()`);
    check("режим «ширина»: файл ровно 320 по ширине", sizes.widthTotal === 320, sizes.widthTotal);
    check("режим «высота»: файл ровно 512 по высоте", sizes.heightTotal === 512, sizes.heightTotal);
    check("пропорции выреза сохраняются", Math.abs(sizes.widthInnerAspect - 400 / 600) < 0.01, sizes.widthInnerAspect.toFixed(3));
    check("режим «как есть» не масштабирует", sizes.autoOk === true, sizes.autoSize);

    const permCalls = await cdp.evaluate("window.__permCalls");
    check("права на запись не переспрашиваются", permCalls === 0, permCalls);
    await cdp.shot("04-saved-next.png");

    /* ---------- навигация, undo, удаление ---------- */
    await cdp.key("ArrowLeft", "ArrowLeft", 37);
    await sleep(500);
    const back = await cdp.evaluate(`(() => ({
      counter: document.getElementById('counter-now').textContent,
      badge: document.querySelector('.page-item[data-i="0"] .page-badge').textContent,
      sels: (window.Kroy.store.work.pages['sample-01.png'] || {}).sels.length,
    }))()`);
    check("возврат на первое изображение", back.counter === "01", back.counter);
    check("выделения сохранились между изображениями", back.sels === 2, back.sels);

    await cdp.evaluate(`document.querySelector('.page-item[data-i="0"]').click()`);
    await sleep(300);
    await cdp.click(geo.cx - 90 + 10, geo.cy - 90 + 10);
    await sleep(150);
    await cdp.key("Delete", "Delete", 46);
    await sleep(250);
    const afterDelete = await cdp.evaluate(`(window.Kroy.store.work.pages['sample-01.png'] || {}).sels.length`);
    check("удаление выделения", afterDelete === 1, afterDelete);

    await cdp.evaluate("document.getElementById('stage').focus()");
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90, modifiers: 2,
    });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90, modifiers: 2 });
    await sleep(250);
    const afterUndo = await cdp.evaluate(`(window.Kroy.store.work.pages['sample-01.png'] || {}).sels.length`);
    check("Ctrl+Z возвращает выделение", afterUndo === 2, afterUndo);

    /* ---------- раскладка и контраст ---------- */
    const layout = await cdp.evaluate(`(() => {
      const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right), b: Math.round(b.bottom) }; };
      const lum = (c) => { const f = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
      const parse = (s) => { const m = s.match(/[\\d.]+/g).map(Number); return m; };
      const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
      const bg = (el) => { let n = el; while (n) { const c = getComputedStyle(n).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)') return parse(c); n = n.parentElement; } return [14,17,18]; };
      const label = document.querySelector('.field-label');
      const primary = document.querySelector('.btn-primary');
      return {
        top: box('.topbar'), brand: box('.brand'), folders: box('.folders'), right: box('.topbar-right'),
        format: box('.panel-format'), stage: box('.stage-wrap'), pages: box('.panel-pages'),
        action: box('.action-bar'), toolbar: box('.stage-toolbar'), list: box('.page-list'),
        scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
        vh: window.innerHeight,
        contrast: {
          label: ratio(parse(getComputedStyle(label).color), bg(label)),
          body: ratio(parse(getComputedStyle(document.body).color), bg(document.body)),
          primary: ratio(parse(getComputedStyle(primary).color), parse(getComputedStyle(primary).backgroundColor)),
        },
        scrollOverflow: (() => {
          const bad = [];
          document.querySelectorAll('.panel-scroll, .page-list, .action-bar, .topbar, .stage-toolbar').forEach(el => {
            if (el.scrollWidth > el.clientWidth + 1) bad.push((el.className || el.id) + ' ' + el.scrollWidth + '>' + el.clientWidth);
          });
          return bad;
        })(),
      };
    })()`);

    check("нет горизонтальной прокрутки", layout.scrollW <= layout.clientW + 1, `${layout.scrollW} / ${layout.clientW}`);
    check("топбар не перекрывается", layout.brand.r <= layout.folders.x + 1 && layout.folders.r <= layout.right.x + 1,
      `${layout.brand.r} <= ${layout.folders.x}, ${layout.folders.r} <= ${layout.right.x}`);
    check("панели прижаты к краям", layout.format.x === 0 && layout.pages.r === 1440, `${layout.format.x}..${layout.pages.r}`);
    check("холст заполняет высоту", layout.stage.h > 600, layout.stage.h);
    check("панель действий внизу", Math.abs(layout.action.b - layout.vh) <= 1, `${layout.action.b} / ${layout.vh}`);
    check("контраст подписей >= 4.5", layout.contrast.label >= 4.5, layout.contrast.label.toFixed(2));
    check("контраст текста >= 7", layout.contrast.body >= 7, layout.contrast.body.toFixed(2));
    check("контраст кнопки >= 4.5", layout.contrast.primary >= 4.5, layout.contrast.primary.toFixed(2));
    check("нет распирающих блоков", layout.scrollOverflow.length === 0, layout.scrollOverflow.join(" | "));

    const targets = await cdp.evaluate(`[...document.querySelectorAll('.btn, .icon-btn, .ratio, .switch, .seg button, .link-btn')].map(el => {
      const b = el.getBoundingClientRect();
      return { w: Math.round(b.width), h: Math.round(b.height), label: (el.textContent || el.id || '').trim().slice(0, 18) };
    }).filter(t => t.h > 0 && t.h < 24)`);
    check("кликабельные зоны не ниже 24px", targets.length === 0, JSON.stringify(targets));

    const switchHit = await cdp.evaluate(`(() => {
      const sw = document.getElementById('outline-on');
      const b = sw.getBoundingClientRect();
      const el = document.elementFromPoint(b.x + b.width / 2, b.y - 4);
      return el === sw || sw.contains(el);
    })()`);
    check("переключатель ловит клик за пределами", switchHit === true, String(switchHit));

    /* ---------- пакетное сохранение ---------- */
    await cdp.evaluate(`document.querySelector('.page-item[data-i="1"]').click()`);
    await sleep(600);
    const geo2 = await cdp.evaluate(`(() => {
      const r = document.getElementById('stage').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    await cdp.drag(geo2.cx - 60, geo2.cy - 60, geo2.cx + 60, geo2.cy + 40);
    await sleep(250);
    const before = await cdp.evaluate("window.__written.length");
    await cdp.evaluate("document.getElementById('save-all').click()");
    await waitFor(() => cdp.evaluate(`window.__written.length >= ${before + 3}`), "пакетное сохранение", 20000);
    await sleep(300);
    const batch = await cdp.evaluate(`(() => ({
      written: window.__written.map(w => w.name),
      page2: window.Kroy.store.work.pages['sample-02.png'].sels.length,
      done: window.Kroy.store.work.pages['sample-01.png'].done === true,
      buttonHidden: document.getElementById('save-all').hidden,
    }))()`);
    const batchNames = batch.written.slice(before);
    check("пакет дописал изменённые изображения", batchNames.length === 3, batchNames.join(", "));
    check("пакет покрыл оба изображения", batchNames.filter((n) => n.startsWith("sample-01")).length === 2 && batchNames.includes("sample-02_1.png"), batchNames.join(", "));
    check("два изображения помечены готовыми", batch.done === true && batch.page2 === 1, JSON.stringify(batch));
    check("кнопка «Сохранить всё» спрятана", batch.buttonHidden === true, String(batch.buttonHidden));

    /* ---------- настройки переживают перезапуск ---------- */
    await cdp.evaluate(`(() => {
      const r = document.getElementById('radius');
      r.value = '64';
      r.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-ratio="4:5"]').click();
      const sw = document.getElementById('outline-on');
      sw.click();
    })()`);
    await sleep(600);
    await navigate(BASE);
    const persisted = await cdp.evaluate(`(() => ({
      radius: document.getElementById('radius').value,
      ratio: document.querySelector('[data-ratio][aria-checked="true"]').dataset.ratio,
      outline: document.getElementById('outline-on').getAttribute('aria-checked'),
      state: document.body.dataset.state,
      stored: Object.keys(localStorage).filter(k => k.startsWith('kroy:')).length,
    }))()`);
    check("радиус сохранился", persisted.radius === "64", persisted.radius);
    check("пропорции сохранились", persisted.ratio === "4:5", persisted.ratio);
    check("обводка сохранилась", persisted.outline === "false", persisted.outline);
    check("настройки в localStorage", persisted.stored >= 2, persisted.stored);

    /* ---------- выделения переживают перезапуск ---------- */
    await cdp.evaluate("document.getElementById('empty-pick').click()");
    await waitFor(() => cdp.evaluate("document.body.dataset.state === 'pages'"), "повторное открытие");
    await sleep(700);
    const resumed = await cdp.evaluate(`(() => ({
      file: document.getElementById('file-name').textContent,
      counter: document.getElementById('counter-now').textContent,
      sels: (window.Kroy.store.work.pages['sample-01.png'] || {}).sels.length,
      badge: document.querySelector('.page-item[data-i="0"] .page-badge').textContent,
    }))()`);
    check("открылось последнее изображение", resumed.counter === "02", resumed.counter);
    check("выделения восстановлены", resumed.sels === 2, resumed.sels);
    check("бейдж восстановлен", resumed.badge === "2", resumed.badge);
    await cdp.shot("07-resumed.png");

    /* ---------- демо ---------- */
    await navigate(BASE);
    await cdp.evaluate("document.getElementById('load-demo').click()");
    await waitFor(() => cdp.evaluate("document.body.dataset.state === 'pages'"), "демо");
    await sleep(700);
    const demo = await cdp.evaluate(`(() => ({
      pages: document.querySelectorAll('.page-item').length,
      file: document.getElementById('file-name').textContent,
      size: document.getElementById('file-size').textContent,
      folder: document.getElementById('in-name').textContent,
      canvas: document.getElementById('stage').width > 500,
    }))()`);
    check("демо: три изображения", demo.pages === 3, demo.pages);
    check("демо: изображение загружено", demo.file === "sample-01.png" && /1240 × 1754/.test(demo.size), demo.size);
    check("демо: подписано как пример", demo.folder === "Пример", demo.folder);
    check("демо: холст работает", demo.canvas === true, String(demo.canvas));
    await cdp.shot("08-demo.png");

    await cdp.evaluate(`document.querySelector('.page-item[data-i="2"]').click()`);
    await sleep(700);
    const sheet = await cdp.evaluate(`(() => ({
      file: document.getElementById('file-name').textContent,
      size: document.getElementById('file-size').textContent,
      drawn: (() => { const c = document.getElementById('stage'); return c.width > 0 && c.height > 0; })(),
      toast: document.querySelectorAll('.toast').length,
    }))()`);
    check("демо: квадратный лист открылся", sheet.file === "sample-03.png" && sheet.size === "1400 × 1400", `${sheet.file} ${sheet.size}`);
    check("демо: лист нарисован", sheet.drawn === true, String(sheet.drawn));
    await cdp.shot("10-demo-sheet.png");

    await cdp.evaluate(`document.querySelector('.page-item[data-i="1"]').click()`);
    await sleep(700);
    const wide = await cdp.evaluate(`(() => ({
      file: document.getElementById('file-name').textContent,
      size: document.getElementById('file-size').textContent,
    }))()`);
    check("демо: альбомная афиша открылась", wide.file === "sample-02.png" && wide.size === "1600 × 1200", `${wide.file} ${wide.size}`);
    await cdp.shot("11-demo-poster.png");

    /* ---------- узкий экран ---------- */
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    const narrow = await cdp.evaluate(`(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      pagesPos: getComputedStyle(document.getElementById('panel-pages')).position,
      formatPos: getComputedStyle(document.getElementById('panel-format')).position,
      stageW: Math.round(document.getElementById('stage-wrap').getBoundingClientRect().width),
    }))()`);
    check("1100px: без прокрутки", narrow.scrollW <= narrow.clientW + 1, `${narrow.scrollW}/${narrow.clientW}`);
    check("1100px: список изображений поверх", narrow.pagesPos === "fixed", narrow.pagesPos);
    check("1100px: панель формата в сетке", narrow.formatPos === "static", narrow.formatPos);
    check("1100px: холст не уже 760", narrow.stageW >= 760, narrow.stageW);
    await cdp.shot("05-narrow-1100.png");

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    const phone = await cdp.evaluate(`(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      action: Math.round(document.querySelector('.action-bar').getBoundingClientRect().bottom),
      vh: window.innerHeight,
      stageW: Math.round(document.getElementById('stage-wrap').getBoundingClientRect().width),
      formatPos: getComputedStyle(document.getElementById('panel-format')).position,
      kbd: getComputedStyle(document.querySelector('#save-next kbd')).display,
      brand: getComputedStyle(document.querySelector('.brand-name')).display,
    }))()`);
    check("390px: без прокрутки", phone.scrollW <= phone.clientW + 1, `${phone.scrollW}/${phone.clientW}`);
    check("390px: панель действий внизу", Math.abs(phone.action - phone.vh) <= 1, `${phone.action}/${phone.vh}`);
    check("390px: холст на всю ширину", phone.stageW >= 380, phone.stageW);
    check("390px: формат поверх", phone.formatPos === "fixed", phone.formatPos);
    const overflowers = await cdp.evaluate(`(() => {
      const w = document.documentElement.clientWidth;
      const out = [];
      const name = (el) => (el.id || (typeof el.className === 'string' ? el.className : '') || el.tagName);
      document.querySelectorAll('body *').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.width > 0 && b.right > w + 1) {
          const cs = getComputedStyle(el);
          out.push({
            el: name(el),
            right: Math.round(b.right),
            width: Math.round(b.width),
            minW: cs.minWidth,
            display: cs.display,
            pos: cs.position,
            parent: el.parentElement ? name(el.parentElement) + ':' + Math.round(el.parentElement.getBoundingClientRect().width) : '',
            cols: cs.gridTemplateColumns,
          });
        }
      });
      return { w, inner: window.innerWidth, items: out.slice(0, 6) };
    })()`);
    check("390px: ничего не выезжает за экран", overflowers.items.length === 0, JSON.stringify(overflowers, null, 1));


    check("390px: подсказка клавиши скрыта", phone.kbd === "none", phone.kbd);
    await cdp.shot("06-phone.png");

    /* ---------- консоль ---------- */
    check("нет ошибок в консоли", cdp.errors.length === 0, cdp.errors.slice(0, 3).join(" | "));

    await fs.writeFile(path.join(SHOTS, "console.log"), cdp.logs.join("\n"), "utf8");
  } finally {
    cdp.close();
    chrome.kill();
    server.kill();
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
