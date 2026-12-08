## Database

The SQLite database lives at `backend/epainel.db`. It is **not** tracked in git — it is
created and seeded automatically on first run by `backend/db.js` (`initDb()` seeds the
default ADMIN/OPERADOR1 accounts, sample services, and config).
**Change the default ADMIN and OPERADOR1 passwords right after the first run.** Set `MAFRA_DB_PATH` to
override the location (used by the test suite to run against a throwaway database).

## Deploy (LAN — Proxmox LXC)

O backend roda num container LXC no Proxmox. Os clientes (painel dos atendentes e
a máquina-totem) são apps Electron que encontram o servidor por **hostname DNS**.

### Servidor (container LXC)
- IP fixo na LAN.
- Backend já escuta em `0.0.0.0:8059` — liberar **8059/tcp** no firewall do container
  (e **6502/tcp** apenas se o cliente legado e-PainelServidor ainda for usado).
- Iniciar: `node backend/index.js` (ou via gerenciador de processo).

### Endereço
- Sem DNS e sem HTTPS: os clientes falam direto com o IP do container
  (`http://<IP_DO_SERVIDOR>`), pelo nginx na porta 80.
- Esse endereço é o padrão embutido em `electron/config.js`. Mudou o IP do
  container? Edite `DEFAULT_SERVER_URL` e recompile os MSIs.

### Clientes (GPO)
- A GPO distribui **só o MSI** — não há `config.json` nem certificado a instalar:
  - Atendentes → `Mafra Atende Painel` (`npm run build-painel`).
  - Máquina-totem (2 monitores) → `Mafra Atende Totem` (`npm run build-totem`).
- O Painel não precisa de configuração: instala, abre e entra sozinho pelo SSO
  com o usuário do Windows.
- O Totem precisa de um `config.json` (exemplo em `build/config-examples/`) por
  causa do `printerName` (nome exato da Elgin i9 no Windows) e dos índices de
  monitor `totemDisplay`/`tvDisplay` — é uma máquina só.
- Fallback manual: a tela `config-servidor.html` aparece depois de 5 tentativas
  de conexão falharem (3s entre elas), não na primeira.

### Totem (dual-monitor)
- Monitor touch → `totem.html` (retira senha, impressão silenciosa na térmica).
- Monitor HDMI → `painel.html` (Painel TV de chamada).
- Sair do kiosk (admin): `Ctrl+Shift+Q`.
