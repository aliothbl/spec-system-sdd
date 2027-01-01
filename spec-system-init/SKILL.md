---
name: spec-system-init
description: Instala, atualiza ou migra o SDD v5, o desenvolvimento por SPECs em que os MDs de docs/ são a fonte da verdade do projeto (comandos /spec, specctl, hooks e memória por área), no Claude Code e no Codex. Também levanta a memória inicial de um projeto que já tem código. Use quando o usuário disser "inicializar sistema de documentação", "setup specs", "init doc system", "bootstrap docs", "upgrade specs", "migrar specs v2, v3 ou v4 para v5", "atualizar sistema de documentação", "bootstrap brownfield", "documentar projeto existente com specs", ou estiver começando um projeto que precise de documentação por specs.
---

# SDD v5: instalar, atualizar, migrar

Os scripts fazem a parte mecânica. A você cabe o que eles não sabem: conferir se os comandos de teste funcionam, escrever a memória inicial e explicar ao usuário o que mudou.

- Migração apaga arquivos do processo antigo: mostre o plano e espere o ok antes de gravar.
- Nada é commitado sem o usuário pedir.
- Não pergunte o que o projeto já responde (`package.json`, README, CLAUDE.md, CI).

## 1. Situação do projeto

| O que existe | Caminho |
|---|---|
| `docs/.spec-system.json` com `sdd-5` | atualizar: passo 2 |
| `docs/.spec-system.json` com `sdd-4.0`, ou `docs/RULES.md` da v2 ou da v3 | migrar: passo 3 |
| nenhum dos dois | instalar: passo 2, e o passo 4 se já houver código |

Precisa de git e de Node 18 ou mais novo. O projeto não precisa ser em Node.

## 2. Instalar ou atualizar

```
node "${CLAUDE_SKILL_DIR}/scripts/instalar.mjs" .
```

Pode rodar quantas vezes quiser. Ele grava `scripts/specctl.mjs`, as skills `/spec-*`, o revisor, os hooks (somados aos que já existem), o bloco do `CLAUDE.md` e do `AGENTS.md` (só entre as marcas `sdd:`) e o manifesto. Memória, ajustes do manifesto e o resto desses arquivos ficam como estão. Em projeto do GitHub, grava também `.github/workflows/docs-gate.yml`; se o que está lá já usa o `specctl.mjs`, não mexe nele e avisa na saída.

**Codex.** O mesmo projeto serve aos dois: `.agents/skills` (lá se chama com `$spec`), `.codex/agents`, `.codex/hooks.json` e o `AGENTS.md` saem na mesma instalação. Avise o usuário de que o Codex só lê isso em projeto confiável e só roda hook depois que ele aprova uma vez, em `/hooks`; quando o kit muda um hook, ele pede de novo. Sem os hooks o ciclo funciona, mas o pedido do usuário não entra sozinho na SPEC. Não quer nada disso no projeto? `--sem-codex`.

Depois confira os comandos que ele descobriu, porque todo o ritmo da v5 depende deles:

1. Rode `arquivo` com um teste só, `rapida` e `suite` uma vez cada, anotando o tempo. O que estiver errado ou vazio, corrija: `instalar.mjs . --suite "..." --rapida "..." --arquivo "... {arquivos}" --tipos "..." --lint "..."`. No `--arquivo`, `{arquivos}` são os testes a rodar, `{pastas}` os pacotes (Go), `{nomes}` as classes (Java, C#) e `{cargo}` os alvos de cada pacote (Rust); `{nomes: --tests }` troca o separador.
2. `provas` precisa alcançar todos os arquivos de teste do projeto, e só eles.
3. `provas_lentas`: teste que sobe servidor, navegador ou banco. Fica fora das rodadas parciais e só roda na suíte completa.
4. Suíte que passa de 15 minutos: aumente `tempo_limite_min` no manifesto (o padrão é 20). Suíte que nem cabe na máquina: ponha em `--suite` o portão que o time roda antes de entregar, não o projeto inteiro.

Fora do modo automático, o Claude Code pede um ok a cada comando do `specctl`. Pergunte ao usuário se ele quer liberar só esse script neste projeto; se quiser, rode `instalar.mjs . --permitir`.

O `CLAUDE.md` precisa dizer o que é o projeto, a stack e os comandos do dia a dia. Falta algo? Complete a partir do README, abaixo do bloco.

## 3. Migrar da v2, v3, v4, v4.1 ou v4.2

São duas partes: a mecânica, que um script faz em segundos, e a reescrita da memória em regras com chave e prova, que você conduz com subagentes. A v5 funciona só com a primeira, mas é a segunda que dá o ganho: a leitura traz as regras certas em vez de trechos de texto, e os testes passam a citar o que provam.

### Parte mecânica

```
node "${CLAUDE_SKILL_DIR}/scripts/migrar.mjs" . --ver
```

`--ver` só mostra o plano. Ele recusa pasta com mudança não commitada e projeto com SPEC aberta na branch: feche cada uma com a versão antiga, ou acrescente `--guardar-abertas`, que as leva para `docs/future` com o contrato e o que já foi anotado. Mostre ao usuário o que sai, o que vira o quê e a lista "confira". Com o ok, rode sem `--ver`, numa branch própria.

O que acontece: cada item de "Estado atual" vira uma regra com chave; decisões, armadilhas e alternativas rejeitadas mantêm nome e origem; constituição e fluxos vão para a área `projeto`; cada programa continua em `docs/programs/<nome>.md`, com o seu texto e a lista agora refeita pela ferramenta; o roadmap vira a ordem das demandas, e o que dizia além disso vai para `docs/guides`; o aviso (claim) de SPEC que está em outra branch continua em `docs/claims`; SPECs planejadas viram demandas guardadas, com ordem, dependências, anotações de pesquisa, o jeito como cada critério era conferido e o id antigo; o journal e as provas de cada uma vão para `docs/future/<nome>/` e voltam para a pasta da SPEC no `open`; os links para o que mudou de lugar são refeitos. Hook que chegava ao `specctl` antigo sai, mesmo passando por um script do projeto; o workflow `docs-gate.yml` só é trocado se for igual ao que a v4, a v4.1 ou a v4.2 instalava. O resto de cada área fica como estava. `archive`, `discard`, guias e evidências continuam no lugar e continuam sendo lidos.

Projeto da v4.2 em inglês (`"lang": "en"`): os títulos e marcadores do kit passam para o português e o texto continua em inglês. Avise o usuário antes do ok de que a ferramenta e as skills da v5 só falam português. Na reescrita, as regras também ficam em inglês.

Depois:

1. Trate cada ponto da lista "confira". No `CLAUDE.md`, tire o que descreve o processo antigo (pastas, `state.md`, scripts que saíram) e deixe o que é do projeto; o que valer para qualquer mudança cabe em `docs/features/projeto.md`, uma regra por linha.
2. Acerte os scripts, testes e workflows que o plano listou: os que leem `docs/.spec-system.json` (as chaves mudaram de nome), os que chamam comando antigo do `specctl` e os que chamam um arquivo que saiu. Sem isso o CI e os scripts do projeto quebram. Rode os testes deles antes de commitar.
3. Confira os comandos de teste, como no passo 2, e o `tempo_limite_min`, se a suíte passa de 20 minutos. Commite. A reescrita parte desse commit.

### Reescrita

Diga ao usuário quantas áreas são e que isso gasta tokens de verdade (um subagente por lote, mais a conferência). Com o ok:

```
node "${CLAUDE_SKILL_DIR}/scripts/reescrever.mjs" preparar . --lotes 4
```

Um lote dá conta de umas 4 ou 5 áreas. Tudo acontece em `.reescrita/`, fora do git, e cada comando termina no próximo passo:

1. **Escrever.** Um subagente por lote, todos na mesma mensagem, cada um só com este pedido: "Leia `.reescrita/lote-<n>.md` e faça o que ele pede." `situacao` mostra quanto falta.
2. **`conferir`** acha regra sem origem, prova que não existe e trecho do texto antigo sem destino. Devolva cada erro a quem escreveu a área.
3. **`repetidas`** lista a mesma regra em duas áreas. Um subagente resolve.
4. **`suspeitas --revisores 3`** separa as regras que costumam calar uma exceção; três subagentes que não escreveram as conferem contra o código e corrigem.
5. **`amostra --revisores 2`** sorteia regras e mede quantas o código confirma. Mais de uma errada em vinte? Volte ao passo 4 com as áreas em que elas estão.
6. **`montar --ver`** e depois **`montar`**: grava as áreas, cita cada regra no teste que a prova e leva o texto antigo para o arquivo da SPEC de origem ou para `docs/guides/areas`, com os links refeitos (o que não tem mais destino vira texto) e uma linha na área que leva até ele. Nada se perde.

Rode a suíte do que foi tocado (fora de `docs/`, só entram comentários), mostre ao usuário o que os subagentes anotaram em `.reescrita/achados/` e só então commite, com a linha `Spec: livre, reescrita da memória` (os testes mudaram e nenhuma SPEC fechou), e apague `.reescrita/`. Confirme cada achado no código antes de apresentá-lo como defeito.

### SPEC que estava no meio do desenvolvimento

`--guardar-abertas` a deixa em `docs/future` com o id que tinha. Para continuar o trabalho, e não só lembrar dele:

1. Numa branch própria, a partir da principal já migrada: `node scripts/specctl.mjs open <nome em docs/future> --size G --areas a,b`. Ela volta com o id antigo (se ele já está em uso, ganha outro, e o antigo fica no cabeçalho), e a demanda guardada sai de `docs/future` nessa branch. Commite.
2. Traga o código que já existia: `git cherry-pick`, ou o merge da branch antiga seguido de `migrar.mjs . --restos`.
3. Um subagente escreve o registro, com este pedido: "Leia `${CLAUDE_SKILL_DIR}/templates/reescrita/CONTINUAR.md` e faça o que ele pede para a SPEC <id>; os arquivos antigos estão em <commit>:<pasta>." Contrato com os critérios antigos, provas por revisão, decisões e próximo passo, sem avançar o desenvolvimento.
4. Na branch, `node scripts/specctl.mjs announce` monta o aviso que vai para a principal, `docs/claims/<SPEC>.md`: é o registro de que ela está em desenvolvimento, e onde. Publique com o ok do usuário. A demanda em `docs/future` da principal, se precisar ficar, guarda só a ordem, as dependências, o id antigo e um link para o aviso.

### Branch antiga que chega depois

A migração já está na principal e alguém traz uma branch feita na versão antiga:

1. A partir da principal, crie uma branch e faça o merge da antiga. Conflito em arquivo do processo antigo que a v5 removeu: aceite o da branch, o próximo passo o converte. Conflito na SPEC em andamento: em `docs/active`, vale o da branch; em `docs/future`, o da principal.
2. `migrar.mjs . --restos` converte as SPECs e as áreas que voltaram no formato antigo, com o journal e as provas. Ele recusa documento com marca de conflito. Commite, e abra a SPEC com `open <nome>` para continuar.
3. Se ele disser que uma área voltou: `reescrever.mjs preparar . --ramo <branch antiga>` separa só o que a branch mudou, e o caminho é o mesmo da reescrita.

## 4. Memória inicial de um projeto que já tem código

Sem isso a v5 funciona, mas começa sem saber de nada. Combine com o usuário e faça numa branch própria.

1. **Recorte.** Olhe pastas, rotas, tabelas e testes, e proponha as áreas numa mensagem só: nome curto, uma frase e as pastas de cada uma. De 4 a 12 áreas servem à maioria dos projetos. Espere o ok.
2. **Leitura em paralelo.** Um subagente por área, todos na mesma mensagem, cada um dono de `docs/features/<area>.md`. Passe o formato abaixo e este pedido: "Leia o código e os testes destas pastas e registre o que o sistema faz hoje. Regra é comportamento que alguém poderia quebrar sem perceber, numa frase, com números e limites. De 5 a 20 regras, só o que o código confirma; o que parecer defeito, conte na resposta em vez de registrar como regra. Não escreva o que se vê batendo o olho no código. Na resposta, conte também por onde esta parte fala com o resto do projeto: chamada, fila, evento, tabela dividida ou serviço de fora, com arquivo e linha."
3. **Projeto inteiro.** Escreva você mesmo a área `projeto`. Ela entra em toda leitura, então cada linha precisa valer o espaço:
   - em `Regras vigentes`, 3 a 8 regras que valem em qualquer mudança (dinheiro em centavos, sem dependência nova, toda migração reversível);
   - em `Decisões arquiteturais ativas`, até 8 fluxos que cruzam áreas, os que mais quebram quando alguém mexe numa ponta só. Uma linha cada, com chave `fluxo-<nome>` e todas as áreas por onde passa: `- **fluxo-compra** — carrinho → pedidos → estoque → pagamento. O pagamento confirma por webhook; até lá o pedido fica pendente e o estoque, reservado.` Monte com o que os subagentes contaram e confirme cada passagem no código; README e comentário envelhecem. Passagem com defeito vai para o usuário, no item 5. Nada cruza áreas? Não invente.
4. `node scripts/specctl.mjs lint --fix` gera o índice e aponta o que ficou fora do formato.
5. Mostre ao usuário o que os subagentes acharam estranho. Costuma ser a parte mais valiosa.

Projeto que já tem áreas e nenhum `fluxo-` em `projeto` (instalação antiga da v5, ou migração sem `ARCHITECTURE.md`): ofereça registrar só os fluxos.

```
# Feature: pedidos

**Keywords:** pedido, compra, carrinho
**Arquivos principais:** src/orders.js, src/cart/**
**Resumo:** Ciclo do pedido, da criação à entrega.

## Regras vigentes

- **prazo-devolucao** — Devolução aceita até 30 dias depois da entrega; o 30º dia vale inteiro.

## Decisões arquiteturais ativas

- **preco-congelado** — O pedido guarda o preço da hora da compra. Trade-off: fica maior, mas não muda com o catálogo.

## Gotchas

- **frete-em-dia-util** — A previsão conta dia útil; o prazo de devolução, dia corrido.

## Alternativas consideradas e rejeitadas

- **recalcular-no-reembolso** — O cupom pode ter vencido, e o valor não bateria com o cobrado.
```

## 5. Ajustes que valem uma conversa

Ficam em `docs/.spec-system.json`. Diga ao usuário quais você mudou e por quê.

| Chave | Padrão | Para que serve |
|---|---|---|
| `areas_sensiveis` | vazio | áreas em que toda SPEC de porte M passa por revisão independente. Sugira as que mexem com dinheiro, permissão ou dado pessoal |
| `aprovacao` | `autonoma` | `usuario` faz a ferramenta esperar o ok dele no contrato, nos portes M e G |
| `commit` | `automatico` | `manual` deixa o commit do fechamento com o usuário |
| `commit_rodape` | vazio | linhas fixas no fim de cada commit |
| `ramos_protegidos` | main, master, develop | onde uma SPEC nunca é aberta nem fechada direto |
| `desafio` | 40 s, 80 quebras | quebra o código de propósito para medir os testes. `{"segundos": 0}` desliga |
| `tempo_limite_min` | 20 | corta um comando de teste travado |

## 6. Entrega

Conte ao usuário, em poucas linhas: o que foi instalado, os comandos de teste com o tempo de cada um, quantas áreas e regras existem, o que ele precisa decidir. Ofereça o commit (mensagem com a linha `Spec: livre, instalação do SDD v5`). Se o projeto usa GitHub, sugira exigir o check `docs-gate` na branch principal: é ele que barra SPEC aberta, código sem SPEC, regra que não chegou à área, índice velho e dependência que não existe.

Para começar: `/spec <demanda>` faz o ciclo inteiro. Para ir etapa por etapa, com você no controle entre elas: `/spec-open`, `/spec-plan`, `/spec-build`, `/spec-test`, `/spec-close`. Os hooks passam a valer na próxima sessão. Projeto que tinha a v5 com os comandos em português: `abrir`, `fechar`, `--porte` e os outros continuam funcionando no `specctl`, e os `/spec-abrir`, `/spec-fechar` que já estavam lá viraram atalhos para os novos; quem não os quiser mais pode apagar essas pastas.
