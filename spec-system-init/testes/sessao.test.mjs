import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe } from 'node:test';
import { NOVA, caso, has, lacks, run } from './apoio.mjs';

describe('sessão e hooks', { concurrency: 5 }, () => {
  caso('D10 e D11: o mapa sai em toda abertura de sessão, com todas as áreas', async (p) => {
    const settings = JSON.parse(p.read('.claude/settings.json'));
    assert.equal(settings.hooks.SessionStart[0].matcher, undefined, 'sem matcher vale para startup, resume, clear e compact');
    for (let n = 1; n <= 120; n++) p.write(`docs/features/area-${n}.md`, `# Feature: area-${n}\n\n**Resumo:** ${'resumo comprido '.repeat(8)}\n\n## Regras vigentes\n`);
    const { out } = await p.sdd(['brief']);
    for (const name of ['area-1,', 'area-60,', 'area-120', 'pedidos', 'frete']) has(out, name);
    assert.ok(out.length < 9900, `o Claude Code corta em 10.000 caracteres: ${out.length}`);
  });

  caso('o mapa conta onde a SPEC parou', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'quero mínimo de um item' }));
    await p.spec(undefined, NOVA);
    const saved = await p.sdd(['pausar', 'falta', 'só', 'o', 'teste do limite']);
    assert.equal(saved.code, 0, saved.out);
    assert.equal(await p.git('status', '--short'), '');
    has(await p.git('log', '-1', '--format=%B'), 'wip: Limite novo', 'falta só o teste do limite', 'Spec: SPEC-');
    has((await p.sdd(['brief'])).out, 'pedido: quero mínimo de um item', '- [ ] nova pedidos/minimo-um-item', 'parou em', 'falta só o teste do limite', 'nenhum teste cita');
    await p.git('switch', '-q', 'main');
    has((await p.sdd(['brief'])).out, 'em outras branches: Limite novo (spec/limite-novo)');
  });

  caso('SPEC avisada na principal: outro clone a vê e não a abre de novo; fechada, o aviso some', async (p) => {
    await p.git('init', '-q', '--bare', '.git/remoto.git');
    await p.git('remote', 'add', 'origin', path.join(p.root, '.git/remoto.git'));
    p.write('docs/future/limite-novo.md', '# Limite novo\n\nNo máximo cinco itens\n');
    p.write('docs/future/depois.md', '**Depende de:** limite-novo\n\n# Depois\n\nOutra coisa\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'demandas');
    await p.git('push', '-q', 'origin', 'main');
    const opened = await p.sdd(['abrir', 'limite-novo', '--porte', 'P', '--areas', 'pedidos']);
    has(opened.out, 'specctl.mjs avisar');
    await p.sdd(['contrato', '-'], NOVA);
    const id = p.list('docs/active')[0];
    const claim = `docs/claims/${id}.md`;
    const before = [await p.git('status', '--short'), await p.git('rev-parse', 'HEAD'), await p.git('rev-parse', 'main')];
    const { code, out } = await p.sdd(['avisar']);
    assert.equal(code, 0, out);
    assert.deepEqual([await p.git('status', '--short'), await p.git('rev-parse', 'HEAD'), await p.git('rev-parse', 'main')], before, 'nem a pasta nem as branches mudam');
    await p.git(.../git (push .+)/.exec(out)[1].split(' '));
    assert.equal(await p.git('diff', '--name-only', 'main', 'origin/main'), claim, 'o commit só leva o aviso');
    has((await p.sdd(['avisar'])).out, 'já avisada na main');

    const clone = path.join(p.root, '.git/outro');
    await p.git('clone', '-q', '-b', 'main', path.join(p.root, '.git/remoto.git'), clone);
    const there = (...args) => run('node', ['scripts/specctl.mjs', ...args], { cwd: clone });
    assert.ok(fs.existsSync(path.join(clone, 'docs/future/limite-novo.md')), 'o rascunho fica na principal até o merge');
    for (const command of ['status', 'brief']) {
      const seen = (await there(command)).out;
      has(seen, 'Limite novo', 'spec/limite-novo', 'depois');
      lacks(seen, /guardadas em docs\/future:[^]*limite-novo: /, 'futuro: limite-novo');
    }
    has((await there('status')).out, 'depois (espera limite-novo)');
    has((await there('abrir', 'Frete grátis', '--porte', 'P', '--areas', 'pedidos')).out, 'em voo na branch spec/limite-novo: Limite novo (pedidos)');
    await run('git', ['switch', '-q', 'main'], { cwd: clone });
    fs.rmSync(path.join(clone, 'docs/active'), { recursive: true });
    const again = await there('abrir', 'limite-novo', '--porte', 'P', '--areas', 'pedidos');
    assert.equal(again.code, 1);
    has(again.out, `${id} já está em desenvolvimento, por dev, na branch spec/limite-novo`);

    p.prove('pedidos/minimo-um-item');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'wip');
    await p.git('merge', '-q', '-m', 'traz a principal', 'origin/main');
    assert.ok(p.has(claim));
    lacks((await p.sdd(['status'])).out, 'em outras branches');
    const closed = await p.sdd(['fechar', '--sem-memoria']);
    assert.equal(closed.code, 0, closed.out);
    assert.equal(p.has(claim), false);
    assert.equal(await p.git('status', '--short'), '', 'o aviso sai no mesmo commit');
  });

  caso('aviso de SPEC já encerrada não conta como trabalho, e o lint o apaga', async (p) => {
    const id = 'SPEC-20260101-1000-antiga';
    p.write(`docs/archive/${id}/main.md`, `# ${id}: Antiga\n`);
    p.write(`docs/claims/${id}.md`, `**SPEC:** ${id}\n**Título:** Antiga\n**Owner:** @x\n**Branch:** feature/antiga\n**Features:** pedidos\n`);
    lacks((await p.sdd(['status'])).out, 'feature/antiga');
    has((await p.sdd(['lint'])).out, `docs/claims/${id}.md: a SPEC já encerrou`);
    assert.equal((await p.sdd(['lint', '--corrigir'])).code, 0);
    assert.equal(p.has(`docs/claims/${id}.md`), false);
  });

  caso('D3: a guarda protege só o que é gerado ou encerrado', async (p) => {
    const edit = (file) => p.sdd(['guarda'], JSON.stringify({ tool_input: { file_path: path.join(p.root, file) } }));
    for (const file of ['docs/INDEX.md', 'docs/archive/SPEC-1/main.md', 'docs/active/SPEC-1/.estado/lacre.json']) {
      const { code, out } = await edit(file);
      assert.equal(code, 0, file);
      const { permissionDecision, permissionDecisionReason } = JSON.parse(out).hookSpecificOutput;
      assert.equal(permissionDecision, 'deny', file);
      has(permissionDecisionReason, file);
    }
    for (const file of ['src/trace.ts', 'src/tracer.js', 'db/dump-schema.sql', 'public/logo.png', 'docs/features/pedidos.md', 'docs/active/SPEC-1/main.md']) assert.equal((await edit(file)).out.trim(), '', file);
  });

  caso('hook com entrada estranha nunca atrapalha a sessão', async (p) => {
    for (const command of ['brief', 'ouvir', 'guarda']) assert.equal((await p.sdd([command], 'isto não é json')).code, 0, command);
    p.write('docs/.spec-system.json', '{ quebrado');
    assert.equal((await p.sdd(['brief'])).code, 0);
  });

  caso('fora de um projeto com o kit, os hooks ficam quietos', async (p) => {
    const { code, out } = await run(process.execPath, [path.join(p.root, 'scripts/specctl.mjs'), 'brief'], { cwd: path.dirname(p.base) });
    assert.equal(code, 0);
    assert.equal(out, '');
  });

  caso('worktree tem o próprio estado e enxerga a branch certa', async (p) => {
    const tree = path.join(p.base, 'outra');
    await p.git('worktree', 'add', '-q', '-b', 'spec/lado', tree);
    const { out } = await run(process.execPath, [path.join(tree, 'scripts/specctl.mjs'), 'brief'], { cwd: tree });
    has(out, 'branch spec/lado');
  });
});
