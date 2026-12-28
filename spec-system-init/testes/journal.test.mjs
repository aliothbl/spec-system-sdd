// O journal guarda o que aconteceu na SPEC e por quê: o usuário, o modelo, os subagentes e os avisos automáticos. E não atrapalha quem trabalha.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { NOVA, caso, has, lacks } from './apoio.mjs';
import { spokenIn, telling } from '../templates/scripts/specctl.mjs';

const CHAVE = `AKIA${'ABCDEFGH12345678'}`;
const at = () => new Date(Date.now() + 5).toISOString();
const modelo = (text, gitBranch = 'spec/minimo-item') => ({ type: 'assistant', timestamp: at(), gitBranch, message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'escolhi em segredo porque sim, e isso falhou' }, { type: 'text', text }] } });
const digitado = (text, kind = 'human') => ({ type: 'attachment', timestamp: at(), gitBranch: 'spec/minimo-item', attachment: { type: 'queued_command', prompt: text, origin: { kind } } });
const relatorio = (text, status = 'completed') => ({ type: 'user', timestamp: at(), gitBranch: 'spec/minimo-item', toolUseResult: { status, agentId: 'a1', agentType: 'Explore', content: [{ type: 'text', text }] }, message: { role: 'user', content: [{ type: 'tool_result', content: [{ type: 'text', text }] }] } });

/** Uma sessão com transcrição, como a do Claude Code. */
function sessao(p) {
  const file = path.join(p.base, '.git/conversa.jsonl');
  fs.writeFileSync(file, '');
  return {
    file,
    env: { CLAUDE_CODE_SESSION_ID: 's1' },
    diz: (...entries) => fs.appendFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join('')),
    digita: (prompt) => p.sdd(['ouvir'], JSON.stringify({ session_id: 's1', transcript_path: file, prompt })),
  };
}
const journal = (p) => p.read(`docs/active/${p.list('docs/active')[0]}/journal.md`);
const entradas = (text) => text.split('\n').filter((line) => line.startsWith('- '));

describe('journal', { concurrency: 5 }, () => {
  caso('guarda os três lados na ordem, uma vez só, e segue com a SPEC para o arquivo', async (p) => {
    const s = sessao(p);
    s.diz(modelo('Antes do pedido: escolhi outra coisa porque a base era diferente.', 'main'));
    await s.digita('/spec pedido precisa de no mínimo um item');
    await new Promise((resolve) => setTimeout(resolve, 10));
    s.diz({ ...relatorio('Pesquisa antes de abrir: a recusa falha hoje só na tela.'), gitBranch: 'main' }, digitado('pedido precisa de no mínimo um item'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await p.sdd(['abrir', 'Mínimo de um item', '--porte', 'P', '--areas', 'pedidos'], undefined, s.env);
    await p.sdd(['contrato', '-'], NOVA, s.env);
    s.diz(
      modelo('Vou ler o arquivo.'),
      modelo('Escolhi recusar no `criar`, em vez de na tela, porque a API também cria pedidos.'),
      relatorio('A regra antiga falhava com lista vazia: o total voltava zero e o pedido passava.'),
      relatorio('Async agent launched; the result is not ready because it runs in background.', 'async_launched'),
      digitado('<task-notification>\n<summary>Background command "Conserta o erro" completed (exit code 0)</summary>\n</task-notification>', 'task-notification'),
      digitado('<task-notification>\n<result>A tela quebra com pedido vazio: falta tratar a recusa.</result>\n</task-notification>', 'task-notification'),
      digitado('o recado de erro tem que ser em português', 'human'),
    );
    // A mesma mensagem também chega pelo hook.
    await s.digita('o recado de erro tem que ser em português');
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['testar'], undefined, s.env)).code, 0);
    assert.equal((await p.sdd(['anotar', 'tentativa: validar na tela não serviu, a API passava por fora'], undefined, s.env)).code, 0);
    const text = journal(p);
    const lines = entradas(text);
    assert.deepEqual(lines.map((line) => /\*\*(.+?)\*\*/.exec(line)[1]), ['subagente Explore', 'modelo', 'subagente Explore', 'aviso automático', 'usuário', 'tentativa'], text);
    has(text, 'Escolhi recusar no `criar`, em vez de na tela', 'o pedido passava', 'falta tratar a recusa', '"o recado de erro tem que ser em português"', 'a API passava por fora');
    lacks(text, 'Antes do pedido', 'Vou ler', 'em segredo', 'completed', 'launched', 'no mínimo um item');

    s.diz(modelo('Descobri que o frete também soma: o defeito era o mesmo.'));
    const closed = await p.sdd(['fechar'], undefined, s.env);
    assert.equal(closed.code, 0, closed.out);
    const archived = p.read(`docs/archive/${p.list('docs/archive')[0]}/journal.md`);
    assert.equal(entradas(archived).length, 7, archived);
    has(archived, 'o defeito era o mesmo');
    assert.equal(await p.git('status', '--short'), '', 'entra no commit do fechamento');
  });

  caso('resposta dada em pergunta com opções vale como citação e entra com a pergunta', async (p) => {
    await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: mais de dez itens é recusado\n`);
    await p.sdd(['ouvir'], JSON.stringify({ tool_name: 'AskUserQuestion', tool_input: {}, tool_response: { answers: { 'O máximo de dez entra agora?': 'Deixa pra depois' } } }));
    const { code, out } = await p.sdd(['adiar', 'pedidos/maximo-dez', '--cita', 'Deixa pra depois']);
    assert.equal(code, 0, out);
    lacks(out, 'não encontrei');
    has(journal(p), '**resposta do usuário** — "Deixa pra depois" (à pergunta: "O máximo de dez entra agora?")', /\*\*contrato\*\* — ficou para depois "nova pedidos\/maximo-dez/);
  });

  caso('mudança no contrato entra com o antes, o depois e o motivo', async (p) => {
    await p.spec(undefined, NOVA);
    assert.ok(!p.has(`docs/active/${p.list('docs/active')[0]}/journal.md`), 'contrato novo não precisa de história: já está no main.md');
    const { code, out } = await p.sdd(['contrato', '-', '--motivo', 'a loja vende por peso'], 'nova pedidos/minimo-um-item: pedido sem item nem peso é recusado\n');
    assert.equal(code, 0, out);
    has(journal(p), 'pedido vazio é recusado', 'pedido sem item nem peso é recusado', 'Motivo: a loja vende por peso');
  });

  caso('porque mostra de onde a regra veio, com a história dela', async (p) => {
    await p.spec(undefined, NOVA);
    await p.sdd(['anotar', '-'], 'decisão: pedido vazio é recusado na criação, porque a API também cria\nnota: o banco de testes demora a subir\n');
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    const { code, out } = await p.sdd(['porque', 'pedidos/minimo-um-item']);
    assert.equal(code, 0, out);
    has(out, 'pedidos/minimo-um-item: pedido vazio é recusado (SPEC-', 'docs/archive/SPEC-', /journal\.md:\d+ .*porque a API também cria/);
    lacks(out, 'demora a subir');
    const wrong = await p.sdd(['porque', 'pedidos/minimo-item']);
    assert.equal(wrong.code, 1);
    has(wrong.out, 'pedidos/minimo-um-item');
  });

  caso('não pesa: abrir outra SPEC não lê o journal, e o mapa mostra só o fim dele', async (p) => {
    await p.spec(undefined, NOVA);
    for (let n = 1; n <= 6; n++) await p.sdd(['anotar', `decisão: o cupom número ${n} ficou fora ${'porque atrasava '.repeat(30)}`]);
    const { out } = await p.sdd(['brief']);
    has(out, 'journal (6 anotações', 'número 6', 'número 4');
    lacks(out, 'número 3');
    assert.ok(out.length < 3500, `${out.length}`);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    lacks((await p.sdd(['abrir', 'Cupom que atrasava', '--porte', 'P', '--areas', 'pedidos'])).out, 'journal.md');
    has((await p.sdd(['buscar', 'cupom', 'atrasava'])).out, 'journal.md');
  });

  caso('duas SPECs na mesma sessão: cada história fica na sua', async (p) => {
    const s = sessao(p);
    await s.digita('faça o limite e depois o cupom');
    await p.sdd(['abrir', 'Limite', '--porte', 'P', '--areas', 'pedidos'], undefined, s.env);
    s.diz(modelo('Limite: escolhi três porque o estoque é pequeno.', 'spec/limite'));
    assert.equal((await p.sdd(['pausar', 'falta confirmar o número com a loja'], undefined, s.env)).code, 0);
    await p.git('switch', '-q', 'main');
    await p.sdd(['abrir', 'Cupom', '--porte', 'P', '--areas', 'pedidos'], undefined, s.env);
    s.diz(modelo('Cupom: mantive o arredondamento porque a nota depende dele.', 'spec/cupom'));
    await p.sdd(['pausar', 'falta o teste do cupom vencido'], undefined, s.env);
    has(journal(p), 'Cupom: mantive', 'falta o teste do cupom vencido');
    lacks(journal(p), 'Limite: escolhi');
    s.diz(modelo('Cupom ainda: descobri que ele vence à meia-noite por causa do fuso.', 'spec/cupom'));
    await p.git('switch', '-q', 'spec/limite');
    await p.sdd(['anotar', 'nota: a loja confirmou o número três'], undefined, s.env);
    has(journal(p), 'Limite: escolhi', 'a loja confirmou');
    lacks(journal(p), 'Cupom');
  });

  caso('retomada em outra sessão, e duas sessões na mesma SPEC: nada se perde nem se repete', async (p) => {
    const s = sessao(p);
    await s.digita('mínimo de um item no pedido');
    await p.sdd(['abrir', 'Limite', '--porte', 'P', '--areas', 'pedidos'], undefined, s.env);
    const other = path.join(p.base, '.git/outra.jsonl');
    const line = (text) => `${JSON.stringify(modelo(text, 'spec/limite'))}\n`;
    fs.writeFileSync(other, line('Na outra sessão, descobri que a API falha com lista nula.'));
    await p.sdd(['ouvir'], JSON.stringify({ session_id: 's2', transcript_path: other, prompt: 'continue a SPEC do limite de itens' }));
    s.diz(modelo('Aqui mantive a mensagem antiga porque o app depende dela.', 'spec/limite'));
    const there = { CLAUDE_CODE_SESSION_ID: 's2' };
    await p.sdd(['anotar', 'nota: primeira sessão anota'], undefined, s.env);
    await p.sdd(['anotar', 'nota: segunda sessão anota'], undefined, there);
    fs.appendFileSync(other, line('Troquei a ordem da checagem porque a nula vinha antes.'));
    await p.sdd(['anotar', 'nota: segunda sessão de novo'], undefined, there);
    const text = journal(p);
    for (const part of ['API falha com lista nula', 'o app depende dela', 'a nula vinha antes', 'continue a SPEC do limite']) assert.equal(text.split(part).length, 2, `${part}\n${text}`);
  });

  caso('muita gente anotando ao mesmo tempo: fica tudo', async (p) => {
    await p.spec(undefined, NOVA);
    const all = await Promise.all(Array.from({ length: 12 }, (_, n) => p.sdd(['anotar', `nota: subagente número ${n} terminou`])));
    assert.ok(all.every(({ code }) => code === 0));
    const text = journal(p);
    for (let n = 0; n < 12; n++) has(text, `subagente número ${n} terminou`);
    assert.equal(text.split('# Journal').length, 2);
  });

  caso('o vai e volta do usuário fica inteiro; o que só manda seguir, não', async (p) => {
    await p.spec(undefined, NOVA);
    for (const prompt of ['tira o desconto do total', 'volta o desconto', 'tira o desconto do total', 'ok, pode seguir', 'não, usa Postgres']) await p.sdd(['ouvir'], JSON.stringify({ prompt }));
    await p.sdd(['anotar', 'nota: combinado com a loja']);
    const said = entradas(journal(p)).filter((line) => line.includes('**usuário**')).map((line) => /"(.*)"/.exec(line)[1]);
    assert.deepEqual(said, ['tira o desconto do total', 'volta o desconto', 'tira o desconto do total', 'não, usa Postgres']);
  });

  caso('resposta a uma pergunta não vira o pedido da SPEC', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'quero cupom de desconto' }));
    await p.sdd(['ouvir'], JSON.stringify({ tool_name: 'AskUserQuestion', tool_response: { answers: { 'Por pedido ou por item?': 'Por pedido' } } }));
    await p.sdd(['abrir', 'Cupom', '--porte', 'P', '--areas', 'pedidos']);
    has(p.read(`docs/active/${p.list('docs/active')[0]}/main.md`), '> quero cupom de desconto');
  });

  caso('segredo não entra, e transcrição estranha ou sumida não para o trabalho', async (p) => {
    const s = sessao(p);
    await s.digita('limite novo de pedidos');
    await p.sdd(['abrir', 'Limite novo', '--porte', 'P', '--areas', 'pedidos'], undefined, s.env);
    const branch = 'spec/limite-novo';
    p.setManifest({ segredos_ignorar: ['exemplo-publico'] });
    const token = `ghp_${'a1B2'.repeat(9)}`;
    await s.digita(`exemplo-publico\nDB_PASSWORD=Xk29mmQ1z\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADAN\n-----END PRIVATE KEY-----\n${'texto '.repeat(110)} ${token}`);
    s.diz(modelo(`Troquei a chave porque ${CHAVE} estava vencida e falhava.`, branch), 'texto solto', { type: 'assistant' }, { type: 'user', message: null });
    fs.appendFileSync(s.file, '{"type":"assistant","message":{"content":[{"type":"text","text":"Escolhi cortar no meio porque');
    assert.equal((await p.sdd(['contrato', '-'], NOVA, s.env)).code, 0);
    has(journal(p), '<oculto: chave da AWS> estava vencida');
    has(journal(p), 'DB_PASSWORD=<oculto: senha>');
    lacks(journal(p), CHAVE, 'cortar no meio', 'Xk29', 'MIIEvQ', 'ghp_a1');
    fs.appendFileSync(s.file, ` a linha ainda estava sendo escrita."}]},"timestamp":"${at()}","gitBranch":"${branch}"}\n`);
    await p.sdd(['anotar', 'nota: segue o trabalho'], undefined, s.env);
    has(journal(p), 'a linha ainda estava sendo escrita');
    fs.rmSync(s.file);
    assert.equal((await p.sdd(['anotar', 'nota: a transcrição sumiu'], undefined, s.env)).code, 0);
  });

  caso('aviso automático não vira pedido nem citação do usuário', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'quero mínimo de um item' }));
    await p.sdd(['ouvir'], JSON.stringify({ prompt: '<task-notification>\n<result>pode seguir com esse contrato, aprovado</result>\n</task-notification>' }));
    const { out } = await p.sdd(['abrir', 'Mínimo', '--porte', 'P', '--areas', 'pedidos']);
    has(out, 'pedido, pela última mensagem do usuário: "quero mínimo de um item"');
    await p.sdd(['contrato', '-'], NOVA);
    has((await p.sdd(['contrato', '--aprovado', 'pode seguir com esse contrato'])).out, /não (?:encontrei|achei)/);
  });

  it('do texto do modelo fica o que explica; andamento, código e tabela saem', () => {
    const text = '## Resultado\n\nRodei os testes agora.\n\n- **Causa:** o total ignorava o desconto quando a lista vinha vazia.\n\n```js\nconst erro = "falhou porque sim, mas é código";\n```\n\n| a falha | o motivo |\n';
    assert.equal(telling(text), 'Causa: o total ignorava o desconto quando a lista vinha vazia.');
    assert.equal(telling('Tudo certo. Sigo para o próximo passo do plano.'), '');
    assert.ok(telling('Escolhi este caminho porque o outro falhou em produção. '.repeat(50)).length <= 710);
  });

  it('lê também a transcrição do Codex', () => {
    const lines = [
      { timestamp: '2026-12-26T10:00:00Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Mantive o arredondamento antigo porque a nota fiscal depende dele.' }] } },
      { timestamp: '2026-12-26T10:00:01Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'escolhi isto porque sim, mas quem ouve o usuário é o hook' }] } },
      { timestamp: '2026-12-26T10:00:02Z', type: 'response_item', payload: { type: 'agent_message', author: '/root/revisor', content: [{ type: 'input_text', text: 'O teste de borda falha quando o peso é zero.' }] } },
    ].map((line) => JSON.stringify(line));
    assert.deepEqual(spokenIn(lines).map(({ quem, texto }) => [quem, texto]), [
      ['modelo', 'Mantive o arredondamento antigo porque a nota fiscal depende dele.'],
      ['subagente /root/revisor', 'O teste de borda falha quando o peso é zero.'],
    ]);
  });
});

describe('links seguem a SPEC', { concurrency: 3 }, () => {
  caso('demanda que virou SPEC, e SPEC que fechou: quem apontava para elas continua certo', async (p) => {
    p.write('docs/future/limite-novo.md', '# Limite novo\n\nNo máximo cinco itens\n');
    p.write('docs/ROTEIRO.md', 'Primeiro [o limite](future/limite-novo.md), depois [fora](https://exemplo.com/a.md) e [nada](future/nao-existe.md).\n');
    p.write('README.md', 'Ver [o limite](docs/future/limite-novo.md#pedido).\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'demanda');
    const id = await p.spec(['limite-novo', '--porte', 'P', '--areas', 'pedidos'], NOVA);
    has(p.read('docs/ROTEIRO.md'), '[o limite](future/limite-novo.md)');
    assert.doesNotMatch(await p.git('status', '--short'), /ROTEIRO|README/, 'abrir não mexe: duas SPECs em paralelo conflitariam no roteiro');
    lacks((await p.sdd(['lint', '--corrigir'])).out, 'mudou de pasta');
    has(p.read('docs/ROTEIRO.md'), '[o limite](future/limite-novo.md)');
    p.prove('pedidos/minimo-um-item');
    const closed = await p.sdd(['fechar']);
    assert.equal(closed.code, 0, closed.out);
    has(p.read('docs/ROTEIRO.md'), `[o limite](archive/${id}/main.md)`, 'https://exemplo.com/a.md', 'future/nao-existe.md');
    has(p.read('README.md'), `(docs/archive/${id}/main.md#pedido)`);
    assert.equal(await p.git('status', '--short'), '');
    assert.equal((await p.sdd(['lint', '--ci'])).code, 0);
  });

  caso('trocar o link não estraga o arquivo, não leva rascunho e não erra de SPEC', async (p) => {
    p.write('docs/archive/SPEC-20250101-1000-limite/main.md', '# SPEC-20250101-1000-limite: Limite antigo\n');
    p.write('docs/future/limite-novo.md', '# Limite novo\n\nCinco itens\n');
    const link = '[a](future/limite-novo.md)';
    fs.writeFileSync(path.join(p.root, 'docs/LATIN.md'), Buffer.from(`\r\na\u00e7\u00e3o ${link}\nfim\r\n`, 'latin1'));
    p.write('docs/FORMAS.md', `\ufeff[b](<future/limite-novo.md>) [c](/docs/future/limite-novo.md:12) \`[d](future/limite-novo.md)\` [e](future/limite.md)\n\n[ref]: future/limite-novo.md\n\n\`\`\`\n${link}\n\`\`\`\n`);
    p.write('docs/RASCUNHO.md', `${link}\n`);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'demanda');
    p.write('docs/RASCUNHO.md', `${link}\n\nainda estou escrevendo\n`);
    p.write('docs/TRANCADO.md', `${link}\n`);
    await p.git('add', 'docs/TRANCADO.md');
    await p.git('commit', '-qm', 'trancado', '--', 'docs/TRANCADO.md');
    fs.chmodSync(path.join(p.root, 'docs/TRANCADO.md'), 0o444);
    const id = await p.spec(['limite-novo', '--porte', 'P', '--areas', 'pedidos'], NOVA);
    p.prove('pedidos/minimo-um-item');
    const { code, out } = await p.sdd(['fechar']);
    assert.equal(code, 0, out);
    has(out, 'ficou como estava', 'docs/RASCUNHO.md', 'docs/TRANCADO.md');
    const home = `archive/${id}/main.md`;
    assert.equal(fs.readFileSync(path.join(p.root, 'docs/LATIN.md'), 'latin1'), `\r\na\u00e7\u00e3o [a](${home})\nfim\r\n`);
    assert.equal(p.read('docs/FORMAS.md'), `\ufeff[b](<${home}>) [c](/docs/${home}:12) \`[d](future/limite-novo.md)\` [e](archive/SPEC-20250101-1000-limite/main.md)\n\n[ref]: ${home}\n\n\`\`\`\n${link}\n\`\`\`\n`);
    has(p.read('docs/RASCUNHO.md'), link);
    assert.match(await p.git('status', '--short'), /^M docs\/RASCUNHO\.md$/);
    fs.chmodSync(path.join(p.root, 'docs/TRANCADO.md'), 0o644);
  });

  caso('nome repetido, área nova e README mudado pela SPEC: o link vai para a SPEC que fechou', async (p) => {
    p.write('docs/archive/SPEC-20250101-1000-limite-novo/main.md', '# SPEC-20250101-1000-limite-novo: Limite antigo\n');
    p.write('docs/future/limite-novo.md', '# Limite novo\n\nCinco itens\n');
    p.write('docs/ROTEIRO.md', '[a](future/limite-novo.md)\n');
    p.write('README.md', '[a](docs/future/limite-novo.md)\n');
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'demanda');
    const id = await p.spec(['limite-novo', '--porte', 'P', '--areas', 'pedidos,+estoque'], NOVA);
    assert.doesNotMatch(p.read(`docs/active/${id}/.estado/abertura.json`), /\d{13}/, 'parece número de cartão');
    lacks((await p.sdd(['lint', '--ci'])).out, 'mudou de pasta');
    await p.sdd(['lint', '--corrigir']);
    has(p.read('docs/ROTEIRO.md'), '(future/limite-novo.md)');
    p.write('README.md', '[a](docs/future/limite-novo.md)\n\nAgora com limite.\n');
    p.prove('pedidos/minimo-um-item');
    const closed = await p.sdd(['fechar', '-'], `- estoque resumo: Saldo por item\n- estoque decisão sem-banco: Fica em memória, como diz [a SPEC](../active/${id}/main.md)\n`);
    assert.equal(closed.code, 0, closed.out);
    lacks(closed.out, 'ficou como estava');
    has(p.read('docs/ROTEIRO.md'), `(archive/${id}/main.md)`);
    has(p.read('README.md'), `(docs/archive/${id}/main.md)`, 'Agora com limite.');
    has(p.read('docs/features/estoque.md'), `(../archive/${id}/main.md)`);
    assert.equal(await p.git('status', '--short'), '');
    const { code, out } = await p.sdd(['lint', '--ci']);
    assert.equal(code, 0, out);
  });

  caso('exemplo em código fica como está, e o link depois dele é acertado', async (p) => {
    const link = '[a](future/limite-novo.md)';
    const fence = '`'.repeat(3);
    const kept = ['\r', `\`\`${link} \` ainda código\`\``, `\`${fence}md\r`, `${fence}\r`, link, `${fence}\r`, link, `\`${fence}\r`, '~~~', fence, link, '~~~', `- ${fence}`, `  ${link}`, `  ${fence}`, '', '# Fora da lista', '', `    ${link}`, '', `\t${link}`, `${fence}md`, '- item', `    ${fence}js`, '    x', `    ${fence}`, fence];
    p.write('docs/future/limite-novo.md', '# Limite novo\n\nCinco itens\n');
    const text = (to) => [...kept, `solta \` e ${to}`, '', '- item', '', `    continua ${to}`, ''].join('\n');
    p.write('docs/EXEMPLOS.md', text(link));
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'demanda');
    const id = await p.spec(['limite-novo', '--porte', 'P', '--areas', 'pedidos'], NOVA);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    assert.equal(p.read('docs/EXEMPLOS.md'), text(`[a](archive/${id}/main.md)`));
  });

  caso('SPEC fechada sem o specctl: links leva só os dela, e a origem vem da abertura', async (p) => {
    const id = 'SPEC-20250101-1000-soma';
    const other = 'SPEC-20260601-1000-soma';
    const velha = 'SPEC-20240101-1000-velha';
    const nova = 'SPEC-20260101-1000-velha';
    for (const [phase, name] of [['archive', id], ['archive', other], ['archive', velha], ['discard', nova]]) p.write(`docs/${phase}/${name}/main.md`, `# ${name}: X\n`);
    p.write(`docs/active/${id}/.estado/abertura.json`, '{"guardada": "calculo"}');
    p.write('docs/A.md', `[a](future/calculo.md) [b](future/soma.md) [c](active/${id}/preço.md) [d](future/velha.md)\n`);
    assert.notEqual((await p.sdd(['links', 'SPEC-20200101-1000-nada'])).code, 0);
    has((await p.sdd(['links', id])).out, 'em 1 documento');
    assert.equal(p.read('docs/A.md'), `[a](archive/${id}/main.md) [b](archive/${id}/main.md) [c](archive/${id}/preço.md) [d](future/velha.md)\n`);
    // Depois, o lint leva para a mais nova, esteja ela no arquivo ou no descarte, e acha anexo com acento ou espaço no nome.
    fs.rmSync(path.join(p.root, 'docs/active'), { recursive: true });
    p.write(`docs/archive/${id}/preço.md`, 'x\n');
    p.write(`docs/archive/${id}/do mercado.md`, 'x\n');
    p.write('docs/A.md', `[a](active/${id}/preço.md) [b](active/${id}/do%20mercado.md) [c](future/velha.md)\n`);
    lacks((await p.sdd(['lint', '--ci', '--sem-links'])).out, 'mudou de pasta');
    await p.sdd(['lint', '--corrigir']);
    assert.equal(p.read('docs/A.md'), `[a](archive/${id}/preço.md) [b](archive/${id}/do%20mercado.md) [c](discard/${nova}/main.md)\n`);
  });

  caso('link para a pasta ou para um anexo da SPEC também vai junto, no fechar e no lint', async (p) => {
    const id = await p.spec(undefined, NOVA);
    const fence = '`'.repeat(3);
    const names = ['tela.png', 'análise à mão.md', 'ata(v2).md', 'à-parte.md'];
    names.forEach((name) => p.write(`docs/active/${id}/evidence/${name}`, 'x\n'));
    const text = (home) => [
      `> ${fence}`, '> x', '', `[pasta](${home}/) [sem barra](${home}) [raiz](/docs/${home}/evidence/)`,
      `![tela](${home}/evidence/tela.png "a tela") [ata](<${home}/evidence/análise à mão.md>) [b](${home}/evidence/à-parte.md)`,
      `<a href="${home}/main.md?plain=1">c</a> <img src="${home}/evidence/tela.png">`,
      `[d]: <${home}/evidence/análise à mão.md>`, `[outra](${home}-2/) [site](https://x.com/${home}/) ${home}/`, '',
    ].join('\n');
    p.write('docs/ANEXOS.md', text(`active/${id}`));
    p.write('docs/PASTA.md', `[a](active/${id})\n`);
    await p.git('add', 'docs/ANEXOS.md', 'docs/PASTA.md');
    await p.git('commit', '-qm', 'anexos', '--', 'docs/ANEXOS.md', 'docs/PASTA.md');
    p.prove('pedidos/minimo-um-item');
    const closed = await p.sdd(['fechar']);
    assert.equal(closed.code, 0, closed.out);
    const still = (value) => value.replaceAll(`archive/${id}-2/`, `active/${id}-2/`).replaceAll(`x.com/archive/${id}/`, `x.com/active/${id}/`).replace(new RegExp(` archive/${id}/$`, 'm'), ` active/${id}/`);
    const moved = still(text(`archive/${id}`));
    assert.equal(p.read('docs/ANEXOS.md'), moved);
    assert.equal(p.read('docs/PASTA.md'), `[a](archive/${id})\n`);
    p.write('docs/ANEXOS.md', text(`active/${id}`));
    has((await p.sdd(['lint', '--ci'])).out, 'docs/ANEXOS.md: tem link para uma SPEC que mudou de pasta');
    await p.sdd(['lint', '--corrigir']);
    assert.equal(p.read('docs/ANEXOS.md'), moved);
  });

  caso('link que ficou para trás: o lint acusa e conserta', async (p) => {
    const id = await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    p.write('docs/ROTEIRO.md', `Ver [o limite](active/${id}/main.md).\n`);
    const { out } = await p.sdd(['lint', '--ci']);
    has(out, 'docs/ROTEIRO.md: tem link para uma SPEC que mudou de pasta');
    await p.sdd(['lint', '--corrigir']);
    has(p.read('docs/ROTEIRO.md'), `archive/${id}/main.md`);
    lacks((await p.sdd(['lint', '--ci'])).out, 'mudou de pasta');
  });
});
