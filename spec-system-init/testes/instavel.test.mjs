import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { failedCargoTests } from '../templates/scripts/specctl.mjs';
import { NOVA, caso, has, lacks } from './apoio.mjs';

/** Falha uma vez, enquanto existir a marca, e passa na seguinte: o acaso, só que sob controle. */
const instavel = (marca) => `import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nimport test from 'node:test';\n\ntest('depende da vez', () => {\n  const ruim = fs.existsSync('.git/${marca}');\n  fs.rmSync('.git/${marca}', { force: true });\n  assert.equal(ruim, false);\n});\n`;
const antigo = { files: { 'test/instavel.test.js': instavel('ruim') } };
const pronta = async (p) => {
  const id = await p.spec(undefined, NOVA);
  p.prove('pedidos/minimo-um-item');
  return id;
};

describe('teste instável', { concurrency: 5 }, () => {
  caso(
    'o que já existia antes da SPEC não prende o fechamento, não repete a suíte e fica registrado',
    async (p) => {
      const id = await pronta(p);
      p.write('.git/ruim', '');
      const early = await p.sdd(['fechar', '--instavel', 'ainda nem sei qual é']);
      assert.equal(early.code, 1, early.out);
      has(early.out, 'suíte completa: FALHOU', 'passou sozinho e já existia antes desta SPEC: test/instavel.test.js', 'fechar --instavel "<por quê>"');
      lacks(early.out, 'Resolva tudo');
      p.write('.git/ruim', '');
      const { code, out } = await p.sdd(['fechar', '--instavel', 'a mudança não toca no arquivo que ele usa']);
      assert.equal(code, 0, out);
      has(out, 'já passou neste mesmo código', 'teste instável do projeto, que vale consertar à parte: test/instavel.test.js');
      assert.ok(p.has('.git/ruim'), 'a suíte rodou de novo');
      has(p.read(`docs/archive/${id}/main.md`), 'Testes instáveis, de antes desta SPEC: test/instavel.test.js', 'a mudança não toca no arquivo que ele usa');
    },
    antigo,
  );

  caso(
    'código mudou depois: a aceitação cai, e a suíte roda',
    async (p) => {
      await pronta(p);
      p.write('.git/ruim', '');
      assert.equal((await p.sdd(['fechar'])).code, 1);
      p.patch('src/frete.js', '50', '51');
      const { code, out } = await p.sdd(['fechar', '--instavel', 'nada a ver']);
      assert.equal(code, 1);
      has(out, 'frete.test.js', 'falhou de novo');
    },
    antigo,
  );

  caso(
    'no testar, só avisa e segue',
    async (p) => {
      await p.spec();
      p.write('.git/ruim', '');
      const { code, out } = await p.sdd(['testar', 'test/instavel.test.js']);
      assert.equal(code, 0, out);
      has(out, 'não gaste tempo com ele agora');
    },
    antigo,
  );

  caso('o que nasceu na SPEC é falha dela, mesmo passando sozinho', async (p) => {
    await pronta(p);
    p.write('test/novo.test.js', instavel('ruim'));
    p.write('.git/ruim', '');
    const { code, out } = await p.sdd(['testar']);
    assert.equal(code, 1, out);
    has(out, 'É instável e é desta SPEC, então conserte', 'test/novo.test.js');
    lacks(out, '--instavel');
  });

  caso('falha de verdade falha de novo sozinha, e prende', async (p) => {
    await pronta(p);
    p.patch('src/frete.js', '50', '51');
    const { code, out } = await p.sdd(['fechar']);
    assert.equal(code, 1);
    has(out, 'falhou de novo', 'não é acaso', 'Resolva tudo');
    lacks(out, '--instavel');
  });

  caso('Rust: roda de novo só o teste que falhou, no alvo dele, com as opções do projeto', async (p) => {
    p.write('eco.mjs', "import fs from 'node:fs';\nconst fala = process.argv.slice(2).join(' ');\nfs.appendFileSync('.git/chamadas', `${fala}\\n`);\nif (fala.includes('--exact')) console.log('test result: ok. 1 passed; 0 failed');\nelse {\n  console.log('test prazo::tests::vence ... FAILED\\ntest result: FAILED. 9 passed; 1 failed');\n  console.error('error: test failed, to rerun pass `-p loja-nucleo --lib`');\n  process.exit(1);\n}\n");
    p.setManifest({ comandos: { suite: 'node eco.mjs tudo', arquivo: 'node eco.mjs --jobs 4 {cargo}' } });
    p.write('crates/nucleo/Cargo.toml', '[package]\nname = "loja-nucleo"\n');
    p.write('crates/nucleo/src/prazo.rs', 'pub fn prazo() {}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn vence() {}\n}\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'rust');
    await pronta(p);
    const { out } = await p.sdd(['testar', '--tudo']);
    has(p.read('.git/chamadas'), 'tudo\n--jobs 4 -p loja-nucleo --lib -- --exact prazo::tests::vence\n');
    has(out, 'já existia antes desta SPEC: prazo::tests::vence', '--instavel');
    // Formato errado na mesma saída: não há só o teste para explicar a falha.
    p.patch('eco.mjs', "else {\n", "else {\n  console.log('Diff in crates/nucleo/src/prazo.rs:3:');\n");
    lacks((await p.sdd(['testar', '--tudo', '--de-novo'])).out, 'instável');
  });

  caso('no fechamento, o que só importa o código mudado roda uma vez, na suíte', async (p) => {
    p.write('test/conta.test.js', "import fs from 'node:fs';\nimport test from 'node:test';\nimport '../src/pedidos.js';\ntest('conta', () => fs.appendFileSync('.git/contagem', 'x'));\n");
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'conta');
    await pronta(p);
    p.patch('src/pedidos.js', 'LIMITE = 3', 'LIMITE = 4');
    const { code, out } = await p.sdd(['fechar']);
    assert.equal(code, 0, out);
    assert.equal(p.read('.git/contagem').length, 1);
  });
});

describe('leitura da saída do cargo', () => {
  const falhou = 'test a::tests::um ... FAILED\ntest a::tests::dois ... ok\ntest result: FAILED. 1 passed; 1 failed\nerror: test failed, to rerun pass `-p loja --lib`\n';
  it('separa os testes por alvo', () => {
    const outro = 'test tres ... FAILED\nerror: test failed, to rerun pass `-p loja --test b`\nerror: 2 targets failed:\n    `-p loja --lib`\n';
    assert.deepEqual(failedCargoTests(falhou + outro), [{ target: '-p loja --lib', names: ['a::tests::um'] }, { target: '-p loja --test b', names: ['tres'] }]);
  });
  it('erro de compilação ou de lint na mesma saída não passa por acaso', () => {
    assert.equal(failedCargoTests(`${falhou}error: unused variable: \`x\`\n`), null);
    assert.equal(failedCargoTests(`${falhou}error[E0425]: cannot find value\n`), null);
    assert.equal(failedCargoTests('error: test failed, to rerun pass `-p loja --lib`\n'), null);
    assert.equal(failedCargoTests('tudo certo\n'), null);
  });
});
