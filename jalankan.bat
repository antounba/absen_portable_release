@echo off
title AbsenApp Portable - Server Python + SQLite
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Python tidak ditemukan di PATH Windows.
    echo Silakan instal Python 3.10+ dari https://www.python.org/downloads/
    echo Pastikan mencentang "Add Python to PATH" saat instalasi.
    pause
    exit /b 1
)

python app.py %*
if %errorlevel% neq 0 (
    echo.
    echo Server berhenti dengan kode error %errorlevel%.
    pause
)
