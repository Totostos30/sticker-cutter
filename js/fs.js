/* Крой — доступ к папкам через File System Access API */
(function (K) {
  "use strict";

  const U = K.util;
  const DB_NAME = "kroy:handles";
  const IMAGE_RE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif)$/i;

  const FS = {
    supported: typeof window.showDirectoryPicker === "function",
    maxFiles: 4000,
  };

  /* ------------------------------ выбор папок ------------------------------ */

  FS.pick = async function (mode) {
    if (!FS.supported) {
      const err = new Error("no-fsa");
      err.code = "no-fsa";
      throw err;
    }
    let handle;
    try {
      handle = await window.showDirectoryPicker({ mode: mode || "read", id: "kroy-" + mode });
    } catch (err) {
      err.code = err.name || "aborted";
      throw err;
    }
    /* Диалог выбора папки сам выдаёт право на запись — второй запрос не нужен. */
    return handle;
  };

  FS.permission = async function (handle, mode) {
    if (!handle || !handle.queryPermission) return "prompt";
    try {
      return await handle.queryPermission({ mode: mode || "read" });
    } catch (err) {
      return "prompt";
    }
  };

  /* ------------------------------ чтение папки ------------------------------ */

  async function* entriesOf(dir) {
    if (typeof dir.entries === "function") {
      for await (const pair of dir.entries()) yield pair;
      return;
    }
    const names = [];
    for await (const name of dir.keys()) names.push(name);
    for (const name of names) {
      const handle = await dir.getFileHandle(name).catch(() => null) || (await dir.getDirectoryHandle(name).catch(() => null));
      if (handle) yield [name, handle];
    }
  }

  FS.scan = async function (dir, opts) {
    const options = opts || {};
    const maxDepth = options.depth === undefined ? 2 : options.depth;
    const out = [];

    async function walk(folder, prefix, depth) {
      const found = [];
      for await (const pair of entriesOf(folder)) {
        const name = pair[0];
        const handle = pair[1];
        if (!name || name.startsWith(".")) continue;
        if (handle.kind === "file") {
          if (IMAGE_RE.test(name)) found.push({ path: prefix + name, name, handle });
        } else if (depth < maxDepth) {
          const nested = await walk(handle, prefix + name + "/", depth + 1).catch(() => []);
          found.push(...nested);
        }
        if (out.length + found.length >= FS.maxFiles) break;
      }
      found.sort((a, b) => U.naturalCompare(a.path, b.path));
      return found;
    }

    const files = await walk(dir, "", 0);
    for (const f of files) {
      out.push(f);
      if (out.length >= FS.maxFiles) break;
    }
    out.sort((a, b) => U.naturalCompare(a.path, b.path));
    return out;
  };

  /* ------------------------------ запись ------------------------------ */

  function withSuffix(name, n) {
    const dot = name.lastIndexOf(".");
    if (dot < 0) return `${name} (${n})`;
    return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
  }

  FS.uniqueName = async function (dir, name) {
    let candidate = name;
    for (let i = 2; i < 500; i++) {
      const exists = await dir
        .getFileHandle(candidate)
        .then(() => true)
        .catch(() => false);
      if (!exists) return candidate;
      candidate = withSuffix(name, i);
    }
    return `${Date.now()}-${name}`;
  };

  FS.writeFile = async function (dir, name, blob, overwrite) {
    const finalName = overwrite ? name : await FS.uniqueName(dir, name);
    const handle = await dir.getFileHandle(finalName, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return finalName;
  };

  /* ------------------------------ память о папках (IndexedDB) ------------------------------ */

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("no-idb"));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("handles")) req.result.createObjectStore("handles");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function putHandles(values) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("handles", "readwrite");
        const store = tx.objectStore("handles");
        for (const [key, value] of Object.entries(values)) {
          if (value) store.put(value, key);
          else store.delete(key);
        }
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (err) {
      /* память о папках — необязательная функция */
    }
  }

  FS.remember = async function (values) {
    await putHandles(values);
  };

  FS.recall = async function () {
    try {
      const db = await openDb();
      const result = await new Promise((resolve) => {
        const tx = db.transaction("handles", "readonly");
        const store = tx.objectStore("handles");
        const out = {};
        const get = (key) => new Promise((res) => {
          const req = store.get(key);
          req.onsuccess = () => res(req.result || null);
          req.onerror = () => res(null);
        });
        Promise.all([get("in"), get("out")]).then(([inH, outH]) => {
          out.in = inH;
          out.out = outH;
          resolve(out);
        });
      });
      db.close();
      return result;
    } catch (err) {
      return { in: null, out: null };
    }
  };

  K.fs = FS;
})((window.Kroy = window.Kroy || {}));
