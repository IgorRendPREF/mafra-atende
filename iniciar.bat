@echo off
title Inicializador do Mafra Atende
color 0b

echo =======================================================
echo              INICIALIZADOR MAFRA ATENDE
echo =======================================================
echo.
echo Iniciando o servidor Node.js local...
echo.

:: Open the web browser to the application portal
timeout /t 2 /nobreak > nul
start http://localhost:8059

:: Start Node.js backend
node backend/index.js

pause
