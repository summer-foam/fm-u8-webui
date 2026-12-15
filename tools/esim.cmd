@echo off
chcp 65001 >nul
python "%~dp0esim_manager.py" %*
if errorlevel 1 pause
