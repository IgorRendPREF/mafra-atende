# Abas no config.html + Exportação PDF e QOL no relatórios — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Organizar o `config.html` em 3 abas e substituir o "Imprimir" do `relatorios.html` por uma exportação em PDF institucional, mais melhorias de QOL.

**Architecture:** Mudanças 100% no frontend (HTML/JS vanilla servido estaticamente). O PDF é gerado no cliente com jsPDF + jspdf-autotable + imagens dos gráficos via `Chart.toBase64Image()`. Sem alteração de backend.

**Tech Stack:** HTML/CSS/JS vanilla, Chart.js (já vendado em `/vendor/chartjs`), jsPDF + jspdf-autotable (a serem vendados em `frontend/vendor/jspdf/`).

## Global Constraints

- **Offline/LAN, sem CDN:** toda lib de terceiros é servida localmente. Arquivos físicos em `frontend/vendor/` (mesmo padrão de `frontend/vendor/fa/`). O `express.static('../frontend')` em `backend/index.js:83` serve `frontend/vendor/*` automaticamente — **não** adicionar rota no backend.
- **Sem mudança de backend:** nenhuma rota nova nem edição em `backend/`.
- **Trabalhar no branch `master`** (fluxo do projeto). Commitar a cada task.
- **Senha do AD nunca volta do servidor:** `GET /api/config` remove `ad_service_password`. Ao salvar, só enviar a senha se o campo não estiver vazio.
- **`POST /api/config` faz merge por chave:** salvar parcial (só TV ou só AD) é seguro.
- **Sem framework de teste de UI no projeto:** a verificação destas tasks é **manual**, com passos concretos (abrir a página, executar ação, conferir resultado). Os testes automatizados existentes (`npm test`) cobrem só o backend e não devem quebrar.

---

## Feature 1 — Abas no `config.html`

Estrutura atual (referência): `frontend/config.html`
- Header `<h2>Configurações do Sistema</h2>` — linhas 182-185.
- `.config-container` (linhas 187-322): coluna esquerda = `#config-form` com **TV** (h4 linha 196 + inputs `letreiro-txt`, `tv-url`) e **AD** (h4 linha 209 + `ad-enabled`, `#ad-fields-container`, botão testar, botão "Salvar Todas as Configurações"); coluna direita = painel "Correlação de OU" (`#ou-mapping-form` + tabela `#ou-mappings-table-body`).
- `.atd-section` (linhas 325+): grid de serviços `#atd-grid` + botão "Novo Serviço".
- JS relevante: `loadConfig()` (476-510), submit de `#config-form` (512-554), `testConnection()` (556-591), `toggleADFields()` (450-458).

Abas finais: **📺 TV** | **🌐 Active Directory** | **🎫 Serviços e atendimentos** (OU mapping + grid de serviços).

### Task 1: Marcação das abas e reorganização das seções

**Files:**
- Modify: `frontend/config.html` (head `<style>`; corpo entre a `<header>` e o fim de `.atd-section`)

**Interfaces:**
- Produces: três contêineres `#tab-tv`, `#tab-ad`, `#tab-servicos` (cada um com classe `tab-panel`); barra `.config-tabs` com botões `data-tab="tv|ad|servicos"`; formulários `#tv-form` e `#ad-form`.

- [ ] **Step 1: Adicionar CSS das abas**

No `<style>` do `<head>` de `frontend/config.html`, adicionar:

```css
.config-tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--b1); margin: 0 0 24px; flex-wrap: wrap; }
.config-tab { display: inline-flex; align-items: center; gap: 8px; padding: 11px 18px; background: transparent; border: 1px solid transparent; border-bottom: none; border-radius: 10px 10px 0 0; color: var(--t2); font-size: 0.92rem; cursor: pointer; }
.config-tab:hover { color: var(--t1); background: var(--s2); }
.config-tab.active { color: var(--t1); background: var(--s1); border-color: var(--b1); box-shadow: 0 -2px 0 var(--accent-strong) inset; }
.tab-panel { display: none; }
.tab-panel.active { display: block; }
```

- [ ] **Step 2: Inserir a barra de abas logo após a `<header>`**

Depois da `</header>` (linha ~185), antes de `<div class="config-container">`, inserir:

```html
<nav class="config-tabs" role="tablist" aria-label="Seções de configuração">
  <button type="button" class="config-tab active" data-tab="tv" role="tab"><i class="fa-solid fa-tv"></i> TV</button>
  <button type="button" class="config-tab" data-tab="ad" role="tab"><i class="fa-solid fa-network-wired"></i> Active Directory</button>
  <button type="button" class="config-tab" data-tab="servicos" role="tab"><i class="fa-solid fa-ticket"></i> Serviços e atendimentos</button>
</nav>
```

- [ ] **Step 3: Quebrar o `#config-form` em dois formulários por aba**

Substituir todo o bloco `.config-container` … `</div>` que vai da linha ~187 até ~322 (as duas colunas: form TV+AD e o painel de OU) por esta estrutura com 2 painéis (`tv` e `ad`). **Mover** os campos existentes para dentro dos novos formulários (mesmos `id`s):

```html
<!-- ===== Aba TV ===== -->
<div class="tab-panel active" id="tab-tv">
  <div class="glass-panel">
    <h3 style="font-size: 1.5rem; margin-bottom: 25px; border-bottom: 1px solid var(--b1); padding-bottom: 15px;">Configurações da TV</h3>
    <form id="tv-form" class="config-list">
      <div class="input-group">
        <label class="input-label" for="letreiro-txt">Mensagem do Letreiro (Marquee)</label>
        <textarea class="input-control" id="letreiro-txt" rows="2" required placeholder="Digite a mensagem que rola no rodapé da TV..."></textarea>
      </div>
      <div class="input-group" style="margin-bottom: 25px;">
        <label class="input-label" for="tv-url">Link de Vídeo da TV (YouTube ou URL Direta)</label>
        <input class="input-control" type="url" id="tv-url" placeholder="https://www.youtube.com/watch?v=...">
        <span style="font-size: 0.72rem; color: var(--t3); display: block; margin-top: 5px;">Cole o link de um vídeo do YouTube para passar no painel de senhas.</span>
      </div>
      <button type="submit" class="btn" style="width: 100%; justify-content: center; margin-top: 10px; height: 50px; font-weight: 700;">
        <i class="fa-solid fa-floppy-disk"></i> Salvar TV
      </button>
    </form>
  </div>
</div>

<!-- ===== Aba Active Directory ===== -->
<div class="tab-panel" id="tab-ad">
  <div class="glass-panel">
    <h3 style="font-size: 1.5rem; margin-bottom: 25px; border-bottom: 1px solid var(--b1); padding-bottom: 15px;">Integração Active Directory</h3>
    <form id="ad-form" class="config-list">
      <div class="input-group">
        <label class="input-label" for="ad-enabled">Ativar Autenticação AD / LDAP</label>
        <select class="input-control" id="ad-enabled" onchange="toggleADFields()">
          <option value="0">Não (Autenticação Local)</option>
          <option value="1">Sim (Autenticação AD)</option>
        </select>
      </div>
      <div id="ad-fields-container">
        <div class="input-group">
          <label class="input-label" for="ad-url">Servidor LDAP (Ex: ldap://192.168.1.10:389)</label>
          <input class="input-control" type="text" id="ad-url" placeholder="ldap://192.168.1.10">
        </div>
        <div class="input-group">
          <label class="input-label" for="ad-domain">Domínio AD (Ex: mafra.sc.gov.br)</label>
          <input class="input-control" type="text" id="ad-domain" placeholder="mafra.sc.gov.br">
        </div>
        <div class="input-group">
          <label class="input-label" for="ad-base-dn">DN Base (Ex: dc=mafra,dc=sc,dc=gov,dc=br)</label>
          <input class="input-control" type="text" id="ad-base-dn" placeholder="dc=mafra,dc=sc,dc=gov,dc=br">
        </div>
        <div class="input-group">
          <label class="input-label" for="ad-service-user">Usuário de Serviço (Consulta AD/SSO)</label>
          <input class="input-control" type="text" id="ad-service-user" placeholder="Ex: srv_mafra_atende ou sso@mafra.sc.gov.br">
        </div>
        <div class="input-group" style="margin-bottom: 15px;">
          <label class="input-label" for="ad-service-password">Senha de Serviço (em branco mantém a atual)</label>
          <input class="input-control" type="password" id="ad-service-password" placeholder="••••••••">
        </div>
        <button type="button" onclick="testConnection()" class="btn test-connection-btn" style="width: 100%; justify-content: center; height: 45px;">
          <i class="fa-solid fa-plug-circle-bolt"></i> Testar Conexão com AD
        </button>
        <div id="test-feedback-box" class="test-feedback"></div>
      </div>
      <button type="submit" class="btn" style="width: 100%; justify-content: center; margin-top: 30px; height: 50px; font-weight: 700;">
        <i class="fa-solid fa-floppy-disk"></i> Salvar Active Directory
      </button>
    </form>
  </div>
</div>
```

- [ ] **Step 4: Mover o painel de OU e a seção de serviços para a aba `servicos`**

Envolver o painel "Correlação de OU do AD" (o segundo `glass-panel`, linhas ~259-320) **e** a `.atd-section` (linhas ~325 até seu `</section>`) num único painel de aba. Inserir a abertura antes do painel de OU e o fechamento depois do `</section>` da `.atd-section`:

```html
<div class="tab-panel" id="tab-servicos">
  <!-- (aqui dentro: o glass-panel "Correlação de OU do AD" existente, depois a <section class="atd-section"> existente) -->
</div>
```

Remover o wrapper `.config-container` antigo (ele não é mais necessário; os painéis de aba viram os contêineres de nível superior). Manter o modal `#atd-modal` e o `#toast` onde estão (fora das abas).

- [ ] **Step 5: Verificação manual (layout)**

Subir o backend (`runuser -u user_atende -- node backend/index.js` no servidor, ou `node backend/index.js` local) e abrir `config.html` logado como ADMIN.
Esperado: aparece a barra com 3 abas; "TV" ativa por padrão mostra letreiro + vídeo + botão "Salvar TV"; as outras abas escondidas (ainda sem troca por clique — vem na Task 2). Nenhum erro no console.

- [ ] **Step 6: Commit**

```bash
git add frontend/config.html
git commit -m "feat(config): estrutura de 3 abas (TV / AD / Servicos)"
```

### Task 2: Navegação por abas (hash) e salvar por aba

**Files:**
- Modify: `frontend/config.html` (bloco `<script>`: `loadConfig`, submit handlers, init)

**Interfaces:**
- Consumes: `#tab-tv/#tab-ad/#tab-servicos`, `.config-tab[data-tab]`, `#tv-form`, `#ad-form` (Task 1).
- Produces: `initConfigTabs()`, `saveTV(e)`, `saveAD(e)`.

- [ ] **Step 1: Implementar a navegação por abas com hash**

Adicionar no `<script>` (perto do topo das funções) e chamar em `DOMContentLoaded`:

```javascript
function initConfigTabs() {
  const tabs = document.querySelectorAll('.config-tab');
  const panels = document.querySelectorAll('.tab-panel');
  function activate(name) {
    const valid = ['tv', 'ad', 'servicos'].includes(name) ? name : 'tv';
    tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === valid));
    panels.forEach(p => p.classList.toggle('active', p.id === 'tab-' + valid));
    if (location.hash !== '#' + valid) history.replaceState(null, '', '#' + valid);
  }
  tabs.forEach(t => t.addEventListener('click', () => activate(t.dataset.tab)));
  window.addEventListener('hashchange', () => activate(location.hash.replace('#', '')));
  activate(location.hash.replace('#', '') || 'tv');
}
```

Na função do `DOMContentLoaded` (linha ~433), após `buildIconPicker();`, adicionar:

```javascript
      initConfigTabs();
```

- [ ] **Step 2: Substituir o submit único por `saveTV` e `saveAD`**

Remover o handler `document.getElementById('config-form').addEventListener('submit', ...)` (linhas ~512-554). No lugar, adicionar as duas funções e registrá-las:

```javascript
async function postConfig(payload, okMsg) {
  try {
    const response = await Auth.apiFetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await response.json();
    if (data.success) { showToast(okMsg, 'success'); return true; }
    showToast('Erro ao salvar configurações.', 'error');
  } catch (err) {
    showToast('Erro na conexão.', 'error');
  }
  return false;
}

async function saveTV(e) {
  e.preventDefault();
  await postConfig({
    letreiro: document.getElementById('letreiro-txt').value,
    vlc_url: document.getElementById('tv-url').value
  }, 'Configurações da TV salvas!');
}

async function saveAD(e) {
  e.preventDefault();
  const payload = {
    ad_enabled: document.getElementById('ad-enabled').value,
    ad_ldap_url: document.getElementById('ad-url').value,
    ad_domain: document.getElementById('ad-domain').value,
    ad_base_dn: document.getElementById('ad-base-dn').value,
    ad_service_user: document.getElementById('ad-service-user').value
  };
  const pw = document.getElementById('ad-service-password').value;
  if (pw.trim()) payload.ad_service_password = pw; // só envia se digitou (não apaga a atual)
  const ok = await postConfig(payload, 'Active Directory salvo!');
  if (ok) loadAdOus(); // recarrega OUs se a config do AD mudou
}

document.getElementById('tv-form').addEventListener('submit', saveTV);
document.getElementById('ad-form').addEventListener('submit', saveAD);
```

- [ ] **Step 3: Verificação manual — abas + persistência do hash**

Abrir `config.html`. Clicar em cada aba → o conteúdo troca e a URL vira `config.html#ad`, `#servicos`, `#tv`. Recarregar com `#ad` na URL → abre direto na aba AD. Abrir `config.html` sem hash → aba TV.

- [ ] **Step 4: Verificação manual — salvar por aba e senha**

1. Na aba TV, mudar o letreiro e clicar "Salvar TV" → toast de sucesso. Recarregar → valor persistiu.
2. Na aba AD, com o AD já configurado, deixar o campo de senha **vazio**, mudar o domínio e "Salvar Active Directory". Depois "Testar Conexão" → ainda autentica (senha preservada).
3. Conferir que salvar a TV não alterou nenhum campo do AD (recarregar e verificar os campos do AD intactos).

- [ ] **Step 5: Commit**

```bash
git add frontend/config.html
git commit -m "feat(config): navegacao por abas via hash + salvar por aba (TV/AD)"
```

---

## Feature 2 — Exportação PDF + QOL no `relatorios.html`

Estado atual (referência): `frontend/relatorios.html`
- KPIs **já existem** na tela (linhas 236-257): `#kpi-emitidas`, `#kpi-concluidas`, `#kpi-espera`, `#kpi-atendimento`. (O item "KPIs no topo" do spec já está atendido na tela; o PDF apenas os reaproveita.)
- 5 gráficos (variáveis JS globais): `chartFila`, `chartEspera`, `chartOperador`, `chartHora`, `chartDow` (linhas 452-456).
- Dados: `_lastDetailedData` (linha 421) e `_lastSatisfacao` (linha 890, com `.resumo.{total,media,pct_satisfeito}`, `.distribuicao`, `.por_operador`, `.por_servico`, `.comentarios`).
- Filtros: `#filter-data-inicial`, `#filter-data-final`, `#filter-servico`. Helpers: `getTodayString()`, `getQueryString()`, `formatSeconds()`. Submit do `#filter-form` chama `loadKPIs/loadCharts/loadDetailedReport/loadSatisfacao/loadHorarios` (598-605).
- Botão a substituir: `<button onclick="window.print()" id="btn-print">…Imprimir</button>` (linha 325).
- Chart.js: `<script src="/vendor/chartjs/chart.umd.js">` (linha 418).

### Task 3: Vendorizar jsPDF + jspdf-autotable

**Files:**
- Create: `frontend/vendor/jspdf/jspdf.umd.min.js`
- Create: `frontend/vendor/jspdf/jspdf.plugin.autotable.min.js`

**Interfaces:**
- Produces: `window.jspdf.jsPDF` (UMD) e o plugin `autoTable` registrado em instâncias de `jsPDF`.

- [ ] **Step 1: Baixar as libs (na máquina de dev, com internet) e copiar os UMD pro vendor**

```bash
cd /c/Users/Igor.PREFMAFRA/Desktop/painel/NEW
npm install --no-save jspdf@2.5.2 jspdf-autotable@3.8.4
mkdir -p frontend/vendor/jspdf
cp node_modules/jspdf/dist/jspdf.umd.min.js frontend/vendor/jspdf/jspdf.umd.min.js
cp node_modules/jspdf-autotable/dist/jspdf.plugin.autotable.min.js frontend/vendor/jspdf/jspdf.plugin.autotable.min.js
```

- [ ] **Step 2: Verificar que os arquivos existem e não estão vazios**

```bash
ls -la frontend/vendor/jspdf/
```
Esperado: os dois `.js` presentes, cada um com centenas de KB (não-zero).

- [ ] **Step 3: Commit**

```bash
git add frontend/vendor/jspdf/jspdf.umd.min.js frontend/vendor/jspdf/jspdf.plugin.autotable.min.js
git commit -m "build(reports): vendor jsPDF 2.5.2 + autotable 3.8.4 (offline)"
```

### Task 4: Módulo de geração do PDF + botão "Exportar PDF"

**Files:**
- Create: `frontend/report-pdf.js`
- Modify: `frontend/relatorios.html` (incluir scripts, trocar botão, adicionar `exportarPDF()`)

**Interfaces:**
- Consumes: `window.jspdf.jsPDF` (Task 3); na página, `chartFila/chartEspera/chartOperador/chartHora/chartDow`, `_lastDetailedData`, `_lastSatisfacao`, KPIs no DOM, filtros.
- Produces: `window.ReportPDF.gerar(payload)` onde
  `payload = { logoDataUrl: string|null, periodo: string, filtros: string, geradoEm: string, kpis: [{label,valor}], graficos: [{titulo, dataUrl}], tabela: {colunas:[string], linhas:[[string]]}, satisfacao: {resumo:{total,media,pct}, comentarios:[{nota,texto,operador,data}]}|null }`.

- [ ] **Step 1: Criar `frontend/report-pdf.js` (módulo puro de layout)**

```javascript
// frontend/report-pdf.js
// Geração do PDF institucional do relatório. Recebe um payload já montado
// (dados + imagens dos gráficos) e desenha o documento. Sem acoplamento ao DOM.
(function () {
  const NAVY = [11, 58, 130];     // #0b3a82
  const GOLD = [255, 210, 74];    // #ffd24a
  const INK = [31, 41, 55];       // #1f2937
  const MUTED = [120, 130, 145];
  const DARK_CARD = [15, 20, 32]; // fundo escuro p/ os gráficos (texto do chart é claro)

  function gerar(payload) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const M = 40;                 // margem
    let y = 0;

    // ---- Cabeçalho institucional ----
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, pageW, 84, 'F');
    doc.setFillColor(...GOLD);
    doc.rect(0, 84, pageW, 4, 'F');
    if (payload.logoDataUrl) {
      try { doc.addImage(payload.logoDataUrl, 'PNG', M, 18, 50, 50); } catch (e) {}
    }
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text('PREFEITURA MUNICIPAL DE MAFRA', M + 62, 36);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text('Sistema Mafra Atende · Gestão de Atendimento', M + 62, 52);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text('RELATÓRIO DE ATENDIMENTO', pageW - M, 34, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text(payload.periodo, pageW - M, 50, { align: 'right' });
    doc.text(payload.filtros, pageW - M, 62, { align: 'right' });
    doc.text('Gerado em: ' + payload.geradoEm, pageW - M, 74, { align: 'right' });
    y = 110;

    // ---- KPIs ----
    y = sectionLabel(doc, 'Resumo do período', M, y);
    const kpis = payload.kpis || [];
    const gap = 10;
    const cardW = (pageW - 2 * M - gap * (kpis.length - 1)) / Math.max(kpis.length, 1);
    kpis.forEach((k, i) => {
      const x = M + i * (cardW + gap);
      doc.setFillColor(244, 247, 252); doc.setDrawColor(225, 232, 244);
      doc.roundedRect(x, y, cardW, 48, 4, 4, 'FD');
      doc.setFillColor(...NAVY); doc.rect(x, y, 3, 48, 'F');
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
      doc.text(String(k.valor), x + 12, y + 24);
      doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      doc.text(String(k.label).toUpperCase(), x + 12, y + 38);
    });
    y += 48 + 16;

    // ---- Gráficos (imagens sobre fundo escuro p/ legibilidade do texto claro do Chart.js) ----
    if (payload.graficos && payload.graficos.length) {
      y = sectionLabel(doc, 'Gráficos', M, y);
      const colW = (pageW - 2 * M - gap) / 2;
      const imgH = 120;
      let col = 0;
      payload.graficos.forEach(g => {
        if (y + imgH + 24 > pageH - 50) { doc.addPage(); y = 50; col = 0; }
        const x = M + col * (colW + gap);
        doc.setFillColor(...DARK_CARD); doc.roundedRect(x, y, colW, imgH + 22, 5, 5, 'F');
        doc.setTextColor(230, 237, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
        doc.text(g.titulo, x + 10, y + 15);
        try { doc.addImage(g.dataUrl, 'PNG', x + 8, y + 20, colW - 16, imgH); } catch (e) {}
        col++;
        if (col === 2) { col = 0; y += imgH + 22 + gap; }
      });
      if (col === 1) y += imgH + 22 + gap;
    }

    // ---- Tabela detalhada ----
    if (payload.tabela && payload.tabela.linhas.length) {
      if (y > pageH - 120) { doc.addPage(); y = 50; }
      y = sectionLabel(doc, 'Detalhamento dos chamados', M, y);
      doc.autoTable({
        startY: y,
        head: [payload.tabela.colunas],
        body: payload.tabela.linhas,
        margin: { left: M, right: M },
        styles: { fontSize: 7.5, cellPadding: 4, textColor: INK },
        headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [247, 249, 252] }
      });
      y = doc.lastAutoTable.finalY + 16;
    }

    // ---- Satisfação ----
    if (payload.satisfacao && payload.satisfacao.resumo) {
      if (y > pageH - 120) { doc.addPage(); y = 50; }
      y = sectionLabel(doc, 'Satisfação dos cidadãos', M, y);
      const r = payload.satisfacao.resumo;
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(22);
      doc.text(String(r.media).replace('.', ','), M, y + 18);
      doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      doc.text(`${r.total} respostas · ${r.pct}% satisfeitos`, M, y + 32);
      y += 44;
      const coments = payload.satisfacao.comentarios || [];
      if (coments.length) {
        doc.autoTable({
          startY: y,
          head: [['Nota', 'Comentário', 'Operador', 'Data']],
          body: coments.map(c => [c.nota, c.texto, c.operador, c.data]),
          margin: { left: M, right: M },
          styles: { fontSize: 7.5, cellPadding: 4, textColor: INK },
          headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
          columnStyles: { 1: { cellWidth: 240 } }
        });
        y = doc.lastAutoTable.finalY + 10;
      }
    }

    // ---- Rodapé com numeração em todas as páginas ----
    const total = doc.internal.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      doc.setDrawColor(225, 232, 244); doc.line(M, pageH - 34, pageW - M, pageH - 34);
      doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      doc.text('Mafra Atende · Relatório gerado automaticamente', M, pageH - 22);
      doc.text(`Página ${p} de ${total}`, pageW - M, pageH - 22, { align: 'right' });
    }

    doc.save(payload.fileName || 'relatorio.pdf');
  }

  function sectionLabel(doc, text, x, y) {
    doc.setTextColor(11, 58, 130); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text(String(text).toUpperCase(), x, y);
    doc.setDrawColor(229, 233, 240); doc.line(x, y + 5, doc.internal.pageSize.getWidth() - x, y + 5);
    return y + 18;
  }

  window.ReportPDF = { gerar };
})();
```

- [ ] **Step 2: Incluir os scripts no `relatorios.html`**

Logo após `<script src="/vendor/chartjs/chart.umd.js"></script>` (linha 418), adicionar:

```html
  <script src="/vendor/jspdf/jspdf.umd.min.js"></script>
  <script src="/vendor/jspdf/jspdf.plugin.autotable.min.js"></script>
  <script src="report-pdf.js"></script>
```

- [ ] **Step 3: Trocar o botão "Imprimir" por "Exportar PDF"**

Substituir a linha 325-327 (`<button onclick="window.print()" id="btn-print">…`) por:

```html
          <button onclick="exportarPDF()" class="btn btn-secondary" id="btn-export-pdf" style="padding: 6px 14px; font-size: 0.82rem;">
            <i class="fa-solid fa-file-pdf" aria-hidden="true"></i> Exportar PDF
          </button>
```

- [ ] **Step 4: Adicionar `exportarPDF()` + helpers no `<script>` da página**

Adicionar dentro do `<script>` de `relatorios.html` (ex.: logo após `exportCSV()`):

```javascript
// Carrega a logo.png como dataURL (uma vez) para embutir no PDF
let _logoDataUrl = null;
function carregarLogo() {
  return new Promise(resolve => {
    if (_logoDataUrl !== null) return resolve(_logoDataUrl);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      try { _logoDataUrl = c.toDataURL('image/png'); } catch (e) { _logoDataUrl = ''; }
      resolve(_logoDataUrl);
    };
    img.onerror = () => { _logoDataUrl = ''; resolve(''); };
    img.src = 'logo.png';
  });
}

function chartImg(chart, titulo) {
  if (!chart) return null;
  try { return { titulo, dataUrl: chart.toBase64Image('image/png', 1) }; } catch (e) { return null; }
}

async function exportarPDF() {
  if (!_lastDetailedData.length) { showToast('Carregue os dados antes de exportar.', 'error'); return; }
  showToast('Gerando PDF...', 'info');

  const di = document.getElementById('filter-data-inicial').value;
  const df = document.getElementById('filter-data-final').value;
  const servSel = document.getElementById('filter-servico');
  const servNome = servSel.value ? servSel.options[servSel.selectedIndex].text : 'Todos';
  const fmtBR = s => { if (!s) return ''; const [y,m,d] = s.split('-'); return `${d}/${m}/${y}`; };

  const logoDataUrl = await carregarLogo();

  const graficos = [
    chartImg(chartFila, 'Atendimentos por fila'),
    chartImg(chartEspera, 'Tempo médio de espera'),
    chartImg(chartOperador, 'Produtividade por operador'),
    chartImg(chartHora, 'Movimento por horário'),
    chartImg(chartDow, 'Movimento por dia da semana')
  ].filter(Boolean);

  const colunas = ['Senha','Serviço','Operador','Guichê','Emissão','Espera','Atend.','Status'];
  const linhas = _lastDetailedData.map(r => [
    r.identificador, r.servico_nome, r.operador_nome || '—', r.guiche || '—',
    `${(r.data_impressao||'').split('-').reverse().join('/')} ${(r.hora_impressao||'').substring(0,5)}`,
    formatSeconds(r.tempo_chamada), formatSeconds(r.tempo_atendimento),
    STATUS_MAP[r.codigo_operacao] || '—'
  ]);

  let satisfacao = null;
  if (_lastSatisfacao && _lastSatisfacao.resumo) {
    satisfacao = {
      resumo: { total: _lastSatisfacao.resumo.total, media: _lastSatisfacao.resumo.media, pct: _lastSatisfacao.resumo.pct_satisfeito },
      comentarios: (_lastSatisfacao.comentarios || []).slice(0, 30).map(c => ({
        nota: c.nota, texto: c.comentarios || '', operador: c.operador || '—', data: c.data_hora || ''
      }))
    };
  }

  ReportPDF.gerar({
    logoDataUrl,
    periodo: `Período: ${fmtBR(di)} a ${fmtBR(df)}`,
    filtros: `Serviço: ${servNome}`,
    geradoEm: new Date().toLocaleDateString('pt-BR') + ' ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    kpis: [
      { label: 'Emitidas', valor: document.getElementById('kpi-emitidas').textContent },
      { label: 'Concluídas', valor: document.getElementById('kpi-concluidas').textContent },
      { label: 'Espera média', valor: document.getElementById('kpi-espera').textContent },
      { label: 'Atend. médio', valor: document.getElementById('kpi-atendimento').textContent }
    ],
    graficos,
    tabela: { colunas, linhas },
    satisfacao,
    fileName: `relatorio_${getTodayString()}.pdf`
  });
}
```

- [ ] **Step 5: Remover o `@media print` agora obsoleto (opcional, limpeza)**

Em `frontend/relatorios.html`, remover o bloco `.print-header { … }` (linhas ~145-153) e o `@media print { … }` (linhas ~154-167), e o `<div class="print-header">…</div>` (linhas 172-175) e a atribuição de `print-date` (linhas 491-492). Não são mais usados.

- [ ] **Step 6: Verificação manual — exportar PDF**

Abrir `relatorios.html`, aplicar um período com dados e clicar "Exportar PDF".
Esperado: baixa `relatorio_AAAA-MM-DD.pdf` com cabeçalho azul + logo + título + período/serviço + data; faixa de KPIs; gráficos legíveis (texto claro sobre card escuro); tabela detalhada; bloco de satisfação; rodapé "Página X de Y". Sem erro no console.

- [ ] **Step 7: Verificação manual — filtros e vazio**

1. Aplicar filtro por um serviço específico e exportar → cabeçalho mostra o serviço e o conteúdo bate com a tela.
2. Escolher um período **sem dados** e clicar "Exportar PDF" → aparece o toast "Carregue os dados antes de exportar." (sem gerar PDF quebrado), igual ao comportamento do CSV.

- [ ] **Step 8: Commit**

```bash
git add frontend/report-pdf.js frontend/relatorios.html
git commit -m "feat(reports): exportar PDF institucional (jsPDF) no lugar do imprimir"
```

### Task 5: QOL — atalhos de período, lembrar filtros, estados de carregar/vazio

**Files:**
- Modify: `frontend/relatorios.html` (markup dos atalhos + JS)

**Interfaces:**
- Consumes: `#filter-data-inicial`, `#filter-data-final`, `#filter-servico`, `getTodayString()`, e as funções de carga (`loadKPIs` etc).
- Produces: `setPreset(tipo)`, `salvarFiltros()`, `restaurarFiltros()`.

- [ ] **Step 1: Adicionar os botões de atalho de período**

(O "Personalizado" do spec é o próprio par de seletores de data já existentes — não precisa de botão; os atalhos abaixo apenas pré-preenchem essas datas.)

Dentro do `#filter-form` (após o `</div>` do grupo "Data Final", linha ~219), inserir uma linha de atalhos acima do botão "Aplicar":

```html
        <div class="input-group" style="margin-bottom: 0; grid-column: 1 / -1;">
          <label class="input-label">Atalhos de período</label>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="btn btn-secondary" style="padding: 6px 12px; font-size: 0.8rem;" onclick="setPreset('hoje')">Hoje</button>
            <button type="button" class="btn btn-secondary" style="padding: 6px 12px; font-size: 0.8rem;" onclick="setPreset('7dias')">Últimos 7 dias</button>
            <button type="button" class="btn btn-secondary" style="padding: 6px 12px; font-size: 0.8rem;" onclick="setPreset('mes')">Este mês</button>
          </div>
        </div>
```

- [ ] **Step 2: Implementar `setPreset`, salvar/restaurar filtros**

Adicionar no `<script>`:

```javascript
function setPreset(tipo) {
  const di = document.getElementById('filter-data-inicial');
  const df = document.getElementById('filter-data-final');
  const fmt = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const hoje = new Date();
  if (tipo === 'hoje') { di.value = fmt(hoje); df.value = fmt(hoje); }
  else if (tipo === '7dias') { const i = new Date(); i.setDate(i.getDate() - 6); di.value = fmt(i); df.value = fmt(hoje); }
  else if (tipo === 'mes') { di.value = fmt(new Date(hoje.getFullYear(), hoje.getMonth(), 1)); df.value = fmt(hoje); }
  document.getElementById('filter-form').requestSubmit();
}

function salvarFiltros() {
  try {
    localStorage.setItem('relatorios_filtros', JSON.stringify({
      di: document.getElementById('filter-data-inicial').value,
      df: document.getElementById('filter-data-final').value,
      servico: document.getElementById('filter-servico').value
    }));
  } catch (e) {}
}

function restaurarFiltros() {
  try {
    const f = JSON.parse(localStorage.getItem('relatorios_filtros') || 'null');
    if (!f) return false;
    if (f.di) document.getElementById('filter-data-inicial').value = f.di;
    if (f.df) document.getElementById('filter-data-final').value = f.df;
    const sel = document.getElementById('filter-servico');
    if (f.servico && [...sel.options].some(o => o.value === f.servico)) sel.value = f.servico;
    return true;
  } catch (e) { return false; }
}
```

No submit do `#filter-form` (linha ~598), adicionar `salvarFiltros();` como primeira linha após `e.preventDefault();`.

No `DOMContentLoaded`, trocar o bloco que sempre seta "hoje" e chama as cargas (linhas 494-506) por: setar "hoje" como fallback, carregar os serviços, **restaurar** filtros salvos e então carregar:

```javascript
      const todayStr = getTodayString();
      document.getElementById('filter-data-inicial').value = todayStr;
      document.getElementById('filter-data-final').value = todayStr;

      loadFilterServices().then(() => {
        restaurarFiltros(); // sobrescreve com o último filtro usado, se houver
        loadKPIs(); loadCharts(); loadDetailedReport(); loadSatisfacao(); loadHorarios();
      });
```

- [ ] **Step 3: Estado de carregando/vazio nos gráficos e tabela**

Na função `loadCharts()` (linha ~635), logo no início do `try`, antes do fetch, dar feedback visual mínimo via toast já existente não é suficiente; em vez disso, garantir o **estado vazio**: após obter `dataServico`, se vazio, limpar o gráfico e seguir. Adicionar, logo após `const dataServico = await resServico.json();`:

```javascript
        if (!dataServico.length) {
          if (chartFila) { chartFila.destroy(); chartFila = null; }
          if (chartEspera) { chartEspera.destroy(); chartEspera = null; }
        }
```

A tabela já trata o estado vazio (linhas 840-849, "Nenhum atendimento registrado..."). Confirmar que continua funcionando. Para o "carregando", definir o texto do `#detailed-table-body` antes do fetch em `loadDetailedReport()`:

```javascript
        document.getElementById('detailed-table-body').innerHTML =
          '<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--t3);"><i class="fa-solid fa-spinner fa-spin"></i> Carregando...</td></tr>';
```
(inserir como primeira instrução dentro do `try` de `loadDetailedReport`, antes do fetch).

- [ ] **Step 4: Verificação manual — QOL**

1. Clicar "Hoje" / "Últimos 7 dias" / "Este mês" → as datas mudam e o relatório recarrega.
2. Aplicar um filtro de serviço + período, sair da tela e voltar (`relatorios.html`) → os filtros voltam preenchidos como estavam.
3. Selecionar um período sem dados → tabela mostra "Nenhum atendimento..."; gráficos não quebram. Durante o carregamento aparece "Carregando..." na tabela.

- [ ] **Step 5: Commit**

```bash
git add frontend/relatorios.html
git commit -m "feat(reports): atalhos de periodo, lembrar filtros e estados de carregar/vazio"
```

---

## Notas de fechamento

- Após implementar, rodar `npm test` para confirmar que o backend continua intacto (esperado: `# fail 0`). Nenhuma task toca no backend, então é só uma checagem de não-regressão.
- Deploy: as mudanças são arquivos estáticos em `frontend/` e `frontend/vendor/jspdf/`. No servidor, subir os arquivos e reiniciar o serviço (`systemctl restart atende`); devolver a posse com `chown -R user_atende:sftp_users /opt/atende`.
