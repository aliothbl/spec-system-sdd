---
name: spec
description: Leva uma demanda do pedido ao fechamento pelo ciclo de SPEC. Sem argumento, retoma o trabalho em andamento.
argument-hint: "[o que precisa ser feito]"
disable-model-invocation: true
allowed-tools:
  - Bash(node scripts/specctl.mjs *)
  - PowerShell(node scripts/specctl.mjs *)
---

Demanda: $ARGUMENTS

Rode `node scripts/specctl.mjs status`.

- **Demanda vazia:** continue de onde o status diz que parou. Sem SPEC ativa, mostre ao usuário o que está guardado em `docs/future` e o que está em outras branches, e pergunte o que ele quer.
- **Demanda nova:** faça o ciclo inteiro, sem parar entre as etapas: `open`, `contract`, código com testes, `close` (no porte G, com o revisor lendo o código enquanto você escreve os testes). Se já houver outra SPEC ativa nesta branch, pergunte antes se ela fecha, pausa ou é descartada.
- **Pare no meio só por dois motivos:** uma dúvida em que errar sai caro (pergunte tudo de uma vez, com a sua recomendação primeiro), ou a aprovação do contrato, quando a ferramenta disser que o projeto exige.

Demanda de porte G: leia `.claude/skills/spec-plan/grande.md` antes do contrato. Mudança de tela: leia `.claude/skills/spec-test/tela.md` antes de testar.

No `close`, se a mudança criou ou desviou um caminho entre áreas, grave a linha `- projeto decisão fluxo-<nome>: ...`.

No fim, conte o que passou a valer, o que você decidiu sem ele e o que ficou para depois. Pergunte o destino da branch.
