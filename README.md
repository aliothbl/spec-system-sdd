# Spec System SDD

O Spec System SDD é um kit de *Spec-Driven Development* para desenvolver software com IA a partir de especificações versionadas no mesmo repositório do código. Foi criado por **Danilo Pimentel**.

A ideia central: os arquivos Markdown de `docs/` são a fonte da verdade do projeto. Eles dizem o que o sistema faz, por que faz assim e o que já deu errado. O código os cumpre. Toda mudança de comportamento passa por uma SPEC, com abertura, levantamento, desenvolvimento, teste e fechamento, e o que se aprende nela volta para a memória do projeto.

A versão atual é a **5.0**. Funciona no **Claude Code** e no **Codex**, com a mesma memória e a mesma ferramenta, em projeto de qualquer linguagem. A ferramenta é a `scripts/specctl.mjs`, uma CLI Node.js sem dependências npm.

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
| `main` e [`v5`](https://github.com/danilo-pimentel/spec-system-sdd/tree/v5) | Versão atual. Contrato lacrado, regra ligada ao teste, Claude Code e Codex, migração das versões anteriores. |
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
git clone https://github.com/danilo-pimentel/spec-system-sdd.git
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
| Projeto na v2, v3, v4 ou v4.1 | Mostra o plano de migração e espera o seu ok antes de gravar. |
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

1. **`migrar.mjs`** faz a parte mecânica: cada item de memória vira regra, decisão ou armadilha com chave, e as SPECs encerradas continuam no lugar e continuam sendo lidas. Cada programa continua em `docs/programs`, com o seu texto e a lista refeita. O roadmap vira a ordem das demandas, e o que dizia além disso vai para `docs/guides`. O aviso de SPEC em andamento noutra branch é mantido. O script não grava em pasta com mudança pendente e não faz commit.
2. **`reescrever.mjs`** conduz a segunda parte, com subagentes: divide as áreas em lotes, transforma o texto corrido em regras com prova, aponta repetidas e suspeitas e só então grava. É o que deixa a memória como se tivesse nascido na v5.

O passo a passo, incluindo SPEC que estava no meio do desenvolvimento e branch antiga que chega depois, está no [SKILL.md](spec-system-init/SKILL.md).

A v5 não usa as skills do pipeline da v4.1 nem o agente `task-reviewer`: o ciclo dela já cobre esse trabalho.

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
