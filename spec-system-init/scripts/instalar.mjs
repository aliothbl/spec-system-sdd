#!/usr/bin/env node
/**
 * Instala ou atualiza o SDD v5 num projeto. Pode rodar de novo quando quiser: só grava o que é do kit
 * e preserva o que é do projeto (memória, ajustes do manifesto e do workflow de CI, hooks e CLAUDE.md do usuário).
 *
 * uso: node instalar.mjs [pasta] [--nome "Projeto"] [--suite "..."] [--rapida "..."] [--arquivo "... {arquivos}"]
 *                        [--tipos "..."] [--lint "..."] [--provas a,b] [--lentas a,b] [--agents] [--sem-ci] [--permitir]
 * --permitir: o specctl roda sem pedir permissão a cada comando (permissions.allow do projeto)
 * em --arquivo: {arquivos} são os testes, {pastas} os pacotes (Go), {nomes} as classes (Java, C#) e {cargo} os alvos por pacote (Rust)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(KIT, 'templates');
const START = '<!-- sdd:inicio -->';
const END = '<!-- sdd:fim -->';

const readText = (file) => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const readJson = (file, fallback) => {
  try {
    return JSON.parse(readText(file));
  } catch {
    return fallback;
  }
};

/** Sem uv nem poetry, "python -m" acha a ferramenta mesmo quando ela não está no PATH. */
const pythonModule = () => `${['python', 'python3'].find((name) => spawnSync(name, ['--version']).status === 0) ?? 'python'} -m `;

/** Descobre como o projeto testa. O que não der para saber fica em branco e aparece no resumo. */
export function detectCommands(root) {
  const has = (...names) => names.some((name) => fs.existsSync(path.join(root, name)));
  const found = {};
  const pkg = readJson(path.join(root, 'package.json'), null);
  if (pkg) {
    const scripts = pkg.scripts ?? {};
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const manager = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock', 'bun.lockb') ? 'bun' : 'npm';
    const exec = { pnpm: 'pnpm exec', yarn: 'yarn', bun: 'bunx', npm: 'npx' }[manager];
    const script = (name) => (scripts[name] ? (name === 'test' && manager !== 'bun' ? `${manager} test` : `${manager} run ${name}`) : '');
    const first = (...names) => names.map(script).find(Boolean) ?? '';
    const real = scripts.test && !/no test specified/.test(scripts.test);
    const text = Object.values(scripts).join('\n');
    found.suite = real ? script('test') : '';
    found.rapida = first('test:unit', 'unit', 'test:fast');
    if (deps.vitest) found.arquivo = `${exec} vitest run {arquivos}`;
    else if (deps.jest || deps['ts-jest'] || deps['jest-expo']) found.arquivo = `${exec} jest {arquivos}`;
    else if (deps.mocha) found.arquivo = `${exec} mocha {arquivos}`;
    else if (/node --test/.test(text)) found.arquivo = 'node --test {arquivos}';
    else if (/bun test/.test(text)) found.arquivo = 'bun test {arquivos}';
    found.tipos = first('typecheck', 'type-check', 'check-types', 'tsc') || (has('tsconfig.json') && deps.typescript ? `${exec} tsc --noEmit` : '');
    found.lint = first('lint', 'lint:check');
  } else if (has('pyproject.toml', 'pytest.ini', 'setup.cfg', 'requirements.txt', 'tox.ini')) {
    const text = ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'setup.cfg'].filter((name) => has(name)).map((name) => readText(path.join(root, name))).join('\n');
    const prefix = has('uv.lock') ? 'uv run ' : has('poetry.lock') ? 'poetry run ' : pythonModule();
    if (/pytest/.test(text) || has('pytest.ini', 'tests', 'test')) Object.assign(found, { suite: `${prefix}pytest -q`, arquivo: `${prefix}pytest -q {arquivos}` });
    if (/\bruff\b/.test(text)) found.lint = `${prefix}ruff check .`;
    if (/\bmypy\b/.test(text)) found.tipos = `${prefix}mypy .`;
    else if (/\bpyright\b/.test(text)) found.tipos = / -m $/.test(prefix) ? 'pyright' : `${prefix}pyright`;
  } else if (has('go.mod')) Object.assign(found, { suite: 'go test ./...', arquivo: 'go test {pastas}', lint: 'go vet ./...' });
  else if (has('Cargo.toml')) {
    // compilar os testes já confere os tipos; um "cargo check" ao lado só disputaria a pasta target
    Object.assign(found, { suite: `cargo test${/^\[workspace\]/m.test(readText(path.join(root, 'Cargo.toml'))) ? ' --workspace' : ''}`, arquivo: 'cargo test --no-fail-fast {cargo}' });
  }
  else if (has('pubspec.yaml')) {
    const tool = /sdk:\s*flutter/.test(readText(path.join(root, 'pubspec.yaml'))) ? 'flutter' : 'dart';
    Object.assign(found, { suite: `${tool} test`, arquivo: `${tool} test {arquivos}`, lint: `${tool} analyze` });
  } else if (has('Gemfile') && has('spec')) Object.assign(found, { suite: 'bundle exec rspec', arquivo: 'bundle exec rspec {arquivos}' });
  else if (has('pom.xml')) {
    const mvn = has('mvnw') ? './mvnw -B' : 'mvn -B';
    // com vários módulos, o filtro por classe falha nos módulos que não têm aquela classe
    Object.assign(found, { suite: `${mvn} test`, arquivo: /<modules>/.test(readText(path.join(root, 'pom.xml'))) ? '' : `${mvn} test -Dtest={nomes}` });
  } else if (has('build.gradle', 'build.gradle.kts')) {
    const gradle = has('gradlew') ? './gradlew' : 'gradle';
    const settings = ['settings.gradle', 'settings.gradle.kts'].filter((name) => has(name)).map((name) => readText(path.join(root, name))).join('');
    Object.assign(found, { suite: `${gradle} test`, arquivo: /^\s*include\b/m.test(settings) ? '' : `${gradle} test --tests {nomes: --tests }` });
  } else if (fs.readdirSync(root).some((name) => /\.(sln|slnx|csproj)$/.test(name))) Object.assign(found, { suite: 'dotnet test', arquivo: 'dotnet test --filter "FullyQualifiedName~{nomes:|FullyQualifiedName~}"' });
  else if (has('composer.json') && has('phpunit.xml', 'phpunit.xml.dist')) found.suite = 'vendor/bin/phpunit';
  return Object.fromEntries(['suite', 'rapida', 'arquivo', 'tipos', 'lint'].map((name) => [name, found[name] ?? '']));
}

const PROOFS = ['**/test/**', '**/tests/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*', '**/*_test.*', '**/*_tests.rs', '**/tests.rs', '**/test_*.py', '**/*Test.*', '**/*Tests.*', '**/*_spec.rb'];
const SLOW = ['**/e2e/**', '**/*.e2e.*', '**/cypress/**', '**/playwright/**'];

/** Troca só o trecho entre as marcas; sem marcas, o bloco entra no topo, depois do título. */
export function insertBlock(text, block) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start >= 0 && end > start) return text.slice(0, start) + block.trim() + text.slice(end + END.length);
  const title = /^# .+\n+/.exec(text)?.[0] ?? '';
  return `${title}${block.trim()}\n${text.slice(title.length).trim() ? `\n${text.slice(title.length).trimStart()}` : ''}`;
}

/** O que um hook roda, com o que ele traz em base64 já decodificado: há projeto que chama o specctl por um script próprio e esconde assim o comando. */
export const hookText = (hook) => {
  const text = `${hook.command ?? ''} ${(hook.args ?? []).join(' ')}`;
  return [text, ...[...text.matchAll(/['"]([A-Za-z0-9+/]{8,}={0,2})['"]/g)].map(([, code]) => Buffer.from(code, 'base64').toString('utf8')).filter((plain) => /^[\x20-\x7e]+$/.test(plain))].join(' ');
};
/** Comandos que só o specctl da v4 tinha: hook que os chama falha a cada mensagem. */
const OLD_HOOK = /\bspecctl\b[\s\S]*\b(?:capsule|guard-read|guard-write|stamp-check|session-close)\b/;

/** Junta os hooks do kit aos do usuário, trocando apenas os que chamam o specctl. `old` diz que outros são da versão antiga. */
export function mergeHooks(settings, hooks, old = () => false) {
  const result = { ...settings, hooks: { ...settings.hooks } };
  const ours = (hook) => /specctl\.mjs/.test(hookText(hook)) || OLD_HOOK.test(hookText(hook)) || old(hook);
  for (const event of new Set([...Object.keys(result.hooks), ...Object.keys(hooks)])) {
    // Um hook do usuário pode dividir a entrada com um nosso: sai só o nosso.
    const kept = (result.hooks[event] ?? []).flatMap((entry) => {
      const rest = (entry.hooks ?? []).filter((hook) => !ours(hook));
      return rest.length === (entry.hooks ?? []).length ? [entry] : rest.length ? [{ ...entry, hooks: rest }] : [];
    });
    const merged = [...kept, ...(hooks[event] ?? [])];
    if (merged.length) result.hooks[event] = merged;
    else delete result.hooks[event];
  }
  return result;
}

/** Só o specctl, e só com o pedido explícito de quem instala. */
const PERMISSIONS = ['Bash(node scripts/specctl.mjs *)', 'PowerShell(node scripts/specctl.mjs *)'];
const allowTool = (settings) => ({ ...settings, permissions: { ...settings.permissions, allow: [...new Set([...(settings.permissions?.allow ?? []), ...PERMISSIONS])] } });

const addLines = (text, lines) => {
  const present = new Set(text.split('\n').map((line) => line.trim()));
  const missing = lines.filter((line) => !present.has(line));
  return missing.length ? `${text.trimEnd()}${text.trim() ? '\n' : ''}${missing.join('\n')}\n` : text;
};

/** No kit o modelo não se chama SKILL.md: o Codex procura esse nome em subpastas e listaria os modelos como skills de verdade. */
const asSkill = (file) => file.replace(/MODELO\.md$/, 'SKILL.md');

/** Os primeiros nomes da v5. Onde já estavam instalados viram atalho para o novo; projeto novo só recebe os novos. */
const RENAMED = { 'spec-abrir': 'spec-open', 'spec-levantar': 'spec-plan', 'spec-desenvolver': 'spec-build', 'spec-testar': 'spec-test', 'spec-fechar': 'spec-close' };
/** Arquivos de apoio que foram com a skill para a pasta nova. */
const MOVED = ['spec-levantar/grande.md', 'spec-testar/tela.md'];
/** O cabeçalho da skill nova (permissões, esforço), com o nome antigo e um corpo que manda ler a nova. */
const shortcut = (text, old, name) => text
  .replace(/^name: .+$/m, `name: ${old}`)
  .replace(/^description: .+$/m, `description: Nome antigo de ${name}, que faz a mesma coisa.`)
  .replace(/^(---\n[\s\S]*?\n---\n)[\s\S]*$/, (_, head) => `${head}\nEsta etapa agora se chama \`/${name}\`. Leia \`.claude/skills/${name}/SKILL.md\` e faça o que ela diz. Pedido do usuário: $ARGUMENTS\n`);

// ───────────────────────────────────────────── Codex

/** O mesmo texto, com os nomes que valem no Codex: lá a skill se chama com $, e as instruções moram no AGENTS.md. */
const forCodex = (text) => text.replace(/`\/spec/g, '`$spec').replaceAll('.claude/skills/', '.agents/skills/').replaceAll('no CLAUDE.md', 'no AGENTS.md').replace(/ ?\$ARGUMENTS/g, ' o que o usuário escreveu junto do comando.').replace(/ativa\. o que o usuário/g, 'ativa. Leve em conta o que o usuário');
const header = (text) => {
  const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  return { name: /^name: (.+)$/m.exec(head)[1], description: /^description: (.+)$/m.exec(head)[1], body };
};
function codexSkill(text) {
  const { name, description, body } = header(text);
  return `---\nname: ${name}\ndescription: ${description}\n---\n${forCodex(body)}`;
}
function codexAgent(text) {
  const { name, description, body } = header(text);
  return `name = ${JSON.stringify(name)}\ndescription = ${JSON.stringify(description)}\nmodel_reasoning_effort = "high"\ndeveloper_instructions = """\n${forCodex(body).trim().replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"')}\n"""\n`;
}
/** O Codex roda o hook na pasta da sessão, que pode ser uma subpasta: o comando sobe até achar o specctl. Serve em sh, cmd e PowerShell. */
const fromAbove = (command) => `node -e "const p=require('path'),f='scripts/specctl.mjs';let d=process.cwd();while(!require('fs').existsSync(p.join(d,f))){if(d===p.dirname(d))process.exit(0);d=p.dirname(d)}process.exit(require('child_process').spawnSync(process.execPath,[p.join(d,f),'${command}'],{stdio:'inherit',cwd:d}).status||0)"`;
/** A pergunta com opções é do Claude Code. No Codex o hook não teria o que ouvir, e evento que ele não conhece pode invalidar o arquivo inteiro. */
const codexHooks = ({ PostToolUse, ...hooks }) => Object.fromEntries(Object.entries(hooks).map(([event, entries]) => [event, entries.map((entry) => ({ ...entry, hooks: entry.hooks.map((hook) => ({ ...hook, command: fromAbove(/(\w+)$/.exec(hook.command)[1]) })) }))]));

/** O nome do repositório no servidor: o da pasta muda em cada clone e worktree. */
const repositoryName = (url) => /([^/:\\]+?)(?:\.git)?[/\\]?$/.exec(url?.trim() ?? '')?.[1];

export function install(root, options = {}) {
  const at = (...parts) => path.join(root, ...parts);
  const written = [];
  const write = (file, text) => {
    const target = at(file);
    if (fs.existsSync(target) && readText(target) === text) return;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const crlf = fs.existsSync(target) && fs.readFileSync(target, 'utf8').includes('\r\n');
    fs.writeFileSync(target, crlf ? text.replace(/\n/g, '\r\n') : text);
    written.push(file);
  };
  const template = (file) => readText(path.join(TEMPLATES, file));
  const current = (file) => (fs.existsSync(at(file)) ? readText(at(file)) : '');

  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (git('rev-parse', '--is-inside-work-tree').status !== 0) {
    const created = git('init', '-q', '-b', 'main');
    if (created.status !== 0) throw new Error(`o SDD precisa de git, e "git init" falhou: ${created.stderr}`);
    written.push('.git (repositório criado)');
  }

  const previous = readJson(at('docs/.spec-system.json'), {});
  if (previous.schema && previous.schema !== 'sdd-5') throw new Error(`este projeto usa ${previous.schema}. Rode antes: node "${path.join(KIT, 'scripts', 'migrar.mjs')}" "${root}"`);
  const detected = detectCommands(root);
  const commands = Object.fromEntries(Object.entries(detected).map(([name, value]) => [name, options[name] ?? previous.comandos?.[name] ?? value]));
  const branch = git('symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD').stdout?.trim().replace(/^origin\//, '');
  const manifest = {
    ...previous,
    schema: 'sdd-5',
    versao: '5.0.0',
    projeto: options.nome ?? previous.projeto ?? readJson(at('package.json'), {}).name ?? repositoryName(git('remote', 'get-url', 'origin').stdout) ?? path.basename(path.resolve(root)),
    comandos: commands,
    provas: options.provas ?? previous.provas ?? PROOFS,
    provas_lentas: options.lentas ?? previous.provas_lentas ?? SLOW,
    ramos_protegidos: previous.ramos_protegidos ?? [...new Set(['main', 'master', 'develop', 'homolog', 'hmg', ...(branch ? [branch] : [])])],
    areas_sensiveis: previous.areas_sensiveis ?? [],
    aprovacao: previous.aprovacao ?? 'autonoma',
    commit: previous.commit ?? 'automatico',
    commit_rodape: previous.commit_rodape ?? [],
    segredos_ignorar: previous.segredos_ignorar ?? [],
    tempo_limite_min: previous.tempo_limite_min ?? 20,
  };
  write('docs/.spec-system.json', `${JSON.stringify(manifest, null, 2)}\n`);

  write('scripts/specctl.mjs', template('scripts/specctl.mjs'));
  for (const dir of ['skills', 'agents']) {
    for (const file of fs.readdirSync(path.join(TEMPLATES, dir), { recursive: true }).map((name) => name.replace(/\\/g, '/'))) {
      if (fs.statSync(path.join(TEMPLATES, dir, file)).isFile()) write(`.claude/${dir}/${asSkill(file)}`, template(`${dir}/${file}`));
    }
  }
  for (const [old, name] of Object.entries(RENAMED)) {
    const text = shortcut(template(`skills/${name}/MODELO.md`), old, name);
    for (const [place, body] of [['.claude', text], ...(options.semCodex ? [] : [['.agents', codexSkill(text)]])]) if (current(`${place}/skills/${old}/SKILL.md`)) write(`${place}/skills/${old}/SKILL.md`, body);
  }
  for (const file of ['.claude', ...(options.semCodex ? [] : ['.agents'])].flatMap((place) => MOVED.map((name) => `${place}/skills/${name}`))) {
    if (!fs.existsSync(at(file))) continue;
    fs.rmSync(at(file));
    written.push(`${file} (saiu: foi para a skill de nome novo)`);
  }
  const settingsFile = '.claude/settings.json';
  const settings = current(settingsFile) ? readJson(at(settingsFile), null) : {};
  if (!settings) throw new Error(`${settingsFile} não é um JSON válido; corrija antes de instalar`);
  const merged = mergeHooks(options.permitir ? allowTool(settings) : settings, JSON.parse(template('hooks.json')), options.hookAntigo);
  write(settingsFile, `${JSON.stringify(merged, null, 2)}\n`);
  if (!options.semCodex) {
    for (const file of fs.readdirSync(path.join(TEMPLATES, 'skills'), { recursive: true }).map((name) => name.replace(/\\/g, '/'))) {
      if (!fs.statSync(path.join(TEMPLATES, 'skills', file)).isFile()) continue;
      const text = template(`skills/${file}`);
      write(`.agents/skills/${asSkill(file)}`, file.endsWith('/MODELO.md') ? codexSkill(text) : forCodex(text));
      // Como no Claude Code: só o usuário chama. Sem isto o Codex abriria a skill sozinho, e o AGENTS.md já traz o fluxo.
      if (file.endsWith('/MODELO.md')) write(`.agents/skills/${path.posix.dirname(file)}/agents/openai.yaml`, 'policy:\n  allow_implicit_invocation: false\n');
    }
    for (const file of fs.readdirSync(path.join(TEMPLATES, 'agents'))) write(`.codex/agents/${file.replace(/\.md$/, '.toml')}`, codexAgent(template(`agents/${file}`)));
    const file = '.codex/hooks.json';
    const mine = current(file) ? readJson(at(file), null) : {};
    if (!mine) throw new Error(`${file} não é um JSON válido; corrija antes de instalar`);
    write(file, `${JSON.stringify(mergeHooks(mine, codexHooks(JSON.parse(template('hooks.json'))), options.hookAntigo), null, 2)}\n`);
  }
  const allowed = PERMISSIONS.every((rule) => merged.permissions?.allow?.includes(rule));

  const block = template('CLAUDE.bloco.md');
  const imports = /^@(?:\.\/)?AGENTS\.md\s*$/m.test(current('CLAUDE.md'));
  if (!imports) write('CLAUDE.md', insertBlock(current('CLAUDE.md') || `# ${manifest.projeto}\n`, block));
  // Quem importa o AGENTS.md no CLAUDE.md tem um texto só para os dois; no outro caso, o AGENTS.md novo aponta para o que é do projeto.
  const pointer = `\nO que é próprio deste projeto (o que ele é, stack, comandos, cuidados) está em [CLAUDE.md](CLAUDE.md): leia antes de mexer no código. O resto dele repete o bloco acima.\n`;
  if (imports || !options.semCodex || current('AGENTS.md')) write('AGENTS.md', insertBlock(current('AGENTS.md') || `# ${manifest.projeto}\n${imports ? '' : pointer}`, imports ? block : forCodex(block)));

  // Áreas com união de linhas no merge: acréscimos de branches diferentes convivem, e a mesma regra duas vezes o lint acusa.
  write('.gitattributes', addLines(current('.gitattributes'), ['docs/features/**/*.md merge=union', 'docs/INDEX.md merge=union', 'scripts/specctl.mjs text eol=lf']));
  const remote = git('remote', 'get-url', 'origin').stdout ?? '';
  const gate = '.github/workflows/docs-gate.yml';
  const wanted = !options.semCi && (/github\.com/.test(remote) || fs.existsSync(at('.github')));
  // O projeto ajusta o workflow (um if: no job, outro runner, um script próprio no meio). Se ele já usa o specctl, é dele.
  const kept = wanted && (options.manterCi || (!options.trocarCi && /^[^#\n]*specctl\.mjs\b/m.test(current(gate)))) ? [gate] : [];
  if (wanted && !kept.length) write(gate, template('ci/docs-gate.yml'));

  fs.mkdirSync(at('docs/features'), { recursive: true });
  const lint = spawnSync(process.execPath, [at('scripts/specctl.mjs'), 'lint', '--fix'], { cwd: root, encoding: 'utf8' });
  return { manifest, written, kept, allowed, missing: Object.entries(commands).filter(([, value]) => !value).map(([name]) => name), lint: `${lint.stdout}${lint.stderr}`.trim(), upgraded: Boolean(previous.schema) };
}

/** Deixa o kit disponível em qualquer projeto: /spec-system-init no Claude Code e $spec-system-init no Codex. O que havia no lugar vai para uma cópia datada. */
export function installGlobally(home, { semCodex = false } = {}) {
  const lines = [];
  for (const [place, name] of [['.claude', 'Claude Code'], ...(semCodex || !fs.existsSync(path.join(home, '.codex')) ? [] : [['.agents', 'Codex']])]) {
    const target = path.join(home, place, 'skills', 'spec-system-init');
    if (path.resolve(target) === path.resolve(KIT)) throw new Error('rode a partir da pasta do kit, não da cópia instalada');
    if (fs.existsSync(target)) {
      const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');
      let backup = path.join(home, place, 'skills-guardadas', `spec-system-init-${stamp}`);
      for (let number = 2; fs.existsSync(backup); number++) backup = path.join(home, place, 'skills-guardadas', `spec-system-init-${stamp}-${number}`);
      fs.cpSync(target, backup, { recursive: true });
      fs.rmSync(target, { recursive: true, force: true });
      lines.push(`${name}: a versão que estava lá ficou em ${backup}`);
    }
    for (const part of ['SKILL.md', 'scripts', 'templates']) fs.cpSync(path.join(KIT, part), path.join(target, part), { recursive: true });
    // O Codex não preenche ${CLAUDE_SKILL_DIR}: lá o caminho vai escrito.
    if (place === '.agents') fs.writeFileSync(path.join(target, 'SKILL.md'), codexSkill(fs.readFileSync(path.join(KIT, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n')).replaceAll('${CLAUDE_SKILL_DIR}', target.replace(/\\/g, '/')));
    lines.push(`${name}: SDD v5 em ${target}; numa sessão nova, dentro do projeto: ${place === '.claude' ? '/' : '$'}spec-system-init`);
  }
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const options = {};
  let root = '.';
  const list = (value) => value.split(/,(?![^{}]*\})/).map((item) => item.trim()).filter(Boolean);
  for (let index = 0; index < args.length; index++) {
    const name = args[index].replace(/^--/, '');
    if (!args[index].startsWith('--')) root = args[index];
    else if (name === 'agents') continue; // o AGENTS.md agora sai sempre; a opção fica para não quebrar quem a usa
    else if (name === 'sem-codex') options.semCodex = true;
    else if (name === 'global') options.global = true;
    else if (name === 'sem-ci') options.semCi = true;
    else if (name === 'permitir') options.permitir = true;
    else if (['provas', 'lentas'].includes(name)) options[name] = list(args[++index] ?? '');
    else if (['nome', 'suite', 'rapida', 'arquivo', 'tipos', 'lint'].includes(name)) options[name] = args[++index] ?? '';
    else {
      console.error(`opção desconhecida: --${name}`);
      process.exit(1);
    }
  }
  try {
    if (options.global) {
      console.log(installGlobally(os.homedir(), options).join('\n'));
      process.exit(0);
    }
    const result = install(path.resolve(root), options);
    const why = { suite: 'sem ela nenhuma SPEC fecha', rapida: 'testes sem os lentos', arquivo: 'para rodar só os testes afetados; use {arquivos}, {pastas}, {nomes} ou {cargo}', tipos: 'verificação de tipos', lint: 'lint' };
    console.log([
      `SDD v5 ${result.upgraded ? 'atualizado' : 'instalado'} em ${path.resolve(root)}`,
      ...result.written.map((file) => `  ${file}`),
      ...result.kept.map((file) => `  ${file} ficou como está: já chama o specctl`),
      '',
      'comandos (docs/.spec-system.json):',
      ...Object.entries(result.manifest.comandos).map(([name, value]) => `  ${name}: ${value || `(vazio: ${why[name]})`}`),
      ...(result.allowed ? [] : ['', 'permissão: fora do modo automático, cada comando do specctl pede um ok. Para liberar só ele neste projeto, rode de novo com --permitir']),
      '',
      result.lint,
    ].join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
