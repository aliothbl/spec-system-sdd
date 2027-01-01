import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as reescrever from "../scripts/reescrever.mjs";
const settleLinks = (...args) => reescrever.settleLinks(...args);
import { citeRules, findTest, isRisky, readCitations, rebase, repeatedRules, withContract } from '../scripts/reescrever.mjs';
import { KIT, has, lacks, run } from './apoio.mjs';

describe('citações nos testes', () => {
  const RUST = '#[cfg(test)]\nmod tests {\n    /// O prazo inteiro.\n    #[tokio::test(\n        flavor = "multi_thread"\n    )]\n    async fn prazo_vale_o_dia_inteiro() {\n        assert!(true);\n    }\n\n    #[test]\n    fn prazo() {}\n}\n';
  const owns = (key) => key.startsWith('pedidos/');

  it('entra acima dos atributos e comentários, com o recuo do teste, e não repete', () => {
    const wanted = new Map([['src/a.rs', new Map([['prazo_vale_o_dia_inteiro', new Set(['pedidos/prazo'])], ['prazo', new Set(['pedidos/prazo', 'pedidos/limite'])]])]]);
    const first = citeRules(new Map([['src/a.rs', RUST]]), wanted, owns);
    const text = first.changed.get('src/a.rs');
    has(text, 'mod tests {\n    // pedidos/prazo\n    /// O prazo inteiro.\n    #[tokio::test(', '\n    // pedidos/prazo\n    // pedidos/limite\n    #[test]\n    fn prazo() {}');
    assert.equal(first.added, 3);
    assert.equal(citeRules(new Map([['src/a.rs', text]]), wanted, owns).changed.size, 0);
    assert.deepEqual(readCitations(new Map([['src/a.rs', text]])).map(({ key, test }) => `${key}=${test}`), ['pedidos/prazo=prazo_vale_o_dia_inteiro', 'pedidos/prazo=prazo', 'pedidos/limite=prazo']);
  });

  it('sai quando a regra deixou de citar aquele teste, e a de outra área fica', () => {
    const text = '// pedidos/velha\n// frete/peso\n// pedidos/prazo\n#[test]\nfn prazo() {}\n';
    const { changed, dropped } = citeRules(new Map([['a.rs', text]]), new Map([['a.rs', new Map([['prazo', new Set(['pedidos/prazo'])]])]]), owns);
    assert.equal(changed.get('a.rs'), '// frete/peso\n// pedidos/prazo\n#[test]\nfn prazo() {}\n');
    assert.equal(dropped, 1);
  });

  it('teste colado no de cima ganha uma linha em branco antes da citação; no começo de um bloco, não', () => {
    const wanted = new Map([['a_test.go', new Map([['TestA', new Set(['pedidos/a'])], ['TestB', new Set(['pedidos/b'])]])]]);
    const go = 'package a\n\nfunc (a) Fecha() error { return nil }\nfunc TestA(t *testing.T) {\n}\nfunc TestB(t *testing.T) {\n}\n';
    const text = citeRules(new Map([['a_test.go', go]]), wanted, owns).changed.get('a_test.go');
    assert.equal(text, 'package a\n\nfunc (a) Fecha() error { return nil }\n\n// pedidos/a\nfunc TestA(t *testing.T) {\n}\n\n// pedidos/b\nfunc TestB(t *testing.T) {\n}\n');
    assert.equal(citeRules(new Map([['a_test.go', text]]), wanted, owns).changed.size, 0);
    const js = "describe('x', () => {\n  it('um', () => {});\n});\n";
    has(citeRules(new Map([['a.test.js', js]]), new Map([['a.test.js', new Map([['um', new Set(['pedidos/a'])]])]]), owns).changed.get('a.test.js'), "describe('x', () => {\n  // pedidos/a\n  it('um'");
  });

  it('acha o teste pelo nome da função ou pelo título', () => {
    assert.equal(findTest(['fn prazo_longo() {}', 'fn prazo() {}'], 'a.rs', 'prazo'), 1);
    assert.equal(findTest(['def test_prazo(self):'], 'a.py', 'test_prazo'), 0);
    assert.equal(findTest(['func (s *Suite) TestPrazo(t *testing.T) {'], 'a_test.go', 'TestPrazo'), 0);
    assert.equal(findTest(["describe('x', () => {", "  it('vale o dia inteiro', () => {"], 'a.test.ts', 'vale o dia inteiro'), 1);
    assert.equal(findTest(['// prazo'], 'a.rs', 'prazo'), -1);
  });
});

describe('peças da montagem', () => {
  it('texto que muda de pasta leva os links junto', () => {
    const moved = new Map([['docs/features/frete/main.md', 'docs/features/frete.md']]);
    const exists = (file) => ['docs/archive/SPEC-1/main.md', 'src/a.js'].includes(file);
    const text = '[f](../frete/main.md#x) [s](../../archive/SPEC-1/main.md) [c](../../../src/a.js) [w](https://x.y) [morto](../nada.md)';
    assert.equal(rebase(text, 'docs/features/pedidos/main.md', 'docs/archive/SPEC-1/fechamento-pedidos.md', moved, exists), '[f](../../features/frete.md#x) [s](main.md) [c](../../../src/a.js) [w](https://x.y) [morto](../nada.md)');
  });

  it('no material que sai da área, link sem destino vira texto, e código não é link', () => {
    const places = new Map([['docs/a.md', 'docs/b.md'], ['src/(auth)/x.ts', 'src/(auth)/x.ts'], ['docs/archive/SPEC-1', 'docs/archive/SPEC-1']]);
    const settle = (text) => settleLinks(text, 'docs/features/frete/main.md', 'docs/archive/SPEC-1/fechamento-frete.md', (target) => places.get(target));
    assert.equal(settle('[o `a` [1]](../../a.md#x "dica") [rota](../../../src/(auth)/x.ts) [pasta](../../archive/SPEC-1/)'), '[o `a` [1]](../../b.md#x "dica") [rota](../../../src/(auth)/x.ts) [pasta](.)');
    assert.equal(settle('[sumiu, *de vez*](../nada.md) e ![figura](x.png)'), 'sumiu, *de vez* e figura');
    const kept = '[w](https://x.y) [app](loja://pedido/1) [z](#fim) `acoes[nome](evento)`\n\n```js\nacoes[nome](evento);\n```\n';
    assert.equal(settle(kept), kept);
  });

  it('contrato levantado pode ser refeito, e o de uma SPEC da v5 não é tocado', () => {
    const once = withContract('# SPEC\n\n## Objetivo\nA.\n', ['- [x] nova a/b: C.']);
    has(once, '## Objetivo\nA.\n\n## Contrato\n\n> Levantado na migração', '- [x] nova a/b: C.\n');
    assert.equal(withContract(once, ['- [x] nova a/b: C.']), once);
    has(withContract(`${once}\n## Fim\nZ.\n`, ['- [x] nova a/b: D.']), 'nova a/b: D.\n\n## Fim\nZ.\n');
    lacks(withContract(once, []), 'Contrato');
    const native = '# SPEC\n\n## Contrato\n\n- [x] nova a/b: Original.\n';
    assert.equal(withContract(native, ['- [x] nova a/c: Outra.']), native);
  });

  it('acha a regra dita em duas áreas e a que costuma calar exceção', () => {
    const rule = (area, slug, text) => ({ area, key: `${area}/${slug}`, text });
    const pairs = repeatedRules([
      rule('pedidos', 'prazo', 'A devolução do pedido é aceita até trinta dias depois da entrega ao cliente.'),
      rule('frete', 'devolver', 'Devolução aceita até trinta dias depois da entrega do pedido, por qualquer cliente.'),
      rule('frete', 'peso', 'Acima de dez quilos a transportadora cobra a tarifa dobrada, sem desconto algum.'),
    ]);
    assert.deepEqual(pairs.map(({ rule: one, other }) => [one.key, other.key]), [['frete/devolver', 'pedidos/prazo']]);
    assert.deepEqual(['Nunca repete.', 'Corta em 200 bytes.', 'Mostra o nome do cliente.', 'A soma usa a tabela 3.'].map(isRisky), [true, true, false, false]);
  });
});

// ───────────────────────────────────────────── do começo ao fim, em cada versão antiga

const CODE = {
  'package.json': JSON.stringify({ name: 'loja', type: 'module', scripts: { test: 'node --test' } }),
  'src/pedidos.js': 'export const PRAZO = 30;\nexport const aceita = (dias) => dias <= PRAZO;\n',
  'src/frete.js': 'export const frete = (peso) => (peso > 10 ? 50 : 20);\n',
  'test/pedidos.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { aceita } from '../src/pedidos.js';\n\ntest('o trigésimo dia vale inteiro', () => {\n  assert.ok(aceita(30));\n  assert.ok(!aceita(31));\n});\n",
  'test/frete.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { frete } from '../src/frete.js';\n\ntest('pesado custa mais', () => {\n  assert.equal(frete(11), 50);\n});\n",
  'docs/archive/SPEC-20260101-1000-prazo/main.md': '# SPEC-20260101-1000-prazo\n\n**Status**: done\n\n## Objetivo\n\nPrazo de devolução.\n',
  'README.md': '# loja\n\nVeja [pedidos](docs/features/pedidos/main.md).\n',
};
const FOLDERS = {
  'docs/features/pedidos/main.md': '# Feature: pedidos\n\n**Keywords:** pedido, compra, devolução\n\n## SPEC-1000: prazo de devolução\n\nO pedido pode ser devolvido até 30 dias depois da entrega, e o último dia vale inteiro. Veja [frete](../frete/main.md).\n\n## Links\n\n- [a SPEC](../../archive/SPEC-20260101-1000-prazo/main.md)\n',
  'docs/features/frete/main.md': '# Feature: frete\n\n**Keywords:** frete, entrega, peso\n\n## Como cobra\n\nAcima de 10 kg o frete custa 50; até 10 kg, custa 20.\n',
};
const OLD = {
  v2: { ...CODE, ...FOLDERS, 'docs/RULES.md': '# RULES.md — Sistema SPEC-driven v2 (LOJA)\n', 'scripts/lint-docs.sh': 'echo ok\n' },
  v3: { ...CODE, ...FOLDERS, 'docs/RULES.md': '# RULES — Sistema SPEC-driven (v3)\n', 'scripts/lint-docs.sh': 'echo ok\n' },
  'v4.1.1': {
    ...CODE,
    'README.md': '# loja\n\nVeja [pedidos](docs/features/pedidos.md).\n',
    'docs/.spec-system.json': JSON.stringify({ schema: 'sdd-4.0', template_revision: '4.1.1', commands: { test: 'node --test' } }),
    'docs/RULES.md': '# RULES — Sistema SPEC-driven v4\n',
    'docs/features/pedidos.md': '# Feature: pedidos\n\n**Keywords:** pedido, compra, devolução\n**Arquivos principais:**\n  - src/pedidos.js — prazo\n**Resumo:** Pedidos.\n\n## Estado atual\n\n- Prazo de devolução: 30 dias.\n\n### Delta de estado (SPEC-20260101-1000-prazo, 2026-01-01 10:00)\n\n- O último dia vale inteiro. Veja [frete](frete.md).\n',
    'docs/features/frete.md': '# Feature: frete\n\n**Keywords:** frete, entrega, peso\n**Arquivos principais:**\n  - src/frete.js\n**Resumo:** Entrega.\n\n## Estado atual\n\nAcima de 10 kg o frete custa 50; até 10 kg, custa 20.\n',
  },
};
OLD['v4'] = { ...OLD['v4.1.1'], 'docs/.spec-system.json': JSON.stringify({ schema: 'sdd-4', commands: { test: 'node --test' } }) };

async function oldProject(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-ree-'));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const git = async (...args) => {
    const { code, out } = await run('git', args, { cwd: root });
    assert.equal(code, 0, `git ${args.join(' ')}: ${out}`);
    return out.trim();
  };
  await git('init', '-q', '-b', 'main');
  fs.appendFileSync(path.join(root, '.git/config'), '[user]\n\tname = dev\n\temail = dev@example.com\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n');
  for (const [file, text] of Object.entries(files)) write(file, text);
  const commit = async (message) => {
    await git('add', '-A');
    await git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  await commit('antes');
  const tool = async (script, args, code = 0) => {
    const result = await run('node', [path.join(KIT, 'scripts', script), ...args], { cwd: root });
    assert.equal(result.code, code, result.out);
    return result.out;
  };
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const exists = (file) => fs.existsSync(path.join(root, file));
  return { root, write, read, exists, git, commit, rewrite: (...args) => tool('reescrever.mjs', args), refuses: (...args) => tool('reescrever.mjs', args, 1), migrate: (...args) => tool('migrar.mjs', args), remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}
const area = (name, files, rules) => `# Feature: ${name}\n\n**Keywords:** ${name}, compra, entrega, prazo\n**Arquivos principais:** ${files}\n**Resumo:** O que vale em ${name}.\n\n## Regras vigentes\n\n${rules.join('\n')}\n\n## Decisões arquiteturais ativas\n\n## Gotchas\n\n## Alternativas consideradas e rejeitadas\n`;
const PRAZO = '- **prazo-devolucao** — Devolução aceita até 30 dias depois da entrega; o 30º dia vale inteiro. (SPEC-20260101-1000)';
const PESO = '- **pesado-custa-mais** — Acima de 10 kg o frete custa 50; até 10 kg, inclusive, custa 20.';
/** O papel do subagente: escreve os quatro arquivos de cada área. */
function writeAreas({ write, read }) {
  const ids = (name) => read(`.reescrita/passagens/${name}.txt`).trim().split('\n').map((line) => line.split('\t')[0]);
  write('.reescrita/areas/pedidos.md', area('pedidos', 'src/pedidos.js', [PRAZO]));
  write('.reescrita/provas/pedidos.tsv', 'prazo-devolucao\ttest/pedidos.test.js::o trigésimo dia vale inteiro\n');
  write('.reescrita/destinos/pedidos.tsv', `${ids('pedidos').map((id, index) => (index ? `${id}\t-\tnada` : `${id}\tprazo-devolucao\tSPEC-20260101-1000-prazo`)).join('\n')}\n`);
  write('.reescrita/areas/frete.md', area('frete', 'src/frete.js', [PESO]));
  write('.reescrita/provas/frete.tsv', 'pesado-custa-mais\ttest/frete.test.js::pesado custa mais\n');
  write('.reescrita/destinos/frete.tsv', `${ids('frete').map((id) => `${id}\tpesado-custa-mais\tguia`).join('\n')}\n`);
}

describe('do texto antigo à forma nova', { concurrency: 4 }, () => {
  for (const [version, files] of Object.entries(OLD)) {
    it(`da ${version}: regra, prova, contrato, texto antigo e links no lugar`, async () => {
      const project = await oldProject(files);
      const { read, exists, rewrite, refuses } = project;
      try {
        has(await refuses('preparar'), 'ainda não está na v5');
        has(await project.migrate('.'), `migrado de ${version} para v5`);
        await project.commit('v5');
        has(await rewrite('preparar', '--lotes', '2'), '2 áreas em 2 lotes');
        assert.equal(await project.git('status', '--porcelain'), '', 'a pasta de trabalho fica fora do git');
        has(read('.reescrita/lote-1.md') + read('.reescrita/lote-2.md'), 'ESCREVER.md', '- pedidos', '- frete');
        lacks(read('.reescrita/ESCREVER.md'), '{{');
        has(await rewrite('situacao'), 'pedidos: ainda não escrita', '0 de 2 áreas prontas');
        has(await refuses('montar'), 'ainda há erro em 2 áreas');

        writeAreas(project);
        project.write('.reescrita/provas/frete.tsv', 'pesado-custa-mais\ttest/frete.test.js::teste que não existe\n');
        has(await refuses('conferir', 'frete'), 'não achei teste que não existe em test/frete.test.js');
        writeAreas(project);
        has(await rewrite('conferir', 'pedidos', 'frete'), 'pedidos: 1 regra, 1 com prova', 'sem erros');
        has(await rewrite('repetidas'), '0 pares');
        has(await rewrite('suspeitas', '--revisores', '1'), '2 regras para reler, em revisao-1.md (2)');
        has(await rewrite('amostra', '--revisores', '1'), 'amostra-1.md (2)');
        has(read('.reescrita/amostra-1.md'), '`pedidos/prazo-devolucao`', 'provas: test/pedidos.test.js::o trigésimo dia vale inteiro');

        has(await rewrite('montar', '--ver'), 'montaria: 2 áreas');
        assert.equal(await project.git('status', '--porcelain'), '', '--ver não grava nada');
        has(await rewrite('montar'), 'montado: 2 áreas em 2 arquivos, 2 regras, 2 com prova', 'sem erros');
        assert.equal(read('docs/features/pedidos.md'), area('pedidos', 'src/pedidos.js', [PRAZO]));
        assert.equal(exists('docs/features/pedidos'), false);
        has(read('test/pedidos.test.js'), "// pedidos/prazo-devolucao\ntest('o trigésimo dia vale inteiro'");
        has(read('docs/archive/SPEC-20260101-1000-prazo/main.md'), '## Contrato', '- [x] nova pedidos/prazo-devolucao: Devolução aceita até 30 dias');
        has(read('docs/archive/SPEC-20260101-1000-prazo/fechamento-pedidos.md'), '# O que esta SPEC mudou em pedidos', '../../features/pedidos.md', '30 dias');
        has(read('docs/guides/areas/frete.md'), '# frete: material de referência', 'Acima de 10 kg o frete custa 50');
        has(read('README.md'), '(docs/features/pedidos.md)');
        assert.equal((await run('node', ['--test'], { cwd: project.root })).code, 0);
        await project.commit('nativa');
        await rewrite('montar');
        assert.equal(await project.git('status', '--porcelain'), '', 'montar de novo não muda nada');
        fs.rmSync(path.join(project.root, '.reescrita'), { recursive: true });
        has(await rewrite('preparar'), 'nada a reescrever');
      } finally {
        project.remove();
      }
    });
  }

  it('material que sai da área: links refeitos, também no que uma montagem anterior deixou quebrado, e a área leva até ele', async () => {
    const spec = (id) => `# ${id}\n\n**Status**: draft\n\n## Objetivo\n\nX.\n`;
    const links = '[região](../../future/SPEC-20260301-0900-frete-por-regiao/main.md#objetivo), [mesma hora](../../future/SPEC-20260301-0900-expresso/), [largada](../../archive/SPEC-20260201-0900-largada/main.md), [pedidos](../pedidos/main.md), [regras](../../RULES.md)';
    const project = await oldProject({
      ...OLD.v2,
      'docs/features/frete/main.md': `${OLD.v2['docs/features/frete/main.md']}\nVeja ${links}.\n`,
      'docs/features/pedidos/main.md': OLD.v2['docs/features/pedidos/main.md'].replace('Veja [frete](../frete/main.md).', 'Veja [frete](../frete/main.md) e [região](../../future/SPEC-20260301-0900-frete-por-regiao/main.md).'),
      'docs/future/SPEC-20260301-0900-frete-por-regiao/main.md': spec('SPEC-20260301-0900-frete-por-regiao'),
      'docs/future/SPEC-20260301-0900-expresso/main.md': spec('SPEC-20260301-0900-expresso'),
      'docs/discard/SPEC-20260201-0900-largada/main.md': spec('SPEC-20260201-0900-largada'),
    });
    const { read, write, git, rewrite } = project;
    const tool = async (...args) => (await run('node', ['scripts/specctl.mjs', ...args], { cwd: project.root })).out;
    const guide = 'docs/guides/areas/frete.md';
    const closing = 'docs/archive/SPEC-20260101-1000-prazo/fechamento-pedidos.md';
    const fixed = '[região](../../future/frete-regiao.md#objetivo), [mesma hora](../../future/expresso.md), [largada](../../discard/SPEC-20260201-0900-largada/main.md), [pedidos](../../features/pedidos.md), regras.';
    try {
      // O texto vem do commit de antes da migração, com os links daquela época.
      const before = await git('rev-parse', 'HEAD');
      await project.migrate('.');
      await project.commit('v5');
      await rewrite('preparar', '--de', before);
      writeAreas(project);
      has(await rewrite('montar'), 'sem erros');
      has(read(guide), fixed);
      has(read(closing), '[frete](../../features/frete.md) e [região](../../future/frete-regiao.md).');
      has(read('docs/features/frete.md'), '**Resumo:** O que vale em frete.\n**Material de referência:** [docs/guides/areas/frete.md](../guides/areas/frete.md)\n\n## Regras vigentes');
      lacks(read('docs/features/pedidos.md'), 'Material de referência');
      has(await tool('context', 'frete'), 'material de referência: docs/guides/areas/frete.md');
      has(await tool('lint', '--ci'), 'sem erros');
      await project.commit('nativa');

      // Como o kit deixava antes: o link antigo no lugar novo, e nada na área.
      write(guide, read(guide).replace('../../future/frete-regiao.md', '../../future/SPEC-20260301-0900-frete-por-regiao/main.md').replace('regras.', '[regras](../../RULES.md).'));
      write('docs/features/frete.md', read('docs/features/frete.md').replace(/\*\*Material de referência.*\n/, ''));
      await rewrite('montar');
      assert.equal(await git('status', '--porcelain'), '', 'conserta sem repetir trecho');

      // A demanda que virou SPEC continua achada.
      await tool('open', 'frete-regiao', '--size', 'P', '--areas', 'frete');
      await rewrite('montar');
      has(read(guide), '[região](../../active/SPEC-20260301-0900-frete-por-regiao/main.md#objetivo)');
      assert.equal(read(guide).split('Veja [região]').length, 2, 'o trecho aparece uma vez só');
    } finally {
      project.remove();
    }
  });

  it('SPECs do mesmo minuto não se confundem: a regra e o trecho vão para a pasta citada pelo nome', async () => {
    const twin = 'SPEC-20260101-1000-aviso';
    const project = await oldProject({ ...OLD.v2, [`docs/archive/${twin}/main.md`]: `# ${twin}\n\n**Status**: done\n` });
    const { read, write, exists, rewrite, refuses } = project;
    const cite = (id) => {
      write('.reescrita/areas/pedidos.md', area('pedidos', 'src/pedidos.js', [PRAZO.replace('SPEC-20260101-1000', id)]).replace('## Gotchas\n', `## Gotchas\n\n- **dia-corrido** — O prazo conta dia corrido, e não dia útil. (${id})\n`));
      write('.reescrita/destinos/pedidos.tsv', read('.reescrita/destinos/pedidos.tsv').replace(/SPEC-\S+/g, id));
    };
    try {
      await project.migrate('.');
      await project.commit('v5');
      await rewrite('preparar');
      writeAreas(project);
      cite('SPEC-20260101-1000');
      const why = 'SPEC-20260101-1000 não está no arquivo, ou outra SPEC tem a mesma data e hora: use o nome inteiro da pasta';
      has(await refuses('conferir', 'pedidos'), `pedidos/prazo-devolucao: ${why}`, `pedidos/dia-corrido: ${why}`, '"SPEC-20260101-1000" não está no arquivo');
      cite('SPEC-20260101-1000-prazo');
      has(await rewrite('conferir', 'pedidos'), 'sem erros');
      has(await rewrite('montar'), '1 SPEC arquivada com o contrato', 'sem erros');
      has(read('docs/archive/SPEC-20260101-1000-prazo/main.md'), '- [x] nova pedidos/prazo-devolucao');
      assert.ok(exists('docs/archive/SPEC-20260101-1000-prazo/fechamento-pedidos.md'));
      lacks(read(`docs/archive/${twin}/main.md`), '## Contrato');
      assert.equal(exists(`docs/archive/${twin}/fechamento-pedidos.md`), false);
    } finally {
      project.remove();
    }
  });

  it('branch antiga entra depois: só o que ela mudou volta para revisão, e as sobras saem', async () => {
    const project = await oldProject(OLD.v2);
    const { read, write, exists, git, rewrite } = project;
    try {
      await git('switch', '-qc', 'antiga');
      write('docs/features/pedidos/main.md', `${read('docs/features/pedidos/main.md')}\n## SPEC-0900: presente\n\nPedido marcado como presente tem 45 dias.\n`);
      write('docs/active/SPEC-20260401-0900-presente/main.md', '# SPEC-20260401-0900-presente\n\n**Status**: in-progress\n\n## Objetivo\n\nPrazo maior para presente.\n');
      write('docs/active/SPEC-20260401-0900-presente/state.md', '# Estado\n\nFalta a tela.\n');
      write('src/pedidos.js', 'export const PRAZO = 30;\nexport const aceita = (dias, presente) => dias <= (presente ? 45 : PRAZO);\n');
      write('test/pedidos.test.js', `${read('test/pedidos.test.js')}\ntest('presente tem 45 dias', () => {\n  assert.ok(aceita(45, true));\n});\n`);
      await project.commit('presente');
      await git('switch', '-q', 'main');
      await project.migrate('.');
      await project.commit('v5');
      await rewrite('preparar');
      writeAreas(project);
      await rewrite('montar');
      fs.rmSync(path.join(project.root, '.reescrita'), { recursive: true });
      await project.commit('nativa');

      await git('switch', '-qc', 'traz-antiga');
      await run('git', ['merge', 'antiga'], { cwd: project.root }); // conflito esperado: a área mudou lá e saiu daqui
      await project.commit('merge');
      assert.ok(exists('docs/features/pedidos/main.md'));
      has(await project.migrate('.', '--restos'), 'convertidos os restos', '1 área voltou no texto antigo', 'preparar --ramo');
      has(read('docs/future/presente.md'), 'Prazo maior para presente.', 'Falta a tela.', 'Id na versão antiga: SPEC-20260401-0900-presente');
      assert.equal(exists('docs/active/SPEC-20260401-0900-presente'), false);

      has(await rewrite('preparar', '--ramo', 'antiga'), '1 área em 1 lote');
      has(read('.reescrita/lote-1.md'), 'ATUALIZAR.md', '- pedidos');
      has(read('.reescrita/mudancas/pedidos.diff'), '+Pedido marcado como presente tem 45 dias.');
      assert.equal(read('.reescrita/areas/pedidos.md'), read('docs/features/pedidos.md'), 'parte da área já reescrita');
      has(read('.reescrita/provas/pedidos.tsv'), 'prazo-devolucao\ttest/pedidos.test.js::o trigésimo dia vale inteiro');
      const ids = read('.reescrita/passagens/pedidos.txt').trim().split('\n');
      assert.equal(ids.length, 1, 'só o trecho que mudou');
      write('.reescrita/areas/pedidos.md', area('pedidos', 'src/pedidos.js', [PRAZO, '- **presente-45-dias** — Pedido marcado como presente aceita devolução até 45 dias depois da entrega.']));
      write('.reescrita/provas/pedidos.tsv', `${read('.reescrita/provas/pedidos.tsv')}presente-45-dias\ttest/pedidos.test.js::presente tem 45 dias\n`);
      write('.reescrita/destinos/pedidos.tsv', `${ids[0].split('\t')[0]}\tpresente-45-dias\tnada\n`);
      has(await rewrite('suspeitas', '--revisores', '1'), '1 regra para reler');
      has(await rewrite('montar'), '2 regras, 2 com prova', 'sem erros');
      assert.equal(exists('docs/features/pedidos'), false);
      has(read('test/pedidos.test.js'), "// pedidos/prazo-devolucao\ntest('o trig", "// pedidos/presente-45-dias\ntest('presente");
      has(read('docs/archive/SPEC-20260101-1000-prazo/fechamento-pedidos.md'), '30 dias');
      assert.equal((await run('node', ['--test'], { cwd: project.root })).code, 0);
    } finally {
      project.remove();
    }
  });

  it('o projeto andou durante a reescrita: prova que sumiu, prova que mudou e reescrita guardada em outro commit', async () => {
    const project = await oldProject(OLD.v2);
    const { read, write, git, rewrite } = project;
    try {
      const before = await git('rev-parse', 'HEAD');
      await git('switch', '-qc', 'reescrita');
      await project.migrate('.');
      await project.commit('v5');
      await rewrite('preparar');
      writeAreas(project);
      await rewrite('montar');
      fs.rmSync(path.join(project.root, '.reescrita'), { recursive: true });
      const native = await project.commit('nativa');

      await git('switch', '-q', 'main');
      write('docs/features/pedidos/main.md', read('docs/features/pedidos/main.md').replace('30 dias', '60 dias'));
      write('docs/features/frete/main.md', `${read('docs/features/frete/main.md')}\n## Expresso\n\nO expresso dobra a tarifa.\n`);
      write('src/pedidos.js', read('src/pedidos.js').replace('30', '60'));
      write('test/pedidos.test.js', read('test/pedidos.test.js').replace('aceita(30)', 'aceita(60)').replace('aceita(31)', 'aceita(61)'));
      write('test/frete.test.js', read('test/frete.test.js').replace('pesado custa mais', 'pesado paga tarifa cheia'));
      const after = await project.commit('sessenta');
      await project.migrate('.');
      await project.commit('v5');

      has(await rewrite('preparar', '--de', after, '--desde', before, '--nativa', native), '2 áreas', '1 prova sumiu');
      has(read('.reescrita/codigo/pedidos.txt'), 'mudou\tprazo-devolucao\ttest/pedidos.test.js::o trigésimo dia vale inteiro', 'src/pedidos.js');
      has(read('.reescrita/codigo/frete.txt'), 'sumiu\tpesado-custa-mais\ttest/frete.test.js::pesado custa mais');
      assert.equal(read('.reescrita/provas/frete.tsv').trim(), '');
      has(read('.reescrita/areas/pedidos.md'), '30 dias');
      const place = (name, text) => write(`.reescrita/destinos/${name}.tsv`, `${read(`.reescrita/passagens/${name}.txt`).trim().split('\n').map((line) => `${line.split('\t')[0]}\t-\t${text}`).join('\n')}\n`);
      place('pedidos', 'SPEC-20260101-1000');
      place('frete', 'guia');
      write('.reescrita/areas/pedidos.md', read('.reescrita/areas/pedidos.md').replace('até 30 dias', 'até 60 dias').replace('30º', '60º'));
      write('.reescrita/provas/frete.tsv', 'pesado-custa-mais\ttest/frete.test.js::pesado paga tarifa cheia\n');
      has(await rewrite('montar'), '2 regras, 2 com prova', 'sem erros');
      has(read('docs/features/pedidos.md'), 'até 60 dias');
      has(read('docs/guides/areas/frete.md'), 'Acima de 10 kg o frete custa 50', 'O expresso dobra a tarifa.');
      has(read('docs/archive/SPEC-20260101-1000-prazo/main.md'), 'aceita até 60 dias');
      has(read('test/frete.test.js'), "// frete/pesado-custa-mais\ntest('pesado paga tarifa cheia'");
    } finally {
      project.remove();
    }
  });
});

it('acha o teste que uma macro de Rust declara, e não confunde com o uso do nome', () => {
  const lines = [
    'fn ajuda() {', '    chama(remove_tudo, 1);', '}',
    'dual_store_test!(nasce_vazio, store, {', '    assert!(store.vazio());', '});',
    'store_tests! {', '    libsql_troca,', '    postgres_troca => troca();', '}',
    'lifecycle_test!(', '    cofre_some,', '    postgres_cofre_some,', '    cofre', ');',
  ];
  const at = (name) => findTest(lines, 'crates/a/tests/b.rs', name);
  assert.deepEqual(['nasce_vazio', 'libsql_troca', 'postgres_troca', 'cofre_some'].map(at), [3, 7, 8, 11]);
  assert.deepEqual(['remove_tudo', 'store'].map(at), [-1, -1]);
});
