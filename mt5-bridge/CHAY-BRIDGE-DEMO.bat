@echo off
chcp 65001 >nul
title BLV-Bridge (demo)
rem Cau noi MT5 cho TAI KHOAN DEMO / may thu: nhan MT5 nao dang dang nhap (MT5_LOGIN=0).
rem Lan dau chay se tu cai thu vien MetaTrader5 cho Python.
cd /d "%~dp0"
py -c "import MetaTrader5" 2>nul || py -m pip install -r requirements.txt
set MT5_LOGIN=0
:loop
py bridge.py
echo Bridge thoat (ma %errorlevel%) - bat lai sau 3 giay...
timeout /t 3 /nobreak >nul
goto loop
