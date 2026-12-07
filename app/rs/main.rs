// Крой — приложение в отдельном окне (нативная сборка, без .NET).
// Внутри exe лежат файлы сайта; он поднимает сервер на 127.0.0.1 и открывает
// Chrome или Edge в режиме --app: отдельное окно без вкладок и адресной строки.
// Через час без активности приложение закрывается вместе с окном.

#![windows_subsystem = "windows"]


use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const APP_NAME: &str = "Крой";
const VERSION: &str = "1.0.2";
const FIRST_PORT: u16 = 15873;
const PORT_TRIES: u16 = 20;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const HKEY_CURRENT_USER: isize = 0x8000_0001u32 as isize;
const REG_SZ: u32 = 1;
const REG_DWORD: u32 = 4;
const MB_ICONINFO: u32 = 0x40;
const MB_ICONERROR: u32 = 0x10;

static STOPPING: AtomicBool = AtomicBool::new(false);
static USER_SHUTDOWN: AtomicBool = AtomicBool::new(false);

#[link(name = "kernel32")]
extern "system" {
    fn CreateMutexW(attributes: *const u8, owner: i32, name: *const u16) -> isize;
    fn GetLastError() -> u32;
}

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(hwnd: isize, text: *const u16, caption: *const u16, kind: u32) -> i32;
}

#[link(name = "advapi32")]
extern "system" {
    fn RegCreateKeyExW(
        key: isize,
        subkey: *const u16,
        reserved: u32,
        class: *const u16,
        options: u32,
        access: u32,
        attributes: *const u8,
        result: *mut isize,
        disposition: *mut u32,
    ) -> i32;
    fn RegSetValueExW(key: isize, name: *const u16, reserved: u32, kind: u32, data: *const u8, size: u32) -> i32;
    fn RegCloseKey(key: isize) -> i32;
    fn RegDeleteTreeW(key: isize, subkey: *const u16) -> i32;
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn ask(text: &str) -> bool {
    let t = wide(text);
    let c = wide(APP_NAME);
    let answer = unsafe { MessageBoxW(0, t.as_ptr(), c.as_ptr(), 0x04 | 0x20) };
    answer == 6
}

fn say(text: &str, caption: &str, kind: u32) {
    let t = wide(text);
    let c = wide(caption);
    unsafe {
        MessageBoxW(0, t.as_ptr(), c.as_ptr(), kind);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).map(|a| a.to_lowercase()).collect();
    if args.iter().any(|a| a == "--install") {
        install(args.iter().any(|a| a == "--quiet"));
        return;
    }
    if args.iter().any(|a| a == "--uninstall") {
        uninstall();
        return;
    }
    if args.iter().any(|a| a == "--version") {
        return;
    }

    let server_only = args.iter().any(|a| a == "--server-only");
    let no_prompt = args.iter().any(|a| a == "--no-prompt");
    let installed = install_dir().join("Kroy.exe").is_file();

    if !installed && !server_only && !no_prompt {
        if ask(
            "Установить «Крой»?\n\nДа — ярлык появится на рабочем столе и в меню «Пуск».\nНет — приложение запустится прямо из этой папки.",
        ) {
            install(false);
            return;
        }
    }

    let mutex_name = wide("Kroy.SingleInstance.v1");
    unsafe {
        CreateMutexW(std::ptr::null(), 0, mutex_name.as_ptr());
        if GetLastError() == 183 {
            reattach();
            return;
        }
    }

    run(server_only);
}

// ---------------------------------------------------------------- сервер

fn run(server_only: bool) {
    let port = match pick_port() {
        Some(p) => p,
        None => {
            say(
                &format!("Не нашёл свободный порт рядом с {}. Закройте другие окна и попробуйте снова.", FIRST_PORT),
                APP_NAME,
                MB_ICONERROR,
            );
            return;
        }
    };

    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(err) => {
            say(&format!("Не удалось занять порт {}: {}", port, err), APP_NAME, MB_ICONERROR);
            return;
        }
    };

    let last = Arc::new(Mutex::new(Instant::now()));
    {
        let last = Arc::clone(&last);
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let last = Arc::clone(&last);
                thread::spawn(move || serve(stream, last));
            }
        });
    }

    write_port_file(port);
    let mut browser = if server_only { None } else { open_browser(port) };
    let idle = idle_timeout();

    loop {
        thread::sleep(Duration::from_millis(400));
        if STOPPING.load(Ordering::SeqCst) {
            break;
        }
        if let Some(child) = browser.as_mut() {
            if let Ok(Some(_)) = child.try_wait() {
                break;
            }
        }
        let idle_now = last.lock().map(|t| t.elapsed()).unwrap_or_default();
        if idle_now > idle {
            break;
        }
    }

    if USER_SHUTDOWN.load(Ordering::SeqCst) || STOPPING.load(Ordering::SeqCst) {
        close_browser(browser.as_mut());
    }
    let _ = fs::remove_file(port_file());
}

fn pick_port() -> Option<u16> {
    for i in 0..PORT_TRIES {
        let port = FIRST_PORT + i;
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Some(port);
        }
    }
    None
}

fn idle_timeout() -> Duration {
    let minutes = std::env::var("KROY_IDLE_MIN")
        .ok()
        .and_then(|v| v.replace(',', ".").parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or(60.0);
    Duration::from_secs_f64(minutes * 60.0)
}

fn port_file() -> PathBuf {
    std::env::temp_dir().join("kroy.port")
}

fn write_port_file(port: u16) {
    let _ = fs::write(port_file(), port.to_string());
}

fn reattach() {
    let port = fs::read_to_string(port_file())
        .ok()
        .and_then(|t| t.trim().parse::<u16>().ok());
    match port {
        Some(p) => {
            open_browser(p);
        }
        None => say(
            "«Крой» уже запущен, но окно найти не удалось. Закройте его через диспетчер задач и откройте снова.",
            APP_NAME,
            MB_ICONINFO,
        ),
    }
}

// ---------------------------------------------------------------- HTTP

fn site_root() -> PathBuf {
    match std::env::current_exe() {
        Ok(exe) => match exe.parent() {
            Some(dir) => dir.join("site"),
            None => PathBuf::from("site"),
        },
        Err(_) => PathBuf::from("site"),
    }
}

/// Читает файл сайта, не выпуская путь за пределы папки site.
fn read_asset(path: &str) -> Option<Vec<u8>> {
    let root = site_root();
    let root = fs::canonicalize(&root).ok()?;
    let relative = path.trim_start_matches('/');
    if relative.is_empty() || relative.contains("..") {
        return None;
    }
    let file = fs::canonicalize(root.join(relative)).ok()?;
    if !file.starts_with(&root) || !file.is_file() {
        return None;
    }
    fs::read(file).ok()
}

fn serve(mut stream: TcpStream, last: Arc<Mutex<Instant>>) {
    let mut buffer = [0u8; 8192];
    let read = match stream.read(&mut buffer) {
        Ok(0) | Err(_) => return,
        Ok(n) => n,
    };
    let request = String::from_utf8_lossy(&buffer[..read]).to_string();
    let head = request.lines().next().unwrap_or("");
    let mut parts = head.split(' ');
    let method = parts.next().unwrap_or("GET").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let path = target.split('?').next().unwrap_or("/").to_string();
    let path = decode_path(&path);

    if let Ok(mut stamp) = last.lock() {
        *stamp = Instant::now();
    }

    if path == "/ping" {
        respond(&mut stream, 204, "No Content", "text/plain; charset=utf-8", &[]);
        return;
    }
    if path == "/shutdown" && method == "POST" {
        respond(&mut stream, 200, "OK", "text/plain; charset=utf-8", b"bye");
        USER_SHUTDOWN.store(true, Ordering::SeqCst);
        STOPPING.store(true, Ordering::SeqCst);
        return;
    }
    if method != "GET" && method != "HEAD" {
        respond(&mut stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", &[]);
        return;
    }

    let wanted = if path == "/" { "/index.html".to_string() } else { path.clone() };
    match read_asset(&wanted) {
        Some(body) => respond(&mut stream, 200, "OK", mime(&wanted), &body),
        None => {
            let text = format!("Не найдено: {}", path);
            respond(&mut stream, 404, "Not Found", "text/plain; charset=utf-8", text.as_bytes());
        }
    }
}

fn respond(stream: &mut TcpStream, code: u16, reason: &str, kind: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        code,
        reason,
        kind,
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "woff2" => "font/woff2",
        "ico" => "image/x-icon",
        "md" => "text/markdown; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn decode_path(path: &str) -> String {
    if !path.contains('%') {
        return path.to_string();
    }
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(value) = u8::from_str_radix(hex, 16) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

// ---------------------------------------------------------------- браузер

fn open_browser(port: u16) -> Option<Child> {
    let url = format!("http://127.0.0.1:{}/", port);
    let browser = find_browser();
    let exe = match browser {
        Some(path) => path,
        None => {
            let _ = Command::new("cmd")
                .args(["/c", "start", "", url.as_str()])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
            return None;
        }
    };

    let profile = local_app_data().join("Kroy").join("browser");
    let _ = fs::create_dir_all(&profile);

    let args = vec![
        format!("--app={}", url),
        format!("--user-data-dir={}", profile.display()),
        "--window-size=1440,900".to_string(),
        "--no-first-run".to_string(),
        "--no-default-browser-check".to_string(),
        "--disable-sync".to_string(),
        "--disable-features=Translate,MediaRouter".to_string(),
    ];

    Command::new(&exe)
        .args(&args)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()
}

fn find_browser() -> Option<PathBuf> {
    let candidates = [
        (r"%ProgramFiles%\Google\Chrome\Application\chrome.exe", "ProgramFiles"),
        (r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe", "ProgramFiles(x86)"),
        (r"%LocalAppData%\Google\Chrome\Application\chrome.exe", "LOCALAPPDATA"),
        (r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe", "ProgramFiles(x86)"),
        (r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe", "ProgramFiles"),
    ];
    for (template, var) in candidates.iter() {
        let base = std::env::var(var).unwrap_or_default();
        if base.is_empty() {
            continue;
        }
        let path = template.replace(&format!("%{}%", var), &base);
        let path = PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

fn close_browser(browser: Option<&mut Child>) {
    if let Some(child) = browser {
        let _ = child.kill();
        let _ = child.wait();
    }
}

// ---------------------------------------------------------------- установка

fn local_app_data() -> PathBuf {
    PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".to_string()))
}

fn install_dir() -> PathBuf {
    local_app_data().join("Programs").join("Kroy")
}

/// Просит работающее приложение закрыться, иначе файл занят и обновление не скопируется.
fn stop_running() {
    let port = fs::read_to_string(port_file())
        .ok()
        .and_then(|t| t.trim().parse::<u16>().ok());
    if let Some(port) = port {
        if let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) {
            let _ = stream.write_all(
                b"POST /shutdown HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
            let _ = stream.flush();
        }
    }
    // даём процессу закрыться и отпустить exe
    for _ in 0..12 {
        thread::sleep(Duration::from_millis(250));
        if !port_file().exists() {
            break;
        }
    }
}

fn read_version(dir: &Path) -> Option<String> {
    fs::read_to_string(dir.join("version.txt"))
        .ok()
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

fn install(quiet: bool) {
    let current = match std::env::current_exe() {
        Ok(path) => path,
        Err(_) => return,
    };
    let dir = install_dir();
    let target = dir.join("Kroy.exe");

    let previous = read_version(&dir);

    if canonical(&current) != canonical(&target) {
        if target.is_file() {
            stop_running();
        }

        if let Err(err) = fs::create_dir_all(&dir) {
            say(&format!("Не удалось создать папку {}: {}", dir.display(), err), APP_NAME, MB_ICONERROR);
            return;
        }
        if let Err(err) = copy_folder(current.parent().unwrap_or(Path::new(".")), &dir) {
            say(
                &format!(
                    "Не удалось записать {}: {}\n\nЕсли «Крой» уже запущен, закройте окно и повторите.",
                    target.display(),
                    err
                ),
                APP_NAME,
                MB_ICONERROR,
            );
            return;
        }
    }

    let desktop = PathBuf::from(std::env::var("USERPROFILE").unwrap_or_default()).join("Desktop");
    let programs = PathBuf::from(std::env::var("APPDATA").unwrap_or_default())
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs");

    shortcut(&desktop.join("Крой.lnk"), &target, &dir);
    shortcut(&programs.join("Крой.lnk"), &target, &dir);
    registry(&target, &dir);

    if !quiet {
        let title = format!("«{}» — установка", APP_NAME);
        let text = match previous {
            Some(old) if old != VERSION => format!(
                "Обновлено: {} → {}.\n\nЯрлыки и настройки на месте, доступы к папкам сохранены.",
                old, VERSION
            ),
            _ => format!(
                "{} {} установлен.\n\nЯрлык — на рабочем столе и в меню «Пуск».\nУдалить можно в «Приложения и возможности» → «Крой».",
                APP_NAME, VERSION
            ),
        };
        say(&text, &title, MB_ICONINFO);
    }

    let _ = Command::new(&target).spawn();
}

/// Копирует приложение вместе с папкой site.
/// Копирует файл, повторяя попытки: закрывающийся exe отпускает файл не сразу.
fn copy_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut last: Option<std::io::Error> = None;
    for _ in 0..30 {
        match fs::copy(from, to) {
            Ok(_) => return Ok(()),
            Err(err) => {
                last = Some(err);
                thread::sleep(Duration::from_millis(200));
            }
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::new(std::io::ErrorKind::Other, "копирование не удалось")))
}

fn copy_folder(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let source = entry.path();
        let dest = to.join(&name);
        if source.is_dir() {
            if name.to_string_lossy().eq_ignore_ascii_case("site") {
                copy_tree(&source, &dest)?;
            }
        } else {
            let name_lower = name.to_string_lossy().to_lowercase();
            let keep = name_lower.ends_with(".exe")
                || name_lower == "version.txt"
                || name_lower == "читай.txt";
            if keep {
                let target_name = if name_lower.ends_with(".exe") { "Kroy.exe".to_string() } else { name.to_string_lossy().to_string() };
                copy_retry(&source, &to.join(target_name))?;
            }
        }
    }
    Ok(())
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            copy_retry(&entry.path(), &target)?;
        }
    }
    Ok(())
}

fn canonical(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

fn shortcut(path: &Path, target: &Path, dir: &Path) {
    let script = format!(
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{}');$s.TargetPath='{}';$s.WorkingDirectory='{}';$s.IconLocation='{}';$s.Description='Крой — раскройщик стикеров';$s.WindowStyle=1;$s.Save()",
        ps(path),
        ps(target),
        ps(dir),
        ps(&PathBuf::from(format!("{},0", target.display())))
    );
    let _ = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-Command",
            script.as_str(),
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

fn ps(path: &Path) -> String {
    path.display().to_string().replace('\'', "''")
}

fn registry(exe: &Path, dir: &Path) {
    let key_path = wide(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Kroy");
    let mut key: isize = 0;
    let mut disposition: u32 = 0;
    let created = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            key_path.as_ptr(),
            0,
            std::ptr::null(),
            0,
            0x000F_003F,
            std::ptr::null(),
            &mut key,
            &mut disposition,
        )
    };
    if created != 0 || key == 0 {
        return;
    }

    set_string(key, "DisplayName", APP_NAME);
    set_string(key, "DisplayVersion", VERSION);
    set_string(key, "Publisher", "Totostos30");
    set_string(key, "InstallLocation", &dir.display().to_string());
    set_string(key, "DisplayIcon", &format!("{},0", exe.display()));
    set_string(key, "UninstallString", &format!("\"{}\" --uninstall", exe.display()));
    set_string(key, "QuietUninstallString", &format!("\"{}\" --uninstall", exe.display()));
    set_string(key, "URLInfoAbout", "https://github.com/Totostos30/sticker-cutter");
    set_dword(key, "EstimatedSize", fs::metadata(exe).map(|m| (m.len() / 1024) as u32).unwrap_or(0));
    set_dword(key, "NoModify", 1);
    set_dword(key, "NoRepair", 1);
    unsafe {
        RegCloseKey(key);
    }
}

fn set_string(key: isize, name: &str, value: &str) {
    let name_w = wide(name);
    let value_w: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = unsafe { std::slice::from_raw_parts(value_w.as_ptr() as *const u8, value_w.len() * 2) };
    unsafe {
        RegSetValueExW(key, name_w.as_ptr(), 0, REG_SZ, bytes.as_ptr(), bytes.len() as u32);
    }
}

fn set_dword(key: isize, name: &str, value: u32) {
    let name_w = wide(name);
    let bytes = value.to_le_bytes();
    unsafe {
        RegSetValueExW(key, name_w.as_ptr(), 0, REG_DWORD, bytes.as_ptr(), bytes.len() as u32);
    }
}

fn uninstall() {
    let desktop = PathBuf::from(std::env::var("USERPROFILE").unwrap_or_default()).join("Desktop");
    let programs = PathBuf::from(std::env::var("APPDATA").unwrap_or_default())
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs");
    let _ = fs::remove_file(desktop.join("Крой.lnk"));
    let _ = fs::remove_file(programs.join("Крой.lnk"));

    let uninstall_key = wide(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Kroy");
    unsafe {
        RegDeleteTreeW(HKEY_CURRENT_USER, uninstall_key.as_ptr());
    }

    let profile = local_app_data().join("Kroy").join("browser");
    let _ = fs::remove_dir_all(profile);

    let dir = install_dir();
    // Папку удаляем чуть позже: сейчас из неё работает этот же exe.
    // Рабочая папка — временная, иначе rmdir не сможет удалить текущий каталог.
    let _ = Command::new("cmd")
        .current_dir(std::env::temp_dir())
        .args(["/c", "ping", "-n", "3", "127.0.0.1", ">", "nul", "&", "rmdir", "/s", "/q"])
        .arg(&dir)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}
