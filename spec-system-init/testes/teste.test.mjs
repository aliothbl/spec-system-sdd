import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe } from 'node:test';
import { NOVA, caso, has, lacks } from './apoio.mjs';

describe('teste', { concurrency: 5 }, () => {
  caso('roda só o que a mudança afeta', async (p) => {
    await p.spec();
    p.patch('src/pedidos.js', 'LIMITE = 3', 'LIMITE = 4');
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 0, out);
    has(out, 'testes do que mudou (1 arquivo): ok, 1 teste');
  });

  caso('regra citada em teste entra, mesmo sem o arquivo mudar', async (p) => {
    await p.spec(['Frete', '--size', 'P', '--areas', 'frete'], 'vale frete/pesado-custa-mais: continua\n');
    has((await p.sdd(['test'])).out, 'testes do que mudou (1 arquivo): ok, 1 teste', 'contrato: 1 de 1 com prova');
  });

  caso('arquivo com ponto no nome (cupom.service.js) também traz os testes que o importam', async (p) => {
    p.write('src/cupom.service.js', 'export const desconto = (total) => total * 0.9;\n');
    p.write('test/desconto.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { desconto } from '../src/cupom.service.js';\n\ntest('desconto diminui o total', () => {\n  assert.ok(desconto(100) < 100);\n});\n");
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'cupom');
    await p.spec();
    p.patch('src/pedidos.js', 'LIMITE = 3', 'LIMITE = 4');
    p.patch('src/cupom.service.js', '0.9', '0.8');
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 0, out);
    has(out, 'testes do que mudou (2 arquivos): ok, 2 testes');
  });

  caso('área com chaves nos arquivos (src/{pedidos,frete}.js) traz os testes das regras, seja qual for o arquivo que mudou', async (p) => {
    p.patch('docs/features/pedidos.md', 'src/pedidos.js, test/pedidos.test.js', 'src/{pedidos,frete}.js');
    p.write('src/loja.js', "export * from './pedidos.js';\n");
    p.patch('test/pedidos.test.js', '../src/pedidos.js', '../src/loja.js');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'loja');
    await p.spec();
    p.patch('src/pedidos.js', 'item.preco * item.qtd', 'item.preco');
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 1, out);
    has(out, 'testes do que mudou (1 arquivo): FALHOU', 'pedidos/total-soma-itens');
  });

  caso('provas com chaves (*.test.{js,mjs}) alcançam as duas extensões', async (p) => {
    p.setManifest({ provas: ['test/**/*.test.{js,mjs}'] });
    await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: um pedido tem no máximo 10 itens\n`);
    p.prove('pedidos/minimo-um-item');
    p.prove('pedidos/maximo-dez', 'test/maximo.test.mjs');
    has((await p.sdd(['test'])).out, 'testes do que mudou (2 arquivos): ok, 2 testes', 'contrato: 2 de 2 com prova');
  });

  caso('chave sem vírgula é parte do nome da pasta ({{projeto}}/), na área e nas provas', async (p) => {
    p.patch('docs/features/pedidos.md', 'src/pedidos.js, test/pedidos.test.js', '{{projeto}}/pedidos.js');
    p.setManifest({ provas: ['test/**', '{{projeto}}/*.test.js'] });
    p.write('{{projeto}}/pedidos.js', 'export const LIMITE = 3;\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'modelo');
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item', '{{projeto}}/minimo.test.js');
    p.write('{{projeto}}/pedidos.js', 'export const LIMITE = 4;\n');
    has((await p.sdd(['test'])).out, 'testes do que mudou (2 arquivos): ok, 2 testes', 'contrato: 1 de 1 com prova');
  });

  caso('D7: a suíte completa não repete o que já passou no mesmo código', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    has((await p.sdd(['test', '--all'])).out, 'suíte completa: ok, 3 testes');
    has((await p.sdd(['test', '--all'])).out, 'já passou neste mesmo código');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, 'já passou neste mesmo código');
    p.patch('src/frete.js', '50', '51');
    has((await p.sdd(['test', '--all'])).out, 'suíte completa: FALHOU');
  });

  caso('D4: o mesmo comando roda uma vez, por mais linhas que o citem', async (p) => {
    p.write('conta.mjs', "import fs from 'node:fs';\nfs.appendFileSync('.git/contagem', 'x');\n");
    const lines = [1, 2, 3, 4, 5, 6].map((n) => `entrega e${n}: parte ${n} | comando: \`node conta.mjs\``).join('\n');
    await p.spec(undefined, lines);
    const { out } = await p.sdd(['test', '--all']);
    has(out, 'contrato: 6 de 6 com prova');
    assert.equal(p.read('.git/contagem').length, 1);
  });

  caso('com mais testes do que cabe na linha de comando, vale o comando que roda tudo', async (p) => {
    p.write('conta.mjs', "import fs from 'node:fs';\nfs.appendFileSync('.git/contagem', process.argv[2]);\nconsole.log('1 passed');\n");
    p.setManifest({ comandos: { suite: 'node conta.mjs S', rapida: 'node conta.mjs R', arquivo: 'node conta.mjs p {arquivos}' } });
    await p.spec();
    const names = Array.from({ length: 120 }, (_, n) => `test/${'nome-comprido-'.repeat(6)}${n}.test.js`);
    for (const name of names) p.write(name, "import test from 'node:test';\ntest('ok', () => {});\n");
    const { code, out } = await p.sdd(['test']);
    lacks(out, 'FALHOU', 'ENAMETOOLONG');
    assert.equal(p.read('.git/contagem'), process.platform === 'win32' ? 'R' : 'p', `${code} ${out}`);
  });

  caso('D6: a falha mostra a causa, sem os testes que passaram', async (p) => {
    await p.spec();
    const many = Array.from({ length: 80 }, (_, n) => `test('ok número ${n}', () => {});`).join('\n');
    p.write('test/muitos.test.js', `import assert from 'node:assert/strict';\nimport test from 'node:test';\n${many}\ntest('o que quebra', () => {\n  assert.equal('valor-obtido', 'valor-esperado');\n});\n`);
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 1);
    has(out, 'FALHOU', 'o que quebra', 'valor-obtido', 'valor-esperado', 'muitos.test.js:', 'log inteiro:');
    lacks(out, 'ok número 7');
    assert.ok(out.length < 6000, `saída longa demais: ${out.length}`);
  });

  caso('o comando dos testes afetados aceita arquivos, pacotes ou classes', async (p) => {
    p.write('eco.mjs', "console.log('recebi', process.argv.slice(2).join(' | '));\nconsole.log('1 passed');\n");
    p.setManifest({ comandos: { suite: 'node eco.mjs tudo', arquivo: 'node eco.mjs {pastas} "-Dtest={nomes}" {arquivos}' } });
    p.write('test/com espaço/FreteTest.test.js', "import test from 'node:test';\ntest('a', () => {});\n");
    await p.spec();
    const { code, out } = await p.sdd(['test', 'test/pedidos.test.js', 'test/com espaço/FreteTest.test.js']);
    assert.equal(code, 0, out);
    has(p.read('.git/sdd/logs/testes.log'), 'recebi ./test | ./test/com espaço | -Dtest=pedidos.test,FreteTest.test | test/pedidos.test.js | test/com espaço/FreteTest.test.js');
  });

  caso('Rust: o teste no fim do próprio arquivo prova a regra; citação no código, não', async (p) => {
    const code = '// frete/gratis-300\npub fn frete(peso: u32, total: u32) -> u32 {\n    if total >= 300 { 0 } else { peso }\n}\n';
    await p.spec(['Frete', '--size', 'P', '--areas', 'frete'], 'nova frete/gratis-300: acima de 300 não paga\n');
    p.write('src/frete.rs', code);
    has((await p.sdd(['test'])).out, 'contrato: 0 de 1 com prova');
    p.write('src/frete.rs', `${code}\n#[cfg(test)]\nmod tests {\n    // frete/gratis-300\n    #[test]\n    #[ignore]\n    fn gratis() {\n        assert_eq!(super::frete(9, 300), 0);\n    }\n}\n`);
    has((await p.sdd(['test'])).out, 'contrato: 1 de 1 com prova');
    has((await p.sdd(['close'])).out, 'src/frete.rs:10: teste desligado');
  });

  caso('Rust: roda só os alvos do cargo que a mudança toca, um comando por pacote', async (p) => {
    p.write('eco.mjs', "console.log('recebi', process.argv.slice(2).join(' '));\nconsole.log('test result: ok. 1 passed; 0 failed');\n");
    p.setManifest({ comandos: { suite: 'node eco.mjs tudo', arquivo: 'node eco.mjs {cargo}' } });
    const inside = '\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn prova() {}\n}\n';
    p.write('Cargo.toml', '[workspace]\nmembers = ["crates/*"]\n');
    p.write('crates/nucleo/Cargo.toml', '[package]\nauthors = ["a"]\nname = "loja-nucleo"\n\n[[bin]]\nname = "outro"\n');
    p.write('crates/nucleo/src/lib.rs', `pub mod prazo;\npub mod pedido;\n${inside}`);
    p.write('crates/nucleo/src/prazo.rs', 'pub fn prazo(peso: u32) -> u32 {\n    peso\n}\n');
    p.write('crates/nucleo/src/pedido.rs', 'pub fn total() -> u32 {\n    1\n}\n');
    p.write('crates/nucleo/tests/entrega.rs', 'use loja_nucleo::prazo::prazo;\n#[tokio::test]\nasync fn cobra() { prazo(1); }\n');
    p.write('crates/nucleo/tests/pedidos.rs', 'use loja_nucleo::pedido::total;\n#[test]\nfn soma() { total(); }\n');
    p.write('crates/nucleo/tests/varios.rs', 'use loja_nucleo::{\n    pedido::total,\n    prazo as p,\n};\n#[test]\nfn junta() { p::prazo(total()); }\n');
    p.write('crates/nucleo/tests/homonimo.rs', 'use loja_nucleo::pedido;\nuse outra::prazo::vence;\n#[test]\nfn outro() { vence(pedido::total()); }\n');
    p.write('crates/cli/Cargo.toml', '[package]\nname = "loja-cli"\n');
    p.write('crates/cli/src/main.rs', `fn main() {}\n${inside}`);
    p.write('crates/sem-teste/Cargo.toml', '[package]\nname = "sem-teste"\n');
    p.write('crates/sem-teste/src/lib.rs', 'pub fn nada() {}\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'rust');
    await p.spec();
    p.patch('crates/nucleo/src/prazo.rs', 'peso\n', 'peso * 2\n');
    p.patch('crates/cli/src/main.rs', 'fn main() {}', 'fn main() { }');
    p.patch('crates/sem-teste/src/lib.rs', '{}', '{ }');
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 0, out);
    has(out, 'testes do que mudou (4 arquivos): ok, 2 testes');
    const log = p.read('.git/sdd/logs/testes do que mudou (4 arquivos).log');
    has(log, 'recebi -p loja-cli --bins\n', 'recebi -p loja-nucleo --lib --test entrega --test varios\n');
    lacks(log, 'sem-teste', 'pedidos', 'homonimo');

    p.setManifest({ provas_lentas: ['crates/nucleo/src/**'] });
    has((await p.sdd(['test'])).out, 'testes do que mudou (3 arquivos): ok, 2 testes');
    assert.equal((await p.sdd(['test', 'crates/nucleo/tests/pedidos.rs'])).code, 0);
    has(p.read('.git/sdd/logs/testes.log'), 'recebi -p loja-nucleo --test pedidos\n');
  });

  caso('Rust com interface em outra linguagem: o teste dela não derruba o comando, e a saída diz que ele não rodou', async (p) => {
    p.write('eco.mjs', "console.log('recebi', process.argv.slice(2).join(' '));\nconsole.log('test result: ok. 1 passed; 0 failed');\n");
    p.setManifest({ comandos: { suite: 'node eco.mjs tudo', arquivo: 'node eco.mjs {cargo}' } });
    p.write('crates/nucleo/Cargo.toml', '[package]\nname = "loja-nucleo"\n');
    p.write('crates/nucleo/src/lib.rs', 'pub fn um() -> u32 {\n    1\n}\n');
    p.write('crates/nucleo/tests/um.rs', '#[test]\nfn um() { loja_nucleo::um(); }\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'rust');
    await p.spec();
    p.write('test/tela.test.js', "import test from 'node:test';\ntest('tela', () => {});\n");
    const only = await p.sdd(['test']);
    assert.equal(only.code, 0, only.out);
    has(only.out, 'suíte completa: ok, 1 teste');
    has((await p.sdd(['test', 'test/tela.test.js'])).out, 'não sabe rodar test/tela.test.js');
    p.patch('crates/nucleo/tests/um.rs', 'fn um()', 'fn um_so()');
    has((await p.sdd(['test'])).out, 'testes do que mudou (1 arquivo): ok, 1 teste', 'não rodei, porque comandos.arquivo só roda Rust: test/tela.test.js');
  });

  caso('comando que não existe na máquina aponta para o manifesto', async (p) => {
    p.setManifest({ comandos: { suite: 'ferramenta-que-nao-existe --rodar', arquivo: '' } });
    await p.spec();
    const { code, out } = await p.sdd(['test', '--all']);
    assert.equal(code, 1);
    has(out, 'o comando não existe nesta máquina', 'docs/.spec-system.json', 'ferramenta-que-nao-existe --rodar');
  });

  caso('a chave vale em qualquer ponto da frase, até antes do ponto final; caminho de arquivo não', async (p) => {
    await p.spec(undefined, `${NOVA}nova pedidos/recusa: nada muda na recusa\n`);
    p.write('test/frase.test.js', "import test from 'node:test';\n/** Garante pedidos/minimo-um-item. */\ntest('a', () => {});\nconst arquivo = 'pedidos/recusa.js';\n");
    has((await p.sdd(['test'])).out, 'contrato: 1 de 2 com prova', 'pedidos/recusa: nenhum teste cita');
  });

  caso('zero testes é falha', async (p) => {
    p.setManifest({ comandos: { suite: 'node -e "console.log(`No tests found`)"', arquivo: '' } });
    await p.spec();
    const { code, out } = await p.sdd(['test', '--all']);
    assert.equal(code, 1);
    has(out, 'FALHOU, nenhum teste rodou');
  });

  caso('comando travado é interrompido no limite', async (p) => {
    p.setManifest({ tempo_limite_min: 0.03, comandos: { suite: 'node -e "setInterval(() => {}, 1000)"' } });
    await p.spec();
    const started = Date.now();
    const { code, out } = await p.sdd(['test', '--all']);
    assert.equal(code, 1);
    has(out, 'passou do limite');
    assert.ok(Date.now() - started < 15_000);
  });

  caso('caixa marcada à mão não vale: a prova é o teste', async (p) => {
    const id = await p.spec(undefined, NOVA);
    p.patch(`docs/active/${id}/main.md`, '- [ ] nova', '- [x] nova');
    has((await p.sdd(['test'])).out, 'contrato: 0 de 1 com prova', 'nenhum teste cita pedidos/minimo-um-item');
    has(p.read(`docs/active/${id}/main.md`), '- [ ] nova pedidos/minimo-um-item');
  });

  caso('funciona sem SPEC, para mudança livre', async (p) => {
    p.patch('src/pedidos.js', 'LIMITE = 3', 'LIMITE  =  3');
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 0, out);
    has(out, 'testes do que mudou (1 arquivo): ok');
  });

  caso('arquivos com espaço e acento no nome', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item', 'test/pedido vazio não.test.js');
    const { code, out } = await p.sdd(['test']);
    assert.equal(code, 0, out);
    has(out, 'contrato: 1 de 1 com prova');
    assert.equal((await p.sdd(['close'])).code, 0);
    assert.equal(await p.git('status', '--short'), '');
  });
});
