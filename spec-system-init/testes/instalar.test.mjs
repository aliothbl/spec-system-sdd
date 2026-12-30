import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { detectCommands, insertBlock, install, mergeHooks } from '../scripts/instalar.mjs';
import { KIT, caso, has, lacks, run } from './apoio.mjs';

const folder = (files) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-inst-'));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return root;
};
const detect = (files) => {
  const root = folder(files);
  try {
    return detectCommands(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

describe('descoberta dos comandos', () => {
  it('Node com vitest, pnpm e TypeScript', () => {
    assert.deepEqual(detect({ 'pnpm-lock.yaml': '', 'tsconfig.json': '{}', 'package.json': { scripts: { test: 'vitest run', lint: 'eslint .' }, devDependencies: { vitest: '3', typescript: '5' } } }), { suite: 'pnpm test', rapida: '', arquivo: 'pnpm exec vitest run {arquivos}', tipos: 'pnpm exec tsc --noEmit', lint: 'pnpm run lint' });
  });
  it('jest, node --test, e o "no test specified" do npm', () => {
    assert.equal(detect({ 'package.json': { scripts: { test: 'jest' }, devDependencies: { jest: '30' } } }).arquivo, 'npx jest {arquivos}');
    assert.equal(detect({ 'package.json': { scripts: { test: 'node --test', 'test:unit': 'node --test test/unit' } } }).rapida, 'npm run test:unit');
    assert.equal(detect({ 'package.json': { scripts: { test: 'echo "Error: no test specified" && exit 1' } } }).suite, '');
  });
  it('Python, Go, Rust, Flutter, Java e .NET', () => {
    assert.deepEqual(detect({ 'uv.lock': '', 'pyproject.toml': '[tool.ruff]\n[tool.pytest.ini_options]\n[tool.mypy]' }), { suite: 'uv run pytest -q', rapida: '', arquivo: 'uv run pytest -q {arquivos}', tipos: 'uv run mypy .', lint: 'uv run ruff check .' });
    const plain = detect({ 'requirements.txt': 'pytest\nruff\npyright\n' });
    assert.match(plain.suite, /^python3? -m pytest -q$/);
    assert.match(plain.lint, /^python3? -m ruff check \.$/);
    assert.equal(plain.tipos, 'pyright');
    assert.deepEqual([detect({ 'go.mod': 'module x' }).suite, detect({ 'go.mod': 'module x' }).arquivo], ['go test ./...', 'go test {pastas}']);
    assert.deepEqual(detect({ 'Cargo.toml': '[package]' }), { suite: 'cargo test', rapida: '', arquivo: 'cargo test --no-fail-fast {cargo}', tipos: '', lint: '' });
    assert.equal(detect({ 'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n' }).suite, 'cargo test --workspace');
    assert.equal(detect({ 'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter\n' }).suite, 'flutter test');
    assert.equal(detect({ 'Loja.sln': '' }).arquivo, 'dotnet test --filter "FullyQualifiedName~{nomes:|FullyQualifiedName~}"');
    assert.deepEqual([detect({ 'pom.xml': '<project/>', mvnw: '' }).suite, detect({ 'pom.xml': '<project/>' }).arquivo, detect({ 'pom.xml': '<modules>' }).arquivo], ['./mvnw -B test', 'mvn -B test -Dtest={nomes}', '']);
    assert.deepEqual([detect({ 'build.gradle': '', gradlew: '' }).arquivo, detect({ 'build.gradle.kts': '', 'settings.gradle.kts': 'include(":a")' }).arquivo], ['./gradlew test --tests {nomes: --tests }', '']);
  });
  it('projeto vazio não inventa comando', () => {
    assert.deepEqual(detect({}), { suite: '', rapida: '', arquivo: '', tipos: '', lint: '' });
  });
});

describe('convivência com o que já existe', () => {
  it('o bloco entra depois do título e é trocado sem duplicar', () => {
    const block = '<!-- sdd:inicio -->\nnovo\n<!-- sdd:fim -->\n';
    const once = insertBlock('# Projeto\n\nMeu texto.\n', block);
    assert.equal(once, '# Projeto\n\n<!-- sdd:inicio -->\nnovo\n<!-- sdd:fim -->\n\nMeu texto.\n');
    assert.equal(insertBlock(once, block.replace('novo', 'mais novo')), once.replace('novo', 'mais novo'));
  });
  it('hooks do usuário ficam; os do kit são trocados', () => {
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'meu.sh' }] };
    const old = { hooks: [{ type: 'command', command: 'node scripts/specctl.mjs capsule' }] };
    const merged = mergeHooks({ permissions: { allow: ['x'] }, hooks: { PreToolUse: [mine], Stop: [old] } }, { PreToolUse: [{ hooks: [{ command: 'node specctl.mjs guarda' }] }] });
    assert.deepEqual(merged.permissions, { allow: ['x'] });
    assert.equal(merged.hooks.Stop, undefined);
    assert.equal(merged.hooks.PreToolUse.length, 2);
    assert.deepEqual(merged.hooks.PreToolUse[0], mine);
  });

  caso('instalar de novo não muda nada, e o que é do projeto fica', async (p) => {
    p.setManifest({ aprovacao: 'usuario', areas_sensiveis: ['frete'] });
    p.write('CLAUDE.md', `${p.read('CLAUDE.md')}\n## Meu\n\ntexto meu\n`);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'ajustes');
    const { written, upgraded } = install(p.root);
    assert.equal(upgraded, true);
    assert.deepEqual(written, []);
    assert.equal(await p.git('status', '--short'), '');
    has(p.read('CLAUDE.md'), 'texto meu', 'Entrada que falta ou vem com outro tipo é recusada antes de tudo');
    has(p.read('docs/.spec-system.json'), '"aprovacao": "usuario"');
  });

  it('sem package.json, o nome é o do repositório no servidor, não o da pasta deste clone', async () => {
    const root = folder({ 'go.mod': 'module loja\n' });
    try {
      await run('git', ['init', '-q', root]);
      await run('git', ['-C', root, 'remote', 'add', 'origin', 'git@example.com:equipe/loja-virtual.git']);
      install(root);
      assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'docs/.spec-system.json'), 'utf8')).projeto, 'loja-virtual');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  caso('workflow que já chama o specctl fica como o projeto o ajustou, e a saída diz; o que falta ou não chama é o do kit', async (p) => {
    const gate = '.github/workflows/docs-gate.yml';
    const update = () => run(process.execPath, [path.join(KIT, 'scripts/instalar.mjs'), '.'], { cwd: p.root });
    const template = fs.readFileSync(path.join(KIT, 'templates/ci/docs-gate.yml'), 'utf8');
    assert.equal(p.has(gate), false);
    p.write('.github/dependabot.yml', 'version: 2\n');
    lacks((await update()).out, 'ficou como está');
    assert.equal(p.read(gate), template);

    const adjusted = template.replace('    runs-on: ubuntu-latest\n', "    if: github.actor != 'dependabot[bot]'\n    runs-on: ubuntu-latest\n");
    assert.notEqual(adjusted, template);
    p.write(gate, adjusted);
    const { code, out } = await update();
    assert.equal(code, 0, out);
    assert.equal(p.read(gate), adjusted);
    has(out, `  ${gate} ficou como está`);

    for (const other of ['name: docs-gate\njobs: {}\n', template.replace('        run: node', '        # run: node')]) {
      p.write(gate, other);
      lacks((await update()).out, 'ficou como está');
      assert.equal(p.read(gate), template);
    }
  });

  it('permissão para o specctl só com pedido explícito, sem mexer nas que existem', () => {
    const root = folder({ '.claude/settings.json': { permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'] } } });
    const settings = () => JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).permissions;
    try {
      assert.equal(install(root).allowed, false);
      assert.deepEqual(settings(), { allow: ['Bash(npm test)'], deny: ['Read(.env)'] });
      assert.equal(install(root, { permitir: true }).allowed, true);
      assert.deepEqual(settings(), { allow: ['Bash(npm test)', 'Bash(node scripts/specctl.mjs *)', 'PowerShell(node scripts/specctl.mjs *)'], deny: ['Read(.env)'] });
      assert.equal(install(root).allowed, true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('--provas e --lentas aceitam padrão com chaves', async () => {
    const root = folder({ 'package.json': { scripts: { test: 'node --test' } } });
    try {
      const { code, out } = await run(process.execPath, [path.join(KIT, 'scripts/instalar.mjs'), root, '--provas', '**/*.test.{ts,tsx}, test/**', '--lentas', 'e2e/{a,b}/**', '--sem-ci']);
      assert.equal(code, 0, out);
      const { provas, provas_lentas } = JSON.parse(fs.readFileSync(path.join(root, 'docs/.spec-system.json'), 'utf8'));
      assert.deepEqual([provas, provas_lentas], [['**/*.test.{ts,tsx}', 'test/**'], ['e2e/{a,b}/**']]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  it('pasta sem git ganha um repositório; versão antiga do kit pede migração', async () => {
    const root = folder({ 'package.json': { name: 'novo', scripts: { test: 'node --test' } }, 'AGENTS.md': '# Agentes\n\nmeu\n' });
    const old = folder({ 'docs/.spec-system.json': { schema: 'sdd-4.0' } });
    try {
      const { manifest } = install(root);
      assert.equal(manifest.projeto, 'novo');
      has(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), 'Como se trabalha aqui', 'meu');
      assert.equal((await run('node', ['scripts/specctl.mjs', 'status'], { cwd: root })).code, 0);
      assert.throws(() => install(old), /sdd-4\.0[\s\S]*migrar\.mjs/);
    } finally {
      for (const dir of [root, old]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
