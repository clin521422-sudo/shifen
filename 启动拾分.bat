@echo off
chcp 65001 >nul
title 拾分 · 考试背记
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :nonode

if exist "dist\index.html" goto :run
echo  首次运行，正在准备应用文件，请稍候...
if exist "node_modules" goto :build
call npm install --no-audit --no-fund
if errorlevel 1 goto :fail
:build
call npm run build
if errorlevel 1 goto :fail

:run
echo  正在启动「拾分」...
node server.mjs --open
if errorlevel 1 pause
exit /b 0

:nonode
echo.
echo  没有检测到 Node.js。请先安装 Node.js 20 或更高版本，再重新运行本文件。
echo  下载地址：https://nodejs.org/
echo.
pause
exit /b 1

:fail
echo  准备应用文件失败，请查看上面的错误信息后重试。
pause
exit /b 1
