/* Крой — локальный сервер: отдаёт файлы, следит за активностью и тихо выключается.
   Окружение:
     KROY_IDLE_MIN — сколько минут без активности держаться (по умолчанию 60)
     KROY_DEBUG=1  — печатать запросы                                          */
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const port = Number(process.argv[2] || process.env.PORT || 15873);
const host = "127.0.0.1";
const idleMin = Number(process.env.KROY_IDLE_MIN || 60);
const debug = process.env.KROY_DEBUG === "1";

let lastSeen = Date.now();
let stopping = false;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function stop(reason) {
  if (stopping) return;
  stopping = true;
  console.log("Крой: " + reason + " — сервер остановлен. Запустите start.vbs заново.");
  server.close(() => process.exit(0));
  /* открытые вкладки держат keep-alive — не ждём их */
  setTimeout(() => process.exit(0), 500).unref();
}

const server = http.createServer((req, res) => {
  lastSeen = Date.now();
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch (err) {
    res.writeHead(400).end("Bad request");
    return;
  }

  if (debug) console.log(req.method + " " + pathname);

  if (pathname === "/ping") {
    res.writeHead(204, { "Cache-Control": "no-store" }).end();
    return;
  }

  if (pathname === "/shutdown" && req.method === "POST") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("bye");
    setTimeout(() => stop("команда из браузера"), 60);
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end("Method not allowed");
    return;
  }

  if (pathname.endsWith("/")) pathname += "index.html";
  const file = path.join(root, pathname);
  if (!file.startsWith(root)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Не найдено: " + pathname);
      return;
    }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
});

const timer = setInterval(
  () => {
    if (Date.now() - lastSeen > idleMin * 60 * 1000) {
      stop("нет активности " + Math.round(idleMin) + " мин");
    }
  },
  Math.max(500, Math.min(60000, (idleMin * 60 * 1000) / 10))
);

server.on("close", () => clearInterval(timer));

server.listen(port, host, () => {
  console.log("Крой → http://" + host + ":" + port + "/");
});
