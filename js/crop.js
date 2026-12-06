/* Крой — рендер стикера: скругление, поле, обводка, масштаб */
(function (K) {
  "use strict";

  const U = K.util;

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  /**
   * Геометрия готового стикера.
   * sizeMode: "auto" — как вырезано; "width"/"height" — общий размер файла
   * по выбранной стороне (поле и обводка входят в этот размер).
   */
  function geometry(sel, s) {
    const pad = U.clamp(Math.round(Number(s.pad) || 0), 0, 240);
    const ow = s.outline ? U.clamp(Math.round(Number(s.outlineWidth) || 0), 0, 80) : 0;
    const mode = s.sizeMode === "width" || s.sizeMode === "height" ? s.sizeMode : "auto";
    const target = U.clamp(Math.round(Number(s.sizeValue) || 0) || 512, 16, 8192);
    const frame = pad * 2 + ow * 2;

    let W;
    let H;
    let k;
    if (mode === "width") {
      W = Math.max(1, target - frame);
      k = W / Math.max(1, sel.w);
      H = Math.max(1, Math.round(sel.h * k));
    } else if (mode === "height") {
      H = Math.max(1, target - frame);
      k = H / Math.max(1, sel.h);
      W = Math.max(1, Math.round(sel.w * k));
    } else {
      W = Math.max(1, Math.round(sel.w));
      H = Math.max(1, Math.round(sel.h));
      k = 1;
    }

    /* предохранитель: очень вытянутое выделение не должно дать гигантский файл */
    const longest = Math.max(W, H);
    if (longest > 8192) {
      const f = 8192 / longest;
      W = Math.max(1, Math.round(W * f));
      H = Math.max(1, Math.round(H * f));
      k *= f;
    }

    const innerW = W + pad * 2;
    const innerH = H + pad * 2;
    const radius = U.clamp(Number(s.radius) || 0, 0, Math.min(innerW, innerH) / 2);

    return {
      k,
      W,
      H,
      pad,
      innerW,
      innerH,
      radius,
      ow,
      mode,
      w: innerW + ow * 2,
      h: innerH + ow * 2,
    };
  }

  /** Радиус скругления, переведённый обратно в пиксели исходной страницы. */
  function radiusInImage(sel, s) {
    const g = geometry(sel, s);
    return g.radius / g.k;
  }

  function drawInto(ctx, img, sel, s, g) {
    const { W, H, pad, innerW, innerH, radius, ow, w, h } = g;

    if (s.shadow) {
      const outerR = radius + ow;
      const blur = Math.max(3, Math.round(g.k * 3 + ow * 0.9));
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.30)";
      ctx.shadowBlur = blur;
      ctx.shadowOffsetY = Math.max(1, Math.round(blur * 0.32));
      ctx.beginPath();
      roundRect(ctx, 0, 0, w, h, outerR);
      ctx.fillStyle = ow > 0 ? s.outlineColor : "#000000";
      ctx.fill();
      ctx.restore();
    } else if (ow > 0) {
      ctx.beginPath();
      roundRect(ctx, 0, 0, w, h, radius + ow);
      ctx.fillStyle = s.outlineColor;
      ctx.fill();
    }

    ctx.save();
    ctx.beginPath();
    roundRect(ctx, ow, ow, innerW, innerH, radius);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sel.x, sel.y, sel.w, sel.h, ow + pad, ow + pad, W, H);
    ctx.restore();
  }

  /**
   * Готовый стикер как canvas.
   * @param {ImageBitmap|HTMLImageElement} img исходная страница
   * @param {{x:number,y:number,w:number,h:number}} sel область в пикселях страницы
   * @param {object} s настройки
   * @param {number} [maxSize] ограничение большей стороны (для предпросмотра)
   */
  function render(img, sel, s, maxSize) {
    const g = geometry(sel, s);
    const q = maxSize ? Math.min(1, maxSize / Math.max(g.w, g.h)) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(g.w * q));
    canvas.height = Math.max(1, Math.round(g.h * q));
    const ctx = canvas.getContext("2d");
    if (q !== 1) ctx.scale(q, q);
    drawInto(ctx, img, sel, s, g);
    return canvas;
  }

  function mime(format) {
    return format === "webp" ? "image/webp" : "image/png";
  }

  function toBlob(canvas, format, quality) {
    const type = mime(format);
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("blob"))),
        type,
        format === "webp" ? quality || 0.92 : undefined
      );
    });
  }

  /** Имя файла стикера по шаблону. */
  function fileName(settings, ctxInfo) {
    const total = ctxInfo.total || 1;
    const width = String(total).length > 1 ? String(total).length : 1;
    const index = U.pad(ctxInfo.index, width);
    const pageIndex = U.pad(ctxInfo.pageIndex, 3);
    let base = String(settings.naming || "{name}_{i}");
    base = base
      .replace(/\{name\}/g, ctxInfo.pageName)
      .replace(/\{page\}/g, pageIndex)
      .replace(/\{i\}/g, index)
      .replace(/\{date\}/g, U.fmtDate(new Date()))
      .replace(/\{ext\}/g, settings.format === "webp" ? "webp" : "png");
    base = U.sanitizeFileName(base);
    const ext = settings.format === "webp" ? "webp" : "png";
    if (!new RegExp("\\." + ext + "$", "i").test(base)) base += "." + ext;
    return base;
  }

  K.crop = { render, geometry, radiusInImage, toBlob, fileName, mime, roundRect };
})((window.Kroy = window.Kroy || {}));
