@echo off
chcp 65001 >nul
cd /d %~dp0
echo.
echo 変更をコミットして公開します。
echo.
node site\verify.mjs
if errorlevel 1 (
  echo.
  echo 検証で止まりました。上のメッセージを直してから、もう一度押してください。
  echo （公開はされていません）
  echo.
  pause
  exit /b 1
)
git add -A
git commit -m "更新"
git push
echo.
echo 公開しました。反映まで1〜2分かかります。
echo.
pause
