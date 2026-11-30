@echo off
title Upload AbsenApp Portable ke GitHub
cd /d "%~dp0"

where git >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Git belum terinstal di Windows.
    echo Unduh dan instal Git dari: https://git-scm.com/download/win
    pause
    exit /b 1
)

if not exist ".git" (
    echo [1/4] Menginisialisasi repository Git lokal (branch main)...
    git init -b main
)

git remote get-url master >nul 2>nul
if %errorlevel% neq 0 (
    git remote add master https://github.com/antounba/absen_portable_master.git
)

git remote get-url release >nul 2>nul
if %errorlevel% neq 0 (
    git remote add release https://github.com/antounba/absen_portable_release.git
)

echo.
echo [2/4] Status perubahan file (data/ dan backups/ otomatis diabaikan .gitignore):
git status -s
echo.

set "COMMIT_MSG="
set /p "COMMIT_MSG=Masukkan pesan commit (Enter untuk 'Update AbsenApp Portable'): "
if "%COMMIT_MSG%"=="" set "COMMIT_MSG=Update AbsenApp Portable"

git add .
git commit -m "%COMMIT_MSG%"

echo.
echo [3/4] Push ke repo MASTER (Privat: antounba/absen_portable_master)...
git push -u master main
if %errorlevel% neq 0 (
    echo [PERINGATAN] Push ke master gagal. Pastikan Anda sudah login Git / punya akses ke repo privat.
)

echo.
set "PUSH_REL="
set /p "PUSH_REL=Ikut push ke repo RELEASE publik? (y/N): "
if /i "%PUSH_REL%"=="y" (
    echo [4/4] Push ke repo RELEASE (Publik: antounba/absen_portable_release)...
    git push -u release main
    set "TAG_VER="
    set /p "TAG_VER=Buat Tag Release baru? (misal v2.0.1, Enter untuk lewati): "
    if not "%TAG_VER%"=="" (
        git tag "%TAG_VER%"
        git push release "%TAG_VER%"
    )
)

echo.
echo Selesai!
pause
