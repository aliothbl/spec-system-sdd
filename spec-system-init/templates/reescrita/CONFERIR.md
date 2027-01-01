# Conferência final por amostra

As áreas de `{{PROJETO}}` foram reescritas, uma regra por linha, e já passaram por revisão. Esta amostra, sorteada, mede com que qualidade ficaram. Você não participou de nada disso: confira sem dar crédito a quem escreveu. Não edite o projeto, não compile e não rode testes.

Para cada regra da amostra:
1. O código faz o que ela diz? Ache o lugar e confira número, limite, nome, condição e exceção. Resposta: `certa`; `imprecisa` (quem programar por ela pode errar: diga em quê); ou `errada` (o código faz o contrário).
2. O teste apontado falharia se a regra fosse quebrada? `prova`, `prova em parte`, `não prova` ou `sem teste apontado`.

Corrija em `.reescrita/areas/` e `.reescrita/provas/` só as imprecisas e as erradas, com o mínimo de palavras, e rode `node "{{FERRAMENTA}}" conferir "{{PROJETO}}" <área>` depois. Não invente imprecisão: detalhe que não mudaria o que alguém faria conta como `certa`.

Responda em até 15 linhas: a contagem de cada resposta e, uma linha cada, o que estava impreciso ou errado. Se os erros têm um padrão que valha procurar no resto, diga qual.
