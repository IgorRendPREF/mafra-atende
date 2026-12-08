# Manual de Uso - Mafra Atende

O **Mafra Atende** é uma solução moderna, leve e funcional para controle de filas e chamadas de senhas em guichês. Esta nova versão elimina a necessidade de executáveis locais (`.exe`) e funciona diretamente em qualquer navegador web moderno.

---

## 1. Como Iniciar o Sistema

Para iniciar o servidor local e abrir o portal de acesso:
1. Navegue até a pasta `NEW`.
2. Dê dois cliques no arquivo **`iniciar.bat`**.
3. O servidor backend iniciará e o seu navegador padrão será aberto automaticamente no endereço:
   👉 **`http://localhost:8059`**

---

## 2. Credenciais de Acesso Padrão

Ao acessar as áreas restritas, utilize as seguintes credenciais cadastradas por padrão:

* **Administrador (Relatórios e Configurações da TV)**:
  * **Usuário**: `ADMIN`
  * **Senha**: `ADMIN`
  
* **Operador (Console de Guichê)**:
  * **Usuário**: `OPERADOR1`
  * **Senha**: `123`

> ⚠️ **A senha diferencia maiúsculas/minúsculas** (é comparada com bcrypt). O usuário **não** diferencia (`admin` = `ADMIN`), mas a senha sim — digite `ADMIN` em maiúsculo. Essas credenciais são recriadas sempre que o banco é zerado, **com a mesma senha** (o seed usa um hash fixo). Troque a senha do ADMIN após o primeiro acesso em produção.

*(Nota: Novas contas e serviços podem ser criados ou alterados diretamente no banco de dados SQLite `epainel.db` na pasta `backend/` ou através do painel de administração futuramente).*

---

## 3. URLs das Telas do Sistema

Todas as telas do sistema são integradas através do mesmo servidor web na porta `8059`:

* 🖥️ **Portal Principal**: `http://localhost:8059/` (Atalhos para todas as páginas e Login).
* 📺 **Painel da TV (Exibição Pública)**: `http://localhost:8059/painel.html` (Fica na TV da sala de espera, exibe e anuncia as senhas chamadas via som e voz).
* 🎟️ **Totem de Autoatendimento**: `http://localhost:8059/totem.html` (Fica no tablet/computador na entrada para emissão física das senhas).
* 💼 **Console do Operador (Guichê)**: `http://localhost:8059/dashboard.html` (Console usado para chamar, repetir chamados, marcar ausente ou transferir).
* 📊 **Relatórios e Configuração de Marquee/Vídeo**: `http://localhost:8059/relatorios.html` (Estatísticas do guichê e controle das mensagens/vídeo da TV).

---

## 4. Configuração de Impressão Térmica Silenciosa (Elgin i9)

O totem de autoatendimento está integrado para emitir tickets formatados especificamente em **80mm** (tamanho padrão da Elgin i9).

Para que o ticket seja emitido **automaticamente sem exibir a tela de confirmação de impressão do navegador (Impressão Silenciosa)**, siga o passo a passo:

1. **Configurar a Impressora Padrão**:
   * No Windows, vá em *Configurações > Dispositivos e Impressoras*.
   * Defina a sua impressora **Elgin i9** como a **impressora padrão** do sistema.
   * Nas configurações de tamanho de página da Elgin, selecione a largura de rolo padrão (geralmente **80mm x 297mm** ou similar).

2. **Ativar o Modo Quiosque no Navegador (Chrome/Edge)**:
   * Feche todas as janelas abertas do Google Chrome ou Microsoft Edge.
   * Crie um atalho do navegador na Área de Trabalho.
   * Clique com o botão direito no atalho e selecione **Propriedades**.
   * No campo **Destino** (Target), adicione o seguinte parâmetro no final da linha (após as aspas):
     `--kiosk --kiosk-printing http://localhost:8059/totem.html`
   * Clique em Aplicar e OK.

3. **Como Funciona**:
   * Ao abrir o Totem por esse atalho, o navegador iniciará em tela cheia (Kiosk Mode).
   * Sempre que o cliente tocar na tela para emitir uma nova senha (ex: "Geral" ou "Preferencial"), a página enviará a ordem de impressão diretamente para a Elgin i9 de forma silenciosa, cortando o papel automaticamente, sem exibir telas adicionais.

---

## 5. Chamada de Senhas e Voz (Sintetizador de Áudio Nativo)

Esta nova versão do Mafra Atende utiliza as seguintes tecnologias nativas dos navegadores:
* **Web Audio API**: Gera um sinal sonoro (chime duplo melódico) diretamente pela placa de som do computador, sem precisar carregar/baixar arquivos `.wav` lentos.
* **Web Speech API**: Utiliza a voz nativa em português do sistema operacional para anunciar a senha de forma clara (ex: *"Senha G 0 0 1, no guichê 2"*).

---

## 6. Implantação do Aplicativo Desktop via GPO (Active Directory)

O aplicativo de terminal do atendente (booth console) pode ser distribuído automaticamente para todas as máquinas de atendimento do domínio via **GPO nativa** (Group Policy Object).

### 6.1. Como Compilar o Instalador (.MSI)
1. Certifique-se de que o **Node.js** está instalado na máquina de compilação.
2. Dê dois cliques no arquivo **`compilar-instalador.bat`** na raiz do projeto.
3. Este script baixará as ferramentas necessárias e compilará o aplicativo no instalador nativo.
4. O arquivo final **`Mafra Atende.msi`** será gerado no diretório **`dist/`**.

### 6.2. Como Fazer o Deploy via GPO (Passo a Passo)
1. **Configurar o Compartilhamento de Rede**:
   * Crie uma pasta compartilhada em seu servidor (ex: `\\SEU-SERVIDOR\Netlogon\MafraAtende`).
   * Salve lá o arquivo compilado **`Mafra Atende.msi`**.
   * Crie um arquivo de texto chamado **`config.json`** nessa mesma pasta, configurando o IP do servidor central onde a aplicação principal está hospedada:
     ```json
     {
       "serverUrl": "http://IP-DO-SEU-SERVIDOR:8059"
     }
     ```
2. **Configurar a Instalação Automática**:
   * Abra o console de *Gerenciamento de Diretiva de Grupo* (`gpmc.msc`).
   * Crie uma nova GPO (ou edite uma existente) aplicada às UOs (Unidades Organizacionais) dos computadores dos atendentes.
   * Navegue até *Configuração do Computador > Diretivas > Configurações de Software > Instalação de Software*.
   * Clique com o botão direito, selecione *Novo > Pacote*.
   * Aponte para o caminho UNC do instalador (ex: `\\SEU-SERVIDOR\Netlogon\MafraAtende\Mafra Atende.msi`).
   * Escolha o método de implantação **Atribuído** (Assigned).
3. **Configurar a URL do Servidor via Script GPO**:
   * Crie um script de logon ou startup GPO e utilize as diretrizes do arquivo **`distribuir-gpo.bat`** fornecido na raiz da pasta para instalar e copiar o `config.json` automaticamente para a pasta `C:\Program Files\Mafra Atende\resources\config.json`.
4. **Pronto!**
   * Na próxima inicialização, o Windows de cada operador instalará silenciosamente o **Mafra Atende** em segundo plano e configurará a URL de conexão do guichê. O app captura o nome de usuário do atendente e efetua o login automático via SSO.
