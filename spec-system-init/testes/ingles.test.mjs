// Projeto na v4.2 em inglês ("lang": "en"): o migrador lê os marcadores dele como lê os em português.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseArea } from '../templates/scripts/specctl.mjs';
import { toPortuguese } from '../scripts/ingles.mjs';
import { migrate, migrateArea } from '../scripts/migrar.mjs';
import { has, lacks, run } from './apoio.mjs';

const AREA = `# Feature: orders

**Keywords:** order, purchase
**Main files:**
  - src/orders.js
**Summary:** Order lifecycle.

## Specs for this feature
### Completed
- SPEC-20260101-1000-a | 2026-01-01 | \`abc\` | A

## Current state

- Return window: 30 days.

### State delta (SPEC-20260202-0900-window, 2026-02-02 09:30)

- Gift orders ship free.

## Active architectural decisions

- DEC-20260101-1000-frozen-price [active] (SPEC-20260101-1000-a) — The order keeps the price paid.
- DEC-20260101-1001-plain-props [active, narrowed] (SPEC-20260101-1000-a) — Simple widgets get props.
- DEC-20260101-1002-one-database [obsolete → DEC-x] (bootstrap) — One database.
- DEC-20260101-1003-two-queues [superseded by SPEC-20260202-0900] (SPEC-20260101-1000-a) — Two queues.
- DEC-20260101-1004-hidden-page [superseded] (SPEC-20260101-1000-a) — The page shipped unlisted.

## Alternatives considered and rejected

- SPEC-20260101-1000-a | recompute on refund — rejected at 2026-01-01 10:20. The coupon may have expired.

## Gotchas

- bootstrap | repeated items (2026-01-01 09:00) — They are refused. (cited by: SPEC-20260202-0900-window)
`;

describe('marcadores em inglês', () => {
  it('área: regras, decisões, armadilhas e rejeitados, e o que foi substituído sai', () => {
    const { text, counts, retired } = migrateArea('orders', toPortuguese(AREA));
    const area = parseArea('orders', text);
    assert.deepEqual(area.problems, []);
    assert.deepEqual(area.files, ['src/orders.js']);
    assert.deepEqual(counts, { regras: 2, decisões: 2, armadilhas: 1, rejeitados: 1 });
    assert.equal(retired, 3);
    has(text, '**Resumo:** Order lifecycle.', '- **frozen-price** — The order keeps the price paid. (SPEC-20260101-1000)', '- **plain-props** — (narrowed) Simple widgets get props. (SPEC-20260101-1000)', 'recompute on refund: The coupon may have expired.', 'repeated items: They are refused.');
    lacks(text, 'One database', 'Two queues', 'shipped unlisted', 'cited by', 'Specs for this feature');
  });
  it('documento em português volta igual, mesmo com palavra em inglês; bloco de código não muda', () => {
    const portuguese = '# Feature: pedidos\n\n**Porte:** P\n\n## Scope\n\n- DEC-20260101-1000-x [active] (bootstrap) — X.\n- None\n';
    assert.equal(toPortuguese(portuguese), portuguese);
    const fenced = '**Size:** S\n\n```\n**Size:** S\n## Goal\n```\n';
    assert.equal(toPortuguese(fenced), '**Porte:** S\n\n```\n**Size:** S\n## Goal\n```\n');
  });
});

const PROJECT = {
  'package.json': { name: 'shop', scripts: { test: 'node --test' } },
  'src/orders.js': 'export const a = 1;\n',
  'src/shipping/table.js': 'export const c = 1;\n',
  'docs/.spec-system.json': { schema: 'sdd-4.0', template_revision: '4.2.0', lang: 'en', commands: { test: 'npm test', typecheck: '', lint: '', e2e: '' } },
  'docs/RULES.md': '# RULES\n',
  'docs/CONSTITUTION.md': '# C\n\n- P-1 — Every migration is reversible (bootstrap, 2026-07-02)\n',
  'docs/TAXONOMY.md': '# T\n\n- orders — Order lifecycle (forbidden aliases: purchases→orders)\n- shipping — Delivery.\n',
  'docs/ARCHITECTURE.md': '# A\n\n## Map\n\n| Region (path) | Feature | Note |\n|---|---|---|\n| src/shipping/ | shipping | x |\n\n## Cross-cutting flows\n\n- Purchase: web → orders → shipping\n',
  'docs/programs/shop.md': '# Program: shop\n\n- SPEC-20260301-0900-first | depends on: —\n- SPEC-20260302-0900-second | depends on: SPEC-20260301-0900-first\n',
  'docs/features/orders.md': AREA,
  'docs/features/shipping.md': '# Feature: shipping\n\n**Keywords:** shipping\n**Main files:**\n**Summary:** Delivery.\n\n## Current state\n\n- Above 10 kg costs 50.\n',
  'docs/future/SPEC-20260301-0900-first/main.md': '# SPEC-20260301-0900: First\n\n**Status:** draft\n**Size:** S\n**Summary:** One.\n\n## Goal\n\nSell more.\n\n## Acceptance criteria\n\n- [ ] Total is right | verify: `npm t`\n',
  'docs/future/SPEC-20260302-0900-second/main.md': '# SPEC-20260302-0900: Second\n\n**Status:** draft\n**Size:** S\n\n## Goal\n\nShip more.\n',
  'docs/archive/SPEC-20260101-1000-a/main.md': '# SPEC-20260101-1000: A\n\n**Size:** S\n\n- [ ] export as PDF [accepted-incomplete: "leave it for v2" 2026-01-01 11:00]\n',
  '.github/workflows/docs-gate.yml': fs.readFileSync(new URL('docs-gate-v42.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n'),
  '.claude/skills/sdd-create-prd/SKILL.md': 'I changed this one\n',
  'CLAUDE.md': '# CLAUDE.md — shop\n\n<!-- project:start -->\n## Project\n\nShop.\n<!-- project:end -->\n',
};

it('projeto inteiro em inglês, da v4.2 para a v5', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-en-'));
  const git = (...args) => run('git', args, { cwd: root });
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  try {
    await git('init', '-q', '-b', 'main');
    fs.appendFileSync(path.join(root, '.git/config'), '[user]\n\tname = dev\n\temail = dev@example.com\n[core]\n\tautocrlf = false\n');
    for (const [file, text] of Object.entries(PROJECT)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
    }
    await git('add', '-A');
    await git('commit', '-qm', 'before');
    const { notes } = migrate(root);
    has(read('docs/features/orders.md'), '**Keywords:** order, purchase, purchases', '- **frozen-price**');
    has(read('docs/features/shipping.md'), '**Arquivos principais:** src/shipping/**', '- **above-10-kg-costs-50**');
    has(read('docs/features/projeto.md'), 'Every migration is reversible', 'Purchase: web → orders → shipping');
    has(read('docs/future/first.md'), '## Objetivo\n\nSell more.', '- Total is right (como se conferia: `npm t`)');
    has(read('docs/future/second.md'), '**Depende de:** first');
    has(read('docs/programs/shop.md'), '# Programa: shop', 'first', 'second');
    has(read('docs/future/aceitos-incompletos.md'), '- export as PDF (', '"leave it for v2" 2026-01-01 11:00');
    has(read('.github/workflows/docs-gate.yml'), 'specctl.mjs lint --ci');
    has(notes.join('\n'), '.claude/skills/sdd-create-prd ficou');
    has(read('CLAUDE.md'), '## Project\n\nShop.');
    lacks(read('CLAUDE.md'), 'project:start');
    const status = await run('node', ['scripts/specctl.mjs', 'status'], { cwd: root });
    has(status.out, 'first', 'second (espera first)');
    const lint = await run('node', ['scripts/specctl.mjs', 'lint'], { cwd: root });
    assert.equal(lint.code, 0, lint.out);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
