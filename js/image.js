/* Крой — загрузка страниц и превью-миниатюры */
(function (K) {
  "use strict";

  const U = K.util;
  const cache = new Map(); // path -> Promise<string>
  const LIMIT = 140;

  function remember(key, value) {
    cache.set(key, value);
    if (cache.size > LIMIT) {
      const first = cache.keys().next().value;
      const old = cache.get(first);
      cache.delete(first);
      Promise.resolve(old)
        .then((url) => url && url.startsWith("blob:") && URL.revokeObjectURL(url))
        .catch(() => {});
    }
  }

  async function blobOf(entry) {
    if (entry.handle) return entry.handle.getFile();
    const res = await fetch(entry.url);
    if (!res.ok) throw new Error("fetch");
    return res.blob();
  }

  async function loadBitmap(entry) {
    const blob = await blobOf(entry);
    if (window.createImageBitmap) {
      try {
        return await createImageBitmap(blob);
      } catch (err) {
        /* некоторые форматы приходится грузить как <img> */
      }
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => resolve(img);
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("image"));
      };
      img.src = url;
    });
  }

  function thumbOf(entry, maxH) {
    const key = entry.path + "#" + maxH;
    if (cache.has(key)) return cache.get(key);
    const promise = (async () => {
      if (entry.url && !entry.handle) return entry.url;
      const blob = await blobOf(entry);
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, maxH / bmp.height);
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      cv.getContext("2d").drawImage(bmp, 0, 0, w, h);
      if (bmp.close) bmp.close();
      const small = await new Promise((resolve, reject) => {
        cv.toBlob((b) => (b ? resolve(b) : reject(new Error("thumb"))), "image/jpeg", 0.7);
      });
      return URL.createObjectURL(small);
    })().catch(() => null);
    remember(key, promise);
    return promise;
  }

  K.images = { loadBitmap, thumbOf, blobOf };
})((window.Kroy = window.Kroy || {}));
