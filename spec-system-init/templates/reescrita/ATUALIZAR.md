# Trazer áreas já reescritas para o código de hoje

O projeto está em `{{PROJETO}}`. A memória dele já foi reescrita na forma da v5, uma regra por linha, mas para um commit mais velho. Depois disso o projeto andou, e a documentação antiga foi mudada no estilo antigo. Você vai atualizar as áreas do seu lote.

Leia primeiro `.reescrita/ESCREVER.md`: o formato, os quatro arquivos que você entrega e o que é regra, decisão, gotcha e rejeitado são os de lá. Aqui está só o que muda.

## O que você recebe, para cada área

- `.reescrita/areas/<área>.md` e `areas/<área>/<parte>.md`: a área já reescrita. Você **edita** estes arquivos. Área nova não tem nenhum: escreva do zero.
- `.reescrita/provas/<área>.tsv`: as provas que ainda existem no código. Você acrescenta, troca e tira.
- `.reescrita/mudancas/<área>.diff`: o que mudou no texto antigo. É a sua fonte principal: linha que entrou, linha que saiu.
- `.reescrita/codigo/<área>.txt`: as provas que sumiram ou mudaram por dentro, e os arquivos da área que mudaram.
- `.reescrita/passagens/<área>.txt`: só os trechos do texto de hoje que mudaram. São esses que precisam de destino; os outros já têm casa.
- `.reescrita/original/<área>.md`: o texto antigo de hoje, inteiro, para o contexto de um trecho.

## Como trabalhar

1. Leia a área reescrita e o diff. Para cada coisa que o diff muda: regra nova entra, regra que mudou ganha a frase e a SPEC de hoje, regra que deixou de valer sai. Texto novo que só repete uma regra não muda nada.
2. Para cada prova que sumiu, ache o teste que prova a regra hoje. Não há teste? Confira no código se a regra ainda vale: se vale, fica sem prova; se não vale, corrija ou tire. Para cada prova que mudou por dentro, leia o teste de hoje e veja se a regra continua dizendo a verdade.
3. Olhe a lista de código que mudou. Onde a mudança é grande e nenhum texto a explica, releia as regras que dependem daquele arquivo e confira contra o código.
4. Regra que continua certa fica como está, palavra por palavra: não reescreva por gosto. A chave não muda enquanto o assunto for o mesmo.
5. Confira os "Arquivos principais": pasta que sumiu sai, pasta nova da área entra.
6. Rode `node "{{FERRAMENTA}}" conferir "{{PROJETO}}" <área>` e corrija até sair "sem erros".

No fim, responda em até 15 linhas: por área, quantas regras entraram, mudaram e saíram, e quantas provas você trocou; e os três achados mais importantes do conjunto.
