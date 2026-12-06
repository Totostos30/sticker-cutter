// Крой — приложение в отдельном окне.
// Внутри exe лежит сайт; он отдаётся локальным сервером на 127.0.0.1,
// а Chrome или Edge открывает его в режиме --app: без вкладок и адресной строки.
// Без активности страница перестаёт слать пульс, и приложение закрывается само.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("Крой")]
[assembly: AssemblyProduct("Крой — раскройщик стикеров")]
[assembly: AssemblyDescription("Локальное приложение для нарезки стикеров из изображений")]
[assembly: AssemblyCompany("Totostos30")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

static class KroyApp
{
    const string MutexName = "Kroy.SingleInstance.v1";
    const string Version = "1.0.0";
    const int FirstPort = 15873;
    const int PortTries = 20;

    static readonly Dictionary<string, byte[]> Files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
    static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" },
        { ".js", "text/javascript; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" },
        { ".svg", "image/svg+xml" },
        { ".png", "image/png" },
        { ".jpg", "image/jpeg" },
        { ".jpeg", "image/jpeg" },
        { ".webp", "image/webp" },
        { ".gif", "image/gif" },
        { ".woff2", "font/woff2" },
        { ".ico", "image/x-icon" },
        { ".txt", "text/plain; charset=utf-8" },
        { ".md", "text/markdown; charset=utf-8" },
    };

    static readonly string PortFile = Path.Combine(Path.GetTempPath(), "kroy.port");
    static DateTime lastSeen = DateTime.UtcNow;
    static TcpListener listener;
    static volatile bool stopping;
    static volatile bool userShutdown;
    static int port;
    static double idleMinutes = 60;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    static void Info(string text) { MessageBoxW(IntPtr.Zero, text, "Крой", 0x40); }
    static void Error(string text) { MessageBoxW(IntPtr.Zero, text, "Крой", 0x10); }

    [STAThread]
    static int Main(string[] args)
    {
        bool serverOnly = false;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].ToLowerInvariant();
            if (a == "--uninstall") return Uninstall();
            if (a == "--server-only") serverOnly = true;
            if (a == "--version") return 0;
        }

        string idle = Environment.GetEnvironmentVariable("KROY_IDLE_MIN");
        double parsed;
        if (!string.IsNullOrEmpty(idle) && double.TryParse(idle, NumberStyles.Float, CultureInfo.InvariantCulture, out parsed))
            idleMinutes = parsed;

        try
        {
            LoadSite();
        }
        catch (Exception ex)
        {
            Error("Не удалось прочитать встроенные файлы: " + ex.Message);
            return 1;
        }

        bool created;
        using (Mutex mutex = new Mutex(true, MutexName, out created))
        {
            if (!created)
            {
                Reattach();
                return 0;
            }

            try
            {
                return Run(serverOnly);
            }
            catch (Exception ex)
            {
                Error("Не удалось запустить «Крой»: " + ex.Message);
                return 1;
            }
        }
    }

    // ---------------------------------------------------------------- запуск

    static int Run(bool serverOnly)
    {
        port = PickPort();
        if (port == 0)
        {
            Error("Не нашёл свободный порт рядом с " + FirstPort + ". Закройте другие окна и попробуйте снова.");
            return 2;
        }

        listener = new TcpListener(IPAddress.Loopback, port);
        listener.Start();
        Thread thread = new Thread(AcceptLoop);
        thread.IsBackground = true;
        thread.Start();

        try { File.WriteAllText(PortFile, port.ToString(CultureInfo.InvariantCulture)); }
        catch { }

        Process browser = null;
        if (!serverOnly) browser = OpenBrowser();

        while (!stopping)
        {
            Thread.Sleep(500);
            if (browser != null && browser.HasExited) break;
            if ((DateTime.UtcNow - lastSeen).TotalMinutes > idleMinutes)
            {
                CloseBrowser(browser);
                break;
            }
        }

        if (userShutdown) CloseBrowser(browser);
        try { File.Delete(PortFile); } catch { }
        try { listener.Stop(); } catch { }
        return 0;
    }

    /// Второй запуск: окно к уже работающему серверу.
    static void Reattach()
    {
        int p = 0;
        try
        {
            if (File.Exists(PortFile))
                int.TryParse(File.ReadAllText(PortFile).Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out p);
        }
        catch { }

        if (p <= 0)
        {
            Info("«Крой» уже запущен, но окно найти не удалось. Закройте его через диспетчер задач и откройте снова.");
            return;
        }
        port = p;
        OpenBrowser();
    }

    static int PickPort()
    {
        for (int i = 0; i < PortTries; i++)
        {
            int candidate = FirstPort + i;
            try
            {
                TcpListener probe = new TcpListener(IPAddress.Loopback, candidate);
                probe.Start();
                probe.Stop();
                return candidate;
            }
            catch (SocketException) { }
        }
        return 0;
    }

    // ---------------------------------------------------------------- браузер

    static Process OpenBrowser()
    {
        string url = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture) + "/";
        string browser = FindBrowser();
        if (browser == null)
        {
            try
            {
                Process.Start(url);
                Info("Открываю в браузере по умолчанию: " + url + "\n\nДля окна приложения нужен Chrome или Edge.");
                return null;
            }
            catch (Exception ex)
            {
                Error("Не нашёл Chrome или Edge, и не смог открыть браузер по умолчанию: " + ex.Message);
                return null;
            }
        }

        string profile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Kroy", "browser");
        try { Directory.CreateDirectory(profile); } catch { }

        string args = "--app=" + url
            + " --user-data-dir=\"" + profile + "\""
            + " --window-size=1440,900"
            + " --no-first-run --no-default-browser-check"
            + " --disable-sync --disable-features=Translate,MediaRouter";

        ProcessStartInfo psi = new ProcessStartInfo(browser, args);
        psi.UseShellExecute = false;
        return Process.Start(psi);
    }

    static string FindBrowser()
    {
        string[] candidates = new[]
        {
            @"%ProgramFiles%\Google\Chrome\Application\chrome.exe",
            @"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe",
            @"%LocalAppData%\Google\Chrome\Application\chrome.exe",
            @"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe",
            @"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe",
        };
        for (int i = 0; i < candidates.Length; i++)
        {
            string path = Environment.ExpandEnvironmentVariables(candidates[i]);
            if (File.Exists(path)) return path;
        }
        return null;
    }

    static void CloseBrowser(Process browser)
    {
        if (browser == null || browser.HasExited) return;
        try { browser.CloseMainWindow(); } catch { }
        Thread.Sleep(1200);
        if (!browser.HasExited)
        {
            try { browser.Kill(); } catch { }
        }
    }

    // ---------------------------------------------------------------- сервер

    static void AcceptLoop()
    {
        while (!stopping)
        {
            TcpClient client = null;
            try { client = listener.AcceptTcpClient(); }
            catch (SocketException) { break; }
            catch (ObjectDisposedException) { break; }
            if (client == null) break;
            ThreadPool.QueueUserWorkItem(HandleClient, client);
        }
    }

    static void HandleClient(object state)
    {
        TcpClient client = (TcpClient)state;
        try
        {
            client.ReceiveTimeout = 5000;
            client.SendTimeout = 5000;
            NetworkStream stream = client.GetStream();
            string request = ReadRequest(stream);
            if (request.Length == 0) return;

            string line = request.Split('\n')[0].Trim();
            string[] parts = line.Split(' ');
            string method = parts.Length > 0 ? parts[0] : "GET";
            string target = parts.Length > 1 ? parts[1] : "/";

            int q = target.IndexOf('?');
            if (q >= 0) target = target.Substring(0, q);
            if (target == "/") target = "/index.html";

            lastSeen = DateTime.UtcNow;

            if (target == "/ping")
            {
                Send(stream, 204, "No Content", "text/plain; charset=utf-8", new byte[0]);
                return;
            }

            if (target == "/shutdown" && method == "POST")
            {
                Send(stream, 200, "OK", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("bye"));
                userShutdown = true;
                stopping = true;
                lastSeen = DateTime.UtcNow.AddMinutes(-idleMinutes * 2);
                return;
            }

            if (method != "GET" && method != "HEAD")
            {
                Send(stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", new byte[0]);
                return;
            }

            string path;
            try { path = Uri.UnescapeDataString(target); }
            catch { path = target; }

            byte[] body;
            if (!Files.TryGetValue(path, out body))
            {
                byte[] missing = Encoding.UTF8.GetBytes("Не найдено: " + path);
                Send(stream, 404, "Not Found", "text/plain; charset=utf-8", missing);
                return;
            }

            Send(stream, 200, "OK", TypeFor(path), body);
        }
        catch (IOException) { }
        catch (SocketException) { }
        finally
        {
            try { client.Close(); } catch { }
        }
    }

    static string ReadRequest(NetworkStream stream)
    {
        byte[] buffer = new byte[4096];
        int total = 0;
        while (total < 8192)
        {
            int read = stream.Read(buffer, total, buffer.Length - total);
            if (read <= 0) break;
            total += read;
            string text = Encoding.ASCII.GetString(buffer, 0, total);
            if (text.IndexOf("\r\n\r\n", StringComparison.Ordinal) >= 0) return text;
        }
        return total > 0 ? Encoding.ASCII.GetString(buffer, 0, total) : "";
    }

    static void Send(NetworkStream stream, int code, string reason, string type, byte[] body)
    {
        StringBuilder head = new StringBuilder();
        head.Append("HTTP/1.1 ").Append(code).Append(' ').Append(reason).Append("\r\n");
        head.Append("Content-Type: ").Append(type).Append("\r\n");
        head.Append("Content-Length: ").Append(body.Length.ToString(CultureInfo.InvariantCulture)).Append("\r\n");
        head.Append("Cache-Control: no-store\r\n");
        head.Append("X-Content-Type-Options: nosniff\r\n");
        head.Append("Connection: close\r\n\r\n");
        byte[] header = Encoding.ASCII.GetBytes(head.ToString());
        stream.Write(header, 0, header.Length);
        if (body.Length > 0) stream.Write(body, 0, body.Length);
        stream.Flush();
    }

    static string TypeFor(string path)
    {
        string ext = Path.GetExtension(path);
        string type;
        return ext != null && Mime.TryGetValue(ext, out type) ? type : "application/octet-stream";
    }

    static void LoadSite()
    {
        Assembly assembly = Assembly.GetExecutingAssembly();
        using (Stream resource = assembly.GetManifestResourceStream("site.zip"))
        {
            if (resource == null) throw new InvalidOperationException("внутри exe нет файлов сайта");
            using (ZipArchive archive = new ZipArchive(resource, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (entry.FullName.EndsWith("/", StringComparison.Ordinal)) continue;
                    using (Stream input = entry.Open())
                    using (MemoryStream copy = new MemoryStream())
                    {
                        input.CopyTo(copy);
                        Files["/" + entry.FullName.Replace('\\', '/')] = copy.ToArray();
                    }
                }
            }
        }
        if (!Files.ContainsKey("/index.html")) throw new InvalidOperationException("в архиве нет index.html");
    }

    // ---------------------------------------------------------------- удаление

    static int Uninstall()
    {
        string exe = Assembly.GetExecutingAssembly().Location;
        string dir = Path.GetDirectoryName(exe);

        string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Крой.lnk");
        string programs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Крой.lnk");
        try { File.Delete(desktop); } catch { }
        try { File.Delete(programs); } catch { }
        try { Directory.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Kroy"), true); } catch { }
        try
        {
            Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Kroy", false);
        }
        catch { }

        ProcessStartInfo psi = new ProcessStartInfo(
            "cmd.exe", "/c ping -n 3 127.0.0.1 >nul & rmdir /s /q \"" + dir + "\"");
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        psi.UseShellExecute = false;
        try { Process.Start(psi); } catch { }
        return 0;
    }
}
