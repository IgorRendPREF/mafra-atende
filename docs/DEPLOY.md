# Passo a passo — Deploy do Mafra Atende

Guia completo para colocar o sistema em produção:

- **Parte A** — Servidor: container LXC (Debian) no Proxmox, em `/opt/atende/`, rodando automaticamente.
- **Parte B** — Clientes: gerar os instaladores MSI (Painel e Totem) já configurados.

> Convenções deste guia:
> - Sem DNS: os clientes falam com o **IP do container**, `10.10.10.14` (ajuste se for outro).
> - Acesso web: **`http://10.10.10.14`** (nginx na porta 80; ver A10). O backend Node roda interno em **`127.0.0.1:8059`**.
> - Sem HTTPS: rede interna, acesso por IP. Ver a nota no fim de A10.
> - Caminho da aplicação no servidor: **`/opt/atende/`**.
> - Comandos do servidor são executados como **root** no console do container (salvo onde indicado `sudo -u atende`).

---

## Parte A — Servidor (container LXC no Proxmox)

### A1. Criar o container (Proxmox)

Você pode usar a interface web do Proxmox **ou** o CLI. Os dois caminhos abaixo são equivalentes.

**Pela interface web:**
1. Tenha um template Debian 12 baixado: `Datacenter → seu nó → local (storage) → CT Templates → Templates` → baixe **`debian-12-standard`**.
2. `Create CT` (botão no topo direito):
   - **Hostname:** `atende`
   - **Password:** defina uma senha de root forte.
   - **Template:** `debian-12-standard`.
   - **Disk:** 8 GB (suficiente; o banco é pequeno).
   - **CPU:** 2 cores.
   - **Memory:** 1024–2048 MB.
   - **Network:** `vmbr0`, **IPv4 estático** (ex.: `192.168.x.50/24`, Gateway `192.168.x.1`). Anote esse IP — o DNS vai apontar pra ele.
   - **DNS:** use o do domínio/AD.
3. Finalize e **Start** o container.

**Alternativa por CLI** (no shell do nó Proxmox; ajuste storage/rede):

```bash
pct create 110 local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst \
  --hostname atende \
  --cores 2 --memory 2048 --swap 512 \
  --rootfs local-lvm:8 \
  --net0 name=eth0,bridge=vmbr0,ip=192.168.0.50/24,gw=192.168.0.1 \
  --nameserver 192.168.0.1 \
  --features nesting=1 \
  --unprivileged 1 \
  --password
pct start 110
```

Entre no console do container:

```bash
pct enter 110
```

### A2. Preparar o sistema base

Dentro do container (root):

```bash
apt update && apt -y upgrade
apt -y install curl ca-certificates gnupg build-essential python3 sqlite3 ufw sudo nginx openssl
```

Defina o fuso horário (importante — os horários das senhas e o backup usam a hora local):

```bash
timedatectl set-timezone America/Sao_Paulo
date    # confira que mostra o horário correto
```

### A3. Instalar o Node.js 20 LTS

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt -y install nodejs
node -v    # deve mostrar v20.x
npm -v
```

### A4. Copiar a aplicação para `/opt/atende/`

Copie **toda a pasta do projeto** para `/opt/atende/` (via SCP, pasta compartilhada, pen drive montado, etc.). Exemplo com SCP a partir da sua máquina Windows (PowerShell), assumindo o IP do container:

```powershell
scp -r "C:\Users\Igor.PREFMAFRA\Desktop\painel\NEW\*" root@10.10.10.14:/opt/atende/
```

> **Importante:** **não** copie a pasta `node_modules` do Windows. Os módulos nativos (ex.: `sqlite3`) são compilados por sistema operacional e os do Windows **não** funcionam no Linux. Se já copiou, apague antes de instalar:
> ```bash
> rm -rf /opt/atende/node_modules
> ```

### A5. Instalar as dependências (no container)

```bash
cd /opt/atende
npm install --omit=dev
```

> `--omit=dev` pula `electron`/`electron-builder` (que só servem pra gerar os MSI, na Parte B) e instala só o necessário pro backend. Se aparecer erro de compilação do `sqlite3`, confirme que o passo A2 instalou `build-essential` e `python3`.

> **Erro `GLIBC_2.38 not found` (ou `ERR_DLOPEN_FAILED`) ao iniciar?** O `npm` baixou um binário pré-compilado do `sqlite3` que exige um glibc mais novo que o do Debian 12 (glibc 2.36). É preciso **recompilar o módulo a partir do código-fonte** neste servidor.
>
> ⚠️ **Apague o módulo antes de reinstalar.** Só passar `--build-from-source` não basta: se `node_modules/sqlite3` já existe, o `npm` considera a dependência satisfeita e **reaproveita o binário pré-compilado** (o erro continua). O `rm -rf` é obrigatório.
> ```bash
> # Confirme que o toolchain do passo A2 está presente
> g++ --version && python3 --version && make --version
>
> cd /opt/atende
> rm -rf node_modules/sqlite3
> npm install sqlite3 --build-from-source --foreground-scripts
> ```
> Com `--foreground-scripts` você **deve ver o compilador rodando** (linhas tipo `CXX(target) ... node_sqlite3.o`, terminando em `gyp info ok`). Se em vez disso aparecer "Downloading prebuilt binary…", a compilação local não pegou — verifique o `build-essential`/`python3` do passo A2.
>
> Valide que carrega sem erro de glibc antes de seguir:
> ```bash
> node -e "require('sqlite3'); console.log('sqlite3 OK')"
> ```
> Depois rode `chown -R atende:atende /opt/atende` de novo (o reinstall pode ter criado arquivos como root).

### A6. Criar o usuário de serviço e ajustar permissões

Rodar como root em produção não é recomendado. Crie um usuário dedicado dono da pasta:

```bash
useradd --system --home /opt/atende --shell /usr/sbin/nologin atende
chown -R atende:atende /opt/atende
```

O serviço precisa escrever em: `backend/epainel.db` (banco), `backend/.jwt-secret` (segredo JWT autogerado) e `backups/` — todos sob `/opt/atende`, já cobertos pelo `chown` acima.

### A7. Teste manual (primeiro start)

Antes de automatizar, valide que sobe:

```bash
cd /opt/atende
runuser -u atende -- node backend/index.js
```

> `runuser` faz parte do sistema base. (Se preferir o `sudo`, ele foi instalado no passo A2: `sudo -u atende node backend/index.js`.)

Você deve ver, em sequência:

```
[TCP] Servidor TCP rodando na porta 6502 (porta do cliente legada)
[backup] Scheduled daily backup at 02:00 America/Sao_Paulo
Banco de dados inicializado com sucesso.
[DB] Índices verificados/criados.
Servidor rodando em: http://localhost:8059
```

No primeiro start o banco `backend/epainel.db` é **criado e populado automaticamente** (tabelas, operador `ADMIN` e serviços de exemplo). Em outro terminal do container, confirme que responde:

```bash
curl -s http://localhost:8059/ | head -c 200
```

Pare com `Ctrl+C`.

### A8. Rodar automaticamente (systemd)

Crie o serviço:

```bash
cat >/etc/systemd/system/atende.service <<'EOF'
[Unit]
Description=Mafra Atende - Sistema de senhas
After=network.target

[Service]
Type=simple
User=atende
WorkingDirectory=/opt/atende
ExecStart=/usr/bin/node backend/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=8059
# Opcional: defina um segredo fixo (senão é autogerado em backend/.jwt-secret):
# Environment=JWT_SECRET=cole-aqui-um-hex-de-64-caracteres

[Install]
WantedBy=multi-user.target
EOF
```

Ative e inicie:

```bash
systemctl daemon-reload
systemctl enable atende
systemctl start atende
systemctl status atende --no-pager
```

Acompanhe os logs ao vivo:

```bash
journalctl -u atende -f
```

> **Sobre o `JWT_SECRET`:** se você não definir, o sistema gera um segredo aleatório e salva em `/opt/atende/backend/.jwt-secret` no primeiro start — funciona bem. Defina a variável só se quiser controlar/rotacionar o segredo manualmente. Gerar um: `openssl rand -hex 32`.

### A9. Firewall

O acesso web passa pelo nginx na porta **80** (configurado em A10). A `8059` é interna — o nginx fala com ela em `127.0.0.1`, então ela **não** deve ficar aberta na LAN:

```bash
ufw allow 80/tcp
# ufw allow 6502/tcp   # só se ainda usar o cliente legado e-PainelServidor (TCP)
ufw --force enable
ufw status
```

> Se preferir controlar o firewall no nível do Proxmox (aba *Firewall* do container), pode pular o `ufw` e liberar a 80 por lá.
>
> **Os clientes (totem, painel da TV, dashboard) acessam por `http://10.10.10.14` (sem porta).** O WebSocket do socket.io passa pelo mesmo proxy — ver o mapa de upgrade em A10. A `8059` **não** deve ficar aberta na LAN: com `trust proxy` ligado, quem falar direto com ela pode forjar `X-Forwarded-For`.

### A10. Nginx (proxy reverso, HTTP)

Sem DNS e sem TLS: os clientes falam direto com o IP do container, e o nginx
atende na porta 80 repassando para o backend em `127.0.0.1:8059`.

```
Cliente  --80/HTTP-->  nginx  --8059/HTTP-->  Node (backend)
```

> **Pré-requisito:** o backend já de pé (`systemctl status mafra-atende` → `active (running)`).
> O nginx só repassa; com o backend fora, ele responde **502**.
>
> O `backend/index.js` tem `app.set('trust proxy', 1)`. Sem isso, atrás do nginx o
> rate-limit do login enxerga todo mundo como `127.0.0.1` e um usuário errando a
> senha trava o login de todos. Em compensação, a `8059` **não pode** ficar
> exposta na LAN — quem falasse direto com ela poderia forjar `X-Forwarded-For`
> e furar o mesmo rate-limit.

Os comandos completos, com o mapa de upgrade do WebSocket e a verificação do
Socket.IO, estão em **`server/NGINX.md`**. Resumo:

```bash
# mapa do upgrade (contexto http)
cat > /etc/nginx/conf.d/websocket-upgrade.conf <<'EOF'
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
EOF

# o site (arquivo pronto em server/nginx-mafra-atende.conf)
cp server/nginx-mafra-atende.conf /etc/nginx/sites-available/mafra-atende
ln -sf /etc/nginx/sites-available/mafra-atende /etc/nginx/sites-enabled/mafra-atende
rm -f /etc/nginx/sites-enabled/default     # é ele que responde "Welcome to nginx"

nginx -t && systemctl reload nginx

# a 8059 só por loopback
iptables -A INPUT -p tcp --dport 8059 ! -i lo -j DROP
```

**HTTPS e certificados ficaram de fora de propósito.** A rede é interna e o
acesso é por IP; um certificado para endereço IP exigiria SAN de IP emitido por
uma CA própria, mais a distribuição dessa CA por GPO — complexidade que não paga
nesse cenário. A única coisa que passa por GPO é o MSI do painel.

### A11. Verificação final (de uma máquina cliente)

De qualquer PC da rede, abra no navegador:

- `http://10.10.10.14/dashboard.html` — painel do atendente.
- `http://10.10.10.14/totem.html` — tela do totem.
- `http://10.10.10.14/painel.html` — painel da TV.

Se as três abrirem e o tempo real funcionar (uma senha nova aparece sem recarregar — isso valida o WebSocket pelo proxy), o servidor está pronto.

### A12. Backups

O backup do banco roda **sozinho**, todo dia às **02:00** (America/Sao_Paulo), copiando `backend/epainel.db` para `/opt/atende/backups/` e mantendo os **7** mais recentes. Para rodar um backup manual agora:

```bash
cd /opt/atende
runuser -u atende -- node -e "require('./scripts/backup').runBackup()"
ls -la /opt/atende/backups/
```

### A13. Atualizar o sistema depois (deploy de nova versão)

Quando houver uma versão nova do código:

```bash
systemctl stop atende
# substitua os arquivos em /opt/atende (NÃO sobrescreva backend/epainel.db nem backend/.jwt-secret)
cd /opt/atende
runuser -u atende -- npm install --omit=dev   # só se as dependências mudaram
chown -R atende:atende /opt/atende
systemctl start atende
journalctl -u atende -f
```

> **Nunca** sobrescreva `backend/epainel.db` (é o seu banco de produção) nem `backend/.jwt-secret` (invalidaria todas as sessões).

---

## Parte B — Clientes: gerar os instaladores MSI

Os clientes são apps Electron que abrem o sistema servido pelo container. São **dois** instaladores, gerados a partir do mesmo projeto:

- **Mafra Atende Painel** → máquinas dos atendentes.
- **Mafra Atende Totem** → a máquina-totem (2 monitores: touch + TV via HDMI).

### B1. Pré-requisitos (na máquina Windows que vai compilar)

- Windows 10/11.
- Node.js 20 LTS instalado.
- O projeto numa pasta local (ex.: `C:\Users\Igor.PREFMAFRA\Desktop\painel\NEW`).

Instale **todas** as dependências (incluindo as de build):

```powershell
cd C:\Users\Igor.PREFMAFRA\Desktop\painel\NEW
npm install
```

### B2. Como o cliente descobre o servidor

O endereço vem, **nesta ordem de prioridade**:

1. `config.json` ao lado do `.exe` instalado.
2. `config.json` embutido no instalador (em `resources/`).
3. `config.json` no perfil do usuário (`%AppData%`), gravado pela tela de configuração.
4. **Padrão embutido no código:** `http://10.10.10.14` (`electron/config.js`).

➡️ **O Painel não precisa de `config.json` nenhum.** O padrão (item 4) já aponta
para o container, então a GPO só distribui o MSI — nada mais. O atendente instala,
abre, e o app entra sozinho pelo SSO com o usuário do Windows.

O **Totem** ainda precisa de um `config.json`, não pelo endereço, mas pelo nome
da impressora e pelos índices dos monitores (B3). É uma máquina só, então dá para
colocar o arquivo na mão ou embutir no MSI.

Se um dia o container mudar de IP, edite `DEFAULT_SERVER_URL` em
`electron/config.js` e recompile — ou deixe o atendente corrigir na tela de
configuração, que grava em `%AppData%` (item 3). Essa tela só aparece depois de
5 tentativas de conexão falharem, com 3s entre elas: no boot da máquina, o app
espera a rede subir em vez de pedir configuração.

#### Embutir um `config.json` no MSI (opcional, usado no Totem)

Ajuste `build/config-examples/totem.config.json` e referencie via `extraResources`
em `build/totem.json` (no mesmo nível de `files`):

```json
  "extraResources": [
    { "from": "build/config-examples/totem.config.json", "to": "config.json" }
  ],
```

Assim o arquivo vai em `resources/` e é lido automaticamente (item 2).


### B3. Configurar o Totem (impressora e monitores)

O Totem **precisa** saber o nome exato da impressora térmica no Windows. Descubra com PowerShell **na máquina-totem**:

```powershell
Get-Printer | Select-Object Name
```

Use o nome exato (ex.: `Elgin i9`, ou como aparecer) no campo `printerName` do `config.json` do totem.

Sobre os monitores:
- `totemDisplay` e `tvDisplay` são **índices** dos monitores (0 = primário, 1 = segundo…).
- Padrão sensato: `totemDisplay: 0` (touch), `tvDisplay: 1` (TV via HDMI).
- Se a TV abrir no monitor errado, **inverta** os valores.
- Se houver só 1 monitor, o app roda em modo **totem-only** (não trava; só não abre a TV).

### B4. Compilar os instaladores

```powershell
cd C:\Users\Igor.PREFMAFRA\Desktop\painel\NEW
npm run build-painel
npm run build-totem
```

Saída:
- `dist\painel\Mafra Atende Painel <versão>.msi`
- `dist\totem\Mafra Atende Totem <versão>.msi`

> Dica: o ícone usa `frontend/logo.png`. Se o electron-builder reclamar de ícone, converta o logo para `.ico` e ajuste o campo `win.icon` nos arquivos de build.

### B5. Instalar nos clientes

**Atendentes (Painel):**
1. Instale `Mafra Atende Painel ….msi`.
2. Se usa DNS, abre direto. Se precisar sobrescrever o endereço numa máquina específica, coloque um `config.json` ao lado do `.exe` instalado (ver B2, item 1) ou distribua por GPO (reaproveite `distribuir-gpo.bat`).
3. O app captura automaticamente o usuário do Windows e faz **SSO** no painel — o operador entra sem digitar senha.

> **Sobre o SSO automático:**
> - Funciona para qualquer máquina da **rede interna** (LAN privada). O backend libera o SSO só de IPs privados/localhost; de fora da LAN é bloqueado.
> - O operador é **criado automaticamente** no primeiro acesso, herdando os serviços conforme as OUs do AD (ver mapeamento OU→serviço no painel de admin).
> - A conta **`ADMIN` nunca entra por SSO** — ela sempre exige login manual com senha (`ADMIN`/`ADMIN` por padrão; **troque em produção**). Isso é proposital: a rota de SSO confia no nome de usuário do Windows, então o acesso administrativo fica protegido por senha.

**Máquina-totem (Totem):**
1. Instale o driver da impressora térmica e confirme o nome com `Get-Printer`.
2. Faça uma **impressão de teste** pelo Windows pra garantir que a térmica funciona.
3. Instale `Mafra Atende Totem ….msi`.
4. Garanta o `config.json` com `printerName` e os índices de monitor corretos (embutido — caminho C — ou ao lado do `.exe`).
5. Conecte os 2 monitores (touch + TV por HDMI). O app abre em tela cheia (kiosk): touch com a retirada de senha, TV com o painel de chamada.
6. O app já se registra para **iniciar junto com o Windows**.

### B6. Operação do Totem (atalhos)

- **Imprimir senha:** o cidadão toca no serviço → imprime direto na térmica, **sem diálogo**.
- **Sair do modo kiosk (administrador):** `Ctrl + Shift + Q`.
- Se o servidor estiver inacessível, aparece a tela de configuração de servidor (fallback) — informe o endereço e salve.

---

## Resumo rápido (checklist)

**Servidor**
- [ ] Container Debian criado com IP fixo.
- [ ] Fuso `America/Sao_Paulo`, Node 20, pasta em `/opt/atende`.
- [ ] `npm install --omit=dev` (sem o `node_modules` do Windows).
- [ ] Usuário `atende` dono da pasta.
- [ ] Serviço `atende.service` ativo (`systemctl enable --now atende`).
- [ ] Nginx com o site `mafra-atende` ativo e o `default` removido (`nginx -t` OK).
- [ ] Mapa `$connection_upgrade` em `/etc/nginx/conf.d/websocket-upgrade.conf`.
- [ ] Firewall liberando 80 (8059 só loopback).
- [ ] As três telas abrem por `http://10.10.10.14` e o tempo real funciona (WebSocket OK pelo proxy).

**Clientes**
- [ ] `npm install` na máquina de build (Windows).
- [ ] Painel: nada a configurar — o padrão `http://10.10.10.14` já está no código.
- [ ] Totem: `printerName` exato + índices de monitor.
- [ ] `npm run build-painel` e `npm run build-totem`.
- [ ] MSIs instalados; teste de impressão no totem OK.
