# Design — Abas no config.html + Exportação PDF e QOL no relatórios

**Data:** 2026-06-19
**Escopo:** Duas melhorias de frontend independentes, num único spec, planejadas como dois blocos.
**Restrição global:** Tudo roda offline numa LAN (sem CDN). Bibliotecas de terceiros são **vendadas localmente** em `frontend/vendor/`, seguindo o padrão já usado para Chart.js e Font Awesome.

---

## Feature 1 — `config.html` com abas

### Problema
A página é uma rolagem única e longa (~975 linhas) com 4 blocos misturados: TV, Active Directory, Mapeamento OU→Serviço e Serviços/Atendimentos. Difícil achar e editar cada coisa.

### Solução
Reorganizar o conteúdo **já existente** em **3 abas horizontais** no topo (logo abaixo da navbar). É um refactor de apresentação — os formulários e a lógica de cada bloco não são reescritos, apenas movidos para contêineres de aba.

| Aba | Conteúdo |
|---|---|
| 📺 **TV** | letreiro (mensagem do rodapé) + link de vídeo |
| 🌐 **Active Directory** | habilitar AD, servidor LDAP, domínio, base DN, conta de serviço, senha, botão "Testar conexão" |
| 🎫 **Serviços e atendimentos** | Mapeamento OU → Serviço (form + tabela) **e** grid de serviços + modal de criar/editar |

### Comportamento
- **Navegação por aba ativa via hash na URL** (`config.html#tv`, `#ad`, `#servicos`). A aba ativa é refletida no hash, sobrevive ao reload e permite link direto. Sem hash (ou hash desconhecido) → aba padrão **TV**.
- **Salvar por aba:**
  - A aba **TV** tem seu botão "Salvar TV" que envia **apenas** os campos de TV (`letreiro`, URL de vídeo).
  - A aba **AD** tem seu botão "Salvar Active Directory" que envia **apenas** os campos de AD.
  - É seguro porque o `POST /api/config` faz **merge por chave** (atualiza só as chaves enviadas; não substitui o restante). Confirmado em `backend/routes/config.js`.
  - A aba **Serviços e atendimentos** mantém as ações que já existem (adicionar mapeamento OU→Serviço; modal de serviço com seu próprio salvar). Não há "salvar global" nesta aba.
- **Senha do AD:** o `GET /api/config` nunca devolve `ad_service_password` (removido na resposta). Portanto, ao salvar a aba AD com o campo de senha **vazio**, o frontend **omite** `ad_service_password` do corpo do POST, para não sobrescrever a senha guardada com vazio. A senha só é enviada quando o admin digita um valor.

### Componentização (JS, dentro do `config.html`)
- `initTabs()` — função pequena e isolada: lê o hash, ativa a aba/painel correspondente, troca no clique e atualiza o hash. Sem dependência do resto da página.
- O antigo "Salvar Todas as Configurações" é dividido em `saveTV()` e `saveAD()`, cada um montando seu próprio payload (e aplicando a regra da senha vazia em `saveAD`).
- A lógica existente de mapeamento OU→Serviço e do modal de serviços é preservada (apenas movida para o contêiner da aba).

### Sem mudança de backend
Nenhuma rota nova. O merge por chave do `POST /config` já suporta salvar parcial.

### Riscos e teste
- É refactor visual de página existente; o projeto não tem testes automatizados de UI.
- **Validação manual:**
  1. Abrir cada aba; confirmar que o hash muda e que recarregar mantém a aba.
  2. Editar e salvar **só a TV**; confirmar via `GET /config` que os campos de AD não mudaram.
  3. Salvar a aba **AD com senha em branco**; confirmar que a senha guardada continua válida (testar conexão ainda funciona / login AD continua).
  4. Salvar a aba AD digitando nova senha; confirmar que passou a valer.

---

## Feature 2 — `relatorios.html`: Exportação PDF + QOL

### Problema
O botão "Imprimir" usa `window.print()` (imprime a página crua, dependente do navegador). O usuário quer **exportar um PDF gerado e estilizado**, com identidade do município.

### Solução — Exportar PDF
Substituir o botão **"Imprimir"** por **"Exportar PDF"**. Geração **no cliente** com bibliotecas vendadas localmente:
- **jsPDF** — montagem do documento.
- **jspdf-autotable** — tabelas limpas.
- **`Chart.toBase64Image()`** (API nativa do Chart.js já presente) — exporta cada gráfico já renderizado como PNG nítido para embutir no PDF.

Todas as libs ficam em `frontend/vendor/jspdf/` (ou similar) e são servidas localmente (sem CDN). Aumento estimado do `frontend/vendor`: algumas centenas de KB — aceitável em LAN.

### Layout do PDF (estilo institucional moderno — aprovado em mockup)
Ordem das seções, em A4 retrato:
1. **Cabeçalho:** `frontend/logo.png` (logo do município) + "PREFEITURA MUNICIPAL DE MAFRA / Sistema Mafra Atende" à esquerda; à direita o título **"RELATÓRIO DE ATENDIMENTO"**, o **período/filtros aplicados** e a **data/hora de geração**. Faixa de cor (azul institucional) com filete de destaque (dourado).
2. **Resumo / KPIs:** faixa de indicadores (total de atendimentos, espera média, atendimento médio, operadores ativos — os mesmos exibidos na tela).
3. **Gráficos:** os gráficos do relatório como imagem (distribuição por fila, tempo de espera por fila, por operador, por hora, por dia da semana). Apenas os gráficos efetivamente renderizados na tela são incluídos.
4. **Tabela de dados detalhada:** detalhamento por serviço, via autotable.
5. **Satisfação:** nota média + estrelas + comentários do período.
6. **Rodapé:** identificação ("Mafra Atende") + numeração de página.

### Dados do PDF
O PDF **reutiliza os dados e gráficos que a tela já carregou** — não faz nova chamada ao backend. Pré-condição: os gráficos do Chart.js precisam estar renderizados antes de `toBase64Image()` (a exportação parte do estado atual da tela; com os filtros já aplicados).

### Melhorias de QOL na tela
- **KPIs no topo:** cards com os mesmos números que vão no PDF (total de atendimentos, espera média, atendimento médio, operadores ativos).
- **Atalhos de período:** botões Hoje / Últimos 7 dias / Este mês / Personalizado, além do filtro de datas atual.
- **Lembrar últimos filtros:** ao reabrir a tela, restaura período/serviço usados por último, salvos no `localStorage`.
- **Estados de carregar/vazio:** indicador de carregamento nos gráficos enquanto buscam dados; mensagem clara quando não há dados no período/filtro.

### Componentização (JS)
- **`report-pdf.js`** (módulo isolado): expõe `gerarPDF(dados)` que recebe os dados/KPIs e as imagens dos canvases já calculados e devolve o PDF. Separado da lógica de carregar gráficos.
- KPIs, atalhos de período e persistência de filtros como funções pequenas e independentes.
- A lógica existente de carregar gráficos e o `exportCSV()` permanecem; só o `window.print()` sai.

### Sem mudança de backend
Geração 100% no cliente, reaproveitando os endpoints de relatório já existentes.

### Riscos e teste
- Garantir que os gráficos estejam renderizados antes do `toBase64Image()` (gerar PDF a partir do que está na tela).
- Tamanho do bundle vendado (jsPDF + autotable) — aceitável em LAN.
- **Validação manual:**
  1. Exportar PDF com dados no período → conferir cabeçalho com logo, KPIs, gráficos nítidos, tabela e satisfação.
  2. Exportar com **filtros aplicados** → conferir que o cabeçalho reflete período/serviço e que o conteúdo bate com a tela.
  3. Exportar com **período sem dados** → PDF coerente (estado vazio claro, sem quebrar).
  4. Atalhos de período mudam o filtro corretamente; recarregar a tela restaura o último filtro.

---

## Fora de escopo (YAGNI)
- Geração de PDF no servidor (puppeteer/pdfkit).
- Testes automatizados de UI (o projeto não tem essa infraestrutura).
- Qualquer refatoração não relacionada a essas duas telas.
- Novos endpoints de backend.

## Ordem de implementação sugerida
1. Feature 1 (abas do config) — refactor contido, valida rápido.
2. Feature 2 (PDF + QOL do relatórios) — maior, com a lib vendada.
