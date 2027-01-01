import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseArea } from '../templates/scripts/specctl.mjs';
import { cleanEntry, futureText, migrate, migrateArea, oldVersion, readArchitecture, readNote, readPrinciples, programText, roadmapSaysMore, roadmapText } from '../scripts/migrar.mjs';
import { has, lacks, run } from './apoio.mjs';

const AREA_V4 = `# Feature: pedidos

**Keywords:** pedido, compra
**Arquivos principais:**
  - src/pedidos.js — cria, paga, entrega
  - src/fila/
**Resumo:** Ciclo do pedido.

## Specs desta feature

### Concluídas

- SPEC-20260101-1000-a | 2026-01-01 | \`abc\` | A

## Estado atual

O pedido nasce em memória e vive até a entrega.

- Prazo de devolução: 30 dias.
- **Cancelar:** só antes do envio.
  - pago devolve o dinheiro
  - criado só some

| status | próximo |
|---|---|
| created | paid |

### Delta de estado (SPEC-20260202-0900-prazo, 2026-02-02 09:30)

- Prazo de devolução: 45 dias.

## Decisões arquiteturais ativas

- DEC-20260101-1000-itens-com-valor-pago [ativa] (SPEC-20260101-1000-a) — O pedido congela o preço. Trade-off: fica maior.
- DEC-20260101-1001-banco-unico [obsoleta → DEC-x] (bootstrap) — Um banco só.

## Alternativas consideradas e rejeitadas

- SPEC-20260101-1000-a | recalcular na hora — rejeitada em 2026-01-01 10:20. O cupom pode ter vencido.

## Gotchas

- bootstrap | itens repetidos (2026-01-01 09:00) — São recusados. (citado por: SPEC-20260202-0900-prazo)

## Zona protegida

Não mexa em src/legado.
`;

describe('áreas da v4', () => {
  const { text, counts, doubts, retired, others } = migrateArea('pedidos', AREA_V4, { isDir: (file) => file.startsWith('src/fila') });
  const area = parseArea('pedidos', text);
  it('tópico vira regra com chave, com o que estava recuado junto', () => {
    assert.deepEqual(area.problems, []);
    assert.deepEqual([...area.rules.keys()], ['prazo-devolucao-30-dias', 'cancelar', 'prazo-devolucao-45-dias']);
    assert.equal(area.rules.get('cancelar').text, 'Cancelar: só antes do envio.; pago devolve o dinheiro; criado só some');
    assert.equal(area.rules.get('prazo-devolucao-45-dias').spec, 'SPEC-20260202-0900');
    has(doubts.join(), 'pedidos/prazo-devolucao-30-dias e pedidos/prazo-devolucao-45-dias (mais nova, SPEC-20260202-0900) falam do mesmo assunto');
    assert.equal(doubts.length, 1);
  });
  it('texto corrido e tabela continuam legíveis, sem virar regra', () => {
    has(area.legacy, 'O pedido nasce em memória', '| created | paid |');
    lacks(area.legacy, 'Delta de estado', 'Prazo');
  });
  it('decisões, armadilhas e rejeitados mantêm nome e origem; o que foi substituído sai', () => {
    assert.equal(retired, 1);
    assert.deepEqual(counts, { regras: 3, decisões: 1, armadilhas: 1, rejeitados: 1 });
    has(text, '- **itens-com-valor-pago** — O pedido congela o preço. Trade-off: fica maior. (SPEC-20260101-1000)', '- **recalcular-hora** — recalcular na hora: O cupom pode ter vencido. (SPEC-20260101-1000)', '- **itens-repetidos** — itens repetidos: São recusados.');
    lacks(text, 'citado por', 'Um banco só');
  });
  it('arquivos numa linha, pasta como padrão, e seção própria mantida', () => {
    assert.deepEqual(area.files, ['src/pedidos.js', 'src/fila/**']);
    assert.deepEqual(others, ['Zona protegida']);
    assert.deepEqual([...new Set(area.prose.map(({ section }) => section))], ['Estado atual', 'Zona protegida']);
    lacks(text, 'Specs desta feature');
  });
});

describe('notas da v3', () => {
  it('decisão, rejeitado e armadilha', () => {
    assert.deepEqual(readNote('**relogio-injetavel** (origem: SPEC-20260101-1000, 2026-01-01 10:00) — O relógio é injetado.'), { name: 'relogio-injetavel', body: 'O relógio é injetado.', spec: 'SPEC-20260101-1000' });
    assert.deepEqual(readNote('**um framework web** — rejeitado antes do bootstrap (2026-01-01 10:00). Zero dependências.'), { name: 'um framework web', body: 'Zero dependências.', spec: null });
    assert.deepEqual(readNote('**fila** — rejeitado em SPEC-20260101-1000 (2026-01-01 10:58). Dois avisos.'), { name: 'fila', body: 'Dois avisos.', spec: 'SPEC-20260101-1000' });
    assert.deepEqual(readNote('**quarentena** (2026-01-01 10:00, bootstrap) — Aparece só em `quarantined`.'), { name: 'quarentena', body: 'Aparece só em `quarantined`.', spec: null });
    const long = '**Ações externas**: `actions/checkout@v4`, `Swatinem/rust-cache@v2` e `EmbarkStudios/cargo-deny-action@v2`, por versão maior (conferido em 2026-10-14) — o sha256 fica para depois.';
    assert.deepEqual(readNote(long), { name: '', body: long, spec: null });
    assert.equal(readNote('**velha** (origem: SPEC-20260101-1000, 2026-01-01 10:00) [obsoleta desde 2026-02-01 10:00, substituída por SPEC-20260201-1000]'), null);
  });
});

describe('o resto da memória', () => {
  it('constituição e mapa de arquitetura', () => {
    assert.deepEqual(readPrinciples('# C\n\n<!-- - P-9 — exemplo -->\n- P-1 — Toda migração é reversível (bootstrap, 2026-07-02)\n- Dinheiro em centavos.\n'), [
      { slug: 'toda-migracao-reversivel', text: 'Toda migração é reversível (bootstrap, 2026-07-02)' },
      { slug: 'dinheiro-centavos', text: 'Dinheiro em centavos.' },
    ]);
    const { map, flows, loose } = readArchitecture('# A\n\n> nota\n\n## Mapa\n\n| Região (path) | Feature | Nota |\n|---|---|---|\n| `src/auth/` | api/auth | x |\n| scripts/ | (sem feature) | y |\n\n## Fluxos transversais\n\n- Compra: web → api\n');
    assert.deepEqual([map, flows, loose], [[{ region: 'src/auth/', area: 'api/auth' }], ['Compra: web → api'], []]);
  });
  it('CLAUDE.md perde o processo antigo e guarda o que é do projeto', () => {
    const v3 = cleanEntry('# CLAUDE.md — loja\n\n> **Posicionamento obrigatório** x\n\n---\n\n## AVISO IMPERATIVO PRA IA — LER PRIMEIRO\n\nSPEC-driven v3\n\n### Primeira ação\n\n1. ler\n\n---\n\n## Stack\n\n**Node**\n\n## Arquitetura\n\n_(resumo rápido da arquitetura. Se crescer, mover.)_\n\n## Convenções minhas\n\n- tabs\n');
    assert.equal(v3, '# loja\n\n## Stack\n\n**Node**\n\n## Convenções minhas\n\n- tabs\n');
    const v4 = cleanEntry('# CLAUDE.md — loja\n\n> Regra dura de posicionamento: x\n\n## HARD BANS (TIER-0) — valem\n\n1. x\n\n## Comandos\n\n- npm test\n\nLabels `test/typecheck/lint/dev/e2e` espelhados\n\n<!-- projeto:início -->\n## Projeto\n\nLoja.\n<!-- projeto:fim -->\n\n---\nGERADO por `specctl entrypoints` — edite\n');
    assert.equal(v4, '# loja\n\n## Comandos\n\n- npm test\n\n## Projeto\n\nLoja.\n');
  });
  it('decisão que começa com "Nada" ou "Nenhum" não é lista vazia, e pacote citado pelo nome entra no mapa', () => {
    const { text } = migrateArea('perfis', '# Feature: perfis\n\nMora em `loja-perfis`, usado pela `loja-perfis-web`.\n\n## Decisões\n\n- **Nada implícito.** Toda troca mostra o que muda.\n- Nenhum email inventado\n- nenhuma ainda\n\n## Gotchas\n\n_Nenhum gotcha registrado._\n', { tracked: new Set(['pacotes/loja-perfis/package.json', 'pacotes/loja/package.json', 'package.json']) });
    has(text, 'Toda troca mostra o que muda.', 'Nenhum email inventado', '**Arquivos principais:** pacotes/loja-perfis/**\n');
    lacks(text, 'nenhuma ainda', 'gotcha registrado');
  });

  it('SPEC planejada vira pedido, sem campos de controle nem partes vazias', () => {
    const text = futureText({ main: '# SPEC-20260301-0900: Domínio próprio\n\n**Status:** draft\n**Resumo:** Cliente usa o domínio dele.\n\n## Objetivo\nTrazer clientes grandes.\n\n## Escopo\n**DENTRO:**\n- item\n\n**FORA:**\n- item\n\n## Riscos\n—\n\n## Critério de aceite\n- [ ] CNAME confere | verify: `npm t`\n- [ ] `state.md` com entrada\n', depends: ['base'], order: 2 });
    assert.equal(text, '**Ordem:** 2\n**Depende de:** base\n\n# Domínio próprio\n\nCliente usa o domínio dele.\n\n## Objetivo\n\nTrazer clientes grandes.\n\n## Critério de aceite\n\n- CNAME confere (como se conferia: `npm t`)\n');
  });

  it('critério cumprido diz quando e com que prova, e das palavras-chave ficam as que a busca não acharia sem elas', () => {
    const text = futureText({ id: 'SPEC-20260301-0900-dominio-proprio', main: '# SPEC-20260301-0900: Domínio próprio\n\n**Status:** draft\n**Keywords:** dominio-proprio, p1, api/loja, cname, dns\n**Features:** api/loja\n\n## Critério de aceite\n- [ ] CNAME confere | verify: `npm t`\n- [x] Certificado emitido | evidence: manual @ana (2026-03-02 10:20, commit `abc1234`, evidence: journal, entrada (a segunda) do dia)\n- [x] Tela pronta. (2026-03-02 11:00, commit `abc1234`)\n- [x] Aviso ao cliente (só o novo)\n  - [ ] por e-mail\n' });
    has(text, '- **Palavras-chave:** cname, dns\n', '- CNAME confere (como se conferia: `npm t`)\n- Cumprido em 2026-03-02 10:20, commit `abc1234`: Certificado emitido (como se conferia: manual @ana). Prova: journal, entrada (a segunda) do dia\n- Cumprido em 2026-03-02 11:00, commit `abc1234`: Tela pronta.\n- Cumprido: Aviso ao cliente (só o novo)\n  - por e-mail\n');
  });

  it('texto corrido entre o cabeçalho e a primeira seção da SPEC planejada fica', () => {
    const text = futureText({ main: '# SPEC-20260301-0900-frete\n\n**Status**: draft\n**Ordem proposta**: 2/4\n\nReservada: só depois da entrega\nem curso.\n\n- espera o ok do dono\n\n---\n\n## Objetivo\n\nFrete.\n' });
    assert.equal(text, '# Frete\n\n- **Ordem proposta**: 2/4\n\nReservada: só depois da entrega\nem curso.\n\n- espera o ok do dono\n\n## Objetivo\n\nFrete.\n');
  });
});

async function oldProject(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-mig-'));
  await run('git', ['init', '-q', '-b', 'main'], { cwd: root });
  fs.appendFileSync(path.join(root, '.git/config'), '[user]\n\tname = dev\n\temail = dev@example.com\n[core]\n\tautocrlf = false\n');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  }
  await run('git', ['add', '-A'], { cwd: root });
  await run('git', ['commit', '-qm', 'antes'], { cwd: root });
  return root;
}
const V4 = {
  'package.json': { name: 'loja', scripts: { test: 'node --test' } },
  'src/pedidos.js': 'export const a = 1;\n',
  'src/fila/x.js': 'export const b = 1;\n',
  'src/frete/tabela.js': 'export const c = 1;\n',
  'docs/.spec-system.json': { schema: 'sdd-4.0', template_revision: '4.1.0', commands: { test: 'npm test', typecheck: '', lint: 'eslint .', e2e: 'npx playwright test' }, protected_branches: ['main', 'release'] },
  'docs/RULES.md': '# RULES\n',
  'docs/rules/ci.md': '# ci\n',
  'docs/rules/nossa.md': '# nossa regra\n',
  'docs/CONSTITUTION.md': '# C\n\n- P-1 — Nada de segredo no código (bootstrap, 2026-07-02)\n',
  'docs/TAXONOMY.md': '# T\n\n- pedidos — Ciclo do pedido (aliases proibidos: compras→pedidos)\n- frete — Entrega.\n',
  'docs/ARCHITECTURE.md': '# A\n\n| Região | Feature |\n|---|---|\n| src/frete/ | frete |\n',
  'docs/ROADMAP.md': '# R\n\n1. SPEC-20260302-0900-segunda\n2. SPEC-20260301-0900-primeira\n',
  'docs/DEFERRED.md': '# D\n',
  'docs/programs/loja.md': '# Programa: loja\n\n- SPEC-20260301-0900-primeira | depende de: —\n- SPEC-20260302-0900-segunda | depende de: SPEC-20260301-0900-primeira\n',
  'docs/claims/.gitkeep': '',
  'docs/active/.gitkeep': '',
  'docs/features/pedidos.md': AREA_V4,
  'docs/features/frete.md': '# Feature: frete\n\n**Keywords:** frete\n**Arquivos principais:**\n**Resumo:** Entrega.\n\n## Estado atual\n\n- Acima de 10 kg custa 50.\n',
  'docs/future/SPEC-20260301-0900-primeira/main.md': '# SPEC-20260301-0900: Primeira\n\n**Status:** draft\n\n## Objetivo\nA.\n',
  'docs/future/SPEC-20260302-0900-segunda/main.md': '# SPEC-20260302-0900: Segunda\n\n**Status:** draft\n\n## Objetivo\nB.\n',
  'docs/archive/SPEC-20260101-1000-a/main.md': '# SPEC-20260101-1000: A\n\n- [x] feito\n- [ ] exportar em PDF [aceito-incompleto: "deixa pra v2" 2026-01-01 11:00]\n',
  '.claude/commands/spec.md': 'use specctl\n',
  '.github/workflows/docs-gate.yml': fs.readFileSync(new URL('docs-gate-v4.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n'),
  '.claude/skills/cria-prd/SKILL.md': 'eu mudei esta\n',
  '.claude/settings.json': { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node scripts/specctl.mjs session-close' }] }] } },
  'CLAUDE.md': '# CLAUDE.md — loja\n\n## HARD BANS (TIER-0)\n\n1. x\n\n## Projeto\n\nLoja.\n',
};

describe('projeto inteiro', { concurrency: 3 }, () => {
  it('da v4.1 para a v5, pronto para trabalhar', async () => {
    const root = await oldProject(V4);
    const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
    try {
      assert.equal(migrate(root, { dry: true }).installed, undefined);
      assert.equal((await run('git', ['status', '--porcelain'], { cwd: root })).out, '', '--ver não grava nada');
      const { notes, version } = migrate(root);
      assert.equal(version, 'v4.1.0');
      for (const gone of ['docs/RULES.md', 'docs/rules/ci.md', 'docs/CONSTITUTION.md', 'docs/TAXONOMY.md', 'docs/ARCHITECTURE.md', 'docs/ROADMAP.md', '.claude/commands', 'docs/future/SPEC-20260301-0900-primeira']) assert.equal(fs.existsSync(path.join(root, gone)), false, gone);
      has(read('docs/features/projeto.md'), '- **nada-segredo-codigo** — Nada de segredo no código');
      has(read('docs/features/frete.md'), '**Arquivos principais:** src/frete/**', '- **acima-10-kg-custa-50**');
      has(read('docs/features/pedidos.md'), '**Keywords:** pedido, compra, compras');
      has(read('docs/future/segunda.md'), '**Ordem:** 1\n**Depende de:** primeira');
      has(read('docs/future/aceitos-incompletos.md'), '# Critérios aceitos incompletos', '- exportar em PDF ([SPEC-20260101-1000-a](../archive/SPEC-20260101-1000-a/main.md)): "deixa pra v2" 2026-01-01 11:00');
      const manifest = JSON.parse(read('docs/.spec-system.json'));
      assert.deepEqual([manifest.schema, manifest.comandos.suite, manifest.comandos.lint, manifest.ramos_protegidos], ['sdd-5', 'npm test', 'eslint .', ['main', 'release']]);
      has(notes.join('\n'), 'Em docs/features/projeto.md: nada-segredo-codigo', 'e2e separado', 'docs/rules/nossa.md', '.claude/skills/cria-prd ficou', 'seções próprias mantidas: Zona protegida');
      lacks(read('.claude/settings.json'), 'session-close');
      has(read('CLAUDE.md'), 'Como se trabalha aqui', 'Loja.');
      lacks(read('CLAUDE.md'), 'HARD BANS');
      has(read('.github/workflows/docs-gate.yml'), 'specctl.mjs lint --ci');
      lacks(read('.github/workflows/docs-gate.yml'), 'lint --strict', 'audit');
      const status = await run('node', ['scripts/specctl.mjs', 'status'], { cwd: root });
      has(status.out, 'primeira', 'segunda (espera primeira)');
      await run('git', ['add', '-A'], { cwd: root });
      await run('git', ['commit', '-qm', 'v5'], { cwd: root });
      const opened = await run('node', ['scripts/specctl.mjs', 'open', 'primeira', '--size', 'P', '--areas', 'pedidos'], { cwd: root });
      assert.equal(opened.code, 0, opened.out);
      has(opened.out, 'src/fila/**', '[Zona protegida, linhas', 'Não mexa em src/legado.');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('documentação antiga, com a área numa pasta: nada se perde, e a leitura encontra', async () => {
    const root = await oldProject({
      'package.json': { name: 'loja', scripts: { test: 'node --test' } },
      'src/frete/tabela.js': 'export const c = 1;\n',
      'scripts/lint-docs.sh': 'echo ok\n',
      Makefile: 'docs:\n\tbash scripts/lint-docs.sh\n',
      'CLAUDE.md': '# loja\n\n## Stack\n\nNode.\n\n## SPECs\n\nCada uma tem main.md, state.md e memory.md.\n',
      'docs/RULES.md': '# Sistema SPEC-driven v2\n',
      'docs/features/frete/main.md': '# Feature: frete — Entrega por peso\n\n> Calcula o **frete** do pedido. Mais detalhes abaixo.\n\n**Status**: entregue, falta o expresso\n**Depende de**: [pedidos](../pedidos/main.md)\n**Última atualização**: 2026-01-01\n\n## Por que existe\n\nA conta mora em `src/frete/tabela.js`, que é o único arquivo de `src/frete`, e `src/frete/tabela.js:1` exporta a taxa; `src/nada.js` nunca existiu.\n\n## Decisões consolidadas\n\n| opção | ficou |\n|---|---|\n| por quilo | não |\n',
      'docs/features/taxas/main.md': '# Feature: taxas\n\n**Última atualização**: 2026-02-01 10:00 (a taxa fixa caiu porque a transportadora mudou o contrato). Anterior: 2026-01-05 (taxa criada)\n\n## Por que existe\n\nCobrança extra.\n',
      'docs/archive/SPEC-20260101-1000-frete/main.md': '# SPEC-20260101-1000-frete\n\n**Status**: done\n\nVeja [frete](../../features/frete/main.md) e [a próxima](../../future/SPEC-20260301-0900-regiao/main.md#objetivo).\n',
      'README.md': '# loja\n\nPlanejado: [região](docs/future/SPEC-20260301-0900-regiao/), em `docs/future/SPEC-20260301-0900-regiao/main.md`; [frete](docs/features/frete/main.md).\n',
      'src/lista.txt': 'docs/future/SPEC-20260301-0900-regiao/main.md\n',
      'docs/active/SPEC-20260401-0900-expresso/main.md': '# SPEC-20260401-0900-expresso\n\n**Status**: in-progress\n**Depende de**: SPEC-20260301-0900, SPEC-20260101-1000-frete\n\n## Objetivo\n\nEntregar no mesmo dia.\n',
      'docs/active/SPEC-20260401-0900-expresso/memory.md': '# Memory\n\n## Mapa\n\nO corte das 11h está em `src/frete/tabela.js:40`.\n',
      'docs/active/SPEC-20260401-0900-expresso/state.md': '# Estado\n\n## 2026-04-01 — Decisões do operador\n\n- [x] Aceite (draft → accepted)\n      sem ler linha a linha\n- **Transportadora**: só a do contrato novo.\n\n## 2026-04-02 — Ativação\n\nMovida para `docs/active` na onda 2.\n- [ ] Implementação\n- [~] Gates completos: verdes na árvore final, com 8610 de 8610 testes; o ensaio no Windows espera a máquina do operador\n',
      'docs/future/SPEC-20260301-0900-regiao/state.md': '# Estado\n\n## 2026-03-01 — Criação (draft)\n\n- [ ] Implementação\n- [ ] Testes e provas dos ACs\n',
      'docs/future/SPEC-20260301-0900-regiao/main.md': '# SPEC-20260301-0900-regiao\n\n**Status**: draft (parked em `future/`) — **criada pelo frete**: a taxa única dava prejuízo.\n**Criada em**: 2026-03-01 09:00\n**Bloqueia:** SPEC-20260401-0900\n**Features tocadas**: [[frete]]\n\n## Objetivo\n\nTaxa por região, como em [frete](../../features/frete/main.md) e no [expresso](../../active/SPEC-20260401-0900-expresso/main.md).\n',
      'docs/future/SPEC-20260301-0900-regiao/memory.md': '# Memory\n',
    });
    const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
    try {
      const { notes, removals } = migrate(root, { keepOpen: true });
      const area = read('docs/features/frete/main.md');
      has(area, '**Resumo:** Entrega por peso: Calcula o frete do pedido.', '**Arquivos principais:** src/frete/tabela.js, src/frete/**\n', '## Situação', '**Status**: entregue, falta o expresso', '[pedidos](../pedidos/main.md)', '## Sobre decisões consolidadas', '| por quilo | não |');
      lacks(area, 'src/nada.js, ', 'Última atualização', '- **opcao');
      assert.ok(fs.existsSync(path.join(root, 'docs/archive/SPEC-20260101-1000-frete', '../../features/frete/main.md')), 'o link do arquivo morto continua valendo');
      has(read('docs/features/taxas/main.md'), 'a taxa fixa caiu porque a transportadora mudou o contrato');
      has(read('docs/future/expresso.md'), '**Depende de:** regiao', '# Expresso', '- **Depende de SPEC já encerrada:** docs/archive/SPEC-20260101-1000-frete\n', 'Estava aberta em docs/active, com status "in-progress".', 'o ensaio no Windows espera a máquina do operador', 'Entregar no mesmo dia.', '## Anotações da época', 'O corte das 11h está em `src/frete/tabela.js:40`.', '#### 2026-04-01 — Decisões do operador\n\n- **Transportadora**: só a do contrato novo.');
      lacks(read('docs/future/expresso.md'), 'Aceite (draft', 'linha a linha', 'Movida para', 'Implementação', 'Situação');
      has(read('docs/future/regiao.md'), '# Regiao\n\n- **Situação:** **criada pelo frete**: a taxa única dava prejuízo.\n- **Features tocadas**: [[frete]]\n\n## Objetivo');
      has(read('docs/future/regiao.md'), 'como em [frete](../features/frete/main.md) e no [expresso](expresso.md).', 'Id na versão antiga: SPEC-20260301-0900-regiao');
      has(read('docs/archive/SPEC-20260101-1000-frete/main.md'), '[a próxima](../../future/regiao.md#objetivo)', '[frete](../../features/frete/main.md)');
      assert.equal(read('README.md'), '# loja\n\nPlanejado: [região](docs/future/regiao.md), em `docs/future/regiao.md`; [frete](docs/features/frete/main.md).\n');
      has(notes.join('\n'), 'fora de documentação: src/lista.txt');
      lacks(read('docs/future/regiao.md'), 'Anotações', 'Criada em', 'Bloqueia', 'draft', 'parked');
      assert.ok(removals.includes('docs/active/SPEC-20260401-0900-expresso'));
      has(notes.join('\n'), 'CLAUDE.md: 1 seção ainda fala do processo antigo; acerte ou tire: SPECs', 'ainda são citados em: Makefile', 'docs/RULES.md saiu');
      lacks(notes.join('\n'), 'em outras branches');
      const found = await run('node', ['scripts/specctl.mjs', 'context', 'conta', 'do', 'frete', 'por', 'quilo'], { cwd: root });
      has(found.out, '## frete: Entrega por peso', '| por quilo | não |');
      has((await run('node', ['scripts/specctl.mjs', 'lint'], { cwd: root })).out, 'sem erros');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('SPECs criadas no mesmo minuto não se misturam', async () => {
    const root = await oldProject({
      'docs/RULES.md': '# Sistema SPEC-driven v2\n',
      'docs/archive/SPEC-20260301-0900-base/main.md': '# SPEC-20260301-0900-base\n',
      'docs/future/SPEC-20260301-0900-um/main.md': '# SPEC-20260301-0900-um\n\n**Depende de:** SPEC-20260301-0900-base, SPEC-20260301-0900-dois, SPEC-20260301-0900\n\n## Objetivo\n\nUm.\n',
      'docs/future/SPEC-20260301-0900-dois/main.md': '# SPEC-20260301-0900-dois\n\n## Objetivo\n\nDois, depois de `docs/future/SPEC-20260301-0900-um/main.md`.\n',
    });
    try {
      const { notes } = migrate(root);
      const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
      has(read('docs/future/um.md'), '**Depende de:** dois\n', 'docs/archive/SPEC-20260301-0900-base', 'Um.', 'Id na versão antiga: SPEC-20260301-0900-um');
      has(read('docs/future/dois.md'), 'Dois, depois de `docs/future/um.md`.');
      has(notes.join('\n'), 'docs/future/um.md dependia de SPEC-20260301-0900, que não achei');
      lacks(notes.join('\n'), 'entrou por cima');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('demanda citada pelo id vira link nos documentos vivos; registro, código e origem de regra ficam', async () => {
    const id = 'SPEC-20260301-0900-primeira';
    const root = await oldProject({
      ...V4,
      'docs/features/frete.md': `${V4['docs/features/frete.md']}- O expresso fica com a ${id}.\n- A tela é da \`SPEC-20260301-0900\`. (${id})\n\n## Prova\n\nVeja [a ${id}](../future/${id}/main.md) e \`evidence/${id}.json\`.\n\n\`\`\`\nabrir ${id}\n\`\`\`\n`,
      'docs/runbooks/x.md': `Falta a ${id}, e a SPEC-20260101-1000-a já fechou.\n`,
      'docs/archive/SPEC-20260101-1000-a/main.md': `# SPEC-20260101-1000: A\n\nFicou para a ${id}.\n`,
      'docs/future/SPEC-20260302-0900-segunda/main.md': `# SPEC-20260302-0900: Segunda\n\n## Objetivo\n\nDepois da ${id}, conforme R.6.2.\nSem a ${id}, nada: ver LOG e R.6.2.\n`,
      'pacote/LEIAME.md': `Falta a ${id}.\n`,
    });
    const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
    try {
      const notes = migrate(root).notes.join('\n');
      const link = '[primeira](../future/primeira.md)';
      has(read('docs/features/frete.md'), `O expresso fica com a ${link}.`, `A tela é da ${link}. (SPEC-20260301-0900)`, `[a ${id}](../future/primeira.md) e \`evidence/${id}.json\``, `abrir ${id}\n`);
      assert.equal(read('docs/runbooks/x.md'), `Falta a ${link}, e a SPEC-20260101-1000-a já fechou.\n`);
      has(read('docs/archive/SPEC-20260101-1000-a/main.md'), `Ficou para a ${id}.`);
      has(read('docs/future/segunda.md'), 'Depois da [primeira](primeira.md), conforme');
      has(read('docs/future/primeira.md'), `Id na versão antiga: ${id}`);
      assert.equal(read('pacote/LEIAME.md'), `Falta a ${id}.\n`);
      has(notes, 'fora de docs/, e ficaram como estavam: pacote/LEIAME.md', 'docs/future/segunda.md: "R.6.2" (linhas 9, 10), "LOG" (linha 10)');
      has((await run('node', ['scripts/specctl.mjs', 'lint'], { cwd: root })).out, 'sem erros');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('critério aceito incompleto: o que foi para outra SPEC não se repete, e o herdado de uma em outra aparece uma vez', async () => {
    const spec = (name, line) => ({ [`docs/archive/SPEC-2026010${name}/main.md`]: `# ${name}\n\n- [ ] ${line}\n` });
    const root = await oldProject({
      ...V4,
      ...spec('2-1000-b', 'Carga de 1 h, com o roteiro da SPEC de origem. [aceito-incompleto: "sem carga" 2026-01-02 11:00] | evidence: manual @ana'),
      ...spec('3-1000-c', 'Carga de 1 h, com o roteiro da SPEC-20260102-1000-b. | evidence: manual @ana [aceito-incompleto: "de novo não" 2026-01-03 11:00]'),
      ...spec('4-1000-d', 'Testar no Windows → SPEC-20260301-0900-primeira [aceito-incompleto: "na primeira" 2026-01-04 11:00]'),
      ...spec('5-1000-e', 'Testar no Mac → SPEC-20250101-0900-sumida [aceito-incompleto: "depois" 2026-01-05 11:00]'),
    });
    try {
      migrate(root);
      const text = fs.readFileSync(path.join(root, 'docs/future/aceitos-incompletos.md'), 'utf8');
      const at = (id) => `[${id}](../archive/${id}/main.md)`;
      has(text, 'estão nela, e não aqui: 1 em [primeira](primeira.md).', `- Carga de 1 h, com o roteiro da SPEC-20260102-1000-b. (aceito 2 vezes): ${at('SPEC-20260102-1000-b')}, "sem carga" 2026-01-02 11:00; ${at('SPEC-20260103-1000-c')}, "de novo não" 2026-01-03 11:00\n`, '- Testar no Mac → SPEC-20250101-0900-sumida (');
      lacks(text, 'evidence:', 'Windows');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('mantém o aviso de SPEC que está em outra branch, e o v5 o lê', async () => {
    const flying = 'SPEC-20260401-0900-prazo';
    const claim = (id) => `# Claim — ${id}\n\n**SPEC:** ${id}\n**Título:** Prazo\n**Owner:** @ana\n**Branch:** feature/prazo\n**Features:** pedidos\n**Ativada em:** 2026-04-01 09:00\n`;
    const root = await oldProject({ ...V4, [`docs/claims/${flying}.md`]: claim(flying), 'docs/claims/SPEC-20260101-1000-a.md': claim('SPEC-20260101-1000-a') });
    try {
      has(migrate(root).notes.join('\n'), `aviso mantido em docs/claims: ${flying}`);
  assert.deepEqual(fs.readdirSync(path.join(root, 'docs/claims')), ['.gitkeep', `${flying}.md`]);
      has((await run('node', ['scripts/specctl.mjs', 'status'], { cwd: root })).out, `- Prazo (feature/prazo): ${flying}`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('SPEC em desenvolvimento noutra branch segue avisada mesmo com a pasta dela ainda em docs/future', async () => {
    const flying = 'SPEC-20260301-0900-primeira';
    const root = await oldProject({ ...V4, [`docs/claims/${flying}.md`]: `# Claim — ${flying}\n\n**SPEC:** ${flying}\n**Título:** Primeira\n**Owner:** @ana\n**Branch:** feature/primeira\n` });
    try {
      assert.ok(fs.existsSync(path.join(root, 'docs/future', flying)), 'o cenário precisa da pasta em future');
      has(migrate(root).notes.join('\n'), `aviso mantido em docs/claims: ${flying}`);
      const status = (await run('node', ['scripts/specctl.mjs', 'status'], { cwd: root })).out;
      has(status, `- Primeira (feature/primeira): ${flying}`);
      lacks(status, '- primeira:');
      const again = await run('node', ['scripts/specctl.mjs', 'open', 'primeira', '--size', 'P', '--areas', 'pedidos'], { cwd: root });
      assert.equal(again.code, 1, again.out);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('programa continua no lugar, com o texto dele e a lista que o specctl refaz', async () => {
    const line = (id, needs) => `- ${id} | depende de: ${needs}\n`;
    const list = `# Programa: loja\n\n**Owner:** @ana\n\n${line('SPEC-20260301-0900-primeira', '—')}${line('SPEC-20260302-0900-segunda', 'SPEC-20260301-0900-primeira')}`;
    assert.equal(programText(list), '# Programa: loja\n\n**Owner:** @ana');
    has(programText(`${list}${line('SPEC-20260303-0900-x', 'SPEC-20260301-0900-primeira (só o esquema)')}`), '(só o esquema)');
    has(programText(`${list}${line('back:SPEC-20260303-0900-api', '—')}`), 'back:SPEC-20260303-0900-api');
    has(programText(list, (id) => id !== 'SPEC-20260302-0900-segunda'), 'SPEC-20260302-0900-segunda |');
    const root = await oldProject({ ...V4, 'docs/programs/da-loja.md': `${list}${line('SPEC-20260101-1000-a', '—')}\n## Decisões\n\n- A loja antiga sai 30 dias depois. Ver [a segunda](../future/SPEC-20260302-0900-segunda/main.md).\n`, 'docs/programs/loja.md': '# Só texto meu\n' });
    try {
      const { notes } = migrate(root);
      const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
      const program = read('docs/programs/da-loja.md');
      has(program, '**Owner:** @ana', 'A loja antiga sai 30 dias depois. Ver [a segunda](../future/segunda.md)', '- [ ] primeira\n', '- [ ] segunda · depois de primeira\n', 'Fechadas na versão antiga (1): a\n');
      lacks(program, '| depende de:');
      has(read('docs/future/segunda.md'), '**Programa:** da-loja\n', '**Depende de:** primeira');
      has(notes.join('\n'), 'programas mantidos, com a lista agora feita pelo specctl: docs/programs/da-loja.md');
      assert.equal(read('docs/programs/loja.md'), '# Só texto meu\n');
      has((await run('node', ['scripts/specctl.mjs', 'status'], { cwd: root })).out, '- da-loja: 1 de 3 fechadas · livre: primeira · docs/programs/da-loja.md');
      lacks((await run('node', ['scripts/specctl.mjs', 'lint'], { cwd: root })).out, 'desatualizado');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('anotação no roadmap também não se perde; lista pura não vira arquivo', async () => {
    assert.equal(roadmapSaysMore(V4['docs/ROADMAP.md']), false);
    assert.equal(roadmapSaysMore(''), false);
    assert.equal(roadmapSaysMore(roadmapText(`# R\n\nPriorização humana de SPECs future sem programa.\n\nA ordem vem de \`node scripts/specctl.mjs next\`\ne sai em PROGRAMS.md.\n\n1. SPEC-20260302-0900-segunda\n`)), false);
    has(roadmapText('Só depois de março.\n\n- Frete. Ver PROGRAMS.md'), 'Só depois de março.', '- Frete.');
    const root = await oldProject({ ...V4, 'docs/ROADMAP.md': `${V4['docs/ROADMAP.md']}3. Frete internacional, depois de março. Ver [loja](programs/loja.md), [outros](PROGRAMS.md) e [a segunda](future/SPEC-20260302-0900-segunda/main.md)\n`, 'docs/PROGRAMS.md': '# P\n', 'docs/guides/roadmap.md': '# Guia que já existia\n' });
    try {
      has(migrate(root).notes.join('\n'), 'foi para docs/guides/roadmap-v4.md');
      const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
      has(read('docs/guides/roadmap-v4.md'), 'Frete internacional, depois de março. Ver [loja](../programs/loja.md), outros e [a segunda](../future/segunda.md)');
      assert.equal(read('docs/guides/roadmap.md'), '# Guia que já existia\n');
      has(read('docs/future/segunda.md'), '**Ordem:** 1');
      assert.equal(fs.existsSync(path.join(root, 'docs/ROADMAP.md')), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('avisa uma vez só de cada branch com SPEC em andamento', async () => {
    const root = await oldProject(V4);
    const git = async (...args) => assert.equal((await run('git', args, { cwd: root })).code, 0, args.join(' '));
    try {
      await git('switch', '-qc', 'feature/prazo');
      fs.mkdirSync(path.join(root, 'docs/active/SPEC-20260401-0900-prazo'));
      fs.writeFileSync(path.join(root, 'docs/active/SPEC-20260401-0900-prazo/main.md'), '# SPEC-20260401-0900: Prazo\n');
      await git('add', '-A');
      await git('commit', '-qm', 'abre');
      await git('update-ref', 'refs/remotes/origin/feature/prazo', 'HEAD');
      await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feature/prazo');
      await git('switch', '-q', 'main');
      has(migrate(root, { dry: true }).notes.join('\n'), 'em outras branches: feature/prazo. Feche');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('reconhece cada geração pelo que ela deixa no projeto', () => {
    assert.equal(oldVersion({ manifest: { schema: 'sdd-4.0', template_revision: '4.1.1' } }), 'v4.1.1');
    assert.equal(oldVersion({ manifest: { schema: 'sdd-4' } }), 'v4');
    assert.equal(oldVersion({ rules: '# RULES.md — Sistema SPEC-driven v2 (LOJA)\n', scripts: true }), 'v2');
    assert.equal(oldVersion({ rules: '# RULES — Sistema SPEC-driven (v3)\n' }), 'v3');
    assert.equal(oldVersion({ scripts: true }), 'v3');
    assert.equal(oldVersion({ rules: '# Regras da casa\n' }), null);
  });

  it('recusa pasta suja, SPEC aberta, projeto sem SDD e projeto que já é v5', async () => {
    const dirty = await oldProject(V4);
    const open = await oldProject({ ...V4, 'docs/active/SPEC-20260401-0900-x/main.md': '# SPEC-20260401-0900: X\n' });
    const none = await oldProject({ 'a.txt': 'a' });
    const done = await oldProject({ 'docs/.spec-system.json': { schema: 'sdd-5' } });
    try {
      fs.writeFileSync(path.join(dirty, 'novo.txt'), 'x');
      assert.throws(() => migrate(dirty), /não commitadas/);
      assert.throws(() => migrate(open), /SPEC aberta nesta branch: SPEC-20260401-0900-x/);
      assert.throws(() => migrate(none), /instalar\.mjs/);
      assert.throws(() => migrate(done), /já está na v5.*--restos/);
      assert.throws(() => migrate(none, { leftovers: true }), /já está na v5/);
    } finally {
      for (const root of [dirty, open, none, done]) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
