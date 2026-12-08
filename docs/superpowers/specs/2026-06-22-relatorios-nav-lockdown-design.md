# Lockdown de navegação na tela de Relatórios

**Data:** 2026-06-22
**Arquivo afetado:** `frontend/relatorios.html` (somente)

## Problema

A tela de Relatórios (`relatorios.html`) expõe uma barra de navegação completa com
links para **Portal, Painel TV, Totem, Console Guichê, Relatórios (self) e Config
(admin)**. As telas Painel TV e Totem são de exibição pública e não devem ser
abertas de dentro do fluxo do operador/admin — especialmente no app Electron do
terminal de atendimento, onde a janela é o ambiente de trabalho do guichê.

## Objetivo

Na `relatorios.html`, o usuário **não** deve conseguir navegar para outras rotas.
A única saída de navegação permitida é **voltar ao Console Guichê** (além do botão
Sair). O comportamento deve valer também no app Electron.

## Escopo

**Dentro do escopo:**
- Alterações apenas em `frontend/relatorios.html`.

**Fora do escopo (não tocar):**
- `frontend/config.html` (mantém a barra de navegação atual).
- `main-painel.js` / processo principal do Electron (sem guard de `will-navigate`).
- `frontend/dashboard.html` e qualquer outra tela.

## Mudanças

### 1. Barra de navegação (`relatorios.html`, ~linhas 154–165)

Substituir o bloco atual de `nav-links` por uma versão enxuta:

- **Remover** os links: `Portal` (`index.html`), `Painel TV` (`painel.html`),
  `Totem` (`totem.html`), `Relatórios` (self, `relatorios.html`), e o ponto de
  inserção dinâmica do link `Config`.
- **Adicionar** um único botão de volta: **`← Voltar ao Console Guichê`**, como
  `<a href="dashboard.html">` estilizado como botão (classe de botão já existente
  no `styles.css`).
- **Manter**:
  - O badge de identidade do usuário (`#admin-badge`), que mostra
    `Admin (Nome)` ou `Operador (Nome)` — é informativo, não é uma rota.
  - O botão **Sair** (`logout()`).

### 2. JavaScript do `DOMContentLoaded` (`relatorios.html`, ~linhas 547–557)

- **Remover** o trecho que cria o elemento `configLink` e o insere no
  `#nav-links` (`createElement('a')` → `parent.insertBefore(configLink, badge)`).
  Não há mais barra de links onde inseri-lo.
- **Manter** a lógica que define o texto do badge conforme
  `currentUser.funcao === 'administrador'` vs operador.

## Por que isso cobre o Electron

`main-painel.js` faz `loadURL(.../dashboard.html?sso_user=...)` e o usuário navega
para `relatorios.html` pelos links servidos pelo backend. Como o Electron carrega o
**mesmo HTML** servido, remover os links remove o acesso dentro do app — sem
necessidade de alterar o processo principal.

O botão "Voltar ao Console Guichê" aponta para `dashboard.html` **sem** o parâmetro
`sso_user`; isso funciona porque a sessão JWT já existe e o `dashboard.html` cai no
`Auth.requireSession()` quando o parâmetro SSO está ausente.

## Verificação

1. Abrir `relatorios.html` no navegador logado como **admin** e como **operador**:
   - A barra deve conter apenas: botão "Voltar ao Console Guichê", badge de
     identidade e botão Sair. Nenhum link para Portal/Painel/Totem/Config.
2. Clicar em "Voltar ao Console Guichê" → deve cair no `dashboard.html` já logado
   (sem novo login).
3. Confirmar que o badge ainda exibe corretamente `Admin (Nome)` / `Operador (Nome)`.
4. Rodar `npm test` para garantir que nada de backend foi afetado (não há teste de
   DOM da navegação; a verificação visual cobre a UI).
