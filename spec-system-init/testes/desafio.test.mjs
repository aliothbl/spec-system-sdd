import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { breaksFor, countTests, failureExcerpt, forShell, maskLiterals, parseArgs, parseContractLine, planWaves, slugify, testCommand } from '../templates/scripts/specctl.mjs';
import { NOVA, caso as casoComum, has, lacks } from './apoio.mjs';

const caso = (name, body) =>
  casoComum(name, async (p) => {
    p.setManifest({ desafio: undefined });
    await body(p);
  });

const kinds = (line, file) => breaksFor(line, maskLiterals(line, file?.endsWith('.py')), file).map(({ text }) => text);

describe('quebras de propósito', () => {
  it('textos e comentários ficam de fora, na mesma posição', () => {
    const source = "a > 1; // b > 2\n/** c > 3 */ d > 4;\nconst t = 'e > 5' + `f > ${6}\n > 7`; g > 8\n'escapa \\' > 9' > 10";
    const masked = maskLiterals(source);
    assert.equal(masked.length, source.length);
    assert.deepEqual([...masked.matchAll(/> (\d+)/g)].map(([, n]) => n), ['1', '4', '8', '10']);
    assert.equal(maskLiterals('x = 1  # y = 2', true).trimEnd(), 'x = 1');
    assert.equal(maskLiterals('"""doc\n1 > 2\n"""\nz = 3').trim(), 'z = 3');
  });
  it('troca limite, lógica, número e conta', () => {
    assert.ok(kinds('  if (dias >= 14 && ativo) {').includes('  if (dias > 14 && ativo) {'));
    assert.ok(kinds('  if (dias >= 14 && ativo) {').includes('  if (dias >= 14 || ativo) {'));
    assert.ok(kinds('  if (dias >= 14 && ativo) {').includes('  if (dias >= 15 && ativo) {'));
    assert.ok(kinds('return base - taxa;').includes('return base + taxa;'));
    assert.ok(kinds('    if dias >= 14 and ativo:', 'a.py').includes('    if dias >= 14 or ativo:'));
  });
  it('apaga instrução inteira e inverte condição simples', () => {
    assert.ok(kinds('  estoque.reserva(item);').includes(''));
    assert.ok(kinds("  if (!pedido) throw invalid('X');").includes(''));
    assert.deepEqual(kinds('  if (vendedor.suspenso) {'), ['  if (!(vendedor.suspenso)) {']);
  });
  it('não confunde seta, tipo genérico, import e chaves soltas com código a quebrar', () => {
    for (const line of ['  const f = (x) => x;', "import { a } from './b.js';", '  }', '  const m = new Map<string, Item>();', '// if (a > 1)', '  foo({']) assert.deepEqual(kinds(line), [], line);
  });
});

describe('desafio no projeto', { concurrency: 5 }, () => {
  caso('acha o teste fraco, e o original não é tocado', async (p) => {
    await p.spec(undefined, 'nova pedidos/frete-gratis: grátis a partir de 100\n');
    p.write('src/gratis.js', 'export function gratis(total) {\n  return total >= 100;\n}\n');
    p.write('test/gratis.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { gratis } from '../src/gratis.js';\n\ntest('pedidos/frete-gratis: vale', () => {\n  assert.equal(gratis(500), true);\n  assert.equal(gratis(5), false);\n});\n");
    const before = p.read('src/gratis.js');
    const weak = await p.sdd(['testar']);
    assert.equal(weak.code, 0, weak.out);
    has(weak.out, 'sem nenhum teste perceber', 'src/gratis.js:2: `>=` virou `>`', '`100` virou `101`', 'próximo: feche');
    assert.equal(p.read('src/gratis.js'), before);
    p.patch('test/gratis.test.js', 'gratis(500)', 'gratis(100)');
    const strong = await p.sdd(['testar']);
    has(strong.out, 'os testes perceberam todas');
    lacks((await p.sdd(['testar'])).out, 'quebrei o código');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    has(p.read(`docs/archive/${p.list('docs/archive')[0]}/main.md`), 'Desafio: 2 de 2 quebras de propósito percebidas');
  });

  caso('fechar mostra uma vez a quebra que passou; na segunda, a decisão é de quem escreveu', async (p) => {
    await p.spec(undefined, 'nova pedidos/frete-gratis: grátis a partir de 100\n');
    p.write('src/gratis.js', 'export function gratis(total) {\n  return total >= 100;\n}\n');
    p.write('test/gratis.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { gratis } from '../src/gratis.js';\n\ntest('pedidos/frete-gratis: vale', () => {\n  assert.equal(gratis(500), true);\n});\n");
    const first = await p.sdd(['fechar']);
    assert.equal(first.code, 1, first.out);
    has(first.out, '`>=` virou `>`', 'nada foi gravado', 'repita o fechar se nenhuma dessas quebras importa');
    lacks(first.out, 'suíte completa');
    const second = await p.sdd(['fechar']);
    assert.equal(second.code, 0, second.out);
    has(p.read(`docs/archive/${p.list('docs/archive')[0]}/main.md`), 'Desafio: 0 de 2');
  });

  caso('com uma prova faltando em muitas, tudo o que falta volta na mesma viagem', async (p) => {
    const lines = ['nova pedidos/frete-gratis: grátis a partir de 100', ...[1, 2, 3].map((n) => `nova pedidos/regra-${n}: regra ${n}`)];
    await p.spec(undefined, `${lines.join('\n')}\n`);
    p.write('src/gratis.js', 'export function gratis(total) {\n  return total >= 100;\n}\n');
    p.write('test/gratis.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { gratis } from '../src/gratis.js';\n\n// pedidos/regra-1, pedidos/regra-2\ntest('pedidos/frete-gratis: vale', () => {\n  assert.equal(gratis(500), true);\n});\n");
    const first = await p.sdd(['fechar', '--mensagem', 'Frete grátis no pedido', '-'], '- pedidos decisão piso-em-100: combinado com o frete\n');
    assert.equal(first.code, 1, first.out);
    has(first.out, 'pedidos/regra-3: nenhum teste cita', '`>=` virou `>`', 'já estão guardadas na SPEC');
    p.write('test/regra.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { gratis } from '../src/gratis.js';\n\ntest('na borda (pedidos/regra-3)', () => {\n  assert.deepEqual([99, 100].map(gratis), [false, true]);\n});\n");
    const second = await p.sdd(['fechar']);
    assert.equal(second.code, 0, second.out);
    has(await p.git('log', '-1', '--format=%B'), 'Frete grátis no pedido');
    has(p.read('docs/features/pedidos.md'), 'piso-em-100');
  });

  caso('arquivo que nenhum teste carrega é dito numa linha só', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write('src/solto.js', 'export const solto = (a, b) => a > 1 && b < 2;\nexport const outro = (a) => a + 1;\n');
    const { out } = await p.sdd(['testar']);
    has(out, 'src/solto.js: nenhum teste carrega este arquivo');
    lacks(out, 'src/solto.js:1');
  });

  caso('segredo do projeto não vai para a cópia, e gerado pequeno vai', async (p) => {
    p.write('.gitignore', '.env\ngerado/\n');
    p.write('.env', 'SENHA=1\n');
    p.write('gerado/tabela.js', 'export const limite = 7;\n');
    await p.spec(undefined, NOVA);
    p.write('src/usa.js', "import { limite } from '../gerado/tabela.js';\nexport const usa = (n) => n > limite;\n");
    p.write('test/usa.test.js', "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nimport test from 'node:test';\nimport { usa } from '../src/usa.js';\ntest('pedidos/minimo-um-item', () => {\n  assert.equal(usa(7), false);\n  assert.equal(usa(8), true);\n  if (process.cwd().includes('sdd-desafio-')) assert.equal(fs.existsSync('.env'), false);\n});\n");
    has((await p.sdd(['testar'])).out, 'os testes perceberam todas');
  });

  caso('dependência ignorada pelo git entra na cópia e sobrevive à limpeza', async (p) => {
    p.write('.gitignore', 'node_modules/\n');
    p.write('node_modules/dobro/package.json', '{"name":"dobro","type":"module","exports":"./index.js"}');
    p.write('node_modules/dobro/index.js', 'export const dobro = (n) => n * 2;\n');
    await p.spec(undefined, NOVA);
    p.write('src/usa.js', "import { dobro } from 'dobro';\nexport const usa = (n) => dobro(n) + 1;\n");
    p.write('test/usa.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { usa } from '../src/usa.js';\ntest('pedidos/minimo-um-item', () => assert.equal(usa(2), 5));\n");
    has((await p.sdd(['testar'])).out, 'os testes perceberam todas');
    assert.ok(p.has('node_modules/dobro/index.js'));
    assert.equal(fs.readdirSync(os.tmpdir()).some((name) => name.startsWith('sdd-desafio-') && fs.existsSync(path.join(os.tmpdir(), name, '0', 'node_modules', 'dobro'))), false);
  });

  caso('código que apaga arquivos nunca é quebrado', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write('src/limpa.js', "import fs from 'node:fs';\nexport const limpa = (dir) => {\n  if (dir !== '/') fs.rmSync(dir, { recursive: true });\n};\n");
    const { out } = await p.sdd(['testar']);
    lacks(out, 'src/limpa.js:3', 'nenhum teste carrega');
    p.write('src/outro.js', 'export const outro = (a) => a > 1;\n');
    has((await p.sdd(['testar'])).out, 'fora do desafio, porque apagam dados ou rodam processos: src/limpa.js');
  });

  caso('pasta da cópia presa por outro programa não derruba o resultado', async (p) => {
    p.setManifest({ desafio: { quebras: 1 } });
    await p.spec(undefined, NOVA);
    p.write('src/presa.js', 'export const presa = (x) => x > 1;\n');
    p.write('test/presa.test.js', "import assert from 'node:assert/strict';\nimport { spawn } from 'node:child_process';\nimport test from 'node:test';\nimport { presa } from '../src/presa.js';\ntest('pedidos/minimo-um-item', () => {\n  if (process.cwd().includes('sdd-desafio-')) spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { detached: true, stdio: 'ignore' }).unref();\n  assert.deepEqual([presa(1), presa(2)], [false, true]);\n});\n");
    const temporary = path.join(p.base, '.git', 'tmp');
    fs.mkdirSync(temporary);
    const { code, out } = await p.sdd(['testar'], '', { TEMP: temporary, TMP: temporary, TMPDIR: temporary });
    assert.equal(code, 0, out);
    has(out, 'os testes perceberam todas', 'próximo: feche');
    await new Promise((resolve) => setTimeout(resolve, 4500));
  });

  caso('rodada mais longa que o tempo do desafio: nem copia o projeto', async (p) => {
    p.setManifest({ desafio: { segundos: 1 } });
    await p.spec(undefined, NOVA);
    p.write('src/lento.js', 'export const lento = (x) => x > 1;\n');
    p.write('test/lento.test.js', "import fs from 'node:fs';\nimport test from 'node:test';\nimport '../src/lento.js';\ntest('pedidos/minimo-um-item', async () => {\n  if (process.cwd().includes('sdd-desafio-')) fs.writeFileSync(process.env.SINAL, 'copiou');\n  await new Promise((resolve) => setTimeout(resolve, 1300));\n});\n");
    const signal = path.join(p.base, '.git', 'sinal');
    const { code, out } = await p.sdd(['testar'], '', { SINAL: signal });
    assert.equal(code, 0, out);
    has(out, 'desafio: não se aplica aqui (uma rodada dos testes leva', 'demais para repetir');
    assert.equal(fs.existsSync(signal), false);
  });

  caso('testes que não passam na cópia: desiste uma vez só por SPEC', async (p) => {
    await p.spec(undefined, NOVA);
    p.write('src/preso.js', 'export const preso = (x) => x > 1;\n');
    p.write('test/preso.test.js', "import fs from 'node:fs';\nimport test from 'node:test';\nimport '../src/preso.js';\ntest('pedidos/minimo-um-item', () => {\n  if (!process.cwd().includes('sdd-desafio-')) return;\n  fs.appendFileSync(process.env.SINAL, 'x');\n  throw new Error('só passa na pasta original');\n});\n");
    const signal = path.join(p.base, '.git', 'sinal');
    for (const change of ['x > 2', 'x > 3']) {
      has((await p.sdd(['testar'], '', { SINAL: signal })).out, 'desafio: não se aplica aqui (os testes não passam numa cópia do projeto em 1 min)');
      p.write('src/preso.js', `export const preso = (x) => ${change};\n`);
    }
    assert.equal(fs.readFileSync(signal, 'utf8'), 'x');
  });

  caso('desligado no manifesto, não roda', async (p) => {
    p.setManifest({ desafio: { segundos: 0 } });
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write('src/a.js', 'export const a = (x) => x > 1;\n');
    lacks((await p.sdd(['testar'])).out, 'desafio');
  });
});

describe('peças puras', () => {
  it('linha do contrato', () => {
    assert.deepEqual(parseContractLine('- [x] entrega tela: abre | manual: abrir em 375 px'), { action: 'entrega', key: 'tela', text: 'abre', done: true, check: { kind: 'manual', how: 'abrir em 375 px' } });
    assert.equal(parseContractLine('nova pedidos/a: usa a | b').text, 'usa a | b');
    assert.equal(parseContractLine('nova Pedidos/A: x'), null);
  });
  it('contagem de testes de vários executores', () => {
    for (const [text, count] of [['ℹ tests 19\nℹ tests 2', 21], ['...   [100%]\n3 passed in 0.01s', 3], ['1 failed, 2 passed in 0.05s', 2], ['===== 7 passed, 1 warning in 75.12s (0:01:15) =====', 7], ['Ran 4 tests in 0.002s\n\nOK', 4], ['[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.1 s -- in A\n[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0', 5], ['5 examples, 0 failures', 5], ['?   \tloja\t[no test files]', 0], ['?   \tloja\t[no test files]\nok  \tloja/frete\t0.5s', null], ['Tests:       1 failed, 21 passed, 22 total', 21], ['      Tests  7 passed (7)', 7], ['===== 12 passed, 1 warning in 0.5s =====', 12], ['test result: ok. 5 passed; 0 failed', 5], ['  9 passing (20ms)', 9], ['OK (3 tests, 4 assertions)', 3], ['00:05 +22: All tests passed!', 22], ['no tests ran', 0], ['ok', null], ['     Summary [   0.101s] 10 tests run: 9 passed (1 slow), 1 failed, 3 skipped', 9], ['  272 passed (58.3m)', 272], ['     Summary [4994.1s] 11794 tests run: 11794 passed, 211 skipped\ntest result: ok. 4 passed; 0 failed\nRan 28 tests in 33.4s\n      Tests  11 passed (11)\n  272 passed (58.3m)', 12109]]) assert.equal(countTests(text), count, text);
  });
  it('comando dos testes afetados em cada ecossistema, e no shell do Windows', () => {
    const files = ['src/test/java/loja/FreteTest.java', 'src/test/java/loja/PedidoTest.java'];
    assert.equal(testCommand('mvn -B test -Dtest={nomes}', files), 'mvn -B test -Dtest=FreteTest,PedidoTest');
    assert.equal(testCommand('gradle test --tests {nomes: --tests }', files), 'gradle test --tests FreteTest --tests PedidoTest');
    assert.equal(testCommand('dotnet test --filter "Name~{nomes:|Name~}"', files), 'dotnet test --filter "Name~FreteTest|Name~PedidoTest"');
    assert.equal(testCommand('go test {pastas}', ['a/x_test.go', 'a/y_test.go', 'z_test.go']), 'go test ./a ./.');
    for (const [command, windows] of [['./mvnw -B test', '.\\mvnw -B test'], ['vendor/bin/phpunit tests/A.php', 'vendor\\bin\\phpunit tests/A.php'], ['npm run a/b && ./x.sh', 'npm run a/b && .\\x.sh'], ['go test ./...', 'go test ./...']]) {
      assert.equal(forShell(command, 'win32'), windows);
      assert.equal(forShell(command, 'linux'), command);
    }
  });
  it('trecho da falha começa no detalhe e é limitado', () => {
    const text = `${'✔ passou\n'.repeat(500)}✖ quebrou\n  Error: motivo\n      at x (node:internal/y:1:1)\n${'linha\n'.repeat(300)}`;
    const excerpt = failureExcerpt(text);
    has(excerpt.join('\n'), 'Error: motivo', 'mais');
    lacks(excerpt.join('\n'), '✔', 'node:internal');
    assert.ok(excerpt.length <= 71);
  });
  it('trecho da falha no cargo não traz teste que passou nem andamento da compilação', () => {
    const text = [
      '   Compiling loja v0.1.0', 'running 2 tests', 'test frete::soma ... ok', 'test frete::teto ... FAILED', '', 'failures:', '', '---- frete::teto stdout ----',
      "thread 'frete::teto' panicked at src/frete.rs:9:5:", 'assertion failed: total <= 10', 'note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace',
      'test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s', '     Running tests/pedido.rs (target/debug/deps/pedido-1.exe)',
      'running 1 test', 'test pedido_vazio ... ok', 'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s', 'error: 1 target failed:',
    ].join('\n');
    const excerpt = failureExcerpt(text).join('\n');
    has(excerpt, 'src/frete.rs:9:5', 'assertion failed: total <= 10', '1 passed; 1 failed', 'error: 1 target failed');
    lacks(excerpt, '... ok', 'Running', 'Compiling', 'test result: ok', 'RUST_BACKTRACE');
  });
  it('ondas, slug e opções', () => {
    assert.deepEqual(planWaves([{ number: 1, files: ['a'], depends: [] }, { number: 2, files: ['b'], depends: [] }, { number: 3, files: ['a'], depends: [2] }]).waves.map((wave) => wave.map((task) => task.number)), [[1, 2], [3]]);
    assert.equal(slugify('Todo pedido é recusado sem um item válido'), 'todo-pedido-recusado-sem-item');
    assert.equal(slugify('das 03:00 às 20:59 as datas UTC e comercial coincidem'), 'datas-utc-comercial-coincidem');
    assert.equal(slugify('30 dias'), '30-dias');
    assert.deepEqual(parseArgs(['a', '--tudo', '-', '--motivo', 'x y', '--porte=P']), { flags: { tudo: true, motivo: 'x y', porte: 'P' }, rest: ['a', '-'] });
  });
});
