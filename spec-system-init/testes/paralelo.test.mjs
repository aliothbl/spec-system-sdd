import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { NOVA, caso, has, lacks } from './apoio.mjs';

const GRANDE = `${NOVA}nova pedidos/maximo-dez: no máximo 10
nova frete/gratis: de graça acima de 100
## Desenho
validar(itens) devolve o erro ou null
## Tarefas
- T1 tipos | arquivos: src/tipos.js
- T2 mínimo e máximo | arquivos: src/minimo.js, test/minimo.test.js | regras: pedidos/minimo-um-item, pedidos/maximo-dez | depende: T1
- T3 frete grátis | arquivos: src/gratis.js, test/gratis.test.js | regras: frete/gratis | depende: T1
- T4 costura | arquivos: src/minimo.js | depende: T1
`;
const grande = ['Grande', '--porte', 'G', '--areas', 'pedidos,frete'];

describe('ondas e subagentes', { concurrency: 5 }, () => {
  caso('separa em ondas e nunca põe dois donos no mesmo arquivo', async (p) => {
    await p.spec(grande);
    const { code, out } = await p.sdd(['contrato', '-'], GRANDE);
    assert.equal(code, 0, out);
    has(out, 'onda 1 (agora): T1 tipos', 'onda 2 (depois): T2 mínimo e máximo | T3 frete grátis', 'onda 3 (depois): T4 costura', 'T4 foi para depois de T2: as duas mexem em src/minimo.js', 'faça a T1 aqui mesmo');
    p.write('src/tipos.js', 'export const tipos = 1;\n');
    has((await p.sdd(['status'])).out, 'onda 1 (feita)', 'onda 2 (agora)', 'dispare 2 subagentes na mesma mensagem', 'tarefa <n>');
  });

  caso('o recorte da tarefa traz o que o subagente precisa, e só isso', async (p) => {
    await p.spec(grande, GRANDE);
    const { code, out } = await p.sdd(['tarefa', '3']);
    assert.equal(code, 0, out);
    has(out, 'src/gratis.js, test/gratis.test.js', 'nova frete/gratis', 'validar(itens) devolve o erro ou null', 'frete/pesado-custa-mais', 'testar test/gratis.test.js', 'Entrada que falta ou vem com outro tipo é recusada antes de tudo', 'os dois lados de cada limite', 'não edite docs/');
    lacks(out, 'pedidos/maximo-dez', 'pedidos/limite-itens');
  });

  caso('subagente roda só os testes dele', async (p) => {
    await p.spec(grande, GRANDE);
    const { code, out } = await p.sdd(['testar', 'test/frete.test.js']);
    assert.equal(code, 0, out);
    has(out, 'testes: ok, 1 teste');
    lacks(out, 'contrato:');
  });

  caso('dependência em círculo, tarefa sem arquivo e regra fora do contrato são recusadas', async (p) => {
    await p.spec(grande);
    const circle = await p.sdd(['contrato', '-'], `${NOVA}## Desenho\nx\n## Tarefas\n- T1 a | arquivos: a.js | depende: T2\n- T2 b | arquivos: b.js | depende: T1\n`);
    has(circle.out, 'dependência em círculo: T1, T2');
    const loose = await p.sdd(['contrato', '-'], '## Tarefas\n- T1 a | regras: pedidos/nao-tem\n- T2 b | arquivos: b.js | depende: T9\n');
    has(loose.out, 'T1 não declara arquivos', 'T2 depende de T9, que não existe', 'T1 cita pedidos/nao-tem, que não está no contrato');
  });

  caso('porte G sem desenho não lacra', async (p) => {
    await p.spec(grande);
    has((await p.sdd(['contrato', '-'], NOVA)).out, 'porte G precisa de ## Desenho');
  });
});

describe('revisão independente', { concurrency: 5 }, () => {
  caso('porte G não fecha sem ela, e achado sério pede resposta', async (p) => {
    const id = await p.spec(grande, `${NOVA}## Desenho\nsimples\n`);
    p.prove('pedidos/minimo-um-item');
    has((await p.sdd(['testar'])).out, 'revisão independente (porte G)', 'vá direto ao fechar', 'achado 1:');
    has((await p.sdd(['fechar', '--sem-memoria'])).out, 'falta a revisão independente');
    has((await p.sdd(['revisao'])).out, 'Você não escreveu este código', 'nova pedidos/minimo-um-item', 'pedidos/limite-itens: Um pedido tem no máximo 3 itens.', 'git diff');
    assert.equal((await p.sdd(['revisao', '-'], 'achei uns problemas')).code, 1);
    has((await p.sdd(['revisao', '-'], '[bloqueia] src/a.js:1: quebra com zero\n[menor] src/a.js:2: nome\n')).out, 'registrados: 2 achados');
    const refused = await p.sdd(['fechar', '--sem-memoria']);
    has(refused.out, 'achado 1 sem resposta: [bloqueia] src/a.js:1: quebra com zero');
    lacks(refused.out, 'achado 2');
    const { code, out } = await p.sdd(['fechar', '--sem-memoria', '-'], 'achado 1: corrigido em src/a.js\n');
    assert.equal(code, 0, out);
    has(p.read(`docs/archive/${id}/main.md`), '[bloqueia] src/a.js:1: quebra com zero → corrigido em src/a.js');
  });

  caso('ela começa com o código de pé, enquanto os testes são escritos', async (p) => {
    await p.sdd(['abrir', ...grande], 'pedido\n');
    const sealed = await p.sdd(['contrato', '-'], `${NOVA}## Desenho\nsimples\n`);
    has(sealed.out, 'dispare a revisão independente (porte G) em segundo plano e escreva os testes enquanto ela lê', 'subagente spec-revisor', 'os dois lados de cada limite', 'Com testes e relatório prontos, vá direto ao fechar', 'achado 1:');
    has((await p.sdd(['revisao'])).out, 'teste que falta não é achado');
    p.prove('pedidos/minimo-um-item');
    lacks((await p.sdd(['revisao'])).out, 'teste que falta não é achado');
    await p.sdd(['revisao', '-'], '[menor] src/a.js:1: aceita vazio');
    lacks((await p.sdd(['testar'])).out, 'revisão independente');
    const wider = (await p.sdd(['contrato', '-'], 'nova pedidos/maximo-dez: no máximo 10 itens\n')).out;
    has(wider, 'contrato ampliado', 'achado 1:');
    lacks(wider, 'dispare a revisão independente');
  });

  caso('porte M só pede quando o risco paga', async (p) => {
    p.setManifest({ areas_sensiveis: ['frete'] });
    await p.spec(['Médio', '--porte', 'M', '--areas', 'pedidos,frete'], NOVA);
    p.prove('pedidos/minimo-um-item');
    lacks((await p.sdd(['testar'])).out, 'revisão independente');
    await p.sdd(['contrato', '-'], 'vale frete/pesado-custa-mais: segue igual\n');
    has((await p.sdd(['testar'])).out, 'revisão independente (mexe em área sensível (frete))');
  });
});
