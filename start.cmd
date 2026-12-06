@echo off
chcp 65001 >nul
rem Kroy - local server for cutting stickers from comic pages.
rem Serves only 127.0.0.1: Chrome allows folder access on this origin.
setlocal enabledelayedexpansion
cd /d "%~dp0"

rem Rare port 15873 (15873 x 7 = 111111, easy to remember).
rem If it is taken by another project, the next free one is used.
set BASEPORT=15873
set PORT=%BASEPORT%
set TRY=0

:pick
netstat -ano | findstr /c:":%PORT%" | findstr /c:"LISTENING" >nul 2>nul
if errorlevel 1 goto :go
set /a TRY+=1
if %TRY% GEQ 20 goto :noport
set /a PORT=%BASEPORT%+%TRY%
goto :pick

:noport
echo.
echo   Свободного порта рядом с %BASEPORT% нет.
echo   Закройте лишние окна сервера и запустите start.cmd снова.
echo.
pause
goto :eof

:go
set URL=http://127.0.0.1:%PORT%/
echo.
echo   Крой запущен:  %URL%
echo   Окно можно свернуть. Закрытие окна останавливает сайт.
echo.
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%URL%'"

where py >nul 2>nul
if not errorlevel 1 goto :run_py
where python >nul 2>nul
if not errorlevel 1 goto :run_python
where node >nul 2>nul
if not errorlevel 1 goto :run_node

echo   Не нашёл Python или Node.js - открываю index.html напрямую.
echo   В этом режиме браузер обычно не даёт доступ к папкам.
start "" "index.html"
goto :eof

:run_py
py -3 -m http.server %PORT% --bind 127.0.0.1
goto :eof

:run_python
python -m http.server %PORT% --bind 127.0.0.1
goto :eof

:run_node
node "tools\serve.js" %PORT%
goto :eof
