# Spec System SDD

O Spec System SDD é um kit de *Spec-Driven Development* para desenvolver software com IA a partir de especificações versionadas no mesmo repositório do código. Foi criado por **Danilo Pimentel**.

A ideia central: os arquivos Markdown de `docs/` são a fonte da verdade do projeto. Eles dizem o que o sistema faz, por que faz assim e o que já deu errado. O código os cumpre. Toda mudança de comportamento passa por uma SPEC, com abertura, levantamento, desenvolvimento, teste e fechamento, e o que se aprende nela volta para a memória do projeto.

Este repositório é um fork de [danilo-pimentel/spec-system-sdd](https://github.com/danilo-pimentel/spec-system-sdd). Ele acompanha a v5 original e acrescenta a [migração da v4.2](#projeto-na-v42), versão que só existiu aqui, e correções para Linux e macOS.

A versão atual é a **5.0**. Funciona no **Claude Code** e no **Codex**, com a mesma memória e a mesma ferramenta, em projeto de qualquer linguagem. A ferramenta é a `scripts/specctl.mjs`, uma CLI Node.js sem dependências npm.

## Para que serve

Quem desenvolve com IA conhece a cena. Cada sessão começa do zero: o modelo relê o código para descobrir o que já se sabia, repete um caminho que já tinha dado errado, quebra uma regra que ninguém escreveu e, às vezes, entrega menos do que foi pedido sem avisar. Quanto maior o projeto, mais caro isso fica.

O SDD guarda esse conhecimento em arquivos curtos, ao lado do código. O modelo passa por eles antes de mexer em qualquer coisa e os atualiza no fim.

| Sem SDD | Com SDD |
| --- | --- |
| A sessão nova procura no código o que o sistema faz. | A sessão recebe o mapa das áreas e só as regras das que vai tocar. |
| O motivo de uma decisão fica na conversa, que se perde. | O motivo fica na SPEC, e dá para perguntar de onde cada regra veio. |
| "Pronto" é a palavra do modelo. | A SPEC só fecha com um teste para cada regra do contrato. |
| O escopo pode encolher em silêncio. | Tirar uma linha do contrato exige a frase de quem pediu. |
| Trocar de sessão, de pessoa ou de ferramenta é recomeçar. | O trabalho continua do ponto em que parou, no Claude Code ou no Codex. |

## Quanto se ganha

**Num projeto grande, a mesma demanda saiu em menos da metade do tempo, com 64% menos tokens lidos e 59% menos custo, com qualidade equivalente.**

**E o ganho cresce com o uso: quanto maior o projeto e quanto mais documentação no padrão do kit, melhor ele fica.** É a conclusão do nosso benchmark, explicada [logo abaixo](#quanto-mais-se-usa-melhor-fica).

O teste refez uma demanda grande de um projeto real, com 1,4 milhão de linhas de código, mais de 2 mil arquivos-fonte e 274 SPECs encerradas. Cada lado partiu do mesmo código, com o mesmo pedido e o mesmo modelo (Claude Opus 5.6), e foi sozinho até o fim. "Sem SDD" é o projeto sem nenhuma documentação, só com o código e os comentários dele.

| | Sem SDD | SDD v4.1 | SDD v5 | v5 contra sem SDD |
| --- | --- | --- | --- | --- |
| Tempo até a entrega | 161 min | 127 min | **74 min** | **−54%** |
| Tokens lidos | 86,3 milhões | 46,2 milhões | **31,0 milhões** | **−64%** |
| Tokens gerados | 740 mil | 459 mil | **311 mil** | **−58%** |
| Custo, pela tabela da API | US$ 49,01 | US$ 30,99 | **US$ 20,28** | **−59%** |
| Testes ocultos aprovados, de 35 | 34 | 33 a 35 | 32 a 34 | de 0 a 2 a menos |
| Defeitos graves na revisão às cegas | 1 | nenhum na primeira revisão, 1 na segunda | nenhum | – |

O tempo e os tokens dos kits já incluem abrir, documentar e fechar a SPEC, além dos subagentes e do revisor.

- **De onde vem o ganho.** Ao abrir a SPEC, o modelo recebe as regras das áreas certas e para de procurar. A v5 começou a escrever código aos 12 minutos; a v4.1, aos 43.
- **O ganho medido é de velocidade e de custo, não de acerto.** Nos testes ocultos, a v5 ficou de zero a dois atrás do lado sem SDD. Na revisão às cegas, não teve defeito grave.

### Quanto mais se usa, melhor fica

Cada SPEC encerrada deixa na memória as regras, as decisões e as armadilhas que descobriu, já no formato que a próxima vai ler. O kit trabalha para a demanda de hoje e prepara a seguinte. Três resultados do benchmark apontam na mesma direção:

**1. Quanto maior o projeto, maior o ganho.** O que o SDD poupa é a procura, e ela cresce com o código.

| Projeto | Tempo da v5 contra trabalhar sem SDD | Custo |
| --- | --- | --- |
| Pequeno, 700 linhas | 26% a mais | 26% a mais |
| Grande, 1,4 milhão de linhas | **54% a menos** | **59% a menos** |

**2. Quanto mais documentação no padrão, maior o ganho.** A mesma demanda do projeto grande, mudando o que o modelo tinha para ler:

| O que o modelo tinha | Tempo | Tokens lidos | Custo |
| --- | --- | --- | --- |
| Só o código | 161 min | 86,3 milhões | US$ 49,01 |
| Um resumo das regras em Markdown, sem kit | 135 min | 59,5 milhões | US$ 37,86 |
| v5, com a documentação completa ainda em texto corrido | 110 min | 49,7 milhões | US$ 33,63 |
| **v5, com a mesma documentação no padrão dela** | **74 min** | **31,0 milhões** | **US$ 20,28** |

Entre as duas últimas linhas, o kit é o mesmo e a documentação é a mesma, só que reescrita e conferida no padrão da v5. Isso valeu 33% do tempo e 40% do custo.

**3. A memória cresce sem pesar.** A leitura é em camadas. Num teste com 40 áreas e 1.000 regras, a sessão começou com 4 mil caracteres, e abrir uma SPEC em três áreas mostrou 15 mil. As outras 37 áreas nem foram lidas.

Projeto que usa a v5 desde o começo chega a esse padrão sozinho, SPEC a SPEC. Quem traz uma documentação antiga pode reescrevê-la de uma vez: no projeto grande, com 12 MB de documentos, isso custou US$ 267 e umas duas horas, uma vez só, fora das tabelas.

### Em projeto pequeno

Aqui o SDD não acelera. Em seis tarefas numa loja de 700 linhas, todos os lados passaram em todos os testes ocultos, e a v5 gastou cerca de 1,3 vez o tempo e o custo de trabalhar sem kit:

| Soma das seis tarefas | Sem SDD | SDD v4.1 | SDD v5 |
| --- | --- | --- | --- |
| Tempo | 51 min | 91 min | 65 min |
| Custo, pela tabela da API | US$ 14,06 | US$ 28,90 | US$ 17,73 |

Num código desse tamanho o modelo lê tudo em um minuto, e não há busca a poupar. O que se compra ali é a memória: cada regra com o seu teste, cada decisão com o seu motivo. É ela que rende quando o projeto cresce.

### Como foi medido, e o que isso não prova

- **Testes ocultos.** São 35, que os agentes não conheciam: 18 adaptados da entrega original e 17 escritos só a partir do pedido. Onde há dois números, o menor segue o pedido ao pé da letra e o maior aceita outra leitura razoável dele.
- **Revisão às cegas.** Os revisores receberam as entregas embaralhadas, sem saber de quem eram. Foram duas rodadas: o lado sem SDD só entrou na primeira, a v5 da tabela só na segunda, e a v4.1 nas duas.
- **Tokens lidos** somam tudo o que entrou no modelo a cada chamada, quase tudo vindo do cache.
- **No projeto grande, é uma execução por lado, numa demanda só.** A distância é grande para ser acaso, mas o número exato pode mudar em outra demanda.
- **O ganho crescente é conclusão, não medida direta.** Ele vem da comparação entre projetos e entre documentações. Não acompanhamos um mesmo projeto por meses.
- **A v5 foi corrigida no meio do caminho.** Na primeira tentativa, na mesma demanda, ela levou 159 min e custou US$ 67,30, mais que todos os outros lados. O teste mostrou o que estava errado, e a tabela traz o resultado depois da correção.
- **Os lados não rodaram todos ao mesmo tempo.** A pausa que a v4.1 teve por limite de uso foi descontada.

As medições são de dezembro de 2026.

## O que a v5 garante

- **O contrato só diminui com a palavra do usuário.** Cada SPEC tem um contrato, com uma linha por regra que nasce, muda ou morre. Depois de lacrado, tirar uma linha exige a frase de quem pediu.
- **Regra sem teste não fecha.** Cada regra tem uma chave, `area/nome`, e o teste que a prova cita essa chave. A ferramenta confere.
- **A memória não se contradiz.** No fechamento, a regra mudada substitui a antiga na área. Ela não entra embaixo da velha.
- **Leitura em camadas.** A sessão começa com uma linha por área. Ao abrir uma SPEC, entram as regras das áreas tocadas. Só depois vêm as SPECs encerradas que falam do assunto, com arquivo e linha.
- **Teste na hora certa.** Durante o trabalho roda só o que a mudança afeta. A suíte completa roda no fechamento, uma vez por versão do código.
- **Testes postos à prova.** O fechamento quebra o código de propósito e mostra o que os testes não perceberam.
- **Trabalho em paralelo.** Em demanda grande, subagentes mapeiam o código, executam tarefas independentes e fazem a revisão.
- **O porquê fica guardado.** O journal da SPEC registra pedidos, decisões e descobertas, e `specctl why <area/regra>` diz de onde uma regra veio.

## Versões

| Branch | Conteúdo |
| --- | --- |
| `main` | Versão atual: a [`v5`](https://github.com/danilo-pimentel/spec-system-sdd/tree/v5) original, com contrato lacrado, regra ligada ao teste, Claude Code e Codex e migração das versões anteriores, mais o que este fork acrescenta. |
| [`v4.1`](https://github.com/danilo-pimentel/spec-system-sdd/tree/v4.1) | Versão 4.1, com `close`, `log` e `check`, e as oito skills do pipeline de PRD e TechSpec. |
| [`v4`](https://github.com/danilo-pimentel/spec-system-sdd/tree/v4) | Versão 4 original, com `specctl.mjs`, journal e hooks. |
| [`v3`](https://github.com/danilo-pimentel/spec-system-sdd/tree/v3) | Versão 3, com `state.md`, `memory.md` e scripts em shell. |

A v5 usa o schema de manifesto `sdd-5`, e a CLI informa `5.0.0`.

## Instalação

### 1. Confira o que é preciso

Git, Node.js 18 ou superior e o [Claude Code](https://code.claude.com/docs/en/quickstart) ou o Codex. No Windows, o Git for Windows já traz o Git Bash.

```text
git --version
node --version
```

### 2. Instale o kit na máquina

```sh
git clone https://github.com/aliothbl/spec-system-sdd.git
node spec-system-sdd/spec-system-init/scripts/instalar.mjs --global
```

O comando deixa o `/spec-system-init` disponível em todos os seus projetos no Claude Code e, se houver Codex na máquina, o `$spec-system-init` nele. Se já existir uma versão do kit no lugar, ela é guardada em `skills-guardadas/`, ao lado da pasta `skills`, com a data no nome. Para atualizar, rode `git pull` no clone e repita o comando.

### 3. Leve o SDD para um projeto

Abra uma sessão nova na raiz do projeto, que precisa ser um repositório Git, e peça:

```text
/spec-system-init
```

O mesmo comando serve para todas as situações:

| Estado do projeto | O que acontece |
| --- | --- |
| Projeto novo | Instala a CLI, as skills `/spec-*`, o revisor, os hooks e o manifesto. |
| Projeto com código | Instala do mesmo jeito e propõe levantar a memória inicial, com um subagente por área, mais os fluxos que cruzam áreas (pedido → pagamento → estoque), um por linha na área `projeto`. |
| Projeto na v2, v3, v4, v4.1 ou v4.2 | Mostra o plano de migração e espera o seu ok antes de gravar. |
| Projeto na v5 | Atualiza o que é do kit e preserva a memória e os seus ajustes. |

O instalador só escreve no que é dele. Em `CLAUDE.md` e `AGENTS.md`, mexe apenas entre as marcas `sdd:`, e os hooks são somados aos que já existem. Nada é commitado sem o seu pedido. Os hooks passam a valer na sessão seguinte.

Prefere rodar direto, sem o assistente? Na raiz do projeto, com `<kit>` no lugar da pasta `spec-system-init` do clone:

| Para | Comando |
| --- | --- |
| Instalar ou atualizar | `node <kit>/scripts/instalar.mjs .` |
| Instalar sem os arquivos do Codex | `node <kit>/scripts/instalar.mjs . --sem-codex` |
| Ver o plano de migração, sem mudar nada | `node <kit>/scripts/migrar.mjs . --ver` |
| Migrar | `node <kit>/scripts/migrar.mjs .` |
| Migrar com SPEC aberta, guardando-a para depois | `node <kit>/scripts/migrar.mjs . --guardar-abertas` |
| Converter o que uma branch antiga trouxe no merge | `node <kit>/scripts/migrar.mjs . --restos` |

### 4. Confira os comandos de teste

O ritmo da v5 depende deles. O instalador descobre o que consegue e grava em `docs/.spec-system.json`. Rode cada um uma vez e corrija o que estiver errado ou vazio:

```sh
node <kit>/scripts/instalar.mjs . --suite "npm test" --arquivo "node --test {arquivos}" --lint "npm run lint"
```

Em `--arquivo`, `{arquivos}` são os testes a rodar, `{pastas}` os pacotes (Go), `{nomes}` as classes (Java e C#) e `{cargo}` os alvos de cada pacote (Rust).

Em projeto do GitHub, a instalação também grava `.github/workflows/docs-gate.yml`. Ele confere, em cada pull request, se a SPEC fechou, se cada regra tem teste e se a memória está em ordem. Para que barre o merge, torne esse check obrigatório na proteção da branch principal.

## Uso no dia a dia

| Você quer | Claude Code | Codex |
| --- | --- | --- |
| Entregar uma demanda do começo ao fim | `/spec <o que precisa ser feito>` | `$spec <o que precisa ser feito>` |
| Continuar de onde parou | `/spec` | `$spec` |
| Controlar cada etapa | `/spec-open`, `/spec-plan`, `/spec-build`, `/spec-test`, `/spec-close` | os mesmos nomes, com `$` |
| Saber se a SPEC já pode fechar, sem fechar | `/spec-close --dry` | `$spec-close --dry` |

Pedir em português, sem comando nenhum, também funciona: o `CLAUDE.md` e o `AGENTS.md` do projeto ensinam o ciclo ao modelo.

```text
/spec Dar 5% de desconto em pedidos com 10 itens ou mais
```

1. **Abertura.** Cria a branch e a SPEC, guarda o pedido e mostra as regras das áreas envolvidas.
2. **Levantamento.** Escreve e lacra o contrato, com os números e os limites:

   ```text
   nova pedidos/desconto-por-quantidade: Pedido com 10 itens ou mais ganha 5% de desconto; com 9, nenhum
   ```

   `nova` cria uma regra, `muda` troca o texto de uma que existe, `remove` a tira, `vale` exige prova de uma que já existia e `entrega` cobre o que não vira regra.
3. **Desenvolvimento.** Escreve código e testes juntos. O teste cita a chave `pedidos/desconto-por-quantidade`.
4. **Teste.** Roda só o que a mudança afeta e diz o que falta provar.
5. **Fechamento.** Roda a suíte completa, confere as provas, leva as regras e as decisões para `docs/features/pedidos.md`, arquiva a SPEC e faz o commit. Se faltar algo, diz tudo de uma vez e não grava nada na memória.

No fim, o modelo conta o que passou a valer e o que decidiu sem você. Merge, push e pull request só acontecem com o seu ok.

### Porte

| Porte | Quando | O que muda no processo |
| --- | --- | --- |
| **P** | Um comportamento, uma área. | Contrato curto e fechamento direto. |
| **M** | Várias regras ou contrato novo. | O mesmo ciclo. Área marcada como sensível passa por revisão independente. |
| **G** | Módulo novo, várias áreas ou mudança difícil de desfazer. | Mapa do código por subagentes, desenho, tarefas em paralelo e revisão independente. |

Na demanda grande, requisitos, projeto técnico e tarefas ficam num documento só, o `main.md` da SPEC.

### Várias SPECs em sequência

Demanda que não cabe numa SPEC vira um programa. Cada fatia fica guardada em `docs/future`, com a ordem e as dependências, até ser aberta:

```sh
node scripts/specctl.mjs save cobranca-api --program cobranca --order 2 --depends cobranca-esquema - <<'FIM'
a API de cobrança, em cima do esquema novo
FIM
```

A ferramenta mantém um arquivo curto por programa, `docs/programs/cobranca.md`, para saber o que falta sem abrir nenhuma SPEC:

```text
- [x] cobranca-esquema · SPEC-20260105-0930
  as tabelas novas de cobrança
- [ ] cobranca-api · depois de cobranca-esquema
  a API de cobrança, em cima do esquema novo
```

A lista é refeita quando uma SPEC é guardada, aberta, fechada ou descartada. O objetivo e as decisões do programa se escrevem no mesmo arquivo, fora das marcas, e ela não mexe neles. Duas SPECs do programa podem fechar em branches paralelas sem conflito nesse arquivo.

`status` mostra quantas fecharam, o que está em desenvolvimento, o que está livre e o que espera outra. Quando uma SPEC fecha, a que dependia dela fica livre sozinha. Quem trabalha em outro clone vê o que está em andamento pelos avisos de `docs/claims`, publicados com `announce`.

### No Codex

Na primeira vez, o Codex pede que você marque o projeto como confiável e aprove os hooks, em `/hooks`. Sem os hooks o ciclo funciona, mas o seu pedido não entra sozinho na SPEC. Se o kit mudar um hook, ele pede a aprovação de novo.

## O que fica no projeto

| Caminho | Função |
| --- | --- |
| `docs/features/<area>.md` | A memória: regras em vigor, decisões, armadilhas e caminhos rejeitados. |
| `docs/INDEX.md` | Uma linha por área, gerada pela ferramenta. |
| `docs/active/<SPEC>/` | A SPEC aberta: `main.md`, com pedido, contrato, desenho e tarefas, e `journal.md`, com o que aconteceu e por quê. |
| `docs/future/`, `docs/archive/`, `docs/discard/` | Demandas guardadas, SPECs fechadas e descartadas. |
| `docs/programs/<nome>.md` | As SPECs de um mesmo objetivo: o que fechou, o que falta e o que cada uma espera. |
| `docs/claims/` | Avisos de SPEC em desenvolvimento, para quem trabalha em outro clone. |
| `docs/.spec-system.json` | Comandos de teste e ajustes. |
| `scripts/specctl.mjs` | A ferramenta. |
| `CLAUDE.md` e `.claude/` | Processo, comandos, revisor e hooks do Claude Code. |
| `AGENTS.md`, `.agents/` e `.codex/` | O mesmo, para o Codex. |

## Ajustes

Ficam em `docs/.spec-system.json`.

| Chave | Efeito |
| --- | --- |
| `comandos` | Como rodar a suíte, um teste só, tipos e lint. |
| `areas_sensiveis` | Áreas em que toda SPEC média passa por revisão independente. |
| `aprovacao: "usuario"` | O contrato espera o seu ok antes do código, nos portes M e G. |
| `commit: "manual"` | O commit do fechamento fica com você. |
| `desafio: {"segundos": 0}` | Desliga a quebra proposital do código. |
| `tempo_limite_min` | Quanto um comando de teste pode demorar antes de ser interrompido. O padrão é 20. |
| `provas_lentas` | Testes que só correm na suíte completa. |

## Comandos da ferramenta

`node scripts/specctl.mjs <comando>`. Use `help <comando>` para ver o formato e o que cada um confere.

| Comando | Para |
| --- | --- |
| `status` | Ver onde a SPEC parou e o próximo passo. |
| `context <área>` ou `context "<assunto>"` | Ler as regras de uma área, ou o que já se escreveu sobre um assunto. |
| `search <palavras>` | Achar qualquer coisa em `docs/`, com arquivo e linhas. |
| `why <area/regra>` | Saber de onde uma regra veio e o que cada SPEC registrou sobre ela. |
| `note "decisão: <o quê, e por quê>"` | Guardar no journal o que explica o caminho. |
| `save <nome>` | Anotar uma demanda para depois. Com `--program <nome>`, dentro de um programa. |
| `postpone <regra> --quote "<frase>"` | Tirar algo do contrato, com a palavra do usuário. |
| `announce` | Anunciar a SPEC na branch principal, para quem trabalha em outro clone. |
| `pause` e `discard` | Parar uma SPEC, guardando o que se aprendeu. |
| `lint` | Conferir a memória: formato, índice e dependências. |

Os nomes em português das primeiras instalações da v5 (`abrir`, `fechar`, `--porte` e os outros) continuam valendo.

## Migração das versões anteriores

A migração tem duas partes:

1. **`migrar.mjs`** faz a parte mecânica: cada item de memória vira regra, decisão ou armadilha com chave, e as SPECs encerradas continuam no lugar e continuam sendo lidas. Cada programa continua em `docs/programs`, com o seu texto e a lista refeita. O roadmap vira a ordem das demandas, e o que dizia além disso vai para `docs/guides`. O aviso de SPEC em andamento noutra branch é mantido. SPEC que não terminou leva o journal e as provas para `docs/future/<nome>/`, e eles voltam com ela quando for aberta. Workflow que o projeto ajustou fica como está. O plano lista os scripts e testes do projeto que ainda dependem do formato antigo. O script não grava em pasta com mudança pendente e não faz commit.
2. **`reescrever.mjs`** conduz a segunda parte, com subagentes: divide as áreas em lotes, transforma o texto corrido em regras com prova, aponta repetidas e suspeitas e só então grava. É o que deixa a memória como se tivesse nascido na v5.

O passo a passo, incluindo SPEC que estava no meio do desenvolvimento e branch antiga que chega depois, está no [SKILL.md](spec-system-init/SKILL.md).

A v5 não usa as skills do pipeline da v4.1 nem o agente `task-reviewer`: o ciclo dela já cobre esse trabalho.

### Projeto na v4.2

A v4.2 só existiu neste fork. Ela escrevia em inglês nos projetos com `"lang": "en"` e chamava as skills do pipeline de `sdd-*`. O migrador lê os dois idiomas e o comando é o mesmo. O que muda para o projeto em inglês:

- os títulos e marcadores do kit passam para o português, porque a v5 só escreve neles;
- o texto do projeto continua em inglês, como estava;
- as mensagens da ferramenta e as skills `/spec-*` passam a ser em português.

As skills `sdd-*`, o agente `sdd-task-reviewer` e o `docs-gate.yml` da v4.2 saem ou são trocados só se o projeto não os alterou.

## Mexer no kit

Os testes não precisam de instalação. Cada um monta um projeto descartável, com Git de verdade.

```sh
cd spec-system-init/testes
node --test
```

## Autoria

**Danilo Pimentel** criou e mantém o kit: o ciclo de vida das SPECs, os mecanismos de verificação e a CLI `specctl.mjs`.

## Referência do pacote

- [Skill de instalação, atualização e migração](spec-system-init/SKILL.md)
- [O processo, como o modelo o lê no projeto](spec-system-init/templates/CLAUDE.bloco.md)
- [Skill `/spec`](spec-system-init/templates/skills/spec/MODELO.md)
- [Revisor independente](spec-system-init/templates/agents/spec-revisor.md)
- [CLI `specctl.mjs`](spec-system-init/templates/scripts/specctl.mjs)
