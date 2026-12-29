import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe } from 'node:test';
import { caso, has, lacks } from './apoio.mjs';

const FILE = 'docs/programs/cobranca.md';
const guarda = async (p, name, ...options) => assert.equal((await p.sdd(['save', name, '--program', 'cobranca', ...options, '-'], `${name} do pedido`)).code, 0);
const itens = (p) => p.read(FILE).split('\n').filter((line) => line.startsWith('- ['));

/** Abre a demanda, prova a única regra dela e fecha. */
async function fecha(p, name) {
  const key = `pedidos/${name}-vale`;
  const opened = await p.sdd(['open', name, '--size', 'P', '--areas', 'pedidos', '-'], `nova ${key}: pedido vazio é recusado em ${name}\n`);
  assert.equal(opened.code, 0, opened.out);
  p.prove(key);
  const closed = await p.sdd(['close', '--message', `feat: ${name}`, '--no-memory']);
  assert.equal(closed.code, 0, closed.out);
}

describe('programa: várias SPECs com um objetivo só', { concurrency: 5 }, () => {
  caso('o arquivo lista quem faz parte, na ordem das dependências, e preserva o texto do projeto', async (p) => {
    await guarda(p, 'tela', '--depends', 'api', '--order', '1');
    await guarda(p, 'api', '--depends', 'esquema');
    await guarda(p, 'esquema');
    assert.equal((await p.sdd(['save', 'avulsa', '-'], 'Fora do programa')).code, 0);
    assert.deepEqual(itens(p), ['- [ ] esquema', '- [ ] api · depois de esquema', '- [ ] tela · depois de api']);
    has(p.read(FILE), '# Programa: cobranca\n', '  esquema do pedido\n');
    p.write(FILE, p.read(FILE).replace('# Programa: cobranca\n', '# Programa: cobranca\n\nObjetivo: trocar a cobrança até março.\n'));
    await guarda(p, 'relatorio');
    has(p.read(FILE), 'Objetivo: trocar a cobrança até março.', '- [ ] relatorio');
    const { out } = await p.sdd(['status']);
    has(out, '- cobranca: 0 de 4 fechadas · livre: esquema, relatorio · docs/programs/cobranca.md');
    has((await p.sdd(['brief'])).out, 'programa cobranca: 0 de 4 fechadas');
    has((await p.sdd(['lint'])).out, 'sem erros');
  });

  caso('fechar marca a SPEC, libera a próxima e vai no mesmo commit; fechadas em paralelo não brigam no merge', async (p) => {
    await guarda(p, 'esquema', '--order', '1');
    await guarda(p, 'api', '--order', '2');
    await guarda(p, 'tela', '--order', '3', '--depends', 'esquema,api');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'docs: programa');
    const main = await p.git('branch', '--show-current');
    const during = await p.sdd(['open', 'esquema', '--size', 'P', '--areas', 'pedidos']);
    has((await p.sdd(['status'])).out, '0 de 3 fechadas · em desenvolvimento: esquema · livre: api');
    assert.equal((await p.git('diff', '--name-only', '--', FILE)), '', 'abrir não mexe no arquivo');
    assert.equal((await p.sdd(['discard', '--reason', 'só para ver'])).code, 0, during.out);
    has(p.read(FILE), /^- \[-\] esquema · descartada, SPEC-\d{8}-\d{4}$/m);
    has((await p.sdd(['status'])).out, '0 de 2 fechadas');
    await p.git('reset', '-q', '--hard');
    await p.git('clean', '-fdq', 'docs');
    await p.git('switch', '-q', main);
    await p.git('branch', '-qD', 'spec/esquema');

    await fecha(p, 'esquema');
    has(await p.git('show', '--name-only', '--format=', 'HEAD'), FILE);
    await p.git('switch', '-q', main);
    await fecha(p, 'api');
    await p.git('switch', '-q', main);
    await p.git('merge', '-q', '--no-edit', 'spec/esquema');
    await p.git('merge', '-q', '--no-edit', 'spec/api');
    lacks(p.read(FILE), '<<<<<<<', '>>>>>>>');
    assert.deepEqual(itens(p).map((line) => line.replace(/SPEC-\d{8}-\d{4}/, 'ID')), ['- [x] esquema · ID', '- [x] api · ID', '- [ ] tela · depois de esquema, api']);
    has((await p.sdd(['status'])).out, '2 de 3 fechadas · livre: tela');
    lacks((await p.sdd(['lint'])).out, 'cobranca.md está desatualizado');
  });

  caso('a primeira pode ser aberta direto no programa, e a linha adiada continua nele', async (p) => {
    assert.equal((await p.sdd(['open', 'Esquema novo', '--size', 'P', '--areas', 'pedidos', '--program', 'cobranca', '-'], 'nova pedidos/minimo-um-item: pedido vazio é recusado\nnova pedidos/maximo: pedido tem até 50 itens\n')).code, 0);
    has(p.read(`docs/active/${p.list('docs/active')[0]}/main.md`), '**Programa:** cobranca\n');
    has(p.read(FILE), '- [ ] esquema-novo\n  Esquema novo');
    assert.equal((await p.sdd(['postpone', 'pedidos/maximo', '--quote', 'deixa o máximo para depois'])).code, 0);
    has(p.read('docs/future/pedidos-maximo.md'), '**Programa:** cobranca\n');
    has(p.read(FILE), '- [ ] pedidos-maximo');
  });

  caso('lint acusa o arquivo velho e --fix o refaz; pasta sem programa e arquivo só do usuário ficam em paz', async (p) => {
    p.write('docs/programs/anotacoes.md', '# Minhas anotações\n');
    has((await p.sdd(['lint'])).out, 'sem erros');
    lacks((await p.sdd(['lint'])).out, 'programs');
    lacks((await p.sdd(['status'])).out, 'programas:');
    await guarda(p, 'api');
    p.write(FILE, p.read(FILE).replace('- [ ] api', '- [x] api'));
    const { code, out } = await p.sdd(['lint', '--ci']);
    assert.equal(code, 1, out);
    has(out, 'docs/programs/cobranca.md está desatualizado');
    const velho = p.read(FILE);
    assert.equal((await p.sdd(['lint', '--fix', '--ci', '--no-links'])).code, 0, 'cópia parcial: o programa não se confere');
    assert.equal(p.read(FILE), velho);
    assert.equal((await p.sdd(['lint', '--fix'])).code, 0);
    has(p.read(FILE), '- [ ] api');
    assert.equal(p.read('docs/programs/anotacoes.md'), '# Minhas anotações\n');
  });

  caso('SPEC fechada sem o specctl: links refaz a lista que existe, e não cria outra', async (p) => {
    await guarda(p, 'esquema');
    await guarda(p, 'api', '--depends', 'esquema');
    const own = '# Programa: cobranca\n\nObjetivo: a cobrança nova.\n';
    p.write(FILE, p.read(FILE).replace('# Programa: cobranca\n', own));
    fs.rmSync(path.join(p.root, 'docs/future/esquema.md'));
    const id = 'SPEC-20260101-1000-esquema';
    const main = `# ${id}: Esquema\n\n**Porte:** P | **Áreas:** pedidos\n**Programa:** cobranca\n`;
    for (const phase of ['active', 'archive']) p.write(`docs/${phase}/${id}/main.md`, main);
    p.write('docs/future/solta.md', '**Programa:** sem-arquivo\n\nSolta\n');
    has((await p.sdd(['links', id])).out, `lista refeita: ${FILE}`);
    assert.deepEqual(itens(p), ['- [x] esquema · SPEC-20260101-1000', '- [ ] api · depois de esquema']);
    assert.ok(p.read(FILE).startsWith(own));
    assert.deepEqual(p.list('docs/programs'), ['cobranca.md']);
    lacks((await p.sdd(['links', id])).out, 'lista refeita');
  });

  caso('o resumo separa o título do texto, no programa e no status', async (p) => {
    assert.equal((await p.sdd(['save', 'api', '--program', 'cobranca', '-'], '# API nova\n\nCobra por dia.\n\n## Fora\n\nBoleto.')).code, 0);
    assert.equal((await p.sdd(['save', 'tela', '--program', 'cobranca', '-'], '# Tela pronta?\n')).code, 0);
    has(p.read(FILE), '- [ ] api\n  API nova: Cobra por dia. Fora: Boleto.\n', '- [ ] tela\n  Tela pronta?\n');
    has((await p.sdd(['status'])).out, '- api: API nova: Cobra por dia.');
  });

  caso('dependência em círculo e nome de programa vazio não travam nem gravam lixo', async (p) => {
    await guarda(p, 'a-um', '--depends', 'b-dois');
    await guarda(p, 'b-dois', '--depends', 'a-um');
    assert.equal(itens(p).length, 2);
    const { code, out } = await p.sdd(['save', 'c', '--program', '--order', '1', '-'], 'x');
    assert.equal(code, 1);
    has(out, 'diga o nome do programa');
  });
});
