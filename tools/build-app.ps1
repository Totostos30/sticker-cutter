# Крой — сборка приложения и установщика.
#   powershell -ExecutionPolicy Bypass -File tools\build-app.ps1
# Результат: dist\Kroy.exe (портативное, сайт внутри) и dist\KroySetup.exe (установщик).

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$dist = Join-Path $root "dist"
$stage = Join-Path $dist "_stage"

$csc = @(
    "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw "Не найден csc.exe — нужен .NET Framework 4.x (есть в Windows 10/11)" }
Write-Host "Компилятор: $csc"

if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# --- 1. сайт в архив
foreach ($item in @("index.html", "assets", "js", "samples")) {
    Copy-Item -Path (Join-Path $root $item) -Destination $stage -Recurse -Force
}
$logoDir = Join-Path $stage "assets\logo"
if (Test-Path $logoDir) { Remove-Item -Recurse -Force $logoDir }

$zip = Join-Path $dist "site.zip"
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -CompressionLevel Optimal
Write-Host ("Сайт: {0} КБ" -f [Math]::Round((Get-Item $zip).Length / 1KB))

# --- 2. приложение
$app = Join-Path $dist "Kroy.exe"
& $csc /nologo /target:winexe /optimize+ /platform:anycpu `
    /out:$app `
    /win32icon:"$root\assets\icon.ico" `
    /resource:"$zip",site.zip `
    /r:System.dll /r:System.IO.Compression.dll `
    "$root\app\KroyApp.cs"
if ($LASTEXITCODE -ne 0) { throw "Не собралось приложение" }

# --- 3. установщик
$setup = Join-Path $dist "KroySetup.exe"
& $csc /nologo /target:winexe /optimize+ /platform:anycpu `
    /out:$setup `
    /win32icon:"$root\assets\icon.ico" `
    /resource:"$app",app.bin `
    /r:System.dll `
    "$root\app\KroySetup.cs"
if ($LASTEXITCODE -ne 0) { throw "Не собрался установщик" }

# --- 4. уборка
Remove-Item -Force $zip
Remove-Item -Recurse -Force $stage

Write-Host ""
Write-Host ("Kroy.exe — {0} КБ, KroySetup.exe — {1} КБ" -f `
    [Math]::Round((Get-Item $app).Length / 1KB), [Math]::Round((Get-Item $setup).Length / 1KB))
Get-ChildItem $dist | Select-Object Name, @{n = "КБ"; e = { [Math]::Round($_.Length / 1KB) } } | Format-Table -AutoSize
