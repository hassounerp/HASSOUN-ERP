@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo HASSOUN ERP v9 PRO - تجهيز نسخة ويندوز
echo يلزم Node.js متوافق واتصال إنترنت لتنزيل حزم البناء أول مرة فقط.
call npm install
if errorlevel 1 (echo فشل تثبيت الحزم & pause & exit /b 1)
call npm run dist
if errorlevel 1 (echo فشل بناء البرنامج & pause & exit /b 1)
echo تم البناء. راجع مجلد dist.
pause
