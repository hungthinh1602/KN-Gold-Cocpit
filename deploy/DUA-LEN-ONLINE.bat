@echo off
chcp 65001 >nul
rem Dua web len Internet qua Cloudflare Tunnel: HTTPS + ten mien, khong mo cong tren VPS. Chay 1 lan (tu xin quyen Administrator).
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0cai-tunnel.ps1"
if errorlevel 1 (echo LOI - chup man hinh gui Claude.) else (call "%~dp0CHAY.bat")
pause
