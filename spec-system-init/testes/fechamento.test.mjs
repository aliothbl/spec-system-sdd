import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe } from 'node:test';
import { MANUAL, NOVA, caso, has, lacks } from './apoio.mjs';

describe('fechamento', { concurrency: 5 }, () => {
  caso('leva o contrato para a área, arquiva e commita código e memória juntos', async (p) => {
    const id = await p.spec(undefined, `${NOVA}muda pedidos/limite-itens: no máximo 5 itens (suposto)\nremove pedidos/total-soma-itens: agora vem pronto\n${MANUAL}## Fora\n- desconto\n`);
    p.prove('pedidos/minimo-um-item');
    p.prove('pedidos/limite-itens');
    p.write('test/pedidos.test.js', "import test from 'node:test';\ntest('nada', () => {});\n");
    p.write('src/minimo.js', 'export const minimo = 1;\n');
    const early = await p.sdd(['close', '--reason', 'a regra saiu']);
    assert.equal(early.code, 1);
    has(early.out, 'tela: confira e registre');
    assert.equal((await p.sdd(['prove', 'tela', 'abri a tela e vi o total certo'])).code, 0);
    const { code, out } = await p.sdd(['close', '--reason', 'a regra saiu', '--message', 'feat: mínimo', '-'], '- pedidos decisão sem-fila: nada de fila\n- pedidos armadilha: o total chega como texto\n- pedidos palavras: mínimo\n');
    assert.equal(code, 0, out);
    has(out, 'decidido sem ele, pedidos/limite-itens: no máximo 5 itens', 'src/minimo.js: entrou no mapa de arquivos de pedidos');

    const area = p.read('docs/features/pedidos.md');
    const short = id.slice(0, 18);
    has(area, `- **minimo-um-item** — pedido vazio é recusado (${short})`, `- **limite-itens** — no máximo 5 itens (${short})`, '- **sem-fila** — nada de fila', 'o total chega como texto', 'total, mínimo', 'src/minimo.js', '- **sem-banco**');
    lacks(area, 'total-soma-itens', '(suposto)');
    assert.deepEqual(p.list('docs/active'), []);
    has(p.read(`docs/archive/${id}/main.md`), '- [x] nova pedidos/minimo-um-item', 'Contrato: 4 de 4 com prova', 'Conferido à mão, tela: abri a tela', 'Decidido sem o usuário: pedidos/limite-itens', '## Fora');
    assert.equal(p.has(`docs/archive/${id}/.estado`), false);

    // D5: o commit contém o trabalho e a memória, e nada sobra fora dele
    const files = await p.git('show', '--name-only', '--format=%B', 'HEAD');
    has(files, 'feat: mínimo', `Spec: ${id}`, 'src/minimo.js', 'docs/features/pedidos.md', `docs/archive/${id}/main.md`);
    assert.equal(await p.git('status', '--short'), '');
  });

  caso('close --dry conta tudo o que falta, sem rodar, gravar nem fechar', async (p) => {
    const mark = (name) => `node -e "require('fs').writeFileSync('.git/${name}.txt','')"`;
    p.setManifest({ comandos: { suite: mark('suite'), arquivo: `${mark('parte')} {arquivos}` } });
    await p.git('commit', '-qam', 'comandos');
    const id = await p.spec(['Mínimo', '--size', 'M', '--areas', 'pedidos'], `${NOVA}${MANUAL}entrega pacote: o pacote sai | comando: \`${mark('pacote')}\`\n`);
    p.write('src/minimo.js', 'export const minimo = 1;\n');
    const ran = () => ['parte', 'suite', 'pacote'].filter((name) => p.has(`.git/${name}.txt`));
    const dry = async (...more) => {
      const photo = () => p.files().map((file) => [file, p.read(file)]);
      const before = photo();
      const result = await p.sdd(['close', '--dry', ...more]);
      assert.deepEqual(photo(), before);
      assert.deepEqual(ran(), []);
      return result;
    };
    const missing = await dry();
    assert.equal(missing.code, 1, missing.out);
    has(missing.out, 'falta para fechar:', 'nenhum teste cita pedidos/minimo-um-item', 'tela: confira e registre', 'nada foi registrado para a próxima pessoa', 'a entrega pacote (`node -e', 'a suíte completa (`node -e', 'pronta para fechar: não');
    lacks(missing.out, 'o comando ainda não passou');

    p.prove('pedidos/minimo-um-item');
    await p.sdd(['prove', 'tela', 'abri a tela e vi o total certo']);
    const ready = await dry('--no-memory');
    assert.equal(ready.code, 0, ready.out);
    has(ready.out, 'pronta para fechar: sim, se o que falta rodar passar', 'nada foi rodado, gravado nem fechado');
    lacks(ready.out, 'falta para fechar');
    assert.deepEqual(p.list('docs/active'), [id]);
    const { code, out } = await p.sdd(['close', '--no-memory']);
    assert.equal(code, 0, out);
    assert.deepEqual(ran(), ['parte', 'suite', 'pacote']);
    assert.deepEqual(p.list('docs/active'), []);
  });

  caso('close --dry recusa o que teria de guardar e vê o contrato que encolheu', async (p) => {
    const id = await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: no máximo 10 itens\n`);
    const kept = await p.sdd(['close', '--dry', '-'], '- pedidos decisão sem-fila: nada de fila\n');
    assert.equal(kept.code, 1);
    has(kept.out, 'o --dry só confere e não guarda nada');
    lacks(p.read(`docs/active/${id}/main.md`), 'sem-fila');
    p.patch(`docs/active/${id}/main.md`, '- [ ] nova pedidos/maximo-dez: no máximo 10 itens\n', '');
    has((await p.sdd(['close', '--dry'])).out, 'o contrato encolheu depois do lacre');
  });

  caso('a linha da SPEC entra no mesmo rodapé da coautoria, que o git continua lendo', async (p) => {
    p.setManifest({ commit_rodape: ['Reviewed-by: Bia <bia@example.com>'] });
    await p.git('commit', '-qam', 'rodapé');
    const id = await p.spec(['Mínimo', '--size', 'P', '--areas', 'pedidos'], NOVA);
    p.prove('pedidos/minimo-um-item');
    const message = 'feat: mínimo\r\n\r\nNota: um item já basta.\r\n\r\nCo-Authored-By: Ana <ana@example.com>';
    const { code, out } = await p.sdd(['close', '--message', message]);
    assert.equal(code, 0, out);
    assert.equal(await p.git('log', '-1', '--format=%B'), `feat: mínimo\n\nNota: um item já basta.\n\nSpec: ${id}\nCo-Authored-By: Ana <ana@example.com>\nReviewed-by: Bia <bia@example.com>`);
    assert.equal((await p.git('log', '-1', '--format=%(trailers:only)')).split('\n').length, 3);
  });

  caso('demanda guardada com nome diferente do id antigo também sai do git no commit do fechamento', async (p) => {
    p.write('docs/future/de-ideia.md', '# Ideia\n\nMínimo de itens\n\nId na versão antiga: SPEC-20261115-1952-ideia-ate-entrega\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'demanda');
    has((await p.sdd(['open', 'de-ideia', '--size', 'P', '--areas', 'pedidos', '-'], NOVA)).out, 'SPEC-20261115-1952-ideia-ate-entrega');
    p.prove('pedidos/minimo-um-item');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    assert.equal(await p.git('ls-files', 'docs/future'), '');
    assert.equal(await p.git('status', '--short'), '');
  });

  caso('o que se decidiu numa linha "vale" não fica só na SPEC arquivada', async (p) => {
    const decided = 'vale frete/pesado-custa-mais: pedido com 5 kg exatos paga o preço menor (suposto)\n';
    const id = await p.spec(['Mínimo', '--size', 'P', '--areas', 'pedidos'], NOVA);
    const { out: sealed } = await p.sdd(['contract', '-'], `${decided}vale pedidos/limite-itens: segue em 3\n`);
    has(sealed, 'viram decisão na área quando a SPEC fechar');
    for (const key of ['pedidos/minimo-um-item', 'pedidos/limite-itens', 'frete/pesado-custa-mais']) p.prove(key);
    const { code, out } = await p.sdd(['close', '-'], '- pedidos armadilha total-em-texto: o total chega como texto\n');
    assert.equal(code, 0, out);
    has(out, 'frete (decisão pesado-custa-mais-em-minimo)', 'armadilha total-em-texto');
    const [rules, decisions] = p.read('docs/features/frete.md').split('## Decisões');
    has(decisions, `- **pesado-custa-mais-em-minimo** — pedido com 5 kg exatos paga o preço menor (${id.slice(0, 18)})`);
    lacks(rules, '5 kg exatos');
    lacks(p.read('docs/features/pedidos.md'), 'segue em 3');
  });

  caso('regra antiga citada num teste novo entra no registro, sem linha no contrato', async (p) => {
    const id = await p.spec(['Mínimo', '--size', 'P', '--areas', 'pedidos'], NOVA);
    p.write('test/minimo.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\n\n// frete/pesado-custa-mais, pedidos/nao-existe\ntest('pedidos/minimo-um-item: pedido vazio é recusado', () => {\n  assert.ok(true);\n});\n");
    const { code, out } = await p.sdd(['close', '--no-memory']);
    assert.equal(code, 0, out);
    has(p.read(`docs/archive/${id}/main.md`), '- Contrato: 1 de 1 com prova\n- Regras que já valiam e ganharam teste: frete/pesado-custa-mais\n');
  });

  caso('decisões longas sobre assuntos diferentes entram todas', async (p) => {
    const vale = [
      'vale frete/pesado-custa-mais: a devolução não recalcula o frete do pedido, e o frete grátis continua grátis mesmo que a mercadoria que ficou com o cliente não chegue ao mínimo (suposto)',
      'vale pedidos/limite-itens: o pedido continua com o mesmo status depois da devolução, mesmo quando todos os itens já voltaram para o estoque (suposto)',
    ];
    await p.spec(['Devolução', '--size', 'P', '--areas', 'pedidos'], `${vale.join('\n')}\n`);
    for (const key of ['frete/pesado-custa-mais', 'pedidos/limite-itens']) p.prove(key);
    const { code, out } = await p.sdd(['close', '-'], '- pedidos decisão data-fica-interna: só a listagem que alimenta o relatório traz a data; a resposta e as rotas seguem o combinado com o front, que não tem data. Trade-off: o cliente não sabe quando foi a devolução até o contrato mudar\n');
    assert.equal(code, 0, out);
    has(out, 'decisão data-fica-interna', 'decisão pesado-custa-mais-em-devolucao', 'decisão limite-itens-em-devolucao');
  });

  caso('decisão já contada no fechamento não entra duas vezes', async (p) => {
    await p.spec(['Mínimo', '--size', 'P', '--areas', 'pedidos'], `${NOVA}vale frete/pesado-custa-mais: pedido com 5 kg exatos paga o preço menor (suposto)\n`);
    for (const key of ['pedidos/minimo-um-item', 'frete/pesado-custa-mais']) p.prove(key);
    const { code, out } = await p.sdd(['close', '-'], '- frete decisão cinco-quilos: pedido com 5 kg exatos paga o preço menor, como o usuário pediu\n');
    assert.equal(code, 0, out);
    has(p.read('docs/features/frete.md'), 'cinco-quilos');
    lacks(p.read('docs/features/frete.md'), 'pesado-custa-mais-em');
  });

  caso('D13: recusado, não grava nada e lista todas as pendências', async (p) => {
    await p.sdd(['open', 'um', '--size', 'M', '--areas', 'pedidos']);
    await p.sdd(['contract', '-'], NOVA);
    p.write('test/x.test.js', "import test from 'node:test';\ntest.only('só este', () => {});\n");
    const before = await p.git('stash', 'create');
    const { code, out } = await p.sdd(['close', '-'], '- pedidos decisao: vale guardar\n- linha qualquer\n');
    assert.equal(code, 1, before);
    has(out, 'nenhum teste cita', '.only esconde os outros', 'linha de memória fora do formato', 'nada foi gravado');
    assert.deepEqual(p.list('docs/archive'), []);
    lacks(p.read('docs/features/pedidos.md'), 'vale guardar');
    assert.equal(p.list('docs/active').length, 1);
  });

  caso('teste vermelho e prova que falta voltam na mesma tentativa', async (p) => {
    await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: no máximo 10\n`);
    p.prove('pedidos/minimo-um-item');
    p.patch('test/pedidos-minimo-um-item.test.js', 'assert.ok(true)', "assert.equal('obtido', 'esperado')");
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 1, out);
    has(out, 'testes do que mudou', 'FALHOU', "'esperado'", 'pedidos/maximo-dez: nenhum teste cita', 'nada foi gravado');
    lacks(out, 'suíte completa', 'desafio');
  });

  caso('o que o test acabou de passar, o close não roda de novo', async (p) => {
    p.write('conta.mjs', "import fs from 'node:fs';\nfs.appendFileSync('.git/contagem', process.argv[2]);\nconsole.log('1 passed');\n");
    p.setManifest({ comandos: { suite: 'node conta.mjs S', arquivo: 'node conta.mjs p {arquivos}' } });
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'conta');
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    await p.sdd(['test']);
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    assert.equal(p.read('.git/contagem'), 'pS');
  });

  caso('com área dividida em partes, o índice do close é o que o lint do CI espera', async (p) => {
    p.write('docs/features/pedidos/entrega.md', p.read('docs/features/frete.md').replace('# Feature: frete', '# Feature: pedidos / entrega').replace(/^- \*\*pesado.*\n/m, '').replaceAll('src/frete.js, test/frete.test.js', 'src/entrega.js'));
    p.write('src/entrega.js', 'export const prazo = 3;\n');
    assert.equal((await p.sdd(['lint', '--fix'])).code, 0);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'divide a área');
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    const lint = await p.sdd(['lint', '--ci']);
    assert.equal(lint.code, 0, lint.out);
  });

  caso('centenas de arquivos mudados cabem na linha de comando do Windows', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    for (let index = 0; index < 400; index++) p.write(`src/gerados/${'nome-comprido-'.repeat(6)}${index}.js`, `export const valor = ${index};\n`);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'gerados');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, 'fechada:');
  });

  caso('commit recusado pelo projeto desfaz o fechamento inteiro', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write('.git/hooks/pre-commit', '#!/bin/sh\necho "recusado pelo hook"\nexit 1\n');
    fs.chmodSync(path.join(p.root, '.git/hooks/pre-commit'), 0o755);
    const area = p.read('docs/features/pedidos.md');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 1);
    has(out, 'o commit foi recusado', 'recusado pelo hook');
    assert.equal(p.read('docs/features/pedidos.md'), area);
    assert.deepEqual(p.list('docs/archive'), []);
    assert.equal(p.list('docs/active').length, 1);
    fs.rmSync(path.join(p.root, '.git/hooks/pre-commit'));
    assert.equal((await p.sdd(['close'])).code, 0);
  });

  // O que as ferramentas do projeto gravam na pasta da SPEC e o git ignora: não é documento, pode ter segredo e gigabytes.
  const comSobras = async (p, ignora = 'docs/**/tmp/\n*.log\n') => {
    p.write('.gitignore', `${ignora}node_modules/\n`);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'ignora');
    const id = await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write(`docs/active/${id}/tmp/dados/env.txt`, 'password = "abc123def456ghi"\n');
    p.write(`docs/active/${id}/evidencia/tela.txt`, 'a tela\n');
    p.write(`docs/active/${id}/evidencia/rodada.log`, 'saída\n');
    return id;
  };
  /** O mesmo número antes e depois: o arquivo mudou de pasta, ninguém o copiou. */
  const numero = (p, phase, id) => fs.statSync(path.join(p.root, 'docs', phase, id, 'tmp/dados/env.txt'), { bigint: true }).ino;

  caso('o que o git ignora na pasta da SPEC vai junto sem ser lido, e fica fora do commit', async (p) => {
    const id = await comSobras(p);
    const antes = numero(p, 'active', id);
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, 'o que o git ignora foi junto, sem entrar no commit: ', `docs/archive/${id}/tmp`, 'a pasta ficou limpa');
    lacks(out, 'atenção: no lugar novo');
    assert.equal(numero(p, 'archive', id), antes);
    assert.equal(p.read(`docs/archive/${id}/evidencia/rodada.log`), 'saída\n');
    const saved = await p.git('show', '--name-only', '--format=', 'HEAD');
    has(saved, `docs/archive/${id}/evidencia/tela.txt`);
    lacks(saved, '/tmp/', 'rodada.log');
    assert.deepEqual(p.list('docs/active').filter((name) => name.startsWith('SPEC-')), []);
  });

  caso('fechamento desfeito devolve também o que o git ignora', async (p) => {
    const id = await comSobras(p);
    const antes = numero(p, 'active', id);
    p.write('.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n');
    fs.chmodSync(path.join(p.root, '.git/hooks/pre-commit'), 0o755);
    assert.equal((await p.sdd(['close'])).code, 1);
    assert.deepEqual(p.list('docs/archive'), []);
    assert.equal(numero(p, 'active', id), antes);
    assert.equal(p.read(`docs/active/${id}/evidencia/rodada.log`), 'saída\n');
    assert.equal(p.read(`docs/active/${id}/evidencia/tela.txt`), 'a tela\n');
  });

  caso('avisa quando o .gitignore só cobria a pasta da SPEC aberta, e o discard leva do mesmo jeito', async (p) => {
    const id = await comSobras(p, 'docs/active/**/tmp/\n*.log\n');
    const { code, out } = await p.sdd(['discard', '--reason', 'mudou o plano']);
    assert.equal(code, 0, out);
    has(out, `atenção: no lugar novo o .gitignore não cobre docs/discard/${id}/tmp.`);
    assert.ok(p.has(`docs/discard/${id}/tmp/dados/env.txt`) && p.has(`docs/discard/${id}/evidencia/tela.txt`));
    assert.ok(!p.has(`docs/active/${id}`));
  });

  caso('não leva junto o que o usuário tinha preparado para outro commit', async (p) => {
    p.write('notas.txt', 'coisa minha\n');
    await p.git('add', 'notas.txt');
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['close'])).code, 0);
    lacks(await p.git('show', '--name-only', '--format=', 'HEAD'), 'notas.txt');
    has(await p.git('status', '--short'), 'A  notas.txt');
  });

  caso('D8: porte M pede o que a próxima pessoa precisa saber desta SPEC', async (p) => {
    await p.sdd(['open', 'um', '--size', 'M', '--areas', 'pedidos']);
    await p.sdd(['contract', '-'], NOVA);
    p.prove('pedidos/minimo-um-item');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 1);
    has(out, 'suíte completa: ok', 'nada foi registrado para a próxima pessoa');
    const second = await p.sdd(['close', '--no-memory']);
    assert.equal(second.code, 0, second.out);
    has(second.out, 'já passou neste mesmo código');
  });

  caso('área nova precisa dizer o que é', async (p) => {
    await p.spec(['Cupons', '--size', 'P', '--areas', '+cupons'], 'nova cupons/dez-por-cento: desconta 10%\n');
    p.prove('cupons/dez-por-cento');
    p.write('src/cupons.js', 'export const x = 1;\n');
    has((await p.sdd(['close'])).out, 'área nova "cupons": diga o que ela é');
    assert.equal((await p.sdd(['close', '-'], '- cupons resumo: Descontos por código.\n')).code, 0);
    has(p.read('docs/features/cupons.md'), '**Resumo:** Descontos por código.', '**Arquivos principais:** src/cupons.js', '- **dez-por-cento** — desconta 10%');
    has(p.read('docs/INDEX.md'), 'Descontos por código.');
  });

  caso('segredo, teste desligado, verificação a menos e aviso calado não passam em silêncio', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write('src/config.js', "export const chave = 'AKIAABCDEFGHIJKLMNOP';\n");
    p.write('src/calado.js', '// eslint-disable-next-line\nexport const y = 2;\n');
    p.write('test/pular.test.js', "import test from 'node:test';\ntest.skip('depois', () => {});\n");
    p.patch('test/frete.test.js', '  assert.equal(frete(11), 50);\n', '');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 1);
    has(out, 'src/config.js:1: parece chave da AWS', 'src/calado.js:1: aviso do verificador silenciado', 'test/pular.test.js:2: teste desligado', 'test/frete.test.js: ficou com 1 verificação a menos');
    lacks(out, 'AKIAABCDEFGHIJKLMNOP');
    fs.rmSync(path.join(p.root, 'src/config.js'));
    const second = await p.sdd(['close', '--reason', 'combinado com o time']);
    assert.equal(second.code, 0, second.out);
    has(p.read(`docs/archive/${p.list('docs/archive')[0]}/main.md`), 'Exceções aceitas (combinado com o time)', 'teste desligado');
  });

  caso('a base mudou a mesma regra: precisa conciliar', async (p) => {
    await p.spec(undefined, 'muda pedidos/limite-itens: no máximo 5\n');
    p.prove('pedidos/limite-itens');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'wip');
    await p.git('switch', '-q', 'main');
    p.patch('docs/features/pedidos.md', 'no máximo 3 itens', 'no máximo 8 itens');
    await p.git('commit', '-qam', 'outra mudança');
    await p.git('switch', '-q', 'spec/limite-novo');
    const refused = await p.sdd(['close']);
    assert.equal(refused.code, 1);
    has(refused.out, 'pedidos/limite-itens também mudou em main', 'no máximo 8 itens');
    await p.git('merge', '-q', '--no-edit', 'main');
    const second = await p.sdd(['close']);
    has(second.out, 'pedidos/limite-itens mudou depois que você escreveu o contrato', 'agora:  Um pedido tem no máximo 8 itens');
    await p.sdd(['contract', '--reason', 'vale o 5 mesmo']);
    const third = await p.sdd(['close']);
    assert.equal(third.code, 0, third.out);
  });

  caso('duas branches acrescentam regras na mesma área e o merge sai limpo', async (p) => {
    for (const [title, key] of [['Regra alfa', 'pedidos/regra-alfa'], ['Regra beta', 'pedidos/regra-beta']]) {
      await p.git('switch', '-q', 'main');
      await p.spec([title, '--size', 'P', '--areas', 'pedidos'], `nova ${key}: ${title}\n`);
      p.prove(key);
      assert.equal((await p.sdd(['close', '-'], `- pedidos arquivos: src/${key.slice(8)}.js\n- pedidos armadilha: cuidado com ${title}\n`)).code, 0);
    }
    await p.git('switch', '-q', 'main');
    await p.git('merge', '-q', '--no-edit', 'spec/regra-alfa');
    await p.git('merge', '-q', '--no-edit', 'spec/regra-beta');
    const { code, out } = await p.sdd(['lint', '--fix']);
    assert.equal(code, 0, out);
    has(p.read('docs/features/pedidos.md'), '**regra-alfa**', '**regra-beta**', 'cuidado com Regra alfa', 'cuidado com Regra beta');
  });

  caso('nem fecha nem pausa em main', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    await p.git('switch', '-q', '-C', 'main');
    has((await p.sdd(['close'])).out, 'você está em main');
    assert.equal((await p.sdd(['pause', 'parei no meio do caminho'])).code, 1);
  });

  caso('MD com fim de linha do Windows continua assim', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['close'])).code, 0);
    const text = p.read('docs/features/pedidos.md');
    assert.ok(text.includes('minimo-um-item'));
    assert.equal(text.replace(/\r\n/g, '').includes('\n'), false);
  }, { files: { 'docs/features/pedidos.md': "# Feature: pedidos\r\n\r\n**Keywords:** pedido\r\n**Arquivos principais:** src/pedidos.js\r\n**Resumo:** Pedidos.\r\n\r\n## Regras vigentes\r\n\r\n- **limite-itens** — No máximo 3 itens.\r\n" } });
});
