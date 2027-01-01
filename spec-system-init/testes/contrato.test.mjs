import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { NOVA, caso, has } from './apoio.mjs';

describe('contrato', { concurrency: 5 }, () => {
  caso('aponta de uma vez tudo o que está errado', async (p) => {
    await p.spec();
    const { code, out } = await p.sdd(['contract', '-'], ['nova pedidos/limite-itens: já existe', 'muda pedidos/limite-item: texto', 'vale fretes/x: não existe', 'entrega tela: sem prova', 'texto solto'].join('\n'));
    assert.equal(code, 1);
    has(out, 'nova pedidos/limite-itens: essa regra já existe', 'Parecidas: pedidos/limite-itens', 'entrega tela: diga como conferir', 'fora do formato: "texto solto"');
  });

  caso('D12: linha apagada depois do lacre não fecha, nem passa no testar', async (p) => {
    const id = await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: no máximo 10\n`);
    p.prove('pedidos/minimo-um-item');
    const file = `docs/active/${id}/main.md`;
    p.write(file, p.read(file).replace(/- \[ \] nova pedidos\/maximo-dez.*\n/, ''));
    for (const command of [['contract'], ['test'], ['close']]) {
      const { code, out } = await p.sdd(command);
      assert.equal(code, 1, out);
      has(out, 'o contrato encolheu', 'nova pedidos/maximo-dez: no máximo 10', 'Só o usuário reduz');
    }
    assert.equal(p.list('docs/archive').length, 0);
  });

  caso('texto afrouxado exige motivo, e o motivo aparece no arquivo', async (p) => {
    const id = await p.spec(undefined, NOVA);
    p.patch(`docs/active/${id}/main.md`, 'pedido vazio é recusado', 'pedido vazio quase sempre é recusado');
    p.prove('pedidos/minimo-um-item');
    const refused = await p.sdd(['close']);
    assert.equal(refused.code, 1);
    has(refused.out, 'mudou depois do lacre', 'antes:  nova pedidos/minimo-um-item: pedido vazio é recusado');
    assert.equal((await p.sdd(['contract', '--reason', 'caso do rascunho'])).code, 0);
    const closed = await p.sdd(['close']);
    assert.equal(closed.code, 0, closed.out);
    has(p.read(`docs/archive/${id}/main.md`), 'Contrato emendado, pedidos/minimo-um-item: caso do rascunho', 'pedido vazio é recusado');
  });

  caso('linha nova entra sem cerimônia', async (p) => {
    await p.spec(undefined, NOVA);
    const { code, out } = await p.sdd(['contract', '-'], 'vale pedidos/limite-itens: continua 3\n');
    assert.equal(code, 0, out);
    has(out, 'contrato ampliado', '1 nova, 1 vale');
  });

  caso('adiar só com o que o usuário escreveu', async (p) => {
    const id = await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: no máximo 10\n`);
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'O máximo de dez pode ficar pra depois, tá?' }));
    const invented = await p.sdd(['postpone', 'pedidos/maximo-dez', '--quote', 'pode pular essa parte']);
    assert.equal(invented.code, 1);
    has(invented.out, 'não achei essa frase');
    assert.equal((await p.sdd(['postpone', 'pedidos/maximo-dez', '--quote', 'maximo de dez pode ficar pra depois'])).code, 0);
    p.prove('pedidos/minimo-um-item');
    const { code, out } = await p.sdd(['close']);
    assert.equal(code, 0, out);
    has(out, 'ficou para depois, a pedido dele: pedidos/maximo-dez');
    has(p.read(`docs/archive/${id}/main.md`), 'Adiado pelo usuário, pedidos/maximo-dez: "maximo de dez pode ficar pra depois"');
    has(p.read('docs/future/pedidos-maximo-dez.md'), 'no máximo 10');
  });

  caso('sem o hook, a citação passa mas fica marcada como não conferida', async (p) => {
    const id = await p.spec(undefined, `${NOVA}nova pedidos/maximo-dez: no máximo 10\n`);
    has((await p.sdd(['postpone', 'pedidos/maximo-dez', '--quote', 'deixa pra depois'])).out, 'não pôde ser conferida');
    p.prove('pedidos/minimo-um-item');
    await p.sdd(['close']);
    has(p.read(`docs/archive/${id}/main.md`), '(citação não conferida)');
  });

  caso('aprovação do usuário, quando o projeto pede', async (p) => {
    p.setManifest({ aprovacao: 'usuario' });
    await p.sdd(['ouvir'], JSON.stringify({ prompt: 'pode seguir com esse contrato' }));
    await p.sdd(['open', 'um', '--size', 'M', '--areas', 'pedidos']);
    has((await p.sdd(['contract', '-'], NOVA)).out, 'mostre o contrato ao usuário e espere');
    has((await p.sdd(['contract', '--approved', 'pode seguir'])).out, 'próximo: escreva os testes', 'os dois lados de cada limite', 'toda recusa deixando tudo como estava');
  });
});
