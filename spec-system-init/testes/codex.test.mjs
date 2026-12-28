import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { install, installGlobally } from '../scripts/instalar.mjs';
import { has, lacks, project, run } from './apoio.mjs';

describe('uso com o Codex', { concurrency: 3 }, () => {
  it('skills, revisor, hooks e AGENTS.md, com os nomes que valem lá', async () => {
    const p = await project();
    try {
      const skill = p.read('.agents/skills/spec/SKILL.md');
      assert.match(skill, /^---\nname: spec\ndescription: .+\n---\n/);
      has(skill, 'Demanda: o que o usuário escreveu junto do comando.', '.agents/skills/spec-levantar/grande.md');
      for (const name of fs.readdirSync(path.join(p.root, '.agents/skills'))) {
        lacks(p.read(`.agents/skills/${name}/SKILL.md`), '$ARGUMENTS', '`/spec', '.claude/', 'CLAUDE.md', 'allowed-tools');
        has(p.read(`.agents/skills/${name}/agents/openai.yaml`), 'allow_implicit_invocation: false');
      }
      const reviewer = p.read('.codex/agents/spec-revisor.toml');
      has(reviewer, 'name = "spec-revisor"', 'model_reasoning_effort = "high"', 'developer_instructions = """\nVocê revisa');
      has(p.read('AGENTS.md'), 'Como se trabalha aqui', '`$spec-*`', '[CLAUDE.md](CLAUDE.md): leia antes');
      lacks(p.read('CLAUDE.md'), '$spec');
      assert.deepEqual(install(p.root).written, [], 'instalar de novo não muda nada');
    } finally {
      p.remove();
    }
  });

  it('o hook acha o specctl a partir de uma subpasta, mostra o mapa e barra o patch em SPEC encerrada', async () => {
    const p = await project();
    try {
      const { hooks } = JSON.parse(p.read('.codex/hooks.json'));
      const command = (event) => hooks[event][0].hooks[0].command;
      const call = (event, input, cwd = path.join(p.root, 'src')) => spawnSync(command(event), { cwd, shell: true, input: JSON.stringify(input), encoding: 'utf8' });
      const brief = call('SessionStart', { hook_event_name: 'SessionStart', source: 'startup' });
      assert.equal(brief.status, 0, brief.stderr);
      has(brief.stdout, 'SDD · loja', '- pedidos');
      const patch = (...files) => ({ tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n${files.map((file) => `*** Update File: ${file}\n@@\n-a\n+b`).join('\n')}\n*** End Patch` } });
      const refused = call('PreToolUse', patch('src/pedidos.js', 'docs/archive/SPEC-20260101-1000-a/main.md'));
      const { hookSpecificOutput } = JSON.parse(refused.stdout);
      assert.equal(hookSpecificOutput.permissionDecision, 'deny');
      has(hookSpecificOutput.permissionDecisionReason, 'docs/archive/SPEC-20260101-1000-a/main.md é registro de SPEC encerrada');
      for (const harmless of [patch('src/pedidos.js'), { tool_name: 'Bash', tool_input: { command: 'cat docs/INDEX.md' } }]) assert.equal(call('PreToolUse', harmless).stdout, '');
      call('UserPromptSubmit', { prompt: '$spec quero frete grátis' });
      call('UserPromptSubmit', { prompt: '[$spec-abrir](/x/SKILL.md) cupom de natal' });
      const { out } = await run('node', ['scripts/specctl.mjs', 'abrir', 'Cupom', '--porte', 'P', '--areas', 'pedidos'], { cwd: p.root });
      has(p.read(/arquivo: (\S+)/.exec(out)[1]), '> cupom de natal');
      assert.equal(call('SessionStart', {}, os.tmpdir()).status, 0, 'fora de um projeto, o hook não faz nada');
    } finally {
      p.remove();
    }
  });

  it('hooks que já existiam no .codex ficam, e --sem-codex não grava nada de lá', async () => {
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'meu.sh' }] };
    const both = await project({ files: { '.codex/hooks.json': JSON.stringify({ hooks: { PreToolUse: [mine] } }) } });
    const without = await project({ options: { semCodex: true } });
    try {
      const { PreToolUse } = JSON.parse(both.read('.codex/hooks.json')).hooks;
      assert.deepEqual([PreToolUse.length, PreToolUse[0]], [2, mine]);
      for (const place of ['.codex', '.agents', 'AGENTS.md']) assert.equal(fs.existsSync(path.join(without.root, place)), false, place);
    } finally {
      both.remove();
      without.remove();
    }
  });

  it('instalação global: guarda a versão que estava lá e deixa o kit completo nos dois', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-casa-'));
    try {
      fs.mkdirSync(path.join(home, '.codex'));
      fs.mkdirSync(path.join(home, '.claude/skills/spec-system-init'), { recursive: true });
      fs.writeFileSync(path.join(home, '.claude/skills/spec-system-init/SKILL.md'), 'v4.1');
      installGlobally(home);
      const [backup] = fs.readdirSync(path.join(home, '.claude/skills-guardadas'));
      assert.equal(fs.readFileSync(path.join(home, '.claude/skills-guardadas', backup, 'SKILL.md'), 'utf8'), 'v4.1');
      lacks(fs.readFileSync(path.join(home, '.agents/skills/spec-system-init/SKILL.md'), 'utf8'), 'CLAUDE_SKILL_DIR', '`/spec');
      for (const place of ['.claude', '.agents']) {
        const kit = path.join(home, place, 'skills/spec-system-init');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-novo-'));
        fs.writeFileSync(path.join(root, 'package.json'), '{"name":"novo","scripts":{"test":"node --test"}}');
        const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(kit, 'scripts/instalar.mjs'), root], { encoding: 'utf8' });
        assert.equal(status, 0, stderr);
        has(stdout, 'SDD v5 instalado', 'sem erros');
        assert.equal(fs.existsSync(path.join(kit, 'testes')), false);
        const skills = fs.readdirSync(kit, { recursive: true }).filter((file) => path.basename(file) === 'SKILL.md');
        assert.deepEqual(skills, ['SKILL.md'], 'os modelos não podem aparecer como skills');
        assert.equal(fs.existsSync(path.join(root, '.claude/skills/spec/SKILL.md')), true);
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
