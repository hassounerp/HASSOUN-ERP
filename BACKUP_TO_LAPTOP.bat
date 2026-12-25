@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem Put DATABASE_URL (and optionally HS_BACKUP_DIR, PG_BIN) in .env.backup - never upload that file.
node --env-file=.env.backup scripts\backup-database.js
if errorlevel 1 (echo. & echo فشلت النسخة الاحتياطية! & pause & exit /b 1)
timeout /t 10
