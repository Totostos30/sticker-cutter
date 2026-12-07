# Крой — сборка приложения (Rust, нативно) и архива для релиза.
#   powershell -ExecutionPolicy Bypass -File tools\build-app.ps1
# Результат: dist\Kroy.exe + dist\site\ и dist\Kroy-1.0.1-win64.zip
# Сайт лежит рядом с exe: ничего не встраивается, поэтому антивирус не видит «упаковщик».

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$dist = Join-Path $root "dist"
$build = Join-Path $root "build"
$app = Join-Path $build "Kroy"
$rs = Join-Path $root "app\rs"
$version = "1.0.2"

$rustc = (Get-Command rustc -ErrorAction SilentlyContinue).Source
if (-not $rustc) { throw "Не найден rustc — установите Rust (rustup.rs)" }

$rc = (Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Recurse -Filter rc.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match 'x64' } | Select-Object -First 1).FullName
if (-not $rc) { throw "Не найден rc.exe (Windows SDK)" }

Write-Host "rustc: $rustc"

# --- 1. иконка и версия
if (Test-Path $build) { Remove-Item -Recurse -Force $build }
New-Item -ItemType Directory -Force -Path $dist, $build, $app | Out-Null
$iconPath = (Join-Path $root "assets\icon.ico").Replace('\', '\\')
$rcFile = Join-Path $build "kroy.rc"
$rcText = @"
1 ICON "$iconPath"
1 VERSIONINFO
 FILEVERSION 1,0,2,0
 PRODUCTVERSION 1,0,2,0
 FILEFLAGSMASK 0x3fL
 FILEFLAGS 0x0L
 FILEOS 0x40004L
 FILETYPE 0x1L
 FILESUBTYPE 0x0L
BEGIN
    BLOCK "StringFileInfo"
    BEGIN
        BLOCK "040904b0"
        BEGIN
            VALUE "CompanyName", "Totostos30"
            VALUE "FileDescription", "Крой — раскройщик стикеров"
            VALUE "FileVersion", "$version"
            VALUE "LegalCopyright", "MIT"
            VALUE "OriginalFilename", "Kroy.exe"
            VALUE "ProductName", "Крой"
            VALUE "ProductVersion", "$version"
        END
    END
    BLOCK "VarFileInfo"
    BEGIN
        VALUE "Translation", 0x409, 1200
    END
END
"@
[System.IO.File]::WriteAllText($rcFile, $rcText, (New-Object System.Text.UnicodeEncoding($false, $true)))
$res = Join-Path $build "kroy.res"
& $rc /nologo /fo $res $rcFile | Out-Null
if (-not (Test-Path $res)) { throw "rc.exe не собрал ресурсы" }

# --- 2. компиляция
$exe = Join-Path $app "Kroy.exe"
& $rustc --edition 2021 -O -C panic=abort -C strip=symbols -C debuginfo=0 -C "link-arg=$res" -o $exe (Join-Path $rs "main.rs")
if ($LASTEXITCODE -ne 0) { throw "rustc завершился с ошибкой" }

# --- 3. сайт рядом с exe
$site = Join-Path $app "site"
New-Item -ItemType Directory -Force -Path $site | Out-Null
foreach ($item in @("index.html", "assets", "js", "samples")) {
    Copy-Item -Path (Join-Path $root $item) -Destination $site -Recurse -Force
}

$readme = @"
Крой — раскройщик стикеров
==========================

Запуск: двойной щелчок по Kroy.exe.
При первом запуске приложение спросит, ставить ли ярлыки на рабочий стол и в «Пуск».

Нужны Windows 10/11 и Chrome или Edge: они открывают окно приложения
и дают доступ к папкам на диске.

Папку site рядом с Kroy.exe удалять нельзя — в ней сам интерфейс.

Управление:
  Kroy.exe            запуск приложения
  Kroy.exe --install  поставить ярлыки (без вопроса)
  Kroy.exe --uninstall удалить ярлыки и запись в «Приложениях»
  Kroy.exe --no-prompt запуск без вопроса об установке

Через час без активности приложение закрывается само.
Файлы не подписаны сертификатом: если антивирус ругается, это ложное
срабатывание эвристики на неподписанный лаунчер. Исходники открыты:
https://github.com/Totostos30/sticker-cutter
"@
[System.IO.File]::WriteAllText((Join-Path $app "ЧИТАЙ.txt"), $readme, (New-Object System.Text.UTF8Encoding($true)))

Remove-Item (Join-Path $app "*.pdb") -ErrorAction SilentlyContinue

# --- 3б. версия и установщик внутри архива
[System.IO.File]::WriteAllText((Join-Path $app "version.txt"), $version, (New-Object System.Text.UTF8Encoding($false)))

$installerLines = @(
    '@echo off',
    'chcp 65001 >nul',
    'cd /d "%~dp0"',
    'echo.',
    "echo   Крой - раскройщик стикеров, версия $version",
    'echo.',
    'echo   Ставлю или обновляю приложение...',
    'echo.',
    '"%~dp0Kroy.exe" --install',
    'if errorlevel 1 (',
    '  echo.',
    '  echo   Не удалось. Если окно "Крой" открыто, закройте его и запустите файл снова.',
    '  pause',
    ')'
)
[System.IO.File]::WriteAllText((Join-Path $app "Установить.cmd"), (($installerLines -join "`n") -replace "`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))

# --- 4. архив для релиза и рабочие копии в dist
$zip = Join-Path $dist "Kroy-$version-win64.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $app "*") -DestinationPath $zip -CompressionLevel Optimal

if (Test-Path (Join-Path $dist "site")) { Remove-Item -Recurse -Force (Join-Path $dist "site") }
Copy-Item $exe $dist -Force
Copy-Item $site (Join-Path $dist "site") -Recurse -Force

Remove-Item -Recurse -Force $build

Write-Host ""
Write-Host ("Kroy.exe — {0} КБ; архив — {1} КБ" -f `
    [Math]::Round((Get-Item (Join-Path $dist 'Kroy.exe')).Length / 1KB), [Math]::Round((Get-Item $zip).Length / 1KB))
Get-ChildItem $dist | Select-Object Name, @{n = "КБ"; e = { [Math]::Round($_.Length / 1KB) } } | Format-Table -AutoSize
