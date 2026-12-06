/* Проверка лаунчеров и авто-остановки сервера.
   Запуск: node tools/test-launcher.mjs */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  — " + detail : ""}`);
}

async function waitFor(fn, label, timeout = 10000, every = 100) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error("таймаут: " + label);
    await sleep(every);
  }
}

/** Запускает сервер, собирает stdout и умеет ждать выхода. */
function startServer(cmd, args, port, idle) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, KROY_IDLE_MIN: String(idle) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d.toString()));
  child.stderr.on("data", (d) => (out += d.toString()));
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, exited, log: () => out, port };
}

async function listen(port) {
  return waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${port}/ping`);
    return r.status === 204 ? r : null;
  }, "сервер слушает " + port);
}

/* --------------------------- Node: авто-остановка --------------------------- */

async function nodeIdleStop() {
  console.log("\n— node tools/serve.js: остановка по простою —");
  const port = 15881;
  const s = startServer(process.execPath, [path.join(ROOT, "tools", "serve.js"), String(port)], port, 0.03);
  try {
    await listen(port);
    const ping = await fetch(`http://127.0.0.1:${port}/ping`);
    check("ping отвечает 204", ping.status === 204, ping.status);
    const page = await fetch(`http://127.0.0.1:${port}/index.html`);
    check("страница отдаётся", page.status === 200, page.status);

    const code = await Promise.race([s.exited, sleep(8000).then(() => "timeout")]);
    check("сервер сам выключился по простою", code === 0, code);
    check("в журнале сказано про остановку", /остановлен/.test(s.log()), s.log().trim().slice(0, 120));
  } finally {
    if (s.child.exitCode === null) s.child.kill();
  }
}

/* --------------------- Node: пинг продлевает жизнь --------------------- */

async function nodeStayAlive() {
  console.log("\n— node tools/serve.js: пинг продлевает работу —");
  const port = 15882;
  const s = startServer(process.execPath, [path.join(ROOT, "tools", "serve.js"), String(port)], port, 0.03);
  try {
    await listen(port);
    for (let i = 0; i < 8; i++) {
      await sleep(500);
      await fetch(`http://127.0.0.1:${port}/ping`).catch(() => {});
    }
    check("сервер жив, пока идут пинги", s.child.exitCode === null, s.child.exitCode);

    const code = await Promise.race([s.exited, sleep(8000).then(() => "timeout")]);
    check("перестали пинговать — сервер выключился", code === 0, code);
  } finally {
    if (s.child.exitCode === null) s.child.kill();
  }
}

/* ------------------------- Node: команда из браузера ------------------------- */

async function nodeShutdown() {
  console.log("\n— node tools/serve.js: остановка по команде —");
  const port = 15883;
  const s = startServer(process.execPath, [path.join(ROOT, "tools", "serve.js"), String(port)], port, 60);
  try {
    await listen(port);
    const res = await fetch(`http://127.0.0.1:${port}/shutdown`, { method: "POST" });
    check("команда остановки принята", res.status === 200, res.status);
    const code = await Promise.race([s.exited, sleep(5000).then(() => "timeout")]);
    check("сервер выключился по команде", code === 0, code);
  } finally {
    if (s.child.exitCode === null) s.child.kill();
  }
}

/* -------------------------- Python: та же логика -------------------------- */

async function pythonIdleStop() {
  console.log("\n— python tools/serve.py: остановка по простою —");
  const port = 15884;
  const s = startServer("py", ["-3", path.join(ROOT, "tools", "serve.py"), String(port)], port, 0.03);
  try {
    await listen(port);
    const ping = await fetch(`http://127.0.0.1:${port}/ping`);
    check("python: ping отвечает 204", ping.status === 204, ping.status);

    const code = await Promise.race([s.exited, sleep(9000).then(() => "timeout")]);
    check("python: сервер сам выключился по простою", code === 0, code);
  } finally {
    if (s.child.exitCode === null) s.child.kill();
  }
}

/* ------------------------------- статика ------------------------------- */

async function launchers() {
  console.log("\n— файлы запуска —");
  const cmd = fs.readFileSync(path.join(ROOT, "start.cmd"), "utf8");
  const vbs = fs.readFileSync(path.join(ROOT, "start.vbs"), "utf8");
  const gitattrs = fs.readFileSync(path.join(ROOT, ".gitattributes"), "utf8");

  check("start.vbs запускает start.cmd скрыто", /cmd \/c/.test(vbs) && /start\.cmd/.test(vbs) && /, 0, False/.test(vbs));
  check("start.cmd предпочитает serve.py", /tools\\serve\.py/.test(cmd), "есть запуск сервера с простоем");
  check("start.cmd умеет запасной http.server", /-m http\.server/.test(cmd));
  check("в .gitattributes CRLF для .cmd и .vbs", /\.cmd text eol=crlf/.test(gitattrs) && /\.vbs text eol=crlf/.test(gitattrs));
  check("start.cmd сохранён с CRLF", /^\uFEFF?@echo off/.test(cmd) && cmd.includes("\r\n"), "CRLF в файле");

  const ps1Path = path.join(ROOT, "tools", "make-shortcuts.ps1");
  const ps1 = fs.existsSync(ps1Path) ? fs.readFileSync(ps1Path) : null;
  check("есть скрипт ярлыков", !!ps1 && /start\.vbs/.test(ps1) && /icon\.ico/.test(ps1));
  check("скрипт ярлыков с BOM (Windows PowerShell читает кириллицу)", !!ps1 && ps1[0] === 0xef && ps1[1] === 0xbb && ps1[2] === 0xbf);
  const ico = path.join(ROOT, "assets", "icon.ico");
  check("иконка для ярлыка на месте", fs.existsSync(ico) && fs.statSync(ico).size > 1000, fs.existsSync(ico) ? fs.statSync(ico).size + " байт" : "нет");
}

async function main() {
  await nodeIdleStop();
  await nodeStayAlive();
  await nodeShutdown();
  await pythonIdleStop();
  await launchers();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} проверок пройдено`);
  if (failed.length) {
    console.log("Провалено:");
    for (const f of failed) console.log(" - " + f.name + (f.detail ? "  [" + f.detail + "]" : ""));
    process.exitCode = 1;
  }
}

await main();
