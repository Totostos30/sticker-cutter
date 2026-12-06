// Крой — установщик.
// Один exe: распаковывает приложение в %LOCALAPPDATA%\Programs\Kroy,
// делает ярлыки на рабочем столе и в меню «Пуск» и записывает запись
// в «Приложения и возможности» со своими командами удаления.

using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32;

[assembly: AssemblyTitle("Крой — установка")]
[assembly: AssemblyProduct("Крой")]
[assembly: AssemblyCompany("Totostos30")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

static class KroySetup
{
    const string AppName = "Крой";
    const string Version = "1.0.0";

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    static void Info(string text) { MessageBoxW(IntPtr.Zero, text, "Установка «Крой»", 0x40); }
    static void Error(string text) { MessageBoxW(IntPtr.Zero, text, "Установка «Крой»", 0x10); }

    [STAThread]
    static int Main(string[] args)
    {
        bool quiet = false;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].ToLowerInvariant();
            if (a == "--quiet") quiet = true;
            if (a == "--uninstall") { RunUninstall(); return 0; }
        }

        try
        {
            return Install(quiet);
        }
        catch (Exception ex)
        {
            Error("Установка не удалась: " + ex.Message);
            return 1;
        }
    }

    static int Install(bool quiet)
    {
        string dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Kroy");
        Directory.CreateDirectory(dir);
        string exe = Path.Combine(dir, "Kroy.exe");

        try
        {
            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.bin"))
            {
                if (resource == null) throw new InvalidOperationException("в установщике нет приложения");
                using (FileStream file = new FileStream(exe, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    resource.CopyTo(file);
                }
            }
        }
        catch (IOException)
        {
            Error("Файл " + exe + " занят: приложение сейчас запущено.\nЗакройте окно «Крой» и запустите установщик снова.");
            return 2;
        }
        catch (UnauthorizedAccessException)
        {
            Error("Нет доступа к " + dir + ". Запустите установщик ещё раз.");
            return 2;
        }

        WriteRegistry(dir, exe);
        string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        CreateShortcut(Path.Combine(desktop, AppName + ".lnk"), exe, dir, exe + ",0");
        CreateShortcut(Path.Combine(programs, AppName + ".lnk"), exe, dir, exe + ",0");

        if (!quiet)
        {
            Info(AppName + " установлен.\n\nЯрлык — на рабочем столе и в меню «Пуск».\n"
                + "Удалить можно в «Приложения и возможности» → «" + AppName + "».");
        }

        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(exe, "");
            psi.WorkingDirectory = dir;
            Process.Start(psi);
        }
        catch { }

        return 0;
    }

    static void WriteRegistry(string dir, string exe)
    {
        try
        {
            RegistryKey key = Registry.CurrentUser.CreateSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Kroy");
            if (key == null) return;

            long size = 0;
            try { size = new FileInfo(exe).Length / 1024; } catch { }

            key.SetValue("DisplayName", AppName);
            key.SetValue("DisplayVersion", Version);
            key.SetValue("Publisher", "Totostos30");
            key.SetValue("InstallLocation", dir);
            key.SetValue("DisplayIcon", exe + ",0");
            key.SetValue("UninstallString", "\"" + exe + "\" --uninstall");
            key.SetValue("QuietUninstallString", "\"" + exe + "\" --uninstall");
            key.SetValue("EstimatedSize", (int)size, RegistryValueKind.DWord);
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            key.SetValue("URLInfoAbout", "https://github.com/Totostos30/sticker-cutter");
            key.Close();
        }
        catch { }
    }

    static void CreateShortcut(string path, string target, string workdir, string icon)
    {
        try
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = Activator.CreateInstance(shellType);
            object link = shellType.InvokeMember(
                "CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { path });

            Type linkType = link.GetType();
            Set(linkType, link, "TargetPath", target);
            Set(linkType, link, "WorkingDirectory", workdir);
            Set(linkType, link, "IconLocation", icon);
            Set(linkType, link, "Description", "Крой — раскройщик стикеров");
            Set(linkType, link, "WindowStyle", 1);
            linkType.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
        }
        catch { }
    }

    static void Set(Type type, object target, string name, object value)
    {
        type.InvokeMember(name, BindingFlags.SetProperty, null, target, new object[] { value });
    }

    static void RunUninstall()
    {
        string dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Kroy");
        string exe = Path.Combine(dir, "Kroy.exe");
        if (!File.Exists(exe)) return;
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(exe, "--uninstall");
            Process.Start(psi);
        }
        catch { }
    }
}
