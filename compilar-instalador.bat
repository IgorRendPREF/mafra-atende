@echo off
title Compilador do Instalador Mafra Atende
color 0b

rem Entra na pasta do .bat (necessario quando executado como Administrador,
rem pois nesse caso o diretorio atual vira C:\Windows\System32).
cd /d "%~dp0"

echo =======================================================
echo         COMPILADOR DE INSTALADOR (.MSI) - MAFRA ATENDE
echo =======================================================
echo.
echo Pasta do projeto: %CD%
echo.
echo Verificando dependencias e instalando se necessario...
call npm install || goto :erro

echo.
echo Iniciando compilacao do PAINEL (.MSI)...
echo.
call npm run build-painel || goto :erro

echo.
echo Iniciando compilacao do TOTEM (.MSI)...
echo.
call npm run build-totem || goto :erro

echo.
echo =======================================================
echo Compilacao concluida! Os arquivos .msi foram gerados em:
echo %CD%\dist\
echo =======================================================
echo.
pause
exit /b 0

:erro
echo.
echo =======================================================
echo ERRO: a compilacao FALHOU. Nenhum .msi foi gerado.
echo Verifique as mensagens acima para o motivo.
echo =======================================================
echo.
pause
exit /b 1
