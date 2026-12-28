import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe } from 'node:test';
import { NOVA, caso, has, lacks, run } from './apoio.mjs';

describe('consulta e encerramento', { concurrency: 5 }, () => {
  caso('a ajuda de cada comando traz o formato e o que ele confere, em poucas linhas', async (p) => {
    const { out } = await p.sdd(['ajuda']);
    has(out, 'ajuda <comando>', 'não precisa abrir o código');
    const names = ['abrir', 'contrato', 'tarefa', 'testar', 'provar', 'revisao', 'fechar', 'adiar', 'guardar', 'descartar', 'pausar', 'status', 'contexto', 'buscar', 'lint'];
    const texts = await Promise.all(names.map(async (name) => (await p.sdd(['ajuda', name])).out));
    texts.forEach((text, index) => {
      has(text, `specctl.mjs ${names[index]}`);
      assert.ok(text.length < 2600, `ajuda ${names[index]} tem ${text.length} caracteres`);
    });
    has(texts[1], '## Tarefas', '"nova" não pode existir na área');
    has(texts[6], 'antes de gravar', 'achado 1:', 'não roda de novo');
    assert.equal((await p.sdd(['ajuda', 'close'])).out, texts[6]);
    // A ajuda é a mesma fora de um projeto, onde os outros comandos não têm o que fazer.
    const outside = (args) => run(process.execPath, [path.join(p.root, 'scripts/specctl.mjs'), ...args], { cwd: os.tmpdir() });
    assert.deepEqual(await outside(['ajuda', 'fechar']), { code: 0, out: texts[6] });
    assert.deepEqual(await outside([]), { code: 0, out });
    has((await outside(['status'])).out, 'rode na pasta do projeto');
  });

  caso('buscar acha regra, decisão e SPEC arquivada', async (p) => {
    const id = await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    await p.sdd(['fechar']);
    const { out } = await p.sdd(['buscar', 'pedido vazio']);
    has(out, 'regra pedidos/minimo-um-item: pedido vazio é recusado', `docs/archive/${id}/main.md:`);
    has((await p.sdd(['buscar', 'memória'])).out, 'decisão em pedidos');
    has((await p.sdd(['buscar', 'zebra'])).out, 'nada encontrado');
  });

  caso('descartar guarda o motivo e o aprendizado, sem tocar no código', async (p) => {
    const id = await p.spec(undefined, `${NOVA}## Memória\n- pedidos rejeitado: validar no banco, porque não há banco\n`);
    p.write('src/meio.js', 'export const x = 1;\n');
    assert.equal((await p.sdd(['descartar'])).code, 1);
    const { code, out } = await p.sdd(['descartar', '--motivo', 'mudou a prioridade']);
    assert.equal(code, 0, out);
    has(p.read(`docs/discard/${id}/main.md`), 'mudou a prioridade');
    has(p.read('docs/features/pedidos.md'), 'validar no banco, porque não há banco');
    assert.ok(p.has('src/meio.js'));
    assert.deepEqual(p.list('docs/active'), []);
  });

  caso('contexto mostra uma área, e a do projeto inteiro vem junto', async (p) => {
    p.write('docs/features/projeto.md', '# Feature: projeto\n\n**Resumo:** O que vale em tudo.\n\n## Regras vigentes\n\n- **sem-dependencias** — Nenhuma dependência externa.\n');
    const { out } = await p.sdd(['contexto', 'frete']);
    has(out, 'projeto/sem-dependencias', 'frete/pesado-custa-mais');
    lacks(out, 'pedidos/limite-itens');
  });

  caso('área enorme é encurtada, dizendo o que ficou de fora', async (p) => {
    const rules = Array.from({ length: 200 }, (_, n) => `- **regra-${n}** — ${'texto da regra bem comprido '.repeat(6)}${n}.`).join('\n');
    p.write('docs/features/enorme.md', `# Feature: enorme\n\n**Resumo:** Grande.\n\n## Regras vigentes\n\n${rules}\n\n## Gotchas\n\n- **cuidado** — perigo real\n`);
    const { out } = await p.sdd(['contexto', 'enorme']);
    has(out, 'enorme/regra-0:', 'enorme/regra-199:', 'texto completo em docs/features/enorme.md');
  });

  caso('área que não cabe inteira: o que fala do pedido vai completo, o resto só pelo nome', async (p) => {
    const rules = Array.from({ length: 90 }, (_, n) => `- **planilha-${n}** — ${'O relatório mensal soma as colunas antes de gravar a planilha. '.repeat(4)}`);
    rules.splice(45, 0, '- **cupom-uma-vez** — Cada cliente usa o mesmo cupom uma vez só, mesmo que cancele a compra depois.');
    p.write('docs/features/enorme.md', `# Feature: enorme\n\n**Resumo:** Grande.\n\n## Regras vigentes\n\n${rules.join('\n')}\n\n## Gotchas\n\n- **fuso** — o relatório fecha no fuso do servidor\n- **clique-em-dobro** — dois cliques gravam dois usos do cupom\n`);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'enorme');
    const open = await p.sdd(['abrir', 'Cupom por cliente', '--porte', 'M', '--areas', 'enorme', '-'], 'O cliente não pode usar o mesmo cupom duas vezes.\n');
    for (const { out } of [open, await p.sdd(['contexto', 'enorme'])]) {
      has(out, 'enorme/cupom-uma-vez: Cada cliente usa o mesmo cupom uma vez só, mesmo que cancele a compra depois.', 'dois cliques gravam dois usos do cupom', 'só pelo nome', 'planilha-89', 'texto completo em docs/features/enorme.md');
      assert.ok(out.length < 21_000, `saída longa demais: ${out.length}`);
    }
  });

  caso('comando ou opção errada ajuda em vez de fingir que funcionou', async (p) => {
    const typo = await p.sdd(['fexar']);
    assert.equal(typo.code, 1);
    has(typo.out, 'comando desconhecido: fexar', 'fechar');
    const flag = await p.sdd(['testar', '--todos']);
    assert.equal(flag.code, 1);
    has(flag.out, 'opção desconhecida em testar: --todos', '--tudo');
  });

  caso('funciona de dentro de uma subpasta do projeto', async (p) => {
    const { code, out } = await run(process.execPath, ['../scripts/specctl.mjs', 'status'], { cwd: path.join(p.root, 'src') });
    assert.equal(code, 0, out);
    has(out, 'nenhuma SPEC ativa em main');
  });

  caso('projeto que é subpasta de um repositório maior', async (p) => {
    assert.ok(fs.existsSync(path.join(p.base, '.git')));
    const id = await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    has((await p.sdd(['testar'])).out, 'contrato: 1 de 1 com prova');
    const { code, out } = await p.sdd(['fechar']);
    assert.equal(code, 0, out);
    has(await p.git('show', '--name-only', '--format=', 'HEAD'), `apps/loja/docs/archive/${id}/main.md`, 'apps/loja/test/pedidos-minimo-um-item.test.js');
    assert.equal(await p.git('status', '--short'), '');
  }, { folder: 'apps/loja' });
});

describe('conferência no CI', { concurrency: 5 }, () => {
  const ci = (p) => p.sdd(['lint', '--ci', '--base', 'main']);

  caso('SPEC fechada passa; aberta, não', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'wip');
    has((await ci(p)).out, 'erro: SPEC ainda aberta');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    const { code, out } = await ci(p);
    assert.equal(code, 0, out);
  });

  caso('código sem SPEC não passa, a não ser que se declare livre', async (p) => {
    await p.git('switch', '-q', '-c', 'solta');
    p.patch('src/pedidos.js', 'LIMITE = 3', 'LIMITE = 9');
    await p.git('commit', '-qam', 'mudei');
    const refused = await ci(p);
    assert.equal(refused.code, 1);
    has(refused.out, 'mudança de código sem SPEC fechada');
    await p.git('commit', '-q', '--amend', '-m', 'estilo\n\nSpec: livre, só formatação');
    assert.equal((await ci(p)).code, 0);
  });

  // Numa subpasta do repositório, onde o caminho na base não é o mesmo da raiz.
  caso('SPEC que a base já tinha arquivada e só foi tocada não é conferida de novo; a que acabou de fechar, sim', async (p) => {
    const archive = (id, contract) => p.write(`docs/archive/${id}/main.md`, `# ${id}: Limite\n\n## Contrato\n${contract}`);
    const commit = async (message) => {
      await p.git('add', '-A');
      await p.git('commit', '-qm', message);
    };
    const [old, fresh] = ['SPEC-20260101-1000-antiga', 'SPEC-20260202-1000-nova'];
    const contract = '\n- [x] nova pedidos/limite-itens: Um pedido tem no máximo 3 itens.\n';
    archive(old, '');
    await commit('arquivada');
    await p.git('switch', '-q', '-c', 'migra');
    archive(old, contract);
    await commit('contrato na antiga');
    const touched = await ci(p);
    assert.equal(touched.code, 0, touched.out);
    archive(fresh, contract);
    await commit('fecha outra');
    const closed = await ci(p);
    assert.equal(closed.code, 1, closed.out);
    has(closed.out, `${fresh}: nenhum teste cita pedidos/limite-itens`);
    lacks(closed.out, old);
  }, { folder: 'apps/loja' });

  caso('tocar numa SPEC arquivada não libera código sem SPEC', async (p) => {
    p.write('docs/archive/SPEC-20260101-1000-antiga/main.md', '# SPEC-20260101-1000-antiga: Antiga\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'arquivada');
    await p.git('switch', '-q', '-c', 'solta');
    p.patch('docs/archive/SPEC-20260101-1000-antiga/main.md', 'Antiga', 'Antiga, revista');
    p.patch('src/pedidos.js', 'LIMITE = 3', 'LIMITE = 9');
    await p.git('commit', '-qam', 'mudei');
    const { code, out } = await ci(p);
    assert.equal(code, 1, out);
    has(out, 'mudança de código sem SPEC fechada');
  });

  caso('índice desatualizado é aviso no dia a dia e erro no CI', async (p) => {
    p.patch('docs/features/frete.md', 'Preço da entrega.', 'Quanto custa entregar.');
    const daily = await p.sdd(['lint']);
    assert.equal(daily.code, 0, daily.out);
    has(daily.out, 'aviso: docs/INDEX.md está desatualizado');
    const strict = await p.sdd(['lint', '--ci']);
    assert.equal(strict.code, 1, strict.out);
    has(strict.out, 'erro: docs/INDEX.md está desatualizado');
    assert.equal((await p.sdd(['lint', '--corrigir'])).code, 0);
    assert.equal((await p.sdd(['lint', '--ci'])).code, 0);
  });

  caso('SPEC recém-fechada com regra que não chegou à área é erro, a não ser que uma mais nova a tenha tirado', async (p) => {
    const archive = (id, closed, ...contract) => p.write(`docs/archive/${id}/main.md`, `# ${id}: Limite\n\n## Contrato\n\n${contract.map((line) => `- [x] ${line}\n`).join('')}${closed ? `\n## Fechamento\n\n${closed} · branch x · base y\n` : ''}`);
    const commit = async (message) => {
      await p.git('add', '-A');
      await p.git('commit', '-qm', message);
      return ci(p);
    };
    await p.git('switch', '-q', '-c', 'fecha');
    archive('SPEC-20260202-1000-a', '', 'nova pedidos/sumida: nunca chegou à área', 'muda frete/trocada: também não', 'entrega tela: mostra o total | manual: abrir', 'remove pedidos/antiga: caiu', 'nova pedidos/renomeada: mudou de nome depois');
    const first = await commit('fecha a primeira');
    assert.equal(first.code, 1, first.out);
    has(first.out, 'SPEC-20260202-1000-a: nova pedidos/sumida não está em docs/features/pedidos.md', 'muda frete/trocada não está em docs/features/frete.md', 'pedidos/renomeada');
    lacks(first.out, 'tela', 'pedidos/antiga');

    // Quem fechou antes não explica a falta, ainda que o id diga o contrário; quem fechou depois explica.
    archive('SPEC-20260303-1000-b', '2026-02-01 09:00', 'remove pedidos/sumida: engano');
    archive('SPEC-20260101-1000-c', '2026-02-03 09:00', 'remove pedidos/renomeada: virou limite-itens', 'remove frete/trocada: caiu');
    const second = await commit('fecha as outras');
    assert.equal(second.code, 1, second.out);
    has(second.out, 'nova pedidos/sumida não está');
    lacks(second.out, 'renomeada', 'trocada');
  });

  caso('"Depende de" que não aponta para nada: aviso no lint, erro no CI', async (p) => {
    const spec = (phase, id, header = '') => p.write(`docs/${phase}/${id}/main.md`, `# ${id}: X\n${header}\n## Pedido\n\n> x\n`);
    spec('archive', 'SPEC-20260101-1000-fechada');
    spec('archive', 'SPEC-20260102-1000-de-ideia-a-entrega', '\nId na versão antiga: SPEC-20250101-0900-ideia\n');
    spec('discard', 'SPEC-20260103-1000-largada');
    p.write('docs/future/base.md', 'A base.\n\nId na versão antiga: SPEC-20250202-0900-base-de-tudo\n');
    const demand = (name, depends) => p.write(`docs/future/${name}.md`, `**Ordem:** 1\n**Depende de:** ${depends}\n\nTexto.\n`);
    demand('a', 'base, `fechada`, SPEC-20260101-1000, SPEC-20260103-1000-largada, ideia-entrega');
    demand('b', 'SPEC-20250202-0900-base-de-tudo, SPEC-20250101-0900, [A base, inteira](base.md), [ela](../archive/SPEC-20260101-1000-fechada/main.md#pedido) (arquivada, faz tempo)');
    demand('c', '— (ad-hoc; ver o time)');
    demand('d', 'nenhuma');
    demand('e', 'aprovação do jurídico, contrato assinado, [o chamado](https://x.y/chamados/12)');
    demand('f', '');
    const fine = await p.sdd(['lint', '--ci']);
    assert.equal(fine.code, 0, fine.out);
    lacks(fine.out, 'depende de');

    demand('g', 'bases, SPEC-20260101-1001, [x](sumiu.md), base');
    const daily = await p.sdd(['lint']);
    assert.equal(daily.code, 0, daily.out);
    has(daily.out, 'aviso: docs/future/g.md: depende de bases, que não é demanda nem SPEC (seria base?)', 'depende de SPEC-20260101-1001,', 'depende de sumiu,');
    lacks(daily.out, 'depende de base,');
    const strict = await p.sdd(['lint', '--ci']);
    assert.equal(strict.code, 1, strict.out);
    has(strict.out, 'erro: docs/future/g.md: depende de bases, que não é demanda nem SPEC');

    // Aberta, a demanda leva a linha para o cabeçalho, e o nome dela continua valendo para quem a espera.
    fs.rmSync(path.join(p.root, 'docs/future/base.md'));
    spec('active', 'SPEC-20260104-1000-base', '\n**Depende de:** nada-disso\n');
    const open = await p.sdd(['lint']);
    has(open.out, 'aviso: docs/active/SPEC-20260104-1000-base/main.md: depende de nada-disso,');
    lacks(open.out, 'depende de base,');
  });

  caso('regra em dobro depois de um merge é erro', async (p) => {
    p.patch('docs/features/pedidos.md', '- **limite-itens** — Um pedido tem no máximo 3 itens.', '- **limite-itens** — Um pedido tem no máximo 3 itens.\n- **limite-itens** — Um pedido tem no máximo 9 itens.');
    const { code, out } = await p.sdd(['lint']);
    assert.equal(code, 1);
    has(out, 'chave repetida: pedidos/limite-itens');
  });

  caso('teste que cita regra que não existe vira aviso com sugestão', async (p) => {
    p.prove('pedidos/limite-item');
    p.write('test/rota.test.js', "import test from 'node:test';\ntest('chama GET pedidos/exportar', () => {});\n");
    const { out } = await p.sdd(['lint']);
    has(out, 'cita pedidos/limite-item, que não é regra (seria pedidos/limite-itens?)');
    lacks(out, 'pedidos/exportar');
  });
});
