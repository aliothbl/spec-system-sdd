import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { NOVA, caso, has, lacks } from './apoio.mjs';

describe('abertura', { concurrency: 5 }, () => {
  caso('cria branch e SPEC, e mostra as regras da área', async (p) => {
    const { code, out } = await p.sdd(['open', 'Mínimo de itens', '--size', 'P', '--areas', 'pedidos']);
    assert.equal(code, 0, out);
    has(out, 'branch spec/minimo-itens', 'pedidos/limite-itens: Um pedido tem no máximo 3 itens.', 'sem-banco', 'src/pedidos.js (3)');
    lacks(out, 'pesado-custa-mais');
    assert.equal(await p.git('branch', '--show-current'), 'spec/minimo-itens');
    has(p.read(`docs/active/${p.list('docs/active')[0]}/main.md`), ': Mínimo de itens', '**Porte:** P | **Áreas:** pedidos');
  });

  caso('o pedido entra com as palavras que o usuário digitou', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: '/spec quero "mínimo" de $1 item\n## com título dentro' }));
    const id = await p.spec();
    has(p.read(`docs/active/${id}/main.md`), '> quero "mínimo" de $1 item\n> ## com título dentro');
    has((await p.sdd(['status'])).out, 'quero "mínimo" de $1 item');
  });

  caso('pedido pode vir de arquivo ou da entrada', async (p) => {
    p.write('pedido.md', '# Título\n\ntexto longo\n');
    await p.sdd(['open', 'um', '--areas', 'pedidos', '--request', 'pedido.md']);
    has(p.read(`docs/active/${p.list('docs/active')[0]}/main.md`), '> # Título\n>\n> texto longo');
  });

  caso('abre com a entrada em /dev/null, como no shell de um agente', async (p) => {
    const { code, out } = await p.sdd(['open', 'Mínimo de itens', '--size', 'P', '--areas', 'pedidos'], null);
    assert.equal(code, 0, out);
    has(out, 'aberta: SPEC-');
  });

  caso('o contrato pode ir junto na abertura, e já sai lacrado', async (p) => {
    const { code, out } = await p.sdd(['open', 'Mínimo de itens', '--size', 'P', '--areas', 'pedidos', '-'], `Pedido vazio não pode passar.\n\n${NOVA}## Fora\n- pedido negativo\n`);
    assert.equal(code, 0, out);
    has(out, 'aberta: SPEC-', 'contrato lacrado: 1 nova', 'cita a chave da regra', 'close --message', '- area decisão nome-curto:');
    lacks(out, 'uma linha por regra que nasce, muda ou morre');
    const main = p.read(`docs/active/${p.list('docs/active')[0]}/main.md`);
    has(main, '> Pedido vazio não pode passar.\n\n## Contrato\n\n- [ ] nova pedidos/minimo-um-item: pedido vazio é recusado', '## Fora\n\n- pedido negativo');
    lacks(main, '> nova');
  });

  caso('só com o contrato na entrada, o pedido vem do que o usuário digitou', async (p) => {
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'pedido vazio tem que ser recusado' }));
    await p.sdd(['open', 'Mínimo', '--size', 'P', '--areas', 'pedidos', '-'], NOVA);
    has(p.read(`docs/active/${p.list('docs/active')[0]}/main.md`), '> pedido vazio tem que ser recusado', '- [ ] nova pedidos/minimo-um-item');
  });

  caso('linha de contrato torta na abertura vira erro, não some no pedido', async (p) => {
    const { code, out } = await p.sdd(['open', 'Preço mínimo', '--size', 'P', '--areas', 'pedidos', '-'], 'Preço nunca é negativo.\n\nnova pedidos/preço-mínimo: com acento na chave\nnova pedidos/desconto-maximo: até 100%\ncontinuação solta\n');
    assert.equal(code, 1, out);
    has(out, 'preço-mínimo', 'continuação solta');
    const main = p.read(`docs/active/${p.list('docs/active')[0]}/main.md`);
    has(main, '> Preço nunca é negativo.');
    lacks(main.split('## Contrato')[0], 'preço-mínimo', 'continuação');
  });

  caso('contrato com erro na abertura: a SPEC fica aberta e só a linha errada volta', async (p) => {
    const { code, out } = await p.sdd(['open', 'Limite', '--size', 'P', '--areas', 'pedidos', '-'], `${NOVA}muda pedidos/limite-item: até 5 itens\n`);
    assert.equal(code, 1);
    has(out, 'aberta: SPEC-', 'o contrato ainda não fecha', 'Parecidas: pedidos/limite-itens', 'Mande só as linhas corrigidas');
  });

  caso('regra de área que ninguém abriu aparece quando fala do mesmo assunto, na abertura e no contrato', async (p) => {
    p.write(
      'docs/features/catalogo.md',
      '# Feature: catalogo\n\n**Keywords:** produto, sku\n**Resumo:** Produtos.\n\n## Regras vigentes\n\n- **higiene-nao-volta** — Categorias higiene e personalizado não aceitam devolução por arrependimento. Com defeito, aceitam.\n- **busca-sem-acento** — A busca ignora acento e caixa.\n',
    );
    const request = 'Quero devolução parcial de pedidos, por arrependimento ou defeito. As devoluções aceitas entram no relatório.\n';
    const opened = await p.sdd(['open', 'Devolução parcial', '--size', 'M', '--areas', 'pedidos', '-'], request);
    has(opened.out, 'regras de outras áreas sobre o mesmo assunto', '- catalogo/higiene-nao-volta: Categorias higiene');
    lacks(opened.out, 'busca-sem-acento', 'pesado-custa-mais');
    const sealed = await p.sdd(['contract', '-'], 'nova pedidos/motivos: a devolução aceita arrependimento e defeito\n');
    has(sealed.out, 'contrato lacrado', 'cumpra e cite a chave no teste', '- catalogo/higiene-nao-volta');
    const wider = await p.sdd(['contract', '-'], 'nova pedidos/relatorio: as devoluções aceitas entram no relatório\n');
    has(wider.out, 'contrato ampliado');
    lacks(wider.out, 'catalogo/higiene-nao-volta');
    has((await p.sdd(['context', 'devolução'])).out, 'catalogo/higiene-nao-volta');
  });

  caso('pedido que não tem a ver com outras áreas não traz regra delas', async (p) => {
    const { out } = await p.sdd(['open', 'Mínimo de itens', '--size', 'P', '--areas', 'pedidos', '-'], 'pedido vazio tem que ser recusado\n');
    lacks(out, 'regras de outras áreas');
  });

  caso('sem --areas, escolhe pelas palavras do pedido', async (p) => {
    const { out } = await p.sdd(['open', 'Entrega grátis para peso baixo', '--size', 'P']);
    has(out, 'áreas escolhidas pelas palavras do pedido: frete');
  });

  caso('área com nome errado é recusada com sugestão, e +nome cria', async (p) => {
    const wrong = await p.sdd(['open', 'x y', '--areas', 'pedido']);
    assert.equal(wrong.code, 1);
    has(wrong.out, 'área desconhecida: pedido', 'pedidos', '+pedido');
    assert.equal(p.list('docs/active').length, 0);
    assert.equal(await p.git('branch', '--show-current'), 'main');
    assert.equal((await p.sdd(['open', 'x y', '--areas', '+cupons,pedidos'])).code, 0);
  });

  caso('duas SPECs ativas na mesma branch não acontecem', async (p) => {
    await p.spec();
    const again = await p.sdd(['open', 'outra', '--areas', 'frete']);
    assert.equal(again.code, 1);
    has(again.out, 'já existe SPEC ativa');
  });

  caso('o que já estava alterado fica de fora, até mudar de novo', async (p) => {
    p.write('src/frete.js', 'export const frete = () => 1;\n');
    has((await p.sdd(['open', 'um', '--size', 'P', '--areas', 'pedidos'])).out, 'já estavam alterados e ficam fora desta SPEC: src/frete.js');
    lacks((await p.sdd(['status'])).out, 'src/frete.js');
    p.write('src/frete.js', 'export const frete = () => 2;\n');
    has((await p.sdd(['status'])).out, 'código alterado: src/frete.js');
  });

  caso('avisa sobre trabalho em voo em outra branch na mesma área', async (p) => {
    await p.spec(['Primeira', '--size', 'P', '--areas', 'pedidos'], NOVA);
    await p.git('add', '-A');
    await p.git('commit', '-qm', 'wip');
    await p.git('switch', '-q', 'main');
    has((await p.sdd(['open', 'Segunda', '--areas', 'pedidos'])).out, 'em voo na branch spec/primeira', 'nova pedidos/minimo-um-item');
    has((await p.sdd(['contract', '-'], NOVA)).out, 'pedidos/minimo-um-item também está em');
  });

  const old = (p, slug) => p.write(`docs/future/${slug}.md`, `**Ordem:** 2\n**Depende de:** base\n\n# Frete\n\nFrete por região\n\nId na versão antiga: SPEC-20261115-1952-${slug}\n`);
  const main = (p, { out }) => p.read(/arquivo: (\S+)/.exec(out)[1]);

  caso('demanda da versão antiga volta com o id que tinha; se ele já está em uso, ganha outro e o antigo fica no cabeçalho', async (p) => {
    for (const slug of ['frete-regiao', 'frete-expresso', 'frete-noturno']) old(p, slug);
    const first = await p.sdd(['open', 'frete-regiao', '--size', 'M', '--areas', 'pedidos']);
    has(first.out, 'aberta: SPEC-20261115-1952-frete-regiao ·');
    lacks(p.read('docs/active/SPEC-20261115-1952-frete-regiao/main.md'), 'Id na versão antiga');
    for (const [slug, input] of [['frete-expresso', undefined], ['frete-noturno', 'Só depois das 22h']]) {
      assert.equal((await p.sdd(['discard', '--reason', 'mudou o plano'])).code, 0);
      const opened = await p.sdd(['open', slug, '--size', 'M', '--areas', 'pedidos', ...(input ? ['-'] : [])], input);
      lacks(opened.out, 'aberta: SPEC-20261115-1952');
      const [header, body] = main(p, opened).split('## Pedido');
      has(header, `\n**Ordem:** 2\n**Depende de:** base\nId na versão antiga: SPEC-20261115-1952-${slug}\n`);
      lacks(body, 'Id na versão antiga');
      has(body, `> ${input ?? 'Frete por região'}\n`);
      assert.equal(p.has(`docs/future/${slug}.md`), false);
    }
  });

  caso('o id antigo não se perde quando a SPEC volta para docs/future, é descartada ou a demanda é guardada de novo', async (p) => {
    const line = (slug) => `\nId na versão antiga: SPEC-20261115-1952-${slug}\n`;
    const store = async (slug, text = 'Texto novo') => {
      assert.equal((await p.sdd(['save', slug, '-'], text)).code, 0);
      return p.read(`docs/future/${slug}.md`);
    };
    for (const slug of ['frete-regiao', 'frete-expresso']) old(p, slug);
    assert.equal(await store('frete-regiao'), `Texto novo\n${line('frete-regiao')}`);
    assert.equal(await store('frete-regiao', `Outro\n${line('frete-regiao')}`), `Outro\n${line('frete-regiao')}`, 'não repete');
    // Pedido de uma SPEC que o kit anterior abriu: lá a linha ficava citada.
    has(await store('frete-citado', '> Texto\n> Id na versão antiga: SPEC-20261115-1952-frete-citado'), line('frete-citado'));

    // Aberta com o próprio id antigo, a SPEC não repete a linha; de volta em docs/future, a demanda precisa dela.
    await p.sdd(['open', 'frete-regiao', '--size', 'M', '--areas', 'pedidos']);
    has(await store('frete-regiao'), line('frete-regiao'));
    lacks(await store('outra-demanda'), 'Id na versão antiga');
    await p.sdd(['discard', '--reason', 'fica para depois']);

    // Aberta com outro id, a linha vem do cabeçalho.
    const opened = await p.sdd(['open', 'frete-expresso', '--size', 'M', '--areas', 'pedidos']);
    has(await store('frete-expresso'), line('frete-expresso'));
    const id = /aberta: (\S+)/.exec(opened.out)[1];
    await p.sdd(['discard', '--reason', 'fica para depois']);
    has(p.read(`docs/discard/${id}/main.md`).split('## Pedido')[0], line('frete-expresso'));
    has(main(p, await p.sdd(['open', 'frete-expresso', '--size', 'M', '--areas', 'pedidos'])).split('## Pedido')[0], line('frete-expresso'));
  });

  caso('demanda guardada vira pedido ao abrir', async (p) => {
    assert.equal((await p.sdd(['save', 'cupom novo', '-'], 'Cupom de 10%')).code, 0);
    has((await p.sdd(['status'])).out, 'cupom-novo: Cupom de 10%');
    await p.sdd(['open', 'cupom-novo', '--areas', 'pedidos']);
    has(p.read(`docs/active/${p.list('docs/active')[0]}/main.md`), '> Cupom de 10%');
    assert.equal(p.has('docs/future/cupom-novo.md'), false);
  });

  caso('ordem e dependência da demanda guardada vão para o cabeçalho da SPEC, venha o pedido de onde vier', async (p) => {
    for (const [name, input] of [['cupom-novo', undefined], ['cupom-extra', 'Cupom de 15%, só no app']]) {
      assert.equal((await p.sdd(['save', name, '--order', '2', '--depends', 'base-cupom,tela-cupom', '-'], 'Cupom de 10%')).code, 0);
      const opened = await p.sdd(['open', name, '--areas', 'pedidos', ...(input ? ['-'] : [])], input);
      assert.equal(opened.code, 0, opened.out);
      assert.equal((await p.sdd(['contract', '-'], NOVA)).code, 0);
      const [header, body] = p.read(/arquivo: (\S+)/.exec(opened.out)[1]).split('## Pedido');
      has(header, /\*\*Base:\*\* .+\n\*\*Ordem:\*\* 2\n\*\*Depende de:\*\* base-cupom, tela-cupom\n/);
      has(body, `> ${input ?? 'Cupom de 10%'}\n`);
      lacks(body, 'Ordem:', 'Depende de:');
      assert.equal((await p.sdd(['discard', '--reason', 'mudou o plano'])).code, 0);
    }
  });
});
