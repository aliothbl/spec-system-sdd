---
name: spec-fechar
description: Fecha a SPEC ativa, com suíte completa, memória das áreas atualizada, arquivo e commit.
argument-hint: "[observações]"
disable-model-invocation: true
effort: medium
allowed-tools:
  - Bash(node scripts/specctl.mjs *)
  - PowerShell(node scripts/specctl.mjs *)
---

Fechamento da SPEC ativa. $ARGUMENTS

As regras do contrato vão sozinhas para a memória das áreas. A você cabe contar o que o código não mostra:

```
node scripts/specctl.mjs fechar --mensagem "<commit no estilo do projeto>" - <<'FIM'
- area decisão nome-curto: o que foi escolhido, e o que se perde com isso
- area armadilha nome-curto: o que engana quem mexe aqui, e como se percebe
- area rejeitado nome-curto: caminho descartado, e por quê
- area esquecer nome-antigo: por que a anotação deixou de valer
achado 1: corrigido em src/a.js
FIM
```

Vale registrar o que é durável, não está óbvio no código e custaria caro redescobrir. O que um teste ou o lint já garante não precisa de nota. Uma frase por item.

A ferramenta confere tudo antes de gravar. Se recusar, ela lista todas as pendências de uma vez: resolva todas e chame de novo. Pendência no contrato se resolve terminando o trabalho; reduzir é decisão do usuário. Se só sobrou teste instável de antes da SPEC, ela dá o comando que fecha sem repetir a suíte: confira se a sua mudança não mexe no que ele usa, e diga por quê.

Depois de fechar, conte ao usuário o que passou a valer, o que você decidiu sem ele e o que ficou para depois. Pergunte se a branch vai para merge, vira pull request ou fica como está.
