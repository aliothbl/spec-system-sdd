import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitPassages } from '../templates/scripts/specctl.mjs';
import { NOVA, caso, has, lacks } from './apoio.mjs';

const ENCHIMENTO = Array.from({ length: 160 }, (_, number) => `O painel ${number} mostra cores, fontes e colunas para quem prefere a tela larga.`).join('\n\n');
/** Área como a dos projetos antigos: numa pasta, sem palavras-chave, toda em texto corrido. */
const ENTREGA = `# Feature: entrega

**Keywords:**
**Arquivos principais:** src/frete.js
**Resumo:** Como o pedido chega na casa do cliente.

## Situação

Em produção desde janeiro.

## Taxa por peso

Acima de 10 kg a transportadora cobra taxa fixa de 50 reais por volume, porque o caminhão pequeno não leva.

## Painel

${ENCHIMENTO}
`;
const ANTIGA = 'docs/archive/SPEC-20260101-1000-taxa-peso';
const PROJETO_ANTIGO = {
  files: {
    'docs/features/entrega/main.md': ENTREGA,
    [`${ANTIGA}/main.md`]: '# SPEC-20260101-1000-taxa-peso\n\n**Status**: done\n\n## Objetivo\n\nCobrar taxa da transportadora pelo peso do volume. Depois vem o resto.\n\n## Decisão\n\nTaxa fixa, e não por quilo: a transportadora cobra por volume.\n',
    [`${ANTIGA}/memory.md`]: '# Memory\n\n## Tentativas\n\nA função `calcularTaxaTransportadora` arredondava o peso do volume para baixo, e a taxa da transportadora saía errada.\n',
    'docs/archive/SPEC-20260102-1000-tema-escuro/main.md': '# SPEC-20260102-1000: Tema escuro\n\n## Pedido\n\n> Quero o painel com fundo preto à noite.\n',
    'docs/future/taxa-por-regiao.md': '# Taxa por região\n\nA transportadora vai cobrar taxa por região, além do peso do volume.\n',
    'docs/guias/transportadora.md': '# Guia\n\nO contrato com a transportadora vence em março.\n',
  },
};

describe('trechos de um MD', () => {
  const text = `# Título\n\nabre\n\n## Um ([S](x.md))\n\n\`\`\`\n# comentário de código\n\`\`\`\n\n## Vazia\n\n## Dois\n\n${Array.from({ length: 6 }, () => 'palavra '.repeat(60).trim()).join('\n\n')}\n`;
  const passages = splitPassages(text);
  it('todo título abre um trecho, com as linhas certas; bloco de código não confunde', () => {
    assert.deepEqual(passages.slice(0, 2).map(({ title, section, line, end }) => [title, section, line, end]), [['Título', null, 1, 3], ['Um S', 'Um ([S](x.md))', 5, 9]]);
    const lines = text.split('\n');
    for (const { text: own, line, end } of passages) assert.equal(lines.slice(line - 1, end).join('\n'), own);
  });
  it('seção sem texto não vira trecho; seção comprida se divide e guarda o título', () => {
    assert.ok(!passages.some(({ title }) => title === 'Vazia'));
    const two = passages.filter(({ title }) => title === 'Dois');
    assert.ok(two.length > 1 && two.every(({ text: own }) => own.length < 2600), `${two.length} trechos`);
  });
});

describe('leitura do que já foi escrito', { concurrency: 4 }, () => {
  caso('área em texto corrido mostra o trecho que fala do assunto, com as linhas, e só o nome do resto', async (p) => {
    const { code, out } = await p.sdd(['contexto', 'taxa', 'da', 'transportadora', 'por', 'peso']);
    assert.equal(code, 0, out);
    has(out, '## entrega: Como o pedido chega', '[Taxa por peso, linhas 11-13]', 'cobra taxa fixa de 50 reais por volume', '"Painel" (15-');
    lacks(out, 'fontes e colunas');
    assert.ok(out.length < 6000, `${out.length} caracteres`);
    // Pelo nome, sem assunto: o mapa das seções, para abrir só a que interessa.
    const map = (await p.sdd(['contexto', 'entrega'])).out;
    has(map, 'texto corrido, por linha em docs/features/entrega/main.md: "Situação" (7-9), "Taxa por peso" (11-13), "Painel" (15-');
    lacks(map, 'fontes e colunas', 'já escrito sobre isto');
  }, PROJETO_ANTIGO);

  caso('abrir aponta a SPEC encerrada e a demanda guardada do mesmo assunto, sem trazer o que não tem a ver', async (p) => {
    const { code, out } = await p.sdd(['abrir', 'Taxa da transportadora', '--porte', 'P', '--areas', 'entrega', '-'], 'a taxa da transportadora por peso do volume muda para 60 reais');
    assert.equal(code, 0, out);
    has(out, `- ${ANTIGA}: Cobrar taxa da transportadora pelo peso do volume. Depois vem o resto.`, /main\.md:\d+-\d+ "(?:Decisão|Objetivo)"/, 'memory.md:3-5 "Tentativas"', '- docs/future/taxa-por-regiao.md: Taxa por região', /trechos: linhas \d+-\d+ "Taxa por região"/);
    lacks(out, 'tema-escuro', 'fontes e colunas');
  }, PROJETO_ANTIGO);

  caso('buscar dá arquivo e linhas em qualquer canto de docs/, e nome de função ganha de palavra parecida', async (p) => {
    const first = async (...terms) => (await p.sdd(['buscar', ...terms])).out.split('\n')[0];
    has(await first('calcularTaxaTransportadora'), `- ${ANTIGA}/memory.md:3-5 "Tentativas": A função`);
    has(await first('contrato', 'vence'), '- docs/guias/transportadora.md:1-3 "Guia": O contrato com a transportadora vence em março.');
    has(await first('pesado', 'custa', 'mais'), 'regra frete/');
    has((await p.sdd(['buscar', 'zebra'])).out, 'nada encontrado');
  }, PROJETO_ANTIGO);

  caso('o fechamento grava na área onde ela está, e o índice aponta para lá', async (p) => {
    await p.spec(['Taxa nova', '--porte', 'P', '--areas', 'entrega'], 'nova entrega/taxa-60: acima de 10 kg a taxa é 60 reais por volume\n');
    p.write('src/taxa.js', 'export const TAXA = 60;\n');
    p.prove('entrega/taxa-60');
    const { code, out } = await p.sdd(['fechar']);
    assert.equal(code, 0, out);
    has(p.read('docs/features/entrega/main.md'), '- **taxa-60** — acima de 10 kg a taxa é 60 reais por volume', '## Taxa por peso', 'Em produção desde janeiro.');
    assert.equal(p.has('docs/features/entrega.md'), false);
    has(p.read('docs/INDEX.md'), '- [entrega](features/entrega/main.md): Como o pedido chega');
  }, PROJETO_ANTIGO);

  caso('projeto novo, com pouca coisa arquivada: SPEC de outro assunto não aparece', async (p) => {
    await p.spec(undefined, NOVA);
    p.prove('pedidos/minimo-um-item');
    assert.equal((await p.sdd(['fechar'])).code, 0);
    const { out } = await p.sdd(['contexto', 'transportadora', 'frete', 'expresso']);
    lacks(out, 'já escrito sobre isto');
  });
});

describe('mapa do código', { concurrency: 4 }, () => {
  const MAPA = '# Pedidos\n\n## Onde a mudança entra\n\n`src/pedidos.js:2`, em `total(itens)`: soma preço vezes quantidade.\n\n## Frete\n\n`src/frete.js:1` não é chamado daqui.\n';

  caso('o pedido do leitor traz a demanda e os arquivos com o tamanho; o mapa guardado aparece no status', async (p) => {
    await p.sdd(['abrir', 'Limite novo', '--porte', 'M', '--areas', 'pedidos', '-'], 'o pedido passa a ter no máximo 5 itens');
    const id = p.list('docs/active')[0];
    const ordered = await p.sdd(['mapa', 'pedidos', '--ler', 'src/pedidos.js,src']);
    assert.equal(ordered.code, 0, ordered.out);
    has(ordered.out, `# Mapa de pedidos, para ${id}: Limite novo`, 'o pedido passa a ter no máximo 5 itens', 'Leia: src/pedidos.js (3 linhas), src/.', "mapa pedidos - <<'FIM'", 'De arquivo fora da lista, diga com `grep` quem usa o quê e onde, sem abrir');
    has((await p.sdd(['mapa', 'pedidos', '--ler', 'src/nada.js'])).out, 'não existe: src/nada.js');
    has((await p.sdd(['mapa', 'pedidos'])).out, 'não há mapa "pedidos"');
    const saved = await p.sdd(['mapa', 'pedidos', '-'], MAPA);
    has(saved.out, `mapa guardado: docs/active/${id}/mapa-pedidos.md (9 linhas)`);
    lacks(saved.out, 'não existe no código');
    has((await p.sdd(['status'])).out, 'mapa do código: pedidos (10 linhas).');
    has((await p.sdd(['mapa'])).out, '# pedidos (docs/active/', 'soma preço vezes quantidade');
    assert.equal((await p.sdd(['mapa', 'pedidos'])).out.trim(), MAPA.trim());
  });

  caso('referência que o código desmente é apontada na hora de gravar', async (p) => {
    await p.spec();
    const { code, out } = await p.sdd(['mapa', 'pedidos', '-'], 'Entra em `src/pedidos.js:2` e em src/pedidos.js:900, e src/total.js:4 ajuda.\n');
    assert.equal(code, 0);
    has(out, 'confira e grave de novo: src/pedidos.js:900, src/total.js:4\n');
  });

  caso('vários leitores gravam ao mesmo tempo sem se atropelar', async (p) => {
    await p.spec();
    const names = ['um', 'dois', 'tres', 'quatro'];
    const results = await Promise.all(names.map((name) => p.sdd(['mapa', name, '-'], `# ${name}\n\nconteúdo do ${name}\n`)));
    assert.ok(results.every(({ code }) => code === 0));
    const { out } = await p.sdd(['mapa']);
    has(out, ...names.map((name) => `conteúdo do ${name}`));
  });

  caso('quem recebe uma tarefa recebe o que o mapa diz dos arquivos dela, e só isso', async (p) => {
    await p.sdd(['abrir', 'Limite novo', '--porte', 'M', '--areas', 'pedidos']);
    await p.sdd(['mapa', 'pedidos', '-'], MAPA);
    const sealed = await p.sdd(['contrato', '-'], `${NOVA}\n## Tarefas\n- T1 limite | arquivos: src/pedidos.js, test/limite.test.js | regras: pedidos/minimo-um-item\n`);
    assert.equal(sealed.code, 0, sealed.out);
    const { out } = await p.sdd(['tarefa', '1']);
    has(out, 'Mapa do código, de quem já o leu para esta SPEC', '`src/pedidos.js:2`, em `total(itens)`');
    lacks(out, 'não é chamado daqui');
  });

  caso('o mapa vai para o arquivo com a SPEC, e a próxima demanda o encontra', async (p) => {
    const id = await p.spec(undefined, NOVA);
    await p.sdd(['mapa', 'pedidos', '-'], MAPA);
    p.prove('pedidos/minimo-um-item');
    const closed = await p.sdd(['fechar']);
    assert.equal(closed.code, 0, closed.out);
    assert.equal(p.read(`docs/archive/${id}/mapa-pedidos.md`), MAPA);
    assert.equal((await p.git('status', '--porcelain')), '');
    const { out } = await p.sdd(['abrir', 'Total com desconto', '--porte', 'P', '--areas', 'pedidos', '-'], 'o total soma preço vezes quantidade e tira o desconto');
    has(out, `docs/archive/${id}`, 'mapa-pedidos.md:3-5 "Onde a mudança entra"');
  });

  caso('descartar guarda o mapa junto', async (p) => {
    const id = await p.spec();
    await p.sdd(['mapa', 'pedidos', '-'], MAPA);
    assert.equal((await p.sdd(['descartar', '--motivo', 'o cliente desistiu do limite'])).code, 0);
    assert.equal(p.read(`docs/discard/${id}/mapa-pedidos.md`), MAPA);
  });

  const LONGO = `export const linhas = [\n${Array.from({ length: 9_000 }, (_, number) => `  'linha comprida de número ${number} para encher',`).join('\n')}\n];\n`;
  caso('código que não cabe no contexto: a abertura avisa antes da leitura, com o tamanho', async (p) => {
    const { out } = await p.sdd(['abrir', 'Tabela nova', '--porte', 'M', '--areas', 'tabela', '-'], 'a tabela ganha uma coluna');
    has(out, /código citado acima: 1 arquivo, 900\d linhas, uns \d+ mil tokens\. Não cabe/, 'mapa <módulo> --ler <arquivos>', 'próximo: com o mapa na mão, escreva o contrato');
    lacks((await p.sdd(['contexto', 'pedidos'])).out, 'Não cabe no seu contexto');
  }, { files: { 'src/tabela.js': LONGO, 'docs/features/tabela.md': '# Feature: tabela\n\n**Keywords:** tabela\n**Arquivos principais:** src/tabela.js\n**Resumo:** A tabela.\n\n## Regras vigentes\n\n- **tem-linhas** — A tabela tem linhas.\n' } });
});
