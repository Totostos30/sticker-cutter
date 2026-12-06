/* Крой — холст: показ страницы, выделения, зум и панорама */
(function (K) {
  "use strict";

  const U = K.util;

  const ACCENT = "#9ad2b8";
  const ACCENT_RGB = "154,210,184";

  const HANDLE_VIS = 8;
  const HIT = 10;
  const MIN_DRAW = 8;
  const FLASH_MS = 340;

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function Stage(canvas, wrap) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.ctx = canvas.getContext("2d");
    this.dpr = 1;
    this.w = 1;
    this.h = 1;

    this.img = null;
    this.imgW = 0;
    this.imgH = 0;

    this.view = { scale: 1, x: 0, y: 0 };
    this.autoFit = true;
    this.sels = [];
    this.selectedId = null;
    this.hoverId = null;
    this.page = null;
    this.ratio = null;
    this.settings = null;

    this.drag = null;
    this.flashAnim = null;
    this.handlers = { change: [], select: [], view: [] };

    this._bind();
    this._observe();
  }

  Stage.prototype.on = function (name, fn) {
    (this.handlers[name] || (this.handlers[name] = [])).push(fn);
  };

  Stage.prototype._emit = function (name, payload) {
    const list = this.handlers[name] || [];
    for (const fn of list) fn(payload);
  };

  /* ------------------------------ геометрия ------------------------------ */

  Stage.prototype._observe = function () {
    const onResize = () => this._resize();
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(onResize);
      this._ro.observe(this.wrap);
    }
    window.addEventListener("resize", onResize);
    this._resize();
  };

  Stage.prototype._resize = function () {
    const rect = this.wrap.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    if (this.img) {
      if (this.autoFit) {
        this.fit();
      } else {
        this.clampView();
        this.draw();
      }
    }
  };

  Stage.prototype.toImage = function (clientX, clientY) {
    const r = this.wrap.getBoundingClientRect();
    return {
      x: (clientX - r.left - this.view.x) / this.view.scale,
      y: (clientY - r.top - this.view.y) / this.view.scale,
    };
  };

  Stage.prototype.toScreen = function (ix, iy) {
    return { x: ix * this.view.scale + this.view.x, y: iy * this.view.scale + this.view.y };
  };

  Stage.prototype.clampView = function () {
    const iw = this.imgW * this.view.scale;
    const ih = this.imgH * this.view.scale;
    const keepX = Math.min(iw, this.w) * 0.5;
    const keepY = Math.min(ih, this.h) * 0.5;
    this.view.x = U.clamp(this.view.x, keepX - iw, this.w - keepX);
    this.view.y = U.clamp(this.view.y, keepY - ih, this.h - keepY);
  };

  Stage.prototype.fit = function () {
    if (!this.imgW) return;
    this.autoFit = true;
    const pad = 26;
    const scale = Math.min((this.w - pad * 2) / this.imgW, (this.h - pad * 2) / this.imgH);
    this.view.scale = U.clamp(scale, 0.02, 2);
    this.view.x = Math.round((this.w - this.imgW * this.view.scale) / 2);
    this.view.y = Math.round((this.h - this.imgH * this.view.scale) / 2);
    this.draw();
    this._emit("view", { scale: this.view.scale });
  };

  Stage.prototype.zoomAt = function (clientX, clientY, factor) {
    if (!this.img) return;
    const before = this.view.scale;
    const next = U.clamp(before * factor, 0.03, 8);
    if (next === before) return;
    this.autoFit = false;
    const r = this.wrap.getBoundingClientRect();
    const cx = clientX === undefined ? this.w / 2 : clientX - r.left;
    const cy = clientY === undefined ? this.h / 2 : clientY - r.top;
    const ix = (cx - this.view.x) / before;
    const iy = (cy - this.view.y) / before;
    this.view.scale = next;
    this.view.x = cx - ix * next;
    this.view.y = cy - iy * next;
    this.clampView();
    this.draw();
    this._emit("view", { scale: this.view.scale });
  };

  Stage.prototype.zoomBy = function (factor) {
    this.zoomAt(undefined, undefined, factor);
  };

  /* ------------------------------ контент ------------------------------ */

  Stage.prototype.setImage = function (img, info) {
    this.img = img;
    this.imgW = info.width || img.width;
    this.imgH = info.height || img.height;
    this.sels = info.sels || [];
    this.page = info.page || null;
    this.selectedId = null;
    this.hoverId = null;
    this.drag = null;
    this.flashAnim = null;
    this.fit();
    this._emit("select", null);
  };

  Stage.prototype.clear = function () {
    this.img = null;
    this.sels = [];
    this.page = null;
    this.selectedId = null;
    this.drag = null;
    this.flashAnim = null;
    this.draw();
  };

  Stage.prototype.setRatio = function (ratio) {
    this.ratio = ratio;
    this.draw();
  };

  Stage.prototype.setSettings = function (settings) {
    this.settings = settings;
    this.draw();
  };

  Stage.prototype.getSel = function (id) {
    if (!id) return null;
    for (const s of this.sels) if (s.id === id) return s;
    return null;
  };

  Stage.prototype.select = function (id) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.draw();
    this._emit("select", this.getSel(id));
  };

  /* ------------------------------ отмена ------------------------------ */

  Stage.prototype._snapshot = function () {
    return this.sels.map((s) => ({ id: s.id, x: s.x, y: s.y, w: s.w, h: s.h }));
  };

  Stage.prototype.pushUndo = function () {
    if (!this.page) return null;
    this.page.undo = this.page.undo || [];
    this.page.redo = [];
    const snap = this._snapshot();
    this.page.undo.push(snap);
    if (this.page.undo.length > 80) this.page.undo.shift();
    return snap;
  };

  Stage.prototype._restore = function (list) {
    this.sels = list.map((s) => ({ ...s }));
    if (this.page) this.page.sels = this.sels;
    if (!this.getSel(this.selectedId)) this.selectedId = null;
    this.draw();
    this._emit("change", { source: "history", changed: true });
    this._emit("select", this.getSel(this.selectedId));
  };

  Stage.prototype.undo = function () {
    if (!this.page || !this.page.undo || !this.page.undo.length) return false;
    (this.page.redo = this.page.redo || []).push(this._snapshot());
    const prev = this.page.undo.pop();
    this._restore(prev);
    return true;
  };

  Stage.prototype.redo = function () {
    if (!this.page || !this.page.redo || !this.page.redo.length) return false;
    (this.page.undo = this.page.undo || []).push(this._snapshot());
    const next = this.page.redo.pop();
    this._restore(next);
    return true;
  };

  /* ------------------------------ выделения ------------------------------ */

  Stage.prototype.deleteSelected = function () {
    const sel = this.getSel(this.selectedId);
    if (!sel) return false;
    this.pushUndo();
    const i = this.sels.indexOf(sel);
    this.sels.splice(i, 1);
    const next = this.sels[Math.min(i, this.sels.length - 1)];
    this.selectedId = next ? next.id : null;
    this.draw();
    this._emit("change", { source: "delete", changed: true });
    this._emit("select", this.getSel(this.selectedId));
    return true;
  };

  /** Новое выделение в центре видимой части холста — вход с клавиатуры. */
  Stage.prototype.createAtCenter = function (size) {
    if (!this.img || !this.page) return null;
    this.pushUndo();
    const w = Math.min(size || 240, this.imgW);
    const h = Math.min(size || 240, this.imgH);
    const cx = (this.w / 2 - this.view.x) / this.view.scale;
    const cy = (this.h / 2 - this.view.y) / this.view.scale;
    const sel = {
      id: U.uid(),
      x: U.clamp(Math.round(cx - w / 2), 0, Math.max(0, this.imgW - w)),
      y: U.clamp(Math.round(cy - h / 2), 0, Math.max(0, this.imgH - h)),
      w,
      h,
    };
    this.sels.push(sel);
    this.selectedId = sel.id;
    this.draw();
    this._emit("change", { source: "create", changed: true });
    this._emit("select", sel);
    return sel;
  };

  Stage.prototype.nudge = function (dx, dy, resize) {
    const sel = this.getSel(this.selectedId);
    if (!sel) return false;
    this.pushUndo();
    if (resize) {
      const min = MIN_DRAW;
      sel.w = U.clamp(sel.w + dx, min, this.imgW - sel.x);
      sel.h = U.clamp(sel.h + dy, min, this.imgH - sel.y);
    } else {
      sel.x = U.clamp(sel.x + dx, 0, this.imgW - sel.w);
      sel.y = U.clamp(sel.y + dy, 0, this.imgH - sel.h);
    }
    this.draw();
    this._emit("change", { source: "nudge", changed: true });
    return true;
  };

  Stage.prototype.flash = function (ids) {
    if (!ids || !ids.length) return;
    this.flashAnim = { ids: ids.slice(), t0: performance.now() };
    const step = () => {
      if (!this.flashAnim) return;
      const t = (performance.now() - this.flashAnim.t0) / FLASH_MS;
      if (t >= 1) {
        this.flashAnim = null;
        this.draw();
        return;
      }
      this.draw();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  /* ------------------------------ ввод ------------------------------ */

  Stage.prototype._rect = function (sel) {
    const p = this.toScreen(sel.x, sel.y);
    return { x: p.x, y: p.y, w: sel.w * this.view.scale, h: sel.h * this.view.scale };
  };

  Stage.prototype._radiusScreen = function (sel) {
    if (!this.settings || !sel) return 0;
    return K.crop.radiusInImage(sel, this.settings) * this.view.scale;
  };

  Stage.prototype._handles = function (sel) {
    const r = this._rect(sel);
    const out = [];
    const xs = [r.x, r.x + r.w / 2, r.x + r.w];
    const ys = [r.y, r.y + r.h / 2, r.y + r.h];
    const cornerOrEdge = (hx, hy) => {
      if (this.ratio && (hx === 0 || hy === 0)) return;
      out.push({ hx, hy, sx: xs[hx + 1], sy: ys[hy + 1] });
    };
    for (const hy of [-1, 0, 1]) for (const hx of [-1, 0, 1]) {
      if (hx === 0 && hy === 0) continue;
      cornerOrEdge(hx, hy);
    }
    return out;
  };

  Stage.prototype._hitHandle = function (sel, clientX, clientY) {
    const r = this.wrap.getBoundingClientRect();
    const cx = clientX - r.left;
    const cy = clientY - r.top;
    for (const h of this._handles(sel)) {
      if (Math.abs(cx - h.sx) <= HIT && Math.abs(cy - h.sy) <= HIT) return h;
    }
    return null;
  };

  Stage.prototype._hitSel = function (p) {
    for (let i = this.sels.length - 1; i >= 0; i--) {
      const s = this.sels[i];
      if (p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h) return s;
    }
    return null;
  };

  Stage.prototype._bind = function () {
    const c = this.canvas;

    c.addEventListener("pointerdown", (e) => this._down(e));
    c.addEventListener("pointermove", (e) => this._move(e));
    c.addEventListener("pointerup", (e) => this._up(e));
    c.addEventListener("pointercancel", (e) => this._up(e));
    c.addEventListener("pointerleave", () => {
      if (!this.drag && this.hoverId) {
        this.hoverId = null;
        this.draw();
      }
    });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener(
      "wheel",
      (e) => {
        if (!this.img) return;
        e.preventDefault();
        this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016));
      },
      { passive: false }
    );
    c.addEventListener("dblclick", (e) => {
      if (!this.img) return;
      const p = this.toImage(e.clientX, e.clientY);
      const hit = this._hitSel(p);
      if (hit) {
        this.select(hit.id);
        return;
      }
      this.fit();
    });
  };

  Stage.prototype._down = function (e) {
    if (!this.img) return;
    /* фокус на холст: дальше работают клавиши. После мыши кольцо фокуса не рисуется */
    try {
      this.canvas.focus({ preventScroll: true });
    } catch (err) {
      /* ignore */
    }
    if (e.button === 1 || e.button === 2 || e.altKey) {
      e.preventDefault();
      this.drag = { mode: "pan", startX: e.clientX, startY: e.clientY, vx: this.view.x, vy: this.view.y };
      this.canvas.classList.add("is-panning");
      this._capture(e);
      return;
    }
    if (e.button !== 0) return;

    const p = this.toImage(e.clientX, e.clientY);
    const selected = this.getSel(this.selectedId);

    if (selected) {
      const handle = this._hitHandle(selected, e.clientX, e.clientY);
      if (handle) {
        this.pushUndo();
        this.drag = {
          mode: "resize",
          id: selected.id,
          hx: handle.hx,
          hy: handle.hy,
          rect: { x: selected.x, y: selected.y, w: selected.w, h: selected.h },
          before: JSON.stringify(this.sels),
        };
        this._capture(e);
        return;
      }
    }

    const hit = this._hitSel(p);
    if (hit) {
      this.select(hit.id);
      this.pushUndo();
      this.drag = {
        mode: "move",
        id: hit.id,
        grabX: p.x - hit.x,
        grabY: p.y - hit.y,
        before: JSON.stringify(this.sels),
      };
      this.canvas.classList.add("is-moving");
      this._capture(e);
      return;
    }

    /* новое выделение */
    const ax = U.clamp(p.x, 0, this.imgW);
    const ay = U.clamp(p.y, 0, this.imgH);
    this.pushUndo();
    const sel = { id: U.uid(), x: ax, y: ay, w: 0, h: 0 };
    this.sels.push(sel);
    this.selectedId = sel.id;
    this.drag = { mode: "create", id: sel.id, ax, ay, before: null };
    this._emit("select", sel);
    this._capture(e);
  };

  Stage.prototype._capture = function (e) {
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* синтетические события в тестах */
    }
  };

  Stage.prototype._move = function (e) {
    if (!this.img) return;
    const d = this.drag;

    if (!d) {
      const p = this.toImage(e.clientX, e.clientY);
      const hovered = this._hitSel(p);
      const selected = this.getSel(this.selectedId);
      let cursor = "crosshair";
      if (selected) {
        const handle = this._hitHandle(selected, e.clientX, e.clientY);
        if (handle) cursor = cursorFor(handle);
      }
      if (cursor === "crosshair" && hovered) cursor = "move";
      this.canvas.style.cursor = cursor;
      if (hovered && hovered.id !== this.hoverId) {
        this.hoverId = hovered.id;
        this.draw();
      } else if (!hovered && this.hoverId) {
        this.hoverId = null;
        this.draw();
      }
      return;
    }

    if (d.mode === "pan") {
      this.autoFit = false;
      this.view.x = d.vx + (e.clientX - d.startX);
      this.view.y = d.vy + (e.clientY - d.startY);
      this.clampView();
      this.draw();
      return;
    }

    const p = this.toImage(e.clientX, e.clientY);

    if (d.mode === "move") {
      const sel = this.getSel(d.id);
      if (!sel) return;
      sel.x = U.clamp(p.x - d.grabX, 0, Math.max(0, this.imgW - sel.w));
      sel.y = U.clamp(p.y - d.grabY, 0, Math.max(0, this.imgH - sel.h));
      this.draw();
      this._emit("change", { source: "move", live: true });
      return;
    }

    if (d.mode === "create") {
      const sel = this.getSel(d.id);
      if (!sel) return;
      const r = this.rectFromDrag(d.ax, d.ay, p.x, p.y, this.ratio);
      sel.x = r.x;
      sel.y = r.y;
      sel.w = r.w;
      sel.h = r.h;
      this.draw();
      this._emit("change", { source: "create", live: true });
      return;
    }

    if (d.mode === "resize") {
      const sel = this.getSel(d.id);
      if (!sel) return;
      const r = this.rectFromResize(d, p.x, p.y, this.ratio);
      sel.x = r.x;
      sel.y = r.y;
      sel.w = r.w;
      sel.h = r.h;
      this.draw();
      this._emit("change", { source: "resize", live: true });
    }
  };

  Stage.prototype._up = function (e) {
    const d = this.drag;
    if (!d) return;
    let changed = true;

    if (d.mode === "pan") {
      this.drag = null;
      this.canvas.classList.remove("is-panning");
      return;
    }

    if (d.mode === "create") {
      const sel = this.getSel(d.id);
      if (!sel || sel.w < MIN_DRAW || sel.h < MIN_DRAW) {
        if (sel) this.sels.splice(this.sels.indexOf(sel), 1);
        if (this.page && this.page.undo && this.page.undo.length) this.page.undo.pop();
        this.selectedId = null;
        this.drag = null;
        this.draw();
        this._emit("change", { source: "cancel", changed: false });
        this._emit("select", null);
        return;
      }
      sel.x = Math.round(sel.x * 10) / 10;
      sel.y = Math.round(sel.y * 10) / 10;
      sel.w = Math.round(sel.w * 10) / 10;
      sel.h = Math.round(sel.h * 10) / 10;
    }

    if (d.before) changed = JSON.stringify(this.sels) !== d.before;

    if (!changed && this.page && this.page.undo && this.page.undo.length) {
      this.page.undo.pop();
    }

    this.drag = null;
    this.canvas.classList.remove("is-moving");
    this.draw();
    this._emit("change", { source: d.mode, changed });
    this._emit("select", this.getSel(this.selectedId));
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
  };

  /** Прямоугольник по двум точкам с учётом пропорций и границ страницы. */
  Stage.prototype.rectFromDrag = function (ax, ay, px, py, ratio) {
    let dx = px - ax;
    let dy = py - ay;
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    let w = Math.abs(dx);
    let h = Math.abs(dy);

    if (ratio) {
      if (w >= h) h = w / ratio;
      else w = h * ratio;
    }

    const maxW = sx > 0 ? this.imgW - ax : ax;
    const maxH = sy > 0 ? this.imgH - ay : ay;
    const k = Math.min(1, w > 0 ? maxW / w : 1, h > 0 ? maxH / h : 1);
    w *= k;
    h *= k;

    if (w < 1 || h < 1) return { x: ax, y: ay, w: 0, h: 0 };
    return { x: sx > 0 ? ax : ax - w, y: sy > 0 ? ay : ay - h, w, h };
  };

  /** Изменение размера за ручку; опорный угол остаётся на месте. */
  Stage.prototype.rectFromResize = function (d, px, py, ratio) {
    const base = d.rect;
    const lockRatio = !!(ratio && d.hx !== 0 && d.hy !== 0);
    const anchorX = d.hx === 1 ? base.x : d.hx === -1 ? base.x + base.w : base.x;
    const anchorY = d.hy === 1 ? base.y : d.hy === -1 ? base.y + base.h : base.y;
    const maxW = d.hx === 0 ? base.w : d.hx === 1 ? this.imgW - anchorX : anchorX;
    const maxH = d.hy === 0 ? base.h : d.hy === 1 ? this.imgH - anchorY : anchorY;

    let w = d.hx === 0 ? base.w : Math.abs(px - anchorX);
    let h = d.hy === 0 ? base.h : Math.abs(py - anchorY);

    if (lockRatio) w = Math.max(w, h * ratio);

    w = Math.max(MIN_DRAW, Math.min(w, maxW));
    h = Math.max(MIN_DRAW, Math.min(h, maxH));

    if (lockRatio) {
      h = w / ratio;
      if (h > maxH) {
        h = maxH;
        w = h * ratio;
      }
    }

    return {
      x: d.hx === 0 ? base.x : d.hx === 1 ? anchorX : anchorX - w,
      y: d.hy === 0 ? base.y : d.hy === 1 ? anchorY : anchorY - h,
      w,
      h,
    };
  };

  function cursorFor(h) {
    if (h.hx === 0) return "ns-resize";
    if (h.hy === 0) return "ew-resize";
    if (h.hx === h.hy) return "nwse-resize";
    return "nesw-resize";
  }

  /* ------------------------------ отрисовка ------------------------------ */

  Stage.prototype.draw = function () {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.img) return;

    const { scale, x, y } = this.view;
    const iw = this.imgW * scale;
    const ih = this.imgH * scale;

    /* лист с тенью */
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 7;
    ctx.fillStyle = "#fbfaf5";
    ctx.fillRect(x, y, iw, ih);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, iw, ih);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.img, x, y, iw, ih);

    if (this.sels.length) {
      ctx.beginPath();
      ctx.rect(x, y, iw, ih);
      for (const s of this.sels) {
        const r = this._rect(s);
        roundRectPath(ctx, r.x, r.y, r.w, r.h, this._radiusScreen(s));
      }
      ctx.fillStyle = "rgba(7,10,11,0.44)";
      ctx.fill("evenodd");
    }
    ctx.restore();

    this._marks(x, y, iw, ih);

    /* невыделенные */
    for (const s of this.sels) {
      if (s.id !== this.selectedId) this._drawSel(s, false, s.id === this.hoverId);
    }
    const selected = this.getSel(this.selectedId);
    if (selected) this._drawSel(selected, true, true);

    if (this.flashAnim) this._drawFlash();

    if (this.drag && this.drag.mode === "create") {
      const sel = this.getSel(this.drag.id);
      if (sel && sel.w > 3 && sel.h > 3) this._sizeLabel(sel);
    }
  };

  Stage.prototype._drawSel = function (sel, isSelected, isHover) {
    const ctx = this.ctx;
    const r = this._rect(sel);
    if (r.w < 0.5 || r.h < 0.5) return;

    ctx.save();
    ctx.beginPath();
    roundRectPath(ctx, r.x, r.y, r.w, r.h, this._radiusScreen(sel));

    if (isSelected) {
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.75;
      ctx.shadowColor = "rgba(154,210,184,0.35)";
      ctx.shadowBlur = 7;
    } else if (isHover) {
      ctx.strokeStyle = "rgba(239,236,229,0.8)";
      ctx.lineWidth = 1.4;
    } else {
      ctx.strokeStyle = "rgba(239,236,229,0.45)";
      ctx.lineWidth = 1.2;
    }
    ctx.stroke();
    ctx.restore();

    if (isSelected) {
      const handles = this._handles(sel);
      for (const h of handles) {
        ctx.save();
        ctx.beginPath();
        roundRectPath(ctx, h.sx - HANDLE_VIS / 2, h.sy - HANDLE_VIS / 2, HANDLE_VIS, HANDLE_VIS, 2);
        ctx.fillStyle = ACCENT;
        ctx.fill();
        ctx.strokeStyle = "rgba(9,17,14,0.85)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    this._badge(sel, isSelected, r);
  };

  Stage.prototype._badge = function (sel, isSelected, r) {
    const index = this.sels.indexOf(sel);
    if (index < 0) return;
    if (r.w < 22 || r.h < 22) return;
    const ctx = this.ctx;
    const label = String(index + 1);
    ctx.save();
    ctx.font = '500 10px "Golos", system-ui, sans-serif';
    const w = Math.max(15, ctx.measureText(label).width + 11);
    const bx = r.x + 1;
    const by = Math.max(r.y - 16, 2);
    ctx.beginPath();
    roundRectPath(ctx, bx, by, w, 14, 4);
    ctx.fillStyle = isSelected ? "rgba(" + ACCENT_RGB + ",0.95)" : "rgba(10,14,15,0.72)";
    ctx.fill();
    ctx.fillStyle = isSelected ? "#0b1512" : "rgba(239,236,229,0.85)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + w / 2, by + 7.4);
    ctx.restore();
  };

  Stage.prototype._sizeLabel = function (sel) {
    const ctx = this.ctx;
    const r = this._rect(sel);
    const text = `${Math.round(sel.w)} × ${Math.round(sel.h)}`;
    ctx.save();
    ctx.font = '500 10.5px ui-monospace, "Cascadia Mono", Consolas, monospace';
    const tw = ctx.measureText(text).width + 14;
    let bx = r.x + r.w - tw;
    let by = r.y + r.h + 7;
    if (by + 20 > this.h) by = r.y + r.h - 27;
    if (bx < 2) bx = 2;
    ctx.beginPath();
    roundRectPath(ctx, bx, by, tw, 19, 5);
    ctx.fillStyle = "rgba(9,13,14,0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(154,210,184,0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(239,236,229,0.92)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + tw / 2, by + 10);
    ctx.restore();
  };

  Stage.prototype._marks = function (x, y, iw, ih) {
    const ctx = this.ctx;
    const off = 10;
    const len = 12;
    if (x - off - len < -20 || y - off - len < -20) return;
    ctx.save();
    ctx.strokeStyle = "rgba(239,236,229,0.26)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const left = Math.round(x - off) + 0.5;
    const right = Math.round(x + iw + off) + 0.5;
    const top = Math.round(y - off) + 0.5;
    const bottom = Math.round(y + ih + off) + 0.5;
    ctx.moveTo(left - len, top);
    ctx.lineTo(left, top);
    ctx.moveTo(left, top - len);
    ctx.lineTo(left, top);

    ctx.moveTo(right + len, top);
    ctx.lineTo(right, top);
    ctx.moveTo(right, top - len);
    ctx.lineTo(right, top);

    ctx.moveTo(left - len, bottom);
    ctx.lineTo(left, bottom);
    ctx.moveTo(left, bottom + len);
    ctx.lineTo(left, bottom);

    ctx.moveTo(right + len, bottom);
    ctx.lineTo(right, bottom);
    ctx.moveTo(right, bottom + len);
    ctx.lineTo(right, bottom);
    ctx.stroke();
    ctx.restore();
  };

  Stage.prototype._drawFlash = function () {
    const ctx = this.ctx;
    const t = U.clamp((performance.now() - this.flashAnim.t0) / FLASH_MS, 0, 1);
    const ease = 1 - Math.pow(1 - t, 2);
    const grow = 3 + ease * 9;
    const alpha = 1 - ease;
    ctx.save();
    for (const id of this.flashAnim.ids) {
      const s = this.getSel(id);
      if (!s) continue;
      const r = this._rect(s);
      ctx.beginPath();
      roundRectPath(ctx, r.x - grow, r.y - grow, r.w + grow * 2, r.h + grow * 2, this._radiusScreen(s) + grow);
      ctx.strokeStyle = `rgba(${ACCENT_RGB},${0.75 * alpha})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = `rgba(${ACCENT_RGB},${0.10 * alpha})`;
      ctx.fill();
    }
    ctx.restore();
  };

  K.Stage = Stage;
})((window.Kroy = window.Kroy || {}));
