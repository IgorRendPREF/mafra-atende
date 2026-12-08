# Product

## Register

product

## Users

**Operadores de guichê** — servidores da Prefeitura de Mafra-SC que operam postos de atendimento ao cidadão. Usam o dashboard como tela principal durante o expediente: selecionam serviços do seu guichê, chamam senhas da fila, registram conclusão, ausência ou encaminhamento. Contexto de uso: desktop no balcão ou Electron full-screen, iluminação de escritório, uso contínuo por horas.

**Supervisores / coordenadores** — acompanham o fluxo de atendimento sem operar guichê. Precisam de visão geral da fila, status dos operadores e métricas básicas do dia. Podem acessar via dashboard normal (funcao administrador) ou painel TV.

Job-to-be-done principal: chamar a próxima senha o mais rápido possível, com o mínimo de cliques e zero ambiguidade sobre o que está acontecendo na fila.

## Product Purpose

Mafra Atende é o sistema de gestão de filas de atendimento presencial da Prefeitura de Mafra (SC). Existe para reduzir o tempo de espera dos cidadãos e dar aos servidores controle claro sobre o fluxo de atendimento. Sucesso: operador chama e conclui senhas sem hesitar; supervisor enxerga gargalos em tempo real; sistema roda o dia inteiro sem falhas na LAN municipal.

## Brand Personality

Moderno · Limpo · Ágil.

Voz: direta e institucional sem ser burocrática. Tom: profissional, nunca frio — a prefeitura investiu em tecnologia que funciona. Meta emocional: o operador deve sentir que a ferramenta está a seu serviço, não no caminho.

## Anti-references

- **SaaS americano minimalista (Notion, Linear, Vercel)**: branco total, sidebar de ícones tiny, tipografia cinza-claro em fundo branco — parece startup de São Francisco, não serviço público brasileiro.
- **Glassmorphism decorativo pesado**: blur em todo card, gradientes neon, camadas translúcidas sem propósito funcional — o design atual tem risco aqui; o redesign deve usar glassmorphism com parcimônia e só quando serve à hierarquia.
- **Dashboard de BI / NOC (Grafana, Power BI)**: dark total com dezenas de métricas e gráficos — o dashboard de atendimento é uma tela de operação, não de análise.

## Design Principles

1. **Tarefa em foco** — a ação primária (Chamar Próxima) deve dominar visualmente. Todo o resto serve a ela ou fica fora do caminho.
2. **Legibilidade sob pressão** — lido a 50cm em balcão iluminado por fluorescente. Contraste WCAG AA mínimo; texto de status não pode ser sutil.
3. **Institucional mas vivo** — vermelho municipal (#d32f2f) como cor de identidade. Design que diz "governo que funciona", não "governo de 2005" nem "startup de 2024".
4. **Zero ambiguidade de estado** — a senha atual, o guichê/sala e o status da fila precisam ser imediatamente legíveis sem ler texto. Cor e forma carregam significado, não só decoração.
5. **Supervisor vê, operador age** — a mesma tela serve os dois perfis: operador via ações primárias, supervisor via overview de fila visível perifericamente.

## Accessibility & Inclusion

- WCAG AA como baseline (contraste mínimo 4.5:1 para texto normal, 3:1 para large/bold).
- Suporte a `prefers-reduced-motion`: todas as animações devem ter fallback de crossfade ou transição instantânea.
- Temas claro e escuro já existem via `data-theme="light"` — manter e aprimorar ambos no redesign.
- Público-alvo: adultos em ambiente de trabalho. Nenhuma necessidade específica de acessibilidade foi declarada além das mencionadas.
