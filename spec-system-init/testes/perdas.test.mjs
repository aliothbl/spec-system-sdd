// O que já se perdeu numa migração de verdade, e não pode se perder de novo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { hookText, mergeHooks } from '../scripts/instalar.mjs';
import { migrate, migrateArea } from '../scripts/migrar.mjs';
import { caso, has, lacks, run } from './apoio.mjs';

const PAUSED = 'SPEC-20260301-0900-imagens';
const SAME = ['um', 'dois'].map((name) => `SPEC-20260101-1000-${name}`);
const JOURNAL = `# Journal — SPEC-20260301-0900

## SNAPSHOT

**Onde tô:** duas imagens trocadas
**Próximo passo:** esperar o fabricante
**Bloqueio atual:** —

### Respostas-chave do usuário

## LOG (append-only)

## 2026-03-02 10:00 — [decisão] Exceção renovada

O usuário respondeu: "pode renovar até fevereiro". Ver [o contrato](main.md) e [a prova](evidence/varredura.log).
`;
const viaScript = (...args) => ({ type: 'command', command: `node -e "const a=JSON.parse(Buffer.from('${Buffer.from(JSON.stringify(args)).toString('base64')}','base64').toString());c.spawnSync(process.execPath,[p.join(r,'scripts','sdd.mjs'),...a])"` });
const MINE = { type: 'command', command: 'node scripts/avisa.mjs' };
const GATE = 'name: docs-gate\non:\n  push:\njobs:\n  docs:\n    runs-on: windows-latest\n    steps:\n      # node scripts/specctl.mjs audit\n      - run: node scripts/specctl.mjs self-test\n      - run: node scripts/sdd.mjs ci\n';
const FILES = {
  'package.json': { name: 'loja', scripts: { test: 'node --test' } },
  'scripts/sdd.mjs': "// chama scripts/specctl.mjs\n",
  'scripts/avisa.mjs': '// só meu\n',
  'tools/le.mjs': "JSON.parse(fs.readFileSync('docs/.spec-system.json')).commands.test;\n",
  'core/leitura/a.js': 'export const a = 1;\n',
  'core/envio/b.js': 'export const b = 1;\n',
  'docs/.spec-system.json': { schema: 'sdd-4.0', template_revision: '4.1.1', commands: { test: 'npm test' }, protected_branches: ['main'] },
  'docs/RULES.md': '# RULES\n',
  'docs/CONSTITUTION.md': '# C\n\n- P-1 — Nada de segredo no código (dono, 2026-01-02)\n- P-2 — Toda troca tem volta (dono, 2026-01-02)\n',
  'docs/ARCHITECTURE.md': '# A\n\nTexto meu.\n\n| Região | Feature |\n|---|---|\n| core/leitura/, envio/, nada/ | fila |\n\n## Fluxos\n\n- Compra: web → api\n',
  'docs/active/.gitkeep': '',
  'docs/claims/.gitkeep': '',
  'docs/programs/loja.md': `# Programa: loja\n\n- ${SAME[0]} | depende de: —\n- ${PAUSED} | depende de: ${SAME[0]}, SPEC-20260401-0900-outra\n- SPEC-20260401-0900-outra | depende de: —\n`,
  'docs/features/fila.md': `# Feature: fila\n\n**Keywords:** fila\n**Arquivos principais:**\n**Resumo:** Fila.\n\n## Estado atual\n\n- Cada item sai uma vez. (${SAME[1]})\n- O lote tem 10 itens. (${PAUSED})\n\n## Decisões arquiteturais ativas\n\n- **Banco único** (${SAME[0]}) — Um banco só.\n`,
  [`docs/future/${PAUSED}/main.md`]: '# SPEC-20260301-0900: Imagens\n\n**Status:** paused\n**Branch:** imagens\n\n## Objetivo\n\nTrocar.\n\n## Critério de aceite\n\n- [ ] Varredura limpa | verify: `npm run varre`\n',
  [`docs/future/${PAUSED}/journal.md`]: JOURNAL,
  [`docs/future/${PAUSED}/evidence/varredura.log`]: 'limpa\n',
  'docs/future/SPEC-20260401-0900-outra/main.md': '# SPEC-20260401-0900: Outra\n\n**Status:** draft\n\n## Objetivo\n\nOutra.\n',
  'docs/future/SPEC-20260401-0900-outra/journal.md': '# Journal\n\n**Onde tô:** <onde>\n\n## LOG (append-only)\n',
  [`docs/archive/${SAME[0]}/main.md`]: '# SPEC-20260101-1000: Um\n\nVale o [princípio](../../CONSTITUTION.md).\n\n- [ ] PDF [aceito-incompleto: "deixa" 2026-01-01 11:00]\n',
  [`docs/archive/${SAME[1]}/main.md`]: '# SPEC-20260101-1000: Dois\n',
  '.github/workflows/docs-gate.yml': GATE,
  '.claude/settings.json': { hooks: { UserPromptSubmit: [{ hooks: [viaScript('specctl', 'capsule'), MINE] }], Stop: [{ hooks: [viaScript('fim')] }] } },
};

async function project(files = FILES) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-perda-'));
  const git = async (...args) => {
    const { code, out } = await run('git', args, { cwd: root });
    assert.equal(code, 0, `git ${args.join(' ')}: ${out}`);
    return out.trim();
  };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  };
  await git('init', '-q', '-b', 'main');
  fs.appendFileSync(path.join(root, '.git/config'), '[user]\n\tname = dev\n\temail = dev@example.com\n[core]\n\tautocrlf = false\n');
  for (const [file, text] of Object.entries(files)) write(file, text);
  const save = async (message) => {
    await git('add', '-A');
    await git('commit', '-qm', message);
  };
  await save('antes');
  return { root, git, write, save, read: (file) => fs.readFileSync(path.join(root, file), 'utf8'), has: (file) => fs.existsSync(path.join(root, file)), sdd: (...args) => run('node', ['scripts/specctl.mjs', ...args], { cwd: root }), remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}
const example = (name, body) => it(name, async () => {
  const p = await project();
  try {
    await body(p);
  } finally {
    p.remove();
  }
});

describe('migração sem perda', { concurrency: 4 }, () => {
  example('origem ambígua leva o id inteiro, pasta vira padrão, e quem disse o princípio fica', async (p) => {
    const { notes } = migrate(p.root);
    const area = p.read('docs/features/fila.md');
    has(area, `Cada item sai uma vez. (${SAME[1]})`, 'O lote tem 10 itens. (SPEC-20260301-0900)', `Um banco só. (${SAME[0]})`, '**Arquivos principais:** core/leitura/**, core/envio/**\n');
    has(p.read('docs/future/aceitos-incompletos.md'), `- PDF ([${SAME[0]}](../archive/${SAME[0]}/main.md)): "deixa"`);
    has(p.read('docs/features/projeto.md'), 'Nada de segredo no código (dono, 2026-01-02)');
    has(p.read(`docs/archive/${SAME[0]}/main.md`), '[princípio](../../features/projeto.md)');
    const key = /\*\*(cada-item[\w-]*)\*\*/.exec(area)[1];
    const why = (await p.sdd('why', `fila/${key}`)).out;
    has(why, `docs/archive/${SAME[1]}: Dois`);
    lacks(why, `docs/archive/${SAME[0]}`);
    has(notes.join('\n'), 'tools/le.mjs', 'commands virou comandos');
    assert.ok(p.has('docs/active/.gitkeep') && p.has('docs/claims/.gitkeep'), 'teste do projeto pode contar com a pasta');
  });

  example('SPEC pausada guarda o journal, as provas e o jeito de conferir, e tudo volta com ela ao abrir', async (p) => {
    const plan = migrate(p.root);
    const demand = p.read('docs/future/imagens.md');
    has(demand, '**Onde tô:** duas imagens trocadas', '**Próximo passo:** esperar o fabricante', 'Varredura limpa (como se conferia: `npm run varre`)', 'na pasta de mesmo nome');
    lacks(demand, 'Bloqueio atual');
    assert.equal(p.read('docs/future/imagens/evidence/varredura.log'), 'limpa\n');
    has(p.read('docs/future/imagens/journal.md'), '"pode renovar até fevereiro"', '[o contrato](../imagens.md)', '[a prova](evidence/varredura.log)');
    assert.equal(p.has('docs/future/outra'), false, 'journal que é só o modelo não vai');
    lacks(p.read('docs/future/outra.md'), 'pasta de mesmo nome');
    assert.equal(plan.moves.length, 2);
    await p.save('v5');
    has((await p.sdd('search', 'renovar', 'fevereiro')).out, 'docs/future/imagens/journal.md');
    const opened = await p.sdd('open', 'imagens', '--size', 'P', '--areas', 'fila');
    assert.equal(opened.code, 0, opened.out);
    has(opened.out, 'veio com a demanda: evidence/, journal.md (2 arquivos)');
    assert.equal(p.has('docs/future/imagens'), false);
    assert.equal(p.read(`docs/active/${PAUSED}/evidence/varredura.log`), 'limpa\n');
    assert.equal((await p.sdd('note', 'decisão: seguir')).code, 0);
    has(p.read(`docs/active/${PAUSED}/journal.md`), '"pode renovar até fevereiro"', '**decisão** — seguir');
  });

  example('hook antigo que passa por script do projeto sai, o do usuário fica, e o workflow ajustado também', async (p) => {
    const { notes } = migrate(p.root);
    const { hooks } = JSON.parse(p.read('.claude/settings.json'));
    assert.deepEqual(hooks.UserPromptSubmit[0], { hooks: [MINE] });
    lacks(p.read('.claude/settings.json'), 'base64');
    assert.equal(hooks.Stop, undefined);
    assert.equal(p.read('.github/workflows/docs-gate.yml'), GATE);
    has(notes.join('\n'), '.claude/settings.json: 2 hooks saíram', 'docs-gate.yml ficou, porque foi ajustado pelo projeto. A linha 9 chama');
  });

  example('branch antiga trazida depois: --restos não apaga regra, prova, dependência nem workflow', async (p) => {
    await p.git('switch', '-qc', 'imagens');
    await p.git('mv', `docs/future/${PAUSED}`, `docs/active/${PAUSED}`);
    p.write(`docs/active/${PAUSED}/evidence/nova.txt`, 'nova\n');
    p.write('docs/CONSTITUTION.md', `${FILES['docs/CONSTITUTION.md']}- P-3 — Preço em centavos (dono, 2026-03-03)\n`);
    await p.save('trabalho');
    await p.git('switch', '-qc', 'parada', 'main');
    await p.git('switch', '-q', 'main');
    p.write('tools/x.mjs', '// anda\n');
    await p.save('main anda');
    const { notes } = migrate(p.root);
    has(notes.join('\n'), 'em outras branches: imagens. Feche');
    p.write('docs/features/projeto.md', p.read('docs/features/projeto.md').replace('Toda troca tem volta (dono, 2026-01-02)', 'Toda troca tem volta em um dia'));
    await p.save('v5');
    await p.git('switch', '-q', 'imagens');
    await run('git', ['merge', '-q', 'main'], { cwd: p.root });
    p.write('docs/future/imagens.md', await p.git('show', 'main:docs/future/imagens.md'));
    for (const folder of [`docs/future/${PAUSED}`, 'docs/future/imagens', `docs/active/${PAUSED}`]) fs.rmSync(path.join(p.root, folder), { recursive: true, force: true });
    await p.git('checkout', 'HEAD', '--', `docs/active/${PAUSED}`, 'docs/CONSTITUTION.md');
    p.write('docs/guides/x.md', '<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n');
    await p.save('traz a v5');
    assert.throws(() => migrate(p.root, { leftovers: true }), /marca de conflito de merge em docs\/guides\/x\.md/);
    await p.git('rm', '-q', 'docs/guides/x.md');
    await p.save('resolve');
    migrate(p.root, { leftovers: true });
    const common = p.read('docs/features/projeto.md');
    has(common, 'Nada de segredo no código', 'Toda troca tem volta em um dia', 'Preço em centavos', 'Compra: web → api');
    assert.equal(common.match(/Toda troca tem volta/g).length, 1);
    assert.equal(common.match(/Compra: web/g).length, 1);
    has(p.read('docs/future/imagens.md'), '**Programa:** loja', '**Depende de:** outra', `docs/archive/${SAME[0]}`);
    assert.equal(p.read('docs/future/imagens/evidence/nova.txt'), 'nova\n');
    assert.ok(p.has('docs/future/imagens/journal.md'));
    assert.equal(p.read('.github/workflows/docs-gate.yml'), GATE);
    has((await p.sdd('lint')).out, 'sem erros');
  });

  const demanda = 'docs/future/outra.md';
  /** Uma branch antiga mudou a demanda; a principal migrou e mudou o que `depois` disser. Devolve os avisos do --restos. */
  const voltaDaBranch = async (p, depois) => {
    const old = 'docs/future/SPEC-20260401-0900-outra/main.md';
    await p.git('switch', '-qc', 'antiga');
    p.write(old, FILES[old].replace('Outra.\n', 'Outra, com o prazo da branch.\n'));
    await p.save('a branch muda');
    await p.git('switch', '-q', 'main');
    migrate(p.root);
    await p.save('v5');
    depois();
    await p.save('a principal muda');
    await run('git', ['merge', '-q', 'antiga'], { cwd: p.root });
    await p.save('merge');
    return migrate(p.root, { leftovers: true }).notes.join('\n');
  };
  example('demanda que mudou aqui e na branch antiga fica com as duas mudanças', async (p) => {
    const notes = await voltaDaBranch(p, () => p.write(demanda, `${p.read(demanda).trimEnd()}\n\n## Condição\n\nSó depois do piloto.\n`));
    has(p.read(demanda), 'com o prazo da branch', 'Só depois do piloto.');
    has(notes, `${demanda}: mudou aqui e na branch antiga, e as duas mudanças ficaram`);
  });
  example('no mesmo trecho vale a branch, com aviso; e o que só ela mudou entra sem aviso', async (p) => {
    const notes = await voltaDaBranch(p, () => p.write(demanda, p.read(demanda).replace('Outra.\n', 'Outra, com o prazo daqui.\n')));
    has(p.read(demanda), 'com o prazo da branch');
    lacks(p.read(demanda), '<<<<<<<', 'com o prazo daqui');
    has(notes, `${demanda}: mudou aqui e na branch antiga, no mesmo trecho`);
    const other = await project();
    try {
      lacks(await voltaDaBranch(other, () => other.write('tools/y.mjs', '// anda\n')), 'mudou aqui e na branch antiga');
      has(other.read(demanda), 'com o prazo da branch');
    } finally {
      other.remove();
    }
  });
  example('demanda escrita por uma versão anterior do kit e acertada à mão: só entra o que a branch mudou', async (p) => {
    const old = 'docs/future/SPEC-20260401-0900-outra/main.md';
    p.write(old, `${FILES[old].trimEnd()}\n\n## Critérios\n\n- [x] Tela pronta (2026-04-02 10:00, commit \`abc1234\`)\n- [ ] Prazo de 10 dias\n\n## Riscos\n\nPouco tempo.\n`);
    await p.save('critérios');
    await p.git('switch', '-qc', 'antiga');
    p.write(old, p.read(old).replace('Pouco tempo.', 'Pouco tempo, e um só fornecedor.'));
    await p.save('a branch muda');
    await p.git('switch', '-qc', 'parada', 'main');
    p.write('tools/z.mjs', '// anda\n');
    p.write(old, `${p.read(old)} `);
    await p.save('toca o arquivo sem mudar o texto');
    await p.git('switch', '-q', 'main');
    migrate(p.root);
    const before = '- [x] Tela pronta (2026-04-02 10:00, commit `abc1234`)';
    const converted = p.read(demanda);
    has(converted, '- Cumprido em 2026-04-02 10:00');
    p.write(demanda, converted.replace(/- Cumprido em .*/, before));
    await p.save('v5, com o texto que a versão anterior escrevia');
    p.write(demanda, p.read(demanda).replace(before, '- Tela pronta desde abril').replace('10 dias', '15 dias'));
    await p.save('acertos à mão');
    const bring = async (branch) => {
      await run('git', ['merge', '-q', branch], { cwd: p.root });
      p.write(old, await p.git('show', `${branch}:${old}`));
      await p.save(`merge de ${branch}`);
      return migrate(p.root, { leftovers: true }).notes.join('\n');
    };
    const mine = p.read(demanda);
    lacks(await bring('parada'), 'mudou aqui e na branch antiga');
    assert.equal(p.read(demanda), mine);
    await p.save('nada da branch parada');
    const notes = await bring('antiga');
    has(p.read(demanda), '- Tela pronta desde abril', '15 dias', 'Pouco tempo, e um só fornecedor.');
    has(notes, 'e as duas mudanças ficaram');
  });
  example('fluxo reescrito no ARCHITECTURE.md depois da migração não volta como se a branch o trouxesse', async (p) => {
    const notes = await voltaDaBranch(p, () => p.write('docs/ARCHITECTURE.md', p.read('docs/ARCHITECTURE.md').replace('Compra: web → api', 'Compra: web → api → fila')));
    lacks(notes, 'fluxo novo');
    assert.equal(p.read('docs/features/projeto.md').match(/Compra: web/g).length, 1);
  });
});

describe('peças da migração', () => {
  it('a vírgula dentro de parênteses, chaves ou descrição não separa arquivos', () => {
    const { text } = migrateArea('x', '# Feature: x\n\n**Arquivos principais:**\n  - `src/a.js`, `src/b/` — cria, paga\n  - src/{c,d}.js (um, dois)\n**Resumo:** X.\n');
    has(text, '**Arquivos principais:** src/a.js, src/b/**, src/{c,d}.js\n');
  });
  it('comando escondido em base64 é lido, e só o da versão antiga sai', () => {
    assert.match(hookText(viaScript('specctl', 'guard-write')), /"specctl","guard-write"/);
    const kept = { hooks: [viaScript('specctl', 'brief')] };
    assert.deepEqual(mergeHooks({ hooks: { Stop: [kept, { hooks: [viaScript('specctl', 'session-close')] }] } }, {}).hooks, { Stop: [kept] });
  });
});

describe('o motor com o que a migração deixa', { concurrency: 2 }, () => {
  caso('pasta escrita em "Arquivos principais" não derruba a leitura e cobre o que está dentro', async (p) => {
    p.patch('docs/features/pedidos.md', 'src/pedidos.js, test/pedidos.test.js', 'src/, test');
    const { code, out } = await p.sdd(['context', 'pedidos']);
    assert.equal(code, 0, out);
    has(out, 'arquivos (linhas): src/**, test\n');
    assert.equal((await p.sdd(['open', 'Limite novo', '--size', 'P', '--areas', 'pedidos'])).code, 0);
  });
  caso('regra de SPEC aberta no mesmo minuto que outra cita o id inteiro', async (p) => {
    const id = await p.spec([], 'nova pedidos/pedido-vazio: pedido vazio é recusado\n');
    p.write(`docs/archive/${id.slice(0, 18)}-gemea/main.md`, '# Gêmea\n');
    p.prove('pedidos/pedido-vazio');
    const closed = await p.sdd(['close', '--message', 'feat: vazio', '--no-memory']);
    assert.equal(closed.code, 0, closed.out);
    has(p.read('docs/features/pedidos.md'), `- **pedido-vazio** — pedido vazio é recusado (${id})`);
    has((await p.sdd(['why', 'pedidos/pedido-vazio'])).out, `(${id})`);
  });
});
