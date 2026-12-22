@echo off
setlocal
cd /d "%~dp0"
if exist ".local\phone\active" echo stopped>".local\phone\active"
