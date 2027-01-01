# Reescrever a memória das áreas na forma da v5

O projeto está em `{{PROJETO}}`. A documentação dele nasceu num processo antigo: cada área tem um texto corrido em que cada SPEC colou o seu fechamento embaixo do anterior. Você vai reescrever as áreas do seu lote como se o processo atual as tivesse escrito desde o começo: o que vale hoje, uma regra por linha, com chave, SPEC de origem e o teste que a prova.

Escreva só dentro de `.reescrita/`. Não edite o projeto, não compile e não rode testes: outros subagentes trabalham ao mesmo tempo.

## O que você recebe, para cada área

Nos nomes de arquivo, a barra de uma área vira `--` (`loja/caixa` → `loja--caixa.tsv`); em `areas/`, continua barra.

- `.reescrita/original/<área>.md`: o texto de hoje. Leia inteiro: é a sua fonte principal.
- `.reescrita/passagens/<área>.txt`: o mesmo texto em trechos numerados (P001, P002…), com linhas e título. Todo trecho precisa de um destino.
- `docs/archive/SPEC-…/main.md`: as SPECs encerradas. Os critérios de aceite costumam nomear o teste que prova cada comportamento, e as decisões trazem o porquê. Consulte as que a área cita, por busca, só no trecho que precisa.
- O código, que decide o que é verdade.

## O que você entrega, para cada área

**1. `.reescrita/areas/<área>.md`**, neste formato exato (títulos, negrito e travessão contam):

```
# Feature: pedidos

**Keywords:** pedido, compra, carrinho, devolução
**Arquivos principais:** src/pedidos/**, src/api/carrinho.ts
**Resumo:** Ciclo do pedido, da criação à entrega.

## Regras vigentes

- **prazo-devolucao** — Devolução aceita até 30 dias depois da entrega; o 30º dia vale inteiro. (SPEC-20260601-1200)

## Decisões arquiteturais ativas

- **preco-congelado** — O pedido guarda o preço da hora da compra. Trade-off: fica maior, mas não muda com o catálogo. (SPEC-20260601-1200)

## Gotchas

- **frete-em-dia-util** — A previsão conta dia útil; o prazo de devolução, dia corrido. (SPEC-20260610-0900)

## Alternativas consideradas e rejeitadas

- **recalcular-no-reembolso** — O cupom pode ter vencido, e o valor não bateria com o cobrado. (SPEC-20260601-1200)
```

- **Keywords:** de 4 a 14 termos que alguém usaria num pedido sobre a área, mais os nomes de comando, tabela ou tipo que a identificam.
- **Arquivos principais:** caminhos que existem hoje, de preferência pastas com `/**` ou os arquivos centrais; até uns 20.
- **Regra** é comportamento que alguém poderia quebrar sem perceber: uma ou duas frases, com números, limites, nomes exatos de comando, campo ou erro, e a exceção se houver. Um comportamento por linha. Diga o que o sistema faz hoje, não como chegou lá.
- **Decisão** é escolha com motivo e custo. **Gotcha** é armadilha que já custou caro ou que o código não mostra. **Rejeitado** é caminho descartado, com o motivo.
- **Chave:** minúsculas, sem acento, com hífen, até 5 palavras, diz o assunto. Não se repete na área.
- **SPEC de origem:** a que fez a regra ser o que é hoje, entre parênteses no fim. Trecho antigo às vezes cita só os últimos dígitos: ache a pasta em `docs/archive`. Se outra pasta tem a mesma data e hora, use o nome inteiro da certa. Sem origem conhecida, não ponha nada.
- Nada de texto corrido fora das quatro seções. Tudo o que vale hoje no original vira item: nenhuma regra, limite, decisão ou armadilha viva pode se perder. Não junte várias numa frase vaga, e não registre o que se vê batendo o olho no código.
- Pendência ou "ainda não" só entra se continua verdade no código, dita como limite atual.
- Mais de 60 regras: divida por assunto em `areas/<área>/<parte>.md`, cada parte com o formato completo, e deixe em `areas/<área>.md` o que é comum. Nas provas e nos destinos, a chave leva a parte: `<parte>/<chave>`.
- Escreva no idioma do texto original, com frases curtas e completas.

**2. `.reescrita/provas/<área>.tsv`**: uma linha por prova, `<chave><TAB><arquivo>::<teste>`. O teste é o nome da função ou, em JavaScript e TypeScript, o título exato. Ele precisa falhar se a regra for quebrada: abra-o e leia a asserção. Até 3 provas por regra; um teste pode provar mais de uma. Regra sem teste fica fora do arquivo.

**3. `.reescrita/destinos/<área>.tsv`**: uma linha por trecho, `P001<TAB><chaves dos itens que ele gerou ou confirmou, separadas por vírgula, ou -><TAB><casa>`. A casa é onde o texto original, inteiro, vai morar quando a área ficar só com os itens:
- `SPEC-AAAAMMDD-HHMM`: o trecho conta o que uma SPEC fez ou decidiu. Se fala de várias, a principal; se outra tem a mesma data e hora, o nome inteiro da pasta;
- `guia`: material de referência que não é de uma SPEC (tabela, análise, explicação longa que ainda serve);
- `nada`: só para lista de links, campo de controle ou trecho que os itens já dizem por inteiro.

**4. `.reescrita/achados/<área>.md`**: o que você achou estranho, curto: onde o texto diz uma coisa e o código faz outra (com arquivo e linha), regra importante sem teste, regra antiga que uma nova desmente. Se texto e código discordam, a regra registra o que o código faz.

## Como trabalhar

1. Uma área por vez, do começo ao fim: leia o original, escreva os itens, confirme no código, ache as provas por busca, e só então passe à próxima.
2. Confirme no código tudo o que tem número, limite, nome, padrão ou recusa, e tudo o que um trecho mais novo parece mudar. Onde a frase diz "só", "nunca", "sempre" ou "todo", procure a exceção antes de escrever: é o erro mais comum.
3. Regra que pertence mais a outra área: registre onde o código dela mora. Se a outra área não é sua, registre na sua; a repetição se resolve depois.
4. Rode `node "{{FERRAMENTA}}" conferir "{{PROJETO}}" <área>` e corrija até sair "sem erros". Cada aviso é uma suspeita, não uma ordem.

No fim, responda em até 15 linhas: por área, quantas regras e quantas com prova; e os três achados mais importantes do conjunto.
