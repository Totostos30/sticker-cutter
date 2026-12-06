# Крой — ярлыки на рабочем столе и в меню «Пуск».
#
# Запуск (двойной щелчок по файлу или из терминала):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\make-shortcuts.ps1
#
# Ярлык указывает на start.vbs: сервер стартует без окна консоли.
# Из меню «Пуск» ярлык можно закрепить: правый клик → «Закрепить в меню «Пуск»».

$ErrorActionPreference = "Stop"

$tools = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $tools
$target = Join-Path $root "start.vbs"
$icon = Join-Path $root "assets\icon.ico"
$name = "Крой.lnk"

if (-not (Test-Path $target)) { throw "Не найден start.vbs: $target" }

$desktop = [Environment]::GetFolderPath("Desktop")
$programs = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"

$shell = New-Object -ComObject WScript.Shell
$made = New-Object System.Collections.Generic.List[string]

foreach ($dir in @($desktop, $programs)) {
    if (-not $dir -or -not (Test-Path $dir)) { continue }
    $path = Join-Path $dir $name
    $lnk = $shell.CreateShortcut($path)
    $lnk.TargetPath = $target
    $lnk.WorkingDirectory = $root
    $lnk.Description = "Крой — раскройщик стикеров"
    $lnk.WindowStyle = 1
    if (Test-Path $icon) { $lnk.IconLocation = "$icon,0" }
    $lnk.Save()
    $made.Add($path)
}

if ($made.Count -eq 0) { throw "Не удалось создать ярлыки: папки рабочего стола и «Пуск» недоступны" }

foreach ($path in $made) { Write-Host ("Ярлык: " + $path) }
Write-Host ""
Write-Host "Закрепить в «Пуск»: правый клик по ярлыку → «Закрепить в меню «Пуск»»."
Write-Host "Папку переехали — запустите этот скрипт заново."
