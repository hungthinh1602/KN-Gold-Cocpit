@echo off
chcp 65001 >nul
title BLV-Bridge-Gia
rem Cau noi MT5 thu hai: CHI lay gia va nen tu MT5 OANDA (cong 8792). Tu bat lai neu thoat.
cd /d "%~dp0"
set BRIDGE_PORT=8792
set MT5_LOGIN=0
set MT5_MATCH=OANDA
rem MT5 OANDA tren VPS (de cau noi tu mo lai duoc sau khi may khoi dong)
set "MT5_PATH=%ProgramFiles%\MetaTrader 5 2\terminal64.exe"
:loop
py bridge.py
echo Bridge gia thoat (ma %errorlevel%) - bat lai sau 3 giay...
timeout /t 3 /nobreak >nul
goto loop
