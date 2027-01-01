import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseArgs } from '../templates/scripts/specctl.mjs';
import { install } from '../scripts/instalar.mjs';
import { KIT, NOVA, caso, has, lacks } from './apoio.mjs';

const OLD_COMMANDS = {
  abrir: 'open', contrato: 'contract', mapa: 'map', tarefa: 'task', testar: 'test', provar: 'prove', anotar: 'note', revisao: 'review', fechar: 'close', adiar: 'postpone',
  guardar: 'save', descartar: 'discard', pausar: 'pause', avisar: 'announce', contexto: 'context', porque: 'why', buscar: 'search',
};
const OLD_SKILLS = { 'spec-abrir': 'spec-open', 'spec-levantar': 'spec-plan', 'spec-desenvolver': 'spec-build', 'spec-testar': 'spec-test', 'spec-fechar': 'spec-close' };

describe('comandos em inglês, com os nomes de antes ainda valendo', { concurrency: 5 }, () => {
  caso('cada nome em português leva ao mesmo comando', async (p) => {
    await Promise.all(Object.entries(OLD_COMMANDS).map(async ([old, name]) => {
      const [before, now] = await Promise.all([old, name].map((word) => p.sdd(['help', word])));
      assert.equal(before.out, now.out);
      has(now.out, `specctl.mjs ${name}`);
    }));
    assert.equal((await p.sdd(['ajuda'])).out, (await p.sdd(['help'])).out);
  });

  it('cada opção em português vira a de hoje, com valor, com "=" e sem valor', () => {
    assert.deepEqual(parseArgs(['--porte', 'P', '--motivo=x y', '--tudo', 'a', '--sem-memoria', '-']), { flags: { size: 'P', reason: 'x y', all: true, 'no-memory': true }, rest: ['a', '-'] });
    assert.deepEqual(
      parseArgs(['--corrigir', '--de-novo', '--sem-commit', '--sem-links', '--inclui-alteracoes', '--de-vez', '--cita', 'c', '--ler', 'l', '--pedido', 'p', '--aprovado', 'a', '--instavel', 'i', '--depende', 'd', '--ordem', '1', '--mensagem', 'm']).flags,
      { fix: true, again: true, 'no-commit': true, 'no-links': true, 'include-changes': true, drop: true, quote: 'c', read: 'l', request: 'p', approved: 'a', flaky: 'i', depends: 'd', order: '1', message: 'm' },
    );
  });

  caso('o ciclo inteiro fecha só com os nomes de antes', async (p) => {
    const opened = await p.sdd(['abrir', 'Mínimo', '--porte', 'P', '--areas', 'pedidos']);
    assert.equal(opened.code, 0, opened.out);
    assert.equal((await p.sdd(['contrato', '-'], NOVA)).code, 0);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['testar', '--tudo'])).code, 0);
    const { code, out } = await p.sdd(['fechar', '--mensagem', 'feat: mínimo', '--sem-memoria']);
    assert.equal(code, 0, out);
    has(await p.git('log', '-1', '--format=%B'), 'feat: mínimo');
    has(p.read('docs/features/pedidos.md'), '- **minimo-um-item** — pedido vazio é recusado');
  });

  it('nenhum texto do kit ensina nome antigo', () => {
    const files = ['SKILL.md', ...fs.readdirSync(path.join(KIT, 'templates'), { recursive: true }).map((file) => path.join('templates', file))].filter((file) => /\.(md|mjs|json|yml)$/.test(file));
    const old = new RegExp(`(?:specctl(?:\\.mjs)?|TOOL\\}) (?:${Object.keys(OLD_COMMANDS).join('|')}|ajuda)\\b|--(?:porte|motivo|mensagem|corrigir|tudo|cita|ler|sem-memoria)\\b|\\bspec-(?:abrir|levantar|desenvolver|testar|fechar)\\b`);
    // A skill de instalação cita alguns, para contar que continuam valendo.
    const found = files.flatMap((file) => fs.readFileSync(path.join(KIT, file), 'utf8').split('\n').map((line, index) => [`${file}:${index + 1}`, line])).filter(([, line]) => old.test(line) && !line.includes('continuam funcionando'));
    assert.deepEqual(found, []);
  });

  caso('projeto que já tinha as skills em português fica com atalhos; projeto novo não ganha nenhum', async (p) => {
    for (const old of Object.keys(OLD_SKILLS)) for (const place of ['.claude', '.agents']) assert.equal(p.has(`${place}/skills/${old}`), false);
    for (const place of ['.claude', '.agents']) {
      for (const old of Object.keys(OLD_SKILLS)) p.write(`${place}/skills/${old}/SKILL.md`, `---\nname: ${old}\ndescription: x\n---\n\nTexto da versão anterior\n`);
      p.write(`${place}/skills/spec-levantar/grande.md`, 'x\n');
      p.write(`${place}/skills/spec-testar/tela.md`, 'x\n');
    }
    install(p.root);
    for (const [old, name] of Object.entries(OLD_SKILLS)) {
      const claude = p.read(`.claude/skills/${old}/SKILL.md`);
      has(claude, `name: ${old}\n`, 'disable-model-invocation: true', `\`/${name}\``, `.claude/skills/${name}/SKILL.md`, '$ARGUMENTS');
      lacks(claude, 'Texto da versão anterior');
      const codex = p.read(`.agents/skills/${old}/SKILL.md`);
      has(codex, `name: ${old}\n`, `\`$${name}\``, `.agents/skills/${name}/SKILL.md`);
      lacks(codex, '$ARGUMENTS', '.claude/', '/spec-open,');
    }
    for (const place of ['.claude', '.agents']) for (const file of ['spec-levantar/grande.md', 'spec-testar/tela.md']) assert.equal(p.has(`${place}/skills/${file}`), false);
    assert.deepEqual(install(p.root).written, [], 'instalar de novo não muda nada');
  });
});

describe('fluxo entre áreas', { concurrency: 2 }, () => {
  caso('o fechamento lembra dele, cria a área projeto na primeira vez e troca a linha na seguinte', async (p) => {
    const flow = '- projeto decisão fluxo-compra:';
    const opened = await p.sdd(['open', 'Mínimo', '--size', 'P', '--areas', 'pedidos', '-'], NOVA);
    has(opened.out, '- projeto decisão fluxo-nome:');
    p.prove('pedidos/minimo-um-item');
    const first = await p.sdd(['close', '-'], `${flow} pedidos → frete. O frete se calcula depois do total.\n`);
    assert.equal(first.code, 0, first.out);
    has(p.read('docs/features/projeto.md'), '**Resumo:** O que vale no projeto inteiro.', '- **fluxo-compra** — pedidos → frete. O frete se calcula depois do total.');
    has((await p.sdd(['context', 'pedidos'])).out, '- **fluxo-compra** — pedidos → frete.');

    await p.sdd(['open', 'Máximo', '--size', 'P', '--areas', 'pedidos', '-'], 'nova pedidos/maximo-dez: no máximo 10\n');
    p.prove('pedidos/maximo-dez');
    const second = await p.sdd(['close', '-'], `${flow} pedidos → frete → aviso.\n`);
    assert.equal(second.code, 0, second.out);
    const area = p.read('docs/features/projeto.md');
    has(area, '- **fluxo-compra** — pedidos → frete → aviso.');
    assert.equal(area.split('fluxo-compra').length, 2);
  });
});
