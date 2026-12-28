# Levar para a v5 uma SPEC que está no meio do desenvolvimento

A SPEC tem código, testes, decisões e provas feitos na versão antiga do SDD. Você vai escrever o registro dela na forma da v5, de modo que quem a desenvolve continue do ponto exato em que parou. Nada do desenvolvimento avança aqui: nenhum critério muda de sentido, nenhuma prova ganha valor que não tinha.

## O que você entrega, na pasta da SPEC

- `origem/`: os arquivos antigos (`main.md`, `memory.md`, `state.md`) sem uma vírgula a menos, e `origem/LEIA.md` com o commit de onde vieram e o SHA-256 de cada um. É histórico: ninguém mais escreve ali.
- `main.md`: a SPEC viva, a única fonte da verdade.
- `provas.md`: o que está provado, em qual revisão, e o que falta.

## `main.md`

Mantenha o cabeçalho que o `specctl abrir` gerou. As seções:

- **`## Pedido`**: o que o usuário pediu, com as palavras dele quando houver, e as decisões dele que mudaram o rumo, com data.
- **`## Contrato`**: uma linha por regra, `- [ ] nova area/chave: texto`. As ações são `nova`, `muda`, `vale`, `remove` e `entrega`; `specctl ajuda contrato` traz o formato.
  - Todo critério antigo aparece em pelo menos uma linha, com o id dele no fim do texto: `(AC-3)`. Critério que junta várias coisas vira várias linhas, todas com o id.
  - Texto que um teste consiga provar, com números e limites. O sentido e o alcance são os do critério antigo, inclusive o que ele exige e ainda não foi feito. Dúvida entre duas leituras? Fique com a mais exigente e anote.
  - `entrega` é para o que não se prova com teste automático: ensaio com sistema real, manual seguido por outra pessoa, portão de publicação.
  - Marque `[x]` só se a versão antiga já tinha o critério aceito. Prova pronta com aceite pendente continua `[ ]`.
- **`## Desenho`**: as decisões que valem hoje, uma por tópico, com o id que tinham. Decisão revogada não entra; se ela explica a atual, uma frase basta.
- **`## Fora`**: os não-objetivos e os limites aceitos pelo usuário, com o id e a data da decisão.
- **`## Retomada`**: escreva para quem chega sem ter lido nada. Onde parou (branch, commit, data); o próximo passo, com o comando; o que espera decisão, e de quem; o que não se deve repetir, e por quê; quem é o responsável por cada parte.
- **`## Memória`**: o que o fechamento vai levar para as áreas, `- area decisão|armadilha|rejeitado chave: texto`. Só o que o código não mostra.

O `main.md` cabe em umas 300 linhas. O que for história fica em `origem/`; cite arquivo e linha quando ajudar.

## `provas.md`

Uma tabela por critério antigo: `regra | o que prova | teste, comando ou recibo | revisão | resultado | onde | o que falta`.

- Prova antiga mantém a revisão em que rodou. Não some rodadas parciais como se fossem uma suíte, nem passe prova de um commit para outro.
- Separe: rodou e passou; rodou e falhou; conciliada de rodadas diferentes; só leitura; não rodou.
- Revisão independente entra com o parecer, a revisão lida e o que ficou aberto.
- Número que o registro antigo dá de dois jeitos aparece com os dois e a fonte de cada um.

## Testes

No código da branch, ponha acima de cada teste que prova uma regra o comentário `// area/chave` (no estilo do comentário da linguagem). Só o comentário: nenhuma linha de código muda. Sem teste que a prove de verdade, a regra fica sem citação, e a tabela diz isso.

## Conferência

1. `node scripts/specctl.mjs status` e `node scripts/specctl.mjs lint` sem erro de formato.
2. Todo id do registro antigo (critério, decisão, pendência, limite) está em `main.md`, em `provas.md` ou na lista "encerrados na origem", no fim de `provas.md`, com a linha de onde saiu. Liste-os com um `grep` e confira um a um.
3. Uma pessoa que lê só `## Retomada` sabe o que fazer na próxima hora.
