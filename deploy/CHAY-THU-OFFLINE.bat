@echo off
chcp 65001 >nul
title BLV - Chay thu offline
rem === Chay thu tai khoan / han dung / mua goi tren MAY NAY voi du lieu gia ===
rem Khong can Cloudflare, Google, Telegram. Khong dung toi du lieu that (luu rieng o server\data-demo).
rem Mo http://localhost:8799/auth sau khi chay. Dong cua so nay = tat.
cd /d "%~dp0.."
set "PATH=%CD%\tools\node;%ProgramFiles%\nodejs;%PATH%"

where node >nul 2>&1 || (echo LOI: chua co Node.js. Cai Node 22 LTS tu https://nodejs.org roi chay lai. & pause & exit /b 1)
node -e "require('node:sqlite')" >nul 2>&1 || (echo LOI: Node qua cu - can Node 22.13 tro len. Ban dang co: & node -v & echo Cai Node 22 LTS tu https://nodejs.org roi chay lai. & pause & exit /b 1)
node -v

if not exist "node_modules" (
  echo [1/3] Cai goi npm - lan dau mat vai phut ...
  call npm ci --no-audit --no-fund || (echo LOI npm ci - chup man hinh gui Claude. & pause & exit /b 1)
)
echo [2/3] Build giao dien + server ...
call npm run build || (echo LOI build - chup man hinh gui Claude. & pause & exit /b 1)

set "OFFLINE=1"
set "DATA_DIR=%CD%\server\data-demo"
set "D1_MODE=local"
set "D1_LOCAL_FILE=%CD%\server\data-demo\demo.sqlite"
set "PORT=8799"
set "HOST=127.0.0.1"
set "WEBHOOK_PORT=0"
set "GOLD_WEB_PASS="
set "IB_CHECK_MODE=manual"
set "PAY_BANK_ID=MB"
set "PAY_BANK_ACCOUNT=0123456789"
set "PAY_BANK_OWNER=TAI KHOAN THU"
set "ADMIN_TELEGRAM_URL=https://t.me/telegram"
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"

echo [3/3] Tao du lieu demo ...
call npx tsx server\scripts\demo-seed.ts || (echo LOI tao du lieu demo - chup man hinh gui Claude. & pause & exit /b 1)

echo.
echo Xoa du lieu demo de lam lai tu dau: xoa thu muc server\data-demo
echo Dang chay server o http://localhost:8799 - dong cua so nay de tat. Trinh duyet tu mo sau vai giay.
start "" /min cmd /c "timeout /t 5 /nobreak >nul & start http://localhost:8799/auth"
node server\dist\index.js
pause
