// O que não pode passar calado: segredo, perda de arquivo, regra sem prova, pedido encolhido.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe } from 'node:test';
import { NOVA, caso, has, lacks, run } from './apoio.mjs';

const CHAVE = `AKIA${'ABCDEFGH12345678'}`;
const BANCO = `postgres://admin:${'s3nh4Forte'}@banco.loja.com/vendas`;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80]);

describe('nada passa calado', { concurrency: 5 }, () => {
  caso('segredo digitado no pedido não chega aos documentos', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: `limite novo; conecta em ${BANCO} com a chave ${CHAVE}` }));
    const { out } = await p.sdd(['open', 'Limite novo', '--size', 'P', '--areas', 'pedidos']);
    has(out, 'tirei do texto antes de gravar: chave da AWS, endereço com senha', 'pedido, pela última mensagem do usuário: "limite novo; conecta em');
    const main = `docs/active/${p.list('docs/active')[0]}/main.md`;
    has(p.read(main), 'conecta em <oculto: endereço com senha>/vendas com a chave <oculto: chave da AWS>');
    await p.sdd(['save', 'depois', '-'], `usar ${CHAVE}\n`);
    lacks(p.read('docs/future/depois.md'), CHAVE);

    await p.sdd(['contract', '-'], NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write(main.replace('main.md', 'pesquisa.md'), `achei ${BANCO}\n`);
    const refused = await p.sdd(['close']);
    assert.equal(refused.code, 1);
    has(refused.out, /pesquisa\.md:1: parece endereço com senha/);
    p.write(main.replace('main.md', 'pesquisa.md'), 'local: postgres://app:qualquer1@localhost:5432/loja, exemplo: https://usuario:senha@api.loja.com\n');
    assert.equal((await p.sdd(['close'])).code, 0);
  });

  caso('o CI barra segredo em documento, e aceita o que o projeto declarou como exemplo', async (p) => {
    const base = await p.git('rev-parse', 'HEAD');
    p.write('docs/guides/acesso.md', `use ${CHAVE}\n`);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'docs: acesso');
    const { code, out } = await p.sdd(['lint', '--ci', '--base', base]);
    assert.equal(code, 1);
    has(out, 'docs/guides/acesso.md: parece chave da AWS');
    p.setManifest({ segredos_ignorar: ['docs/guides/acesso.md'] });
    assert.equal((await p.sdd(['lint', '--ci', '--base', base])).code, 0);
  });

  caso('anexos da SPEC chegam inteiros ao arquivo e ao descarte', async (p) => {
    for (const [command, target] of [[['close'], 'archive'], [['discard', '--reason', 'mudou de ideia'], 'discard']]) {
      const id = await p.spec([`Tela ${target}`, '--size', 'P', '--areas', 'pedidos'], `nova pedidos/tela-${target}: vale\n`);
      p.prove(`pedidos/tela-${target}`);
      p.write(`docs/active/${id}/evidencias/tela.png`, PNG);
      p.write(`docs/active/${id}/pesquisa.md`, 'o que li\n');
      const { code, out } = await p.sdd(command);
      assert.equal(code, 0, out);
      assert.deepEqual(fs.readFileSync(path.join(p.root, `docs/${target}/${id}/evidencias/tela.png`)), PNG);
      assert.equal(p.read(`docs/${target}/${id}/pesquisa.md`), 'o que li\n');
      assert.equal(p.has(`docs/${target}/${id}/.estado`), false);
      assert.equal(p.has(`docs/active/${id}`), false);
      if (target === 'archive') assert.equal(await p.git('status', '--short'), '');
      await p.git('switch', '-q', 'main');
    }
  });

  caso('demanda adiada ou guardada vai no commit da pausa e no do fechamento', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'o cupom deixa pra depois, e o brinde não quero mais' }));
    await p.spec(undefined, `${NOVA}nova pedidos/cupom: aceita cupom\nnova pedidos/brinde: dá brinde\n`);
    await p.sdd(['save', 'relatorio', '-'], 'relatório de vendas\n');
    await p.sdd(['pause', 'falta o teste do mínimo']);
    assert.equal(await p.git('status', '--short'), '');
    has(await p.git('show', '--stat', '--format=', 'HEAD'), 'docs/future/relatorio.md');
    await p.sdd(['postpone', 'pedidos/cupom', '--quote', 'o cupom deixa pra depois']);
    has((await p.sdd(['postpone', 'pedidos/brinde', '--quote', 'o brinde não quero mais', '--drop'])).out, 'Nada foi guardado');
    p.prove('pedidos/minimo-um-item');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, 'a pasta ficou limpa', 'ficou para depois, a pedido dele: pedidos/cupom', 'saiu de vez, a pedido dele: pedidos/brinde');
    assert.equal(await p.git('status', '--short'), '');
    assert.deepEqual(p.list('docs/future').filter((name) => name.endsWith('.md')).sort(), ['pedidos-cupom.md', 'relatorio.md']);
  });

  caso('regra mudada com o teste de antes não fecha calada', async (p) => {
    p.write('test/limite.test.js', "import test from 'node:test';\n\ntest('pedidos/limite-itens: três', () => {});\n\ntest('pedidos/total-soma-itens: dois', () => {});\n");
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'testes');
    await p.spec(undefined, `muda pedidos/limite-itens: no máximo 5 itens\n${NOVA}`);
    p.prove('pedidos/minimo-um-item');
    // Mexer em outro teste do mesmo arquivo não prova a regra.
    p.patch('test/limite.test.js', 'dois', 'dois ou mais');
    has((await p.sdd(['test'])).out, 'atenção: pedidos/limite-itens: a regra mudou, e o teste que a cita (test/limite.test.js:3) é o de antes');
    const refused = await p.sdd(['close']);
    assert.equal(refused.code, 1);
    has(refused.out, 'é o de antes. Acerte, ou feche com --reason');
    p.patch('test/limite.test.js', 'três', 'cinco');
    assert.equal((await p.sdd(['close'])).code, 0);
  });

  caso('linha trocada no meio é contada ao usuário, e o número do pedido não vai para a memória', async (p) => {
    await p.spec(undefined, 'nova pedidos/tentativas: no máximo 3 tentativas (RF-1)\n');
    assert.equal((await p.sdd(['contract', '--reason', '3 era pouco', '-'], 'nova pedidos/tentativas: no máximo 10 tentativas (RF-1, AC-2)\n')).code, 0);
    p.prove('pedidos/tentativas');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, /mudou no meio, pedidos\/tentativas: era ".*no máximo 3 tentativas.*", ficou ".*no máximo 10 tentativas.*" \(3 era pouco\)/);
    has(p.read('docs/features/pedidos.md'), /no máximo 10 tentativas \(SPEC-/);
  });

  caso('linha comprida trocada no fim: a mensagem e o journal mostram a parte que mudou', async (p) => {
    const line = (limit) => `nova pedidos/tentativas: ${'cada pedido tem o seu contador, separado por loja e por canal de venda, '.repeat(6)}e no máximo ${limit} tentativas`;
    await p.spec(undefined, `${line(3)}\n`);
    assert.equal((await p.sdd(['contract', '--reason', '3 era pouco', '-'], `${line(10)}\n`)).code, 0);
    p.prove('pedidos/tentativas');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, /era "nova pedidos\/tentativas: ….*no máximo 3 tentativas", ficou "nova pedidos\/tentativas: ….*no máximo 10 tentativas"/);
    const [id] = p.list('docs/archive').filter((name) => /tentativas|spec/i.test(name)).slice(-1);
    has(p.read(`docs/archive/${id}/journal.md`), /mudou "nova pedidos\/tentativas: ….*no máximo 3 tentativas" para "nova pedidos\/tentativas: ….*no máximo 10 tentativas"/);
  });

  caso('requisito numerado do pedido que ninguém cobriu aparece no contrato e segura o fechamento', async (p) => {
    p.write('prd.md', 'RF-1 mínimo de um item\nRF-2 cupom\nRF3 brinde\nRNF-1 rápido\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'prd');
    await p.spec(['Limite novo', '--size', 'P', '--areas', 'pedidos', '--request', path.join(p.root, 'prd.md')]);
    const { out } = await p.sdd(['contract', '-'], `${NOVA.trim()} (RF-1)\n## Fora\n- RF-3: brinde fica com o marketing\n- RNF-1: já é assim\n`);
    has(out, 'o pedido também numera RF-2, e nenhuma linha os cita');
    p.prove('pedidos/minimo-um-item');
    const refused = await p.sdd(['close']);
    assert.equal(refused.code, 1);
    has(refused.out, 'RF-2 está no pedido');
    lacks(refused.out, 'RF3 está', 'RNF-1 está');
  });

  caso('porte P que cresceu é tratado como M', async (p) => {
    p.setManifest({ areas_sensiveis: ['pedidos'] });
    await p.git('commit', '-qam', 'sensível');
    const keys = ['a', 'b', 'c', 'd'].map((name) => `pedidos/regra-${name}`);
    await p.spec(undefined, keys.slice(0, 3).map((key) => `nova ${key}: vale\n`).join(''));
    keys.forEach((key) => p.prove(key));
    await p.sdd(['contract', '-'], `nova ${keys[3]}: vale\n`);
    const refused = await p.sdd(['close']);
    assert.equal(refused.code, 1);
    has(refused.out, 'falta a revisão independente (mexe em área sensível (pedidos))', 'nada foi registrado para a próxima pessoa');
  });

  caso('área guardada em <área>/main.md não é trocada por uma vazia', async (p) => {
    p.write('docs/features/web/main.md', '# Feature: web\n\n**Keywords:** web\n**Resumo:** Telas\n\n## Regras vigentes\n\n- **botao** — O botão é azul (SPEC-20260101-1000)\n');
    await p.sdd(['lint', '--fix']);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'web');
    await p.spec(['Limite novo', '--size', 'P', '--areas', 'pedidos,web/main']);
    const refused = await p.sdd(['contract', '-'], 'nova web/main/tela: abre em um segundo\n');
    assert.equal(refused.code, 1);
    has(refused.out, 'a área se chama web; "main" é só o arquivo dela. Escreva web/tela');
    p.patch(`docs/active/${p.list('docs/active')[0]}/main.md`, 'web/main/tela', 'web/tela');
    p.prove('web/tela');
    const { code, out } = await p.sdd(['close', '-'], '- web/main resumo: Telas da loja\n');
    assert.equal(code, 0, out);
    has(p.read('docs/features/web/main.md'), '**Resumo:** Telas da loja', '- **botao** — O botão é azul (SPEC-20260101-1000)', '- **tela** — abre em um segundo');
    assert.equal(p.has('docs/features/web.md'), false);
  });

  caso('arquivo temporário não entra no commit sem motivo', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    p.write('debug.log', 'x\n');
    p.write('dump-pedidos.json', '[]\n');
    p.write('src/trace.js', 'export const trace = 1;\n');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 1);
    has(out, 'debug.log: parece arquivo temporário', 'dump-pedidos.json: parece');
    lacks(out, 'trace.js: parece');
  });
});

describe('uma SPEC no caminho da outra', { concurrency: 5 }, () => {
  caso('com SPEC aberta, o open ensina a pausar; a nota da pausa some quando o trabalho volta', async (p) => {
    await p.spec(undefined, NOVA);
    has((await p.sdd(['open', 'Urgente', '--size', 'P', '--areas', 'frete'])).out, 'pause "<onde parou>", git switch main e abra de lá');
    await p.sdd(['pause', 'falta o teste do mínimo']);
    has((await p.sdd(['brief'])).out, 'parou em');
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['test'])).code, 0);
    lacks((await p.sdd(['brief'])).out, 'parou em');
    lacks((await p.sdd(['status'])).out, 'parou em');
  });

  caso('SPEC que chegou aberta à principal: o open e o lint dizem como sair', async (p) => {
    await p.spec(undefined, NOVA);
    await p.sdd(['pause', 'falta o teste do mínimo']);
    await p.git('switch', '-q', 'main');
    await p.git('merge', '-q', '--no-edit', 'spec/limite-novo');
    for (const args of [['open', 'Outra', '--size', 'P', '--areas', 'frete'], ['lint']]) {
      const { code, out } = await p.sdd(args);
      assert.equal(code, 1);
      has(out, 'chegou à main sem ter sido fechada', 'git switch spec/limite-novo');
    }
  });

  caso('dependência escrita como id ou link também espera', async (p) => {
    p.write('docs/future/base.md', '# Base\n\nId na versão antiga: SPEC-20260101-1200-base-antiga\n');
    p.write('docs/future/por-id.md', '**Depende de:** SPEC-20260101-1200\n\n# Por id\n');
    p.write('docs/future/por-link.md', '**Depende de:** [a base](base.md)\n\n# Por link\n');
    const { out } = await p.sdd(['status']);
    has(out, 'por-id (espera SPEC-20260101-1200)', 'por-link (espera base)');
  });

  caso('saída cortada não vira erro', async (p) => {
    const { code, out } = await run('bash', ['-c', 'set -o pipefail; node scripts/specctl.mjs context pedidos | head -1; node scripts/specctl.mjs open "Limite novo" --size P --areas pedidos </dev/null | true'], { cwd: p.root });
    assert.equal(code, 0, out);
    lacks(out, 'EPIPE');
    assert.equal(p.list('docs/active').length, 1);
  });
});
