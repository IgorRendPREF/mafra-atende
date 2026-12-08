// electron/config.js
// Lógica pura de configuração compartilhada pelos apps Electron (painel e totem).
// Sem dependência de 'electron' ou 'fs' — facilita teste e reuso.

// IP fixo do container LXC, sem DNS e sem TLS: a rede é interna e um cert para
// endereço IP exigiria SAN de IP emitido pela CA do AD. O nginx do container faz
// o proxy da porta 80 para o backend em 127.0.0.1:8059, por isso sem porta aqui.
const DEFAULT_SERVER_URL = 'http://10.10.10.14';

// Retorna o primeiro caminho que existe, na ordem dada. `exists(path) -> bool`.
function pickConfigPath(paths, exists) {
  for (const p of paths) {
    if (exists(p)) return p;
  }
  return null;
}

// Faz o parse do JSON do config.json e mescla com os defaults.
// Qualquer erro de parse, entrada vazia ou JSON válido mas não-objeto
// (string, número, array, null) retorna os defaults intactos.
function parseConfig(jsonText, defaults) {
  if (!jsonText) return { ...defaults };
  try {
    const data = JSON.parse(jsonText);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ...defaults };
    return { ...defaults, ...data };
  } catch (e) {
    return { ...defaults };
  }
}

// No boot da maquina o Electron abre antes da rede/servidor estarem prontos.
// Sem isto, a primeira falha ja joga o atendente na tela de configuracao — que
// so faz sentido quando o endereco esta de fato errado, nao quando ainda esta
// subindo. `timer` e injetavel para teste.
function instalarRetry(win, montarUrl, aoDesistir, opcoes = {}) {
  const { tentativas = 5, intervaloMs = 3000, timer = setTimeout } = opcoes;
  let falhas = 0;

  win.webContents.on('did-fail-load', (event, code, desc, url) => {
    if (String(url).includes('config-servidor.html')) return;
    falhas += 1;
    if (falhas <= tentativas) {
      console.log(`[Web] Falha ao carregar ${url} (${desc}). Tentativa ${falhas}/${tentativas} em ${intervaloMs / 1000}s.`);
      timer(() => win.loadURL(montarUrl()), intervaloMs);
      return;
    }
    console.log(`[Web] ${tentativas} tentativas falharam. Abrindo a tela de configuracao.`);
    aoDesistir();
  });

  // Conectou: uma queda futura ganha o ciclo de tentativas de novo.
  win.webContents.on('did-finish-load', () => { falhas = 0; });
}

module.exports = { DEFAULT_SERVER_URL, pickConfigPath, parseConfig, instalarRetry };
