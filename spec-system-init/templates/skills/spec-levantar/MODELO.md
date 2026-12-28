---
name: spec-levantar
description: Faz o levantamento da SPEC ativa e escreve o contrato, com o que muda, o que continua valendo e o que fica de fora.
argument-hint: "[detalhes ou respostas do usuário]"
disable-model-invocation: true
allowed-tools:
  - Bash(node scripts/specctl.mjs *)
  - PowerShell(node scripts/specctl.mjs *)
---

Levantamento da SPEC ativa. $ARGUMENTS

O resultado é um contrato que cabe numa tela e, cumprido, deixa o usuário satisfeito.

1. `node scripts/specctl.mjs status` mostra o pedido e onde parou. Porte G: leia [grande.md](grande.md) antes de continuar.
2. O `abrir` apontou SPECs do mesmo assunto? Leia os trechos indicados antes do código: costumam trazer o mapa dos arquivos, a razão do desenho e o que já deu errado. Confira no código o que for usar, porque ele pode ter mudado depois.
3. Leia o código que a demanda toca. O `abrir` avisou que ele não cabe no seu contexto, ou são mais de uns 10 arquivos em lugares diferentes? Não leia: mande subagentes em paralelo, um por módulo, com o pedido que `node scripts/specctl.mjs mapa <módulo> --ler <arquivos>` monta. O [grande.md](grande.md) explica como dividir.
4. Procure o que o pedido não diz e muda o resultado: limites e valores exatos, repetição e ordem, quem pode, dado que já existe, falha no meio, efeito em relatório, aviso e integração.
   - Uma regra da memória responde: cumpra, e cite a chave dela no teste. Não vira linha. Ela só responde pela metade: linha `muda`, com o texto completo.
   - O código descumpre uma regra, ou você teve de interpretá-la: linha `vale`.
   - Errar sai caro ou não tem volta: pergunte ao usuário, tudo de uma vez, com a sua recomendação primeiro.
   - O resto você decide e marca com `(suposto)`.
5. Escreva o contrato com `node scripts/specctl.mjs contrato - <<'FIM'`. Uma linha por regra, com números e limites, que um teste consiga provar; o que se decide junto fica na mesma linha. De 1 a 3 linhas no porte P, de 3 a 8 no M, até 25 no G. Nada de "funciona corretamente" nem de como o código será organizado.
6. O pedido contraria uma regra que existe? Isso é `muda` ou `remove`, e o usuário precisa saber.

Pare aqui. Mostre ao usuário o contrato, as suposições e o que fica de fora. Próxima etapa: `/spec-desenvolver`.
