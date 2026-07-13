@echo off
chcp 65001 >nul
cd /d %~dp0
echo.
echo サイトを GitHub に公開します（最初の1回だけ使うボタンです）。
echo.
node site\setup-github.mjs
echo.
pause
