@echo off
:: ===================================================================
:: Script de Instalacao Silenciosa e Configuração via GPO - Mafra Atende
:: ===================================================================
::
:: Este script instala silenciosamente o aplicativo de terminal (.msi)
:: e copia o arquivo config.json com o IP do servidor central do municipio.
::
:: COMO USAR:
:: 1. Copie este script, o Mafra Atende.msi compilado e o config.json
::    para um compartilhamento de rede acessivel por todos os PCs (ex: \\SERVIDOR\Netlogon\MafraAtende)
:: 2. Configure este script como Script de Inicializacao (Startup Script) na GPO do Active Directory.

set REDE_PASTA=\\SEU-SERVIDOR\Compartilhamento\MafraAtende
set INSTALADOR_NOME=Mafra Atende.msi
set LOCAL_INSTALACAO=C:\Program Files\Mafra Atende

echo Iniciando instalacao silenciosa do Mafra Atende...
msiexec /i "%REDE_PASTA%\%INSTALADOR_NOME%" /qn /norestart

echo Copiando arquivo de configuracao com a URL do servidor central...
if not exist "%LOCAL_INSTALACAO%" mkdir "%LOCAL_INSTALACAO%"
copy /Y "%REDE_PASTA%\config.json" "%LOCAL_INSTALACAO%\resources\config.json"

echo Implantacao concluida com sucesso!
