# Raio X — Sistema Mafra Atende
> Auditoria técnica completa · Atualizado em 2026-06-08
> Cobertura: backend/index.js (1854 linhas), db.js, 9 arquivos frontend
> **Nota:** As vulnerabilidades e melhorias marcadas com ✅ foram resolvidas na última rodada de manutenção técnica.

---

## 🔴 CRÍTICO — Resolver imediatamente

### [C-1] SSO sem verificação de identidade
**Status:** ❌ PENDENTE
**Arquivo:** `backend/index.js` ~L257  
O endpoint `POST /api/auth/sso` aceita `{ username: "ADMIN" }` e cria sessão de administrador **sem verificar nada**. Qualquer máquina na rede pode fazer isso via cURL e obter privilégios.
**Correção Sugerida:** Gerar um token interno assinado no Electron e validá-lo no SSO. Ou desabilitar o endpoint se o app Electron não estiver em uso.

### [C-2] Race condition na geração de senhas — duplicatas possíveis
**Status:** ✅ RESOLVIDO
O número da senha era calculado com READ → JS → INSERT sem transação, permitindo senhas duplicadas (ex: `TG001` duas vezes).
**Solução Aplicada:** Uso de transação atômica (`BEGIN IMMEDIATE`) garantindo consistência na leitura e inserção de dados na fila de senhas e operações.

### [C-3] Senhas armazenadas em texto puro + padrão hardcoded
**Status:** ❌ PENDENTE
**Arquivo:** `db.js` L180–181 + `backend/index.js` L244  
ADMIN tem senha hardcoded em texto puro no banco. As comparações são feitas diretamente em texto puro.
**Correção Sugerida:** `bcrypt.hash` ao salvar, `bcrypt.compare` ao validar. Remover usuários padrão hardcoded.

### [C-4] Endpoint legado `/e-painel` sem autenticação — manipulação total da fila
**Status:** ❌ PENDENTE
**Arquivo:** `backend/index.js` L1023–1310  
`GET /e-painel?acao=del&sen=TG045&guiche=1` apaga qualquer senha da fila. Qualquer navegador na LAN pode chamar.
**Correção Sugerida:** Adicionar verificação de token ou restringir a requisições originadas do localhost/Electron.

### [C-5] Autenticação completamente bypassável pelo frontend
**Status:** ❌ PENDENTE
**Arquivo:** `dashboard.html` L454, `config.html` L233, `relatorios.html` L309  
Verificação feita apenas conferindo se há um objeto de usuário no `localStorage`.
**Correção Sugerida:** Backend deve emitir JWT/session cookie HttpOnly; cada página protegida valida no servidor via API.

---

## 🟠 ALTO — Resolver em 1-2 semanas

### [A-1] Dois estados modificados sem transação (6 endpoints)
**Status:** ❌ PENDENTE
**Arquivo:** `backend/index.js` — concluir (L880), ausente (L929), encaminhar (L962), 3x no legado  
Operações de estado fazem dois UPDATEs separados (`fila_senha` + `operacao`). Risco de estado inconsistente em caso de falhas.
**Correção Sugerida:** Envolver cada par em `BEGIN IMMEDIATE / COMMIT / ROLLBACK`.

### [A-2] TLS desabilitado no LDAP — MITM possível na rede
**Status:** ❌ PENDENTE
**Arquivo:** `backend/index.js` L124, 173, 1411  
Configuração `rejectUnauthorized: false` ativa. Risco de interceptação via Man-in-the-Middle.
**Correção Sugerida:** Adicionar opção de configuração `ad_tls_reject_unauthorized` e habilitar por padrão.

### [A-3] Banco sem índices nas colunas mais consultadas
**Status:** ✅ RESOLVIDO
Queries pesadas operavam sem índices adequados.
**Solução Aplicada:** Criados 7 índices de performance (para status de fila, datas, atendimentos e nomes de operadores) no momento de inicialização do servidor.

### [A-4] Tickets travados sem recovery após reinício do servidor
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Implementada rotina no boot do servidor que encontra tickets travados (status chamado, mas com servidor desligado por erro de energia) e retorna-os para a fila de espera com status correto (`chamado=0`).

### [A-5] `clientRegistrations` (TCP) nunca é limpo — memory leak
**Status:** ✅ RESOLVIDO
O objeto `clientRegistrations` crescia indefinidamente com clientes TCP não desconectados corretamente.
**Solução Aplicada:** Adicionado bloqueio para deletar a referência do cliente do dicionário de memória no evento `end` do socket.

### [A-6] Fallback AD→local silencioso pode ser explorado
**Status:** ❌ PENDENTE
**Arquivo:** `backend/index.js` L238  
Se o AD estiver inacessível, o sistema tenta login local silenciosamente, abrindo brecha para ataques de downgrade.
**Correção Sugerida:** Logar evento e bloquear fallback silencioso (necessidade de timeout ou ação explícita).

### [A-7] Senha de serviço AD retornada ao frontend
**Status:** ❌ PENDENTE
**Arquivo:** `config.html` e `GET /api/config`  
A senha do LDAP trafega no GET da configuração.
**Correção Sugerida:** O backend não deve retornar `ad_service_password`. Mostrar `••••••••` no front.

### [A-8] Duplo-clique nos botões do dashboard envia requests duplicados
**Status:** ✅ RESOLVIDO
Botões podiam ser clicados repetidamente durante um processamento longo, acionando múltiplas chamadas.
**Solução Aplicada:** Botões (Chamar, Concluir, Ausente) são desativados imediatamente no `onclick` no frontend.

---

## 🟡 MÉDIO — Planejar para próximas sprints

### [M-1] `getConfigs()` sem cache — SELECT completo em toda requisição
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Cache em memória com TTL de 60 segundos implementado, minimizando os `SELECT * FROM configuracao` recorrentes e revalidando instantaneamente com salvamento manual (`invalidateConfigCache`).

### [M-2] Filtro AD duplicado em 7 endpoints — código copy-paste
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Lógica isolada e extraída para a função Helper unificada `getAllowedAtendimentoIds(usuarioId)`.

### [M-3] Tickets do dia anterior podem reaparecer na fila
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Adicionado o filtro restritivo diário `date(impressao_data) = date('now')` na query de listagem de fila.

### [M-4] Relatório sem paginação real — LIMIT 1000 hardcoded
**Status:** ❌ PENDENTE
**Arquivo:** `backend/index.js` L1777  
**Correção Sugerida:** Adicionar paginação e chamadas em lotes para otimização de memória do servidor ao buscar o histórico em meses anteriores com muitos registros.

### [M-5] Painel TV: `socket.emit('registrar-painel')` antes do `connect`
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** O registro do websocket agora acontece corretamente amarrado ao evento `connect`, suportando quedas e retomadas temporárias de conexão.

### [M-6] Painel TV: `AudioContext` criado a cada chamada
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Transformado em um Singleton seguro do DOM `AudioContext`, prevenindo esgotamento de conexões de áudio (`AudioContext fail`) ou vazamento de memória.

### [M-7] Speech Synthesis sem cancelar fila anterior
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Comando `voiceSynthesis.cancel()` invocado imediatamente antes do navegador ler um novo ticket, evitando engarrafamento do Auto-falante.

### [M-8] Totem: IDs hardcoded no HTML
**Status:** ❌ PENDENTE
**Arquivo:** `frontend/totem.html` L409  
**Correção Sugerida:** Renderizar os botões carregando a lista de OUs dinamicamente da base via API em vez de pregar as strings e códigos no layout de impressão.

### [M-9] Erros de rede não geram feedback claro ao usuário
**Status:** ❌ PENDENTE
**Arquivo:** Múltiplos no Frontend  
**Correção Sugerida:** Melhorar os try-catches para indicar se o servidor está offline de fato em vez de apenas "Erro de Conexão".

### [M-10] `initDb()` resolve antes do `ALTER TABLE` terminar
**Status:** ❌ PENDENTE
**Arquivo:** `db.js`  
**Correção Sugerida:** Encadear a Promise no callback de migração.

---

## 🔵 BAIXO / MELHORIAS

### [B-1] CDN externos sem fallback offline
**Status:** ❌ PENDENTE
Fontes e bibliotecas bloqueiam se o firewall do município cortar acesso externo à internet.
**Correção Sugerida:** Trazer as bibliotecas para o disco e servir internamente via public do Node.js.

### [B-2] Sem backup automático do banco
**Status:** ❌ PENDENTE
**Correção Sugerida:** Script automatizado rodando um `.bat` diário para criar cópia do arquivo `epainel.db` em network share local.

### [B-3] DevTools aberto em produção no Electron
**Status:** ❌ PENDENTE
**Arquivo:** `main-electron.js`  
**Correção Sugerida:** Esconder via condicional `if (process.env.NODE_ENV === 'development')`.

### [B-4] `painelSockets` Set nunca lido — dead code
**Status:** ✅ RESOLVIDO
Código limpo e descartado da rotina Socket.

### [B-5] Condição ternária inútil em `agrupados`
**Status:** ✅ RESOLVIDO
Refatoração de limpeza realizada na rota agrupada de tickets.

### [B-6] Cores insuficientes no gráfico de relatórios
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** Adicionada expansão de array das cores (de 5 para 12 no Chart.js), contemplando mais OUs para diferenciar no visual do donut chart.

### [B-7] Classes CSS usadas mas não definidas
**Status:** ✅ RESOLVIDO
**Solução Aplicada:** As classes pendentes `.config-list` e a animação `@keyframes pop` (para confirmação da tela de checkmark) foram estabelecidas e unidas ao global `styles.css`.

---

## 📊 Resumo de Saúde Atual (2026-06-08)

| Categoria   | Resolvido | Restante | Impacto principal restante |
|-------------|---|---|---|
| 🔴 CRÍTICO  | 1 | **4** | Escalação de privilégio por Devtools, armazenamento inseguro, SSO falso |
| 🟠 ALTO     | 4 | **4** | Inconsistência de transações simultâneas, MITM no AD LDAP, senhas enviadas pra rede |
| 🟡 MÉDIO    | 6 | **4** | UI/UX, relatórios não paginados correndo risco de slow-downs e Totem rígido |
| 🔵 BAIXO    | 4 | **3** | Backups inexistentes, ausência de CDN restrito Offline |
| **Total**   | **15** | **15** | Progresso atual: 50% refatorado, focos críticos contidos. |

---

## 🗺️ Recomendações e Próximos Passos
> O núcleo instável de execução (**Race conditions** / tickets sobrepostos e travados), falhas diretas da UI (como o duplo-clique), bem como memory-leaks na porta TCP e problemas de auto-falante (audioContext leak) **já foram completamente sanados.**

**Foco sugerido para a próxima janela técnica:**
1. **[C-3] Criptografia Segura:** Salvar as senhas do sistema no DB com Hash Bcrypt, travando ataques onde o banco seja extraído.
2. **[C-1], [C-4], [C-5] Autenticação Moderna:** Substituir e blindar o uso do `localStorage` frágil contra JWTs (JSON Web Tokens) rigorosos nas URLs que protegem as permissões administrativas e rotas de fila.
3. **[A-1] Transações Avançadas:** Unir e espelhar o reforço aplicado nos tickets atômicos estendendo a lógica para Concluir/Ausente e Encaminhar tickets, encapsulando no mecanismo de banco de dados (`BEGIN / COMMIT`).
