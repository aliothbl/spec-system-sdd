// Projetos descartáveis para testar o kit: git de verdade, suíte de verdade, tudo numa pasta temporária.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, it } from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { install } from '../scripts/instalar.mjs';

export const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** `input: null` abre o comando com a entrada em /dev/null, como faz o shell de um agente. */
export function run(command, args, { cwd, input, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, windowsHide: true, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env }, stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('close', (code) => resolve({ code, out: out.replace(/\r\n/g, '\n') }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(input ?? '');
  });
}

const FILES = {
  'package.json': JSON.stringify({ name: 'loja', type: 'module', scripts: { test: 'node --test' } }, null, 2),
  'src/pedidos.js': "export const LIMITE = 3;\nexport const total = (itens) => itens.reduce((soma, item) => soma + item.preco * item.qtd, 0);\n",
  'src/frete.js': "export const frete = (peso) => (peso > 10 ? 50 : 20);\n",
  'test/pedidos.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { total } from '../src/pedidos.js';\n\ntest('pedidos/total-soma-itens: soma preço vezes quantidade', () => {\n  assert.equal(total([{ preco: 5, qtd: 2 }]), 10);\n});\n",
  'test/frete.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { frete } from '../src/frete.js';\n\ntest('frete/pesado-custa-mais: acima de 10 kg', () => {\n  assert.equal(frete(11), 50);\n});\n",
  'docs/features/pedidos.md': "# Feature: pedidos\n\n**Keywords:** pedido, compra, total\n**Arquivos principais:** src/pedidos.js, test/pedidos.test.js\n**Resumo:** Pedidos e o total deles.\n\n## Regras vigentes\n\n- **total-soma-itens** — O total soma preço vezes quantidade.\n- **limite-itens** — Um pedido tem no máximo 3 itens.\n\n## Decisões arquiteturais ativas\n\n- **sem-banco** — Tudo em memória, para o teste ser rápido.\n\n## Gotchas\n\n## Alternativas consideradas e rejeitadas\n",
  'docs/features/frete.md': "# Feature: frete\n\n**Keywords:** frete, entrega, peso\n**Arquivos principais:** src/frete.js, test/frete.test.js\n**Resumo:** Preço da entrega.\n\n## Regras vigentes\n\n- **pesado-custa-mais** — Acima de 10 kg o frete custa 50.\n\n## Decisões arquiteturais ativas\n\n## Gotchas\n\n## Alternativas consideradas e rejeitadas\n",
};

/** Montar um projeto custa uma dezena de processos; o padrão é montado uma vez por arquivo de teste e copiado. */
let shared;
async function fromTemplate() {
  shared ??= build({ base: fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-molde-')) });
  const model = await shared;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-'));
  fs.cpSync(model.base, base, { recursive: true });
  return handle(base, base, model.installed);
}
after(async () => shared && (await shared).remove());

/** Um projeto com o kit instalado. `files` acrescenta ou troca arquivos (null remove). */
export const project = (setup) => (setup ? build({ base: fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-')), ...setup }) : fromTemplate());

async function build({ base, files = {}, options = {}, folder = '' }) {
  const root = path.join(base, folder);
  fs.mkdirSync(root, { recursive: true });
  await run('git', ['init', '-q', '-b', 'main', base]);
  fs.appendFileSync(path.join(base, '.git/config'), '[user]\n\tname = dev\n\temail = dev@example.com\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n');
  const { git, write } = handle(base, root);
  for (const [file, text] of Object.entries({ ...FILES, ...files })) if (text !== null) write(file, text);
  const installed = install(root, options);
  // O desafio repete os testes várias vezes; só desafio.test.mjs precisa dele ligado.
  handle(base, root).setManifest({ desafio: { segundos: 0 } });
  await git('add', '-A');
  await git('commit', '-qm', 'base');
  return handle(base, root, installed);
}

function handle(base, root, installed) {
  const git = async (...args) => {
    const result = await run('git', args, { cwd: root });
    if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`);
    return result.out.trim();
  };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  return {
    base,
    root,
    git,
    write,
    installed,
    read: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
    has: (file) => fs.existsSync(path.join(root, file)),
    list: (dir) => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir)) : []),
    /** Todo arquivo do projeto, com o que o git guarda à parte só da SPEC. */
    files: () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).replace(/\\/g, '/')).filter((file) => !file.startsWith('.git/') || file.startsWith('.git/sdd')).sort(),
    patch(file, before, after) {
      const text = this.read(file);
      if (!text.includes(before)) throw new Error(`${file} não contém: ${before}`);
      write(file, text.replace(before, after));
    },
    sdd: (args, input, env) => run(process.execPath, [path.join(root, 'scripts/specctl.mjs'), ...args], { cwd: root, input, env }),
    async spec(args = [], contract) {
      const opened = await this.sdd(['open', ...(args.length ? args : ['Limite novo', '--size', 'P', '--areas', 'pedidos'])]);
      if (opened.code !== 0) throw new Error(opened.out);
      if (contract) {
        const sealed = await this.sdd(['contract', '-'], contract);
        if (sealed.code !== 0) throw new Error(sealed.out);
      }
      return this.list('docs/active')[0];
    },
    /** Teste que cita a regra e código que a cumpre. */
    prove(key, file = `test/${key.replace('/', '-')}.test.js`) {
      write(file, `import assert from 'node:assert/strict';\nimport test from 'node:test';\n\ntest('${key}: vale', () => {\n  assert.ok(true);\n});\n`);
    },
    setManifest(change) {
      write('docs/.spec-system.json', `${JSON.stringify({ ...JSON.parse(this.read('docs/.spec-system.json')), ...change }, null, 2)}\n`);
    },
    remove: () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}

/** Cada caso tem o próprio projeto, então todos rodam ao mesmo tempo. */
export const caso = (name, body, setup) =>
  it(name, async () => {
    const p = await project(setup);
    try {
      await body(p);
    } finally {
      p.remove();
    }
  });
export const has = (text, ...parts) => parts.forEach((part) => assert.ok(part instanceof RegExp ? part.test(text) : text.includes(part), `faltou ${part} em:\n${text}`));
export const lacks = (text, ...parts) => parts.forEach((part) => assert.ok(!(part instanceof RegExp ? part.test(text) : text.includes(part)), `não devia ter ${part} em:\n${text}`));

export const NOVA = 'nova pedidos/minimo-um-item: pedido vazio é recusado\n';
export const MANUAL = 'entrega tela: a tela mostra o total | manual: abrir a tela\n';
