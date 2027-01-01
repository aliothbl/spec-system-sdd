#!/usr/bin/env node
/**
 * Leva um projeto do SDD v2, v3, v4 ou v4.1 para o v5: a memória vira regra com chave e o processo antigo sai.
 * Só roda com a pasta limpa no git e não commita nada: confira com "git diff" antes de commitar.
 * Texto corrido fica como está; quem o reescreve em regras é o reescrever.mjs.
 *
 * uso: node migrar.mjs [pasta] [--ver] [--guardar-abertas] [--restos]
 *   --ver               mostra o que mudaria, sem gravar
 *   --guardar-abertas   leva as SPECs abertas para docs/future, com o que já foi anotado, em vez de recusar
 *   --restos            num projeto que já está na v5: converte o que uma branch antiga trouxe de volta no merge
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { joinSections, sameIdea, slugify, splitSections } from '../templates/scripts/specctl.mjs';
import { hookText, install } from './instalar.mjs';
import { rebase } from './reescrever.mjs';
import { PIPELINE_EN, GATE_EN, toPortuguese } from './ingles.mjs';

const SPEC = /SPEC-\d{8}-\d{4}/;
const SPEC_DIR = /^SPEC-\d{8}-\d{4}/;
/** O nome inteiro da pasta: duas SPECs criadas no mesmo minuto têm a mesma data e hora. */
const SPEC_FULL = /SPEC-\d{8}-\d{4}[\w-]*/;
const NOTHING = /^(?:[_*(]*(?:nenhum|nenhuma|nada|vazio|sem \S+)(?: [^\s,;:.]+)? (?:ainda|registrad[oa]s?|conhecid[oa]s?|por enquanto|até agora|até o momento|na criação|no momento)[.)*_]*(?: [—-] .*)?|[_*(]*(?:nenhum|nenhuma|nada|vazio)[.)*_]*|—|-|…|\.{3})$/i;
const PROJECT_AREA = 'projeto';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const unique = (list) => [...new Set(list)];
const normalize = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const withoutComments = (text) => text.replace(/<!--[\s\S]*?-->/g, '');
const bare = (text) => text.replace(/[`*]/g, '').trim();
/** Acha "**Nome:** valor" e "**Nome**: valor", as duas formas que os projetos antigos usam. */
const isField = (line, name) => line.startsWith(`**${name}:**`) || line.startsWith(`**${name}**:`);
const fieldValue = (line) => line.replace(/^\*\*[^*]+(?::\*\*|\*\*:)\s*/, '');
const firstSentence = (text) => /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, '')}…`);
const linesOf = (sections, pattern) => sections.filter(({ title }) => title && pattern.test(title)).flatMap(({ lines }) => lines);

// ───────────────────────────────────────────── áreas

/** Separa tópicos (com o que está recuado embaixo, numa linha só) do que é texto corrido, tabela ou código. */
function readBlocks(lines) {
  const blocks = [];
  let heading = null;
  let origin = null;
  let open = null;
  let fenced = false;
  const prose = (line) => {
    open = null;
    blocks.push({ prose: line, heading });
  };
  for (const line of lines) {
    const fence = /^\s*(?:```|~~~)/.test(line);
    if (fence || fenced) {
      if (fence) fenced = !fenced;
      prose(line);
      continue;
    }
    const title = /^#{3,6}\s+(.+?)\s*$/.exec(line);
    const topic = /^[-*]\s+(.+)$/.exec(line);
    if (title) {
      const delta = /^Delta de estado/i.test(title[1]);
      heading = delta ? null : title[1];
      origin = SPEC_FULL.exec(title[1])?.[0] ?? null;
      open = null;
    } else if (topic) {
      open = { text: topic[1].trim(), heading, origin };
      blocks.push(open);
    } else if (open && /^\s+\S/.test(line)) {
      const nested = /^\s+(?:[-*]|\d+[.)])\s+(.+)$/.exec(line);
      open.text += nested ? `${/[:;]$/.test(open.text) ? ' ' : '; '}${nested[1].trim()}` : ` ${line.trim()}`;
    } else if (!line.trim()) {
      if (blocks.at(-1)?.prose) blocks.push({ prose: '', heading });
    } else if (!/^>\s*Última atualização/i.test(line) && !/^-{3,}\s*$/.test(line) && !NOTHING.test(line.trim())) prose(line);
  }
  return blocks;
}

/** "**Nome:** texto" e "**Nome** — texto" têm nome próprio; o resto é só texto. */
function splitLabel(text) {
  const match = /^\*\*(.+?):\*\*\s*(.+)$/.exec(text) ?? /^\*\*(.+?)\*\*\s*(?:—|–|:|-)\s+(.+)$/.exec(text);
  return match ? { label: match[1].trim(), rest: match[2].trim() } : { label: null, rest: text };
}

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
/** Chave curta e livre, tirada do texto sem os parênteses e sem os caminhos de arquivo, que só fariam volume. */
function freeSlug(used, ...texts) {
  const core = (text) => text.replace(/\([^()]*\)/g, ' ').replace(/`[^`]*[/.\s][^`]*`/g, ' ');
  const options = texts.filter(Boolean).flatMap((text) => (KEBAB.test(text) ? [text] : [5, 6, 7, 8].map((words) => slugify(/[a-z]{3}/i.test(core(text)) ? core(text) : text, words))));
  let slug = options.find((option) => !used.has(option));
  for (let number = 2; !slug; number++) if (!used.has(`${options[0]}-${number}`)) slug = `${options[0]}-${number}`;
  used.add(slug);
  return slug;
}
const shortSpec = (cited) => SPEC.exec(cited)[0];
const entry = (slug, text, spec) => `- **${slug}** — ${text}${spec ? ` (${spec})` : ''}`;

function toRules(blocks, origin) {
  const used = new Set();
  return blocks.filter((block) => block.text && !NOTHING.test(block.text)).map(({ text, heading, origin: named }) => {
    const tail = /\s*\((SPEC-\d{8}-\d{4}[\w-]*)[^)]*\)\.?$/.exec(text);
    const cited = tail?.[1] ?? named;
    const { label, rest } = splitLabel(tail ? text.slice(0, tail.index) : text);
    const full = [heading, label, rest].filter(Boolean).join(': ');
    return { slug: freeSlug(used, label, rest), text: full, spec: cited && origin(cited) };
  });
}

/** Decisão, armadilha ou alternativa, nos formatos da v3 e da v4. Devolve null para o que já tinha sido substituído. `origin` diz como citar a SPEC. */
export function readNote(raw, origin = shortSpec) {
  if (/\[(?:obsoleta|substitu)/i.test(raw)) return null;
  let text = raw.replace(/\s*\((?:citado por|citada por)[^)]*\)/gi, '').trim();
  let spec = null;
  const owner = /^(?:bootstrap|(SPEC-\d{8}-\d{4}[\w-]*)\S*)\s*\|\s*/.exec(text);
  if (owner) {
    spec = owner[1] ?? null;
    text = text.slice(owner[0].length);
  }
  const cut = / (?:—|–) /.exec(text);
  const head = cut ? text.slice(0, cut.index) : '';
  let body = cut ? text.slice(cut.index + cut[0].length).trim() : text;
  spec ??= SPEC_FULL.exec(head)?.[0] ?? null;
  const name = bare(head.replace(/\[ativa\]/i, '').replace(/^DEC-\d{8}-\d{4}-/, '').replace(/\s*\((?:origem:[^)]*|bootstrap[^)]*|[^)]*SPEC-\d{8}[^)]*|[^)]*\d{4}-\d{2}-\d{2}[^)]*)\)/gi, ''));
  // Travessão no meio de uma frase comprida não separa nome de texto.
  if (name.length > 80) return { name: '', body: text, spec: spec && origin(spec) };
  const verdict = /^rejeitad[oa]s?\b(?:\s+(?:antes do bootstrap|(?:em|na|no)\s+\S+(?:\s+\d{2}:\d{2})?))?\s*(?:\([^)]*\))?\s*[.:;,—-]?\s*/i.exec(body);
  if (verdict && verdict[0].length < body.length) {
    spec ??= SPEC_FULL.exec(verdict[0])?.[0] ?? null;
    body = body.slice(verdict[0].length);
  }
  return { name, body, spec: spec && origin(spec) };
}

function toNotes(blocks, origin) {
  const used = new Set();
  const raw = [];
  for (const block of blocks) {
    if (block.text) raw.push(block.text);
    else if (block.heading && block.prose.trim()) {
      // "### Título" seguido de parágrafos: uma nota só, com o título como nome.
      const last = raw.at(-1);
      if (last?.heading === block.heading) last.parts.push(block.prose.trim());
      else raw.push({ heading: block.heading, parts: [block.prose.trim()] });
    } else if (block.prose?.trim()) raw.push(block.prose.trim());
  }
  let retired = 0;
  const lines = [];
  for (const item of raw) {
    const text = typeof item === 'string' ? item : `**${bare(item.heading)}** — ${item.parts.join(' ')}`;
    if (NOTHING.test(text)) continue;
    const note = readNote(text, origin);
    if (!note) {
      retired++;
      continue;
    }
    lines.push(entry(freeSlug(used, note.name, note.body), note.name && !KEBAB.test(note.name) ? `${note.name}: ${note.body}` : note.body, note.spec));
  }
  return { lines, retired };
}

/** Caminho limpo de "`src/a.ts` — descrição" ou "src/auth/": pasta vira padrão que cobre o que está dentro. */
function toPath(text, isDir) {
  const file = bare(text.split(/ (?:—|–|-) | \(/)[0]).replace(/\\/g, '/').replace(/^\.\//, '');
  return !/[*?{]/.test(file) && (file.endsWith('/') || isDir(file)) ? `${file.replace(/\/$/, '')}/**` : file;
}

/** Os itens de uma lista separada por vírgula; a que está entre parênteses ou chaves é do próprio item, e a que vem depois do travessão, da descrição dele. */
function splitItems(text) {
  const items = [''];
  let depth = 0;
  let told = false;
  for (const part of text.split(/([(){},]| (?:—|–) )/)) {
    if (/^[({]$/.test(part)) depth++;
    else if (/^[)}]$/.test(part)) depth--;
    else if (/^ [—–] $/.test(part)) told = true;
    if (part === ',' && depth <= 0 && !told) items.push('');
    else items[items.length - 1] += part;
  }
  return items.map((item) => item.trim()).filter(Boolean);
}

/** Os caminhos de uma linha do mapa. Em "`agente/leitura/`, `envio/`", o segundo é vizinho do primeiro. */
function regionPaths(region, isDir, exists) {
  const paths = [];
  let before = '';
  for (const item of splitItems(region)) {
    const near = before && !exists(item) ? path.posix.join(path.posix.dirname(before.replace(/\/$/, '')), item) : item;
    const place = exists(near) || /[*?{]/.test(near) ? near : item;
    if (exists(place)) before = place;
    paths.push(toPath(place, isDir));
  }
  return paths;
}

/** Arquivos e pastas do projeto que o texto cita, do mais citado ao menos. Sem nenhum caminho, valem os pacotes citados pelo nome. */
function citedFiles(text, tracked, isDir) {
  const times = new Map();
  for (const [cited] of text.matchAll(/[\w.@-]+(?:\/[\w.@-]+)+/g)) {
    const file = cited.replace(/\.+$/, '');
    if (/^(?:docs|\.\.?)\//.test(file)) continue;
    const place = tracked.has(file) ? file : isDir(file) ? `${file}/**` : null;
    if (place) times.set(place, (times.get(place) ?? 0) + 1);
  }
  if (!times.size) {
    for (const manifest of tracked) {
      const [, dir, name] = /^((?:.+\/)?([^/]+))\/(?:Cargo\.toml|package\.json|pyproject\.toml|go\.mod)$/.exec(manifest) ?? [];
      const cited = dir ? text.match(new RegExp(`(?<![\\w/-])${name.replace(/\W/g, '\\$&')}(?![\\w/-])`, 'g')) : null;
      if (cited) times.set(`${dir}/**`, cited.length);
    }
    return [...times].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([file]) => file);
  }
  return [...times].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([file]) => file);
}

const HEADER_FIELDS = ['Keywords', 'Palavras', 'Arquivos principais', 'Arquivos', 'Resumo'];
/** O que o cabeçalho antigo diz além dos campos da v5: situação, dependências, SPECs vinculadas. */
function headerRest(lines) {
  const rest = [];
  let skipping = false;
  for (const line of lines) {
    if (HEADER_FIELDS.some((name) => isField(line, name))) skipping = true;
    else if (!(skipping && /^\s+- /.test(line))) {
      skipping = false;
      // "Última atualização" só com a data não diz nada; com texto, é o histórico da área.
      if (!/^# /.test(line) && !(/^>?\s*(?:\*\*)?Última atualização/i.test(line) && line.length < 60) && !/^-{3,}\s*$/.test(line)) rest.push(line);
    }
  }
  return rest.join('\n').trim();
}

/** Seção que é só lista vira notas com nome. Com tabela ou parágrafos no meio, fica como está: partida em notas, perderia o sentido. */
function isList(lines) {
  let inside = false;
  const loose = lines.filter((line) => {
    if (/^[-*] /.test(line)) inside = true;
    else if (!/^\s/.test(line) && line.trim()) inside = false;
    return !inside && line.trim() && !/^#{3,}/.test(line) && !NOTHING.test(line.trim());
  });
  return !lines.some((line) => /^\s*\|/.test(line)) && loose.join('').length < 200;
}

export function migrateArea(name, text, { isDir = () => false, extraFiles = [], extraKeywords = [], summary = '', tracked = new Set(), origin = shortSpec } = {}) {
  const sections = splitSections(withoutComments(normalize(text)));
  const [head, ...rest] = sections;
  const field = (names) => {
    const start = head.lines.findIndex((line) => names.some((label) => isField(line, label)));
    if (start === -1) return [];
    const items = [fieldValue(head.lines[start])];
    for (const line of head.lines.slice(start + 1)) {
      if (!/^\s+- /.test(line)) break;
      items.push(line.replace(/^\s+- /, ''));
    }
    return items.flatMap(splitItems).filter((item) => item !== '—');
  };
  const state = readBlocks(linesOf(rest, /^(?:Estado atual|Regras)/i));
  const rules = toRules(state, origin);
  const notes = /^(?:Decis|Gotchas|Armadilhas|Alternativas|Rejeitad)/i;
  const asIs = rest.filter((section) => section.title && notes.test(section.title) && !isList(section.lines));
  const lists = rest.filter((section) => !asIs.includes(section));
  const decisions = toNotes(readBlocks(linesOf(lists, /^Decis/i)), origin);
  const traps = toNotes(readBlocks(linesOf(lists, /^(?:Gotchas|Armadilhas)/i)), origin);
  const rejected = toNotes(readBlocks(linesOf(lists, /^(?:Alternativas|Rejeitad)/i)), origin);

  const prose = [];
  let heading = null;
  for (const block of state.filter((item) => item.prose !== undefined)) {
    if (block.heading !== heading && block.prose.trim()) prose.push('', `### ${(heading = block.heading)}`, '');
    prose.push(block.prose);
  }
  const known = /^(?:Estado atual|Regras|Decis|Gotchas|Armadilhas|Alternativas|Rejeitad|Specs desta feature)/i;
  const others = rest.filter((section) => (asIs.includes(section) || !known.test(section.title)) && section.lines.join('').trim());
  const listed = unique([...field(['Arquivos principais', 'Arquivos']).map((item) => toPath(item, isDir)), ...extraFiles]);
  const files = listed.length ? listed : citedFiles(text, tracked, isDir);
  const situation = headerRest(head.lines);
  const quoted = head.lines.filter((line) => /^> /.test(line) && !/Última atualização/i.test(line)).map((line) => line.slice(2)).join(' ');
  const titled = /^# [^—–\n]+(?:—|–)\s*(.+)$/m.exec(head.lines.join('\n'))?.[1].trim() ?? '';
  const opening = quoted || (rest.flatMap(({ lines }) => lines).find((line) => /^[\p{L}*`"]/u.test(line)) ?? '');
  const about = field(['Resumo']).join(', ') || summary || cut([titled, firstSentence(opening)].filter(Boolean).join(': ').replace(/\*\*/g, ''), 150);
  const header = [
    `# Feature: ${name}`,
    '',
    `**Keywords:** ${unique([...field(['Keywords', 'Palavras']), ...extraKeywords]).join(', ')}`,
    `**Arquivos principais:** ${files.join(', ')}`,
    `**Resumo:** ${about}`,
  ];
  const result = joinSections([
    { title: null, lines: header },
    { title: 'Regras vigentes', lines: rules.map((rule) => entry(rule.slug, rule.text, rule.spec)) },
    { title: 'Decisões arquiteturais ativas', lines: decisions.lines },
    { title: 'Gotchas', lines: traps.lines },
    { title: 'Alternativas consideradas e rejeitadas', lines: rejected.lines },
    ...(prose.join('').trim() ? [{ title: 'Estado atual', lines: prose }] : []),
    ...(situation ? [{ title: 'Situação', lines: [situation] }] : []),
    // "Decisões" que ficou em texto corrido leva outro título, para não se passar pela lista de decisões.
    ...others.map((section) => (asIs.includes(section) ? { ...section, title: `Sobre ${section.title.replace(/^./, (char) => char.toLowerCase())}` } : section)),
  ]);

  // Na v4 cada SPEC acrescentava um "delta" embaixo do que já existia. Quando fala do mesmo assunto que uma regra antiga, uma das duas pode estar vencida.
  const doubts = [];
  for (const [index, late] of rules.entries()) {
    if (!late.spec) continue;
    const close = rules.slice(0, index).filter((rule) => rule.spec !== late.spec).map((rule) => [sameIdea(rule.text, late.text), rule]).filter(([score]) => score >= 0.35).sort((a, b) => b[0] - a[0]).slice(0, 2);
    for (const [, early] of close) doubts.push(`${name}/${early.slug} e ${name}/${late.slug} (mais nova, ${late.spec}) falam do mesmo assunto. Se uma desmente a outra, deixe só a que vale hoje`);
  }
  return {
    text: result,
    doubts,
    counts: { regras: rules.length, decisões: decisions.lines.length, armadilhas: traps.lines.length, rejeitados: rejected.lines.length },
    retired: decisions.retired + traps.retired + rejected.retired,
    prose: prose.join('\n').trim().length,
    others: others.map(({ title }) => title),
  };
}

// ───────────────────────────────────────────── o resto da memória

/** Princípios da constituição, no formato "- P-1 — texto (origem, data)" ou em tópicos simples. Quem disse e quando fica. */
export function readPrinciples(text) {
  const used = new Set();
  return readBlocks(splitSections(withoutComments(normalize(text))).flatMap(({ lines }) => lines))
    .filter((block) => block.text && !NOTHING.test(block.text))
    .map(({ text: raw }) => {
      const { label, rest } = splitLabel(raw.replace(/^P-\d+\s*(?:—|–|:|-)\s*/, ''));
      return { slug: freeSlug(used, label, rest.replace(/\s*\([^()]*\d{4}-\d{2}-\d{2}[^()]*\)\.?$/, '')), text: label ? `${label}: ${rest}` : rest };
    });
}

const PROGRAM_LINE = /^- (?:([\w.-]+):)?(SPEC-\d{8}-\d{4}[\w-]*)\s*\|\s*depende de:\s*(.+)$/;
/** O que o programa diz além da lista: objetivo, decisões, observação numa linha, SPEC de outro repositório ou que ninguém acha. `known` diz se a SPEC existe aqui. */
export const programText = (text, known = () => true) => normalize(text).split('\n').filter((line) => {
  const [, elsewhere, id, needs] = PROGRAM_LINE.exec(line) ?? [];
  return !id || elsewhere || !known(id) || needs.split(',').some((item) => !/^(?:[—–-]|(?:[\w.-]+:)?SPEC-\d{8}-\d{4}[\w-]*)$/.test(item.trim()));
}).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** O roadmap tem algo além da ordem das SPECs: um motivo, um prazo, um item sem SPEC? */
export const roadmapSaysMore = (text) => withoutComments(normalize(text)).split('\n').some((line) => line.trim() && !/^(?:#|>|---|\s*(?:\d+[.)]|[-*])\s*SPEC-\d{8}-\d{4}[\w-]*\s*$)/.test(line));

/** O roadmap sem os parágrafos que só explicavam o processo antigo. Lista fica: um item dela pode ser trabalho que ninguém mais anotou. */
export const roadmapText = (text) => withoutComments(normalize(text)).split(/\n{2,}/)
  .filter((part) => /^\s*(?:[-*]|\d+[.)])\s/m.test(part) || !/^>?\s*Priorização humana d(?:e|as) SPECs|\bspecctl\b|\bPROGRAMS\.md\b/.test(part)).join('\n\n');

/** Mapa região → área da v4, e os fluxos que cruzam regiões. */
export function readArchitecture(text) {
  const map = [];
  const flows = [];
  const loose = [];
  for (const { title, lines } of splitSections(withoutComments(normalize(text)))) {
    for (const line of lines) {
      const cells = line.startsWith('|') ? line.split('|').slice(1, -1).map(bare) : [];
      if (cells.length >= 2) {
        if (!/^:?-+:?$/.test(cells[0]) && !/^Regi/i.test(cells[0]) && !/sem feature/i.test(cells[1])) map.push({ region: cells[0], area: cells[1] });
      } else if (/^[-*] /.test(line) && title && /fluxo/i.test(title)) flows.push(line.slice(2).trim());
      else if (line.trim() && !/^(?:>|# |---)/.test(line)) loose.push(line);
    }
  }
  return { map, flows, loose };
}

const OLD_ENTRY_SECTIONS = /^(?:AVISO IMPERATIVO|HARD BANS|Processo SPEC-driven|Estrutura docs\/|Skills e quando disparar|Mapa de referências|Sem hooks\?)/i;

/** CLAUDE.md ou AGENTS.md sem o processo antigo: fica o que é do projeto. */
export function cleanEntry(text) {
  const sections = splitSections(normalize(text).replace(/<!-- projeto:(?:início|inicio|fim) -->\n?/g, ''));
  const kept = [];
  for (const { title, lines } of sections) {
    if (title && OLD_ENTRY_SECTIONS.test(title)) continue;
    const body = lines
      .filter((line) => !/^-{3,}\s*$/.test(line) && !/^GERADO por `specctl/.test(line) && !/^Labels `test\/typecheck/.test(line) && !/^>.*(?:osicionamento|SPEC-driven v3)/.test(line))
      .map((line) => line.replace(/^# (?:CLAUDE|AGENTS)\.md\s*(?:—|-)\s*/, '# '))
      .join('\n')
      .replace(/^_\((?:adicionar|resumo|descreva)[\s\S]*?\)_$/gm, '')
      .trim();
    if (body || title === null) kept.push({ title, lines: body.split('\n') });
  }
  return joinSections(kept);
}

/** Campos do cabeçalho de uma SPEC que eram só controle do processo antigo. */
const SPEC_CONTROL = ['Ativada', 'Bloqueia', 'Branch', 'Commit final', 'Concluída', 'Criada', 'Criada em', 'Depende de', 'Keywords', 'Owner', 'Pausada em', 'Porte', 'Resumo', 'Status', 'Workspace'];

/** O carimbo que a versão antiga punha no critério cumprido: data, commit e prova. */
const STAMP = /\s*(?:\|\s*)?(?:\[x\]\s*)?\((\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)(?:, commit (`?[0-9a-f]{7,40}`?))?(?:, evidence: (.+))?\)\s*$/i;
/** Linha de uma SPEC antiga: o item aberto perde a caixinha, e o cumprido diz que foi, quando e com que prova. */
function plainItem(line) {
  const [, indent, box, rest] = /^(\s*)- \[([ xX])\] (.*)$/.exec(line) ?? [null, '', null, line];
  const stamp = box && box !== ' ' ? STAMP.exec(rest) : null;
  const text = (stamp ? rest.slice(0, stamp.index) : rest).replace(/\s*\|\s*(?:verify|evidence):\s*(.*)$/, (_, how) => (/^`?<|^`{0,2}$/.test(how.trim()) ? '' : ` (como se conferia: ${how.trim()})`));
  if (!box) return text;
  if (box === ' ') return `${indent}- ${text}`;
  const [, day, commit, proof] = stamp ?? [];
  return `${indent}- Cumprido${day ? ` em ${day}` : ''}${commit ? `, commit ${commit}` : ''}: ${text}${proof ? `${/[.!?]$/.test(text) ? '' : '.'} Prova: ${proof}` : ''}`;
}

/** SPEC planejada vira um pedido guardado: o conteúdo, sem os campos de controle da versão antiga. */
export function futureText({ main, id = null, extras = [], depends = [], built = [], order = null, program = null, notes = '', open = false, kept = false }) {
  const sections = splitSections(withoutComments(normalize(main)));
  const head = sections[0].lines.join('\n');
  const field = (name) => fieldValue(sections[0].lines.find((line) => isField(line, name)) ?? '').trim();
  const title = /^# SPEC-[\w-]+:\s*(.+)$/m.exec(head)?.[1].trim() ?? (/^# SPEC-\d{8}-\d{4}-([\w-]+)\s*$/m.exec(head)?.[1] ?? '').replace(/-/g, ' ').replace(/^./, (char) => char.toUpperCase());
  // Campo que o projeto criou no cabeçalho (features tocadas, ordem no programa) fica; o que era controle do processo, não.
  const own = sections[0].lines.filter((line) => /^\*\*[^*]+(?::\*\*|\*\*:)\s*[^\s—-]/.test(line) && !SPEC_CONTROL.some((name) => isField(line, name)) && !(program && isField(line, 'Programa')));
  const paused = /^paused/i.test(field('Status'));
  // "draft (despriorizada)" e "draft — criada porque..." dizem algo; a palavra do processo e o "parked em future/", não.
  const why = field('Status').replace(/^[\w-]+/, '').replace(/\(?parked (?:em|in) `?future\/?`?\)?/i, '').replace(/^[\s.:;,—–-]+/, '').replace(/^\(([^()]*)\)$/, '$1').trim();
  if (why) own.unshift(`**Situação:** ${why}`);
  // Das palavras-chave ficam as que dizem algo além do nome da SPEC, do programa e das áreas: é por elas que a busca acha a demanda.
  const said = [...splitItems(field('Features') || field('Features tocadas')).map(bare), program, slugify(id?.slice(19) ?? '', 8)];
  const words = splitItems(field('Keywords')).map(bare).filter((word) => word.length > 2 && !said.includes(word) && !said.includes(slugify(word, 8)));
  if (words.length) own.push(`**Palavras-chave:** ${words.join(', ')}`);
  if (built.length) own.push(`**Depende de SPEC já encerrada:** ${built.map((id) => `docs/archive/${id}`).join(', ')}`);
  const prose = sections[0].lines.filter((line) => !/^(?:# |-{3,}\s*$|\*\*[^*]+(?::\*\*|\*\*:))/.test(line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const empty = /^(?:[-*]\s*)?(?:—|item(?: \d+| excluído \d+)?|<[^>]*>|\*\*(?:DENTRO|FORA):\*\*|)$/;
  const parts = [];
  for (const { title: name, lines } of sections.slice(1)) {
    const body = lines
      .filter((line) => !/^- \[.\].*(?:Features tocadas|`(?:state|memory|journal|digest)\.md`)/.test(line))
      .map(plainItem);
    if (body.every((line) => empty.test(line.trim()))) continue;
    parts.push(`## ${name}`, '', body.join('\n').trim(), '');
  }
  if (notes) parts.push('## Anotações da época', '', 'Confira no código antes de usar: ele pode ter mudado.', '', notes.replace(/^(#{1,4}) /gm, '##$1 '), '');
  for (const { name, text } of extras) parts.push(`## Do arquivo ${name}`, '', normalize(text).replace(/^(#{1,4}) /gm, '##$1 ').trim(), '');
  return [
    ...(program ? [`**Programa:** ${program}`] : []),
    ...(order ? [`**Ordem:** ${order}`] : []),
    ...(depends.length ? [`**Depende de:** ${depends.join(', ')}`] : []),
    ...(program || order || depends.length ? [''] : []),
    ...(title ? [`# ${title}`, ''] : []),
    ...(field('Resumo') && field('Resumo') !== '—' ? [field('Resumo'), ''] : []),
    ...(own.length ? [own.map((line) => `- ${line.trim()}`).join('\n'), ''] : []),
    ...(prose ? [prose, ''] : []),
    ...(open ? [`Estava aberta em docs/active${field('Status') ? `, com status "${cut(field('Status'), 80)}"` : ''}.`, ''] : []),
    ...(kept ? ['O journal e as provas da versão antiga estão na pasta de mesmo nome, ao lado desta demanda, e vão com ela para a pasta da SPEC quando abrir.', ''] : []),
    ...(paused ? [`Estava pausada${field('Branch') ? ` na branch ${bare(field('Branch'))}` : ''}: o que já foi feito está lá.`, ''] : []),
    ...parts,
    ...(id ? [`Id na versão antiga: ${id}`] : []),
  ].join('\n').trimEnd().concat('\n');
}

/** O journal da v4 já conta alguma coisa, ou é só o modelo que veio com a SPEC? */
const hasHistory = (journal) => /^(?:## |- )\d{4}-\d{2}-\d{2}\b/m.test(withoutComments(journal));
/** O que vai inteiro para a pasta da demanda: o journal com história e as provas. Texto solto (PRD, desenho) entra na própria demanda. */
const goesAlong = (name, text) => (name === 'journal.md' ? hasHistory(text()) : !/(?:^|\/)\.gitkeep$|^[^/]+\.md$/.test(name));

/** Critérios que o usuário aceitou deixar incompletos, com a frase dele e, se o critério foi levado para outra SPEC, qual. */
function readAccepted(id, main) {
  return normalize(main).split('\n').flatMap((line) => {
    const [, said, quote] = /^- \[ \]\s*(.+?)\s*\[aceito-incompleto:?\s*([^\]]+)\]/i.exec(line) ?? [];
    return said ? [{ id, text: said.replace(/\s*(?:\|\s*(?:verify|evidence):|→\s*`?SPEC-\d).*$/, ''), quote: quote.trim(), to: /→\s*`?(SPEC-\d{8}-\d{4}[\w-]*)/.exec(said)?.[1] ?? null }] : [];
  });
}

/** Linha do state.md que só marca o andamento do processo antigo. A longa conta algo além disso, e fica. */
const PROGRESS = /^(?:- \[.\] (?:Aceite|Depend[êe]ncias|Features|Gates|Implementa[çc][ãa]o|Testes|Valida[çc][ãa]o)\b|Movida para `?docs\/)/i;

/** O que foi pesquisado, decidido ou tentado numa SPEC que ainda não terminou: memory.md e state.md da v3, e as partes do journal.md da v4 que não são controle. */
export function researchNotes({ memory = '', journal = '', state = '' }) {
  const filled = (lines) => lines.some((line) => !/^#/.test(line) && line.trim() && !NOTHING.test(line.trim()) && !/^[-*]?\s*(?:<[^>]*>|_.*_|—)\s*$/.test(line.trim()));
  const parts = [];
  const old = withoutComments(normalize(memory)).replace(/^# .*$/m, '').trim();
  if (old && filled(old.split('\n'))) parts.push(old);
  for (const { title, lines } of splitSections(withoutComments(normalize(state)))) {
    const rest = [];
    for (let at = 0, end; at < lines.length; at = end) {
      for (end = at + 1; end < lines.length && /^\s+\S/.test(lines[end]); end++);
      const item = lines.slice(at, end);
      if (!/^# /.test(item[0]) && !(PROGRESS.test(item[0]) && item.join(' ').length < 110)) rest.push(...item);
    }
    if (filled(rest)) parts.push([...(title ? [`## ${title}`] : []), rest.join('\n').trim()].join('\n\n'));
  }
  const stopped = withoutComments(normalize(journal)).split('\n').filter((line) => /^\*\*(?:Onde tô|Próximo passo|Última decisão|Bloqueio atual):\*\*\s*[^\s—<_]/.test(line)).map((line) => `- ${line}`);
  if (stopped.length) parts.push(`### Onde parou\n\n${stopped.join('\n')}`);
  let keep = null;
  for (const line of withoutComments(normalize(journal)).split('\n')) {
    if (/^#{2,3} /.test(line)) {
      if (keep && filled(keep.slice(1))) parts.push(keep.join('\n').trim());
      keep = /^### (?:Hipóteses|Respostas-chave|Tentativas que falharam|Onde parei)/i.test(line) ? [line] : null;
    } else keep?.push(line);
  }
  if (keep && filled(keep.slice(1))) parts.push(keep.join('\n').trim());
  return parts.join('\n\n');
}

// ───────────────────────────────────────────── o plano inteiro

const OLD_PATH = /docs\/(?:future|active)\/(SPEC-\d{8}-\d{4}[\w-]*)(?:\/(?:main|state|memory|journal|digest)\.md|\/)?/g;
/** Id de SPEC no meio de uma frase. Bloco de código, título, link e trecho de código casam antes, para ficarem como estão. */
const CITED = /^ *(```|~~~)[\s\S]*?^ *\1|^#{1,6} .*$|^(?:> )?Id na versão antiga:.*$|!?\[(?:[^[\]]|\[[^\]]*\])*\]\([^)\s]*\)|`[^`\n]+`|(?<![\w/.@-])SPEC-\d{8}-\d{4}[\w-]*(?![\w/-]|\.\w)/gm;
/** Documento que continua valendo. No arquivo, nas provas e no journal, que contam o que já aconteceu, a SPEC fica com o id da época. */
const isLiving = (file) => /^(?:docs\/.+|CLAUDE|AGENTS)\.md$/.test(file) && !/^docs\/(?:archive|discard|claims)\/|^docs\/future\/[^/]+\/|\/evidence\//.test(file);
/** O que só o processo antigo dizia. Num documento vivo, manda procurar o que não existe mais. */
const OLD_TERMS = /\bR\.\d+(?:\.\d+)?\b|\bLOG\b|\bTIER-\d\b|\bverify:|\b(?:este|esse|como|em|status) draft\b|\[aceito-incompleto\b|\bativar (?:es[st]a|a) SPEC\b|\bdocs\/(?:RULES|ROADMAP|DEFERRED|PROGRAMS|CONSTITUTION|TAXONOMY|ARCHIVE-INDEX)\.md\b|\b(?:state|memory|digest)\.md\b/g;

const OLD_RULES = ['ci', 'context', 'formats', 'formats-pipeline', 'interop', 'lifecycle', 'programs', 'retrieval', 'team', 'verification'];
const OLD_FILES = ['docs/RULES.md', 'docs/CONSTITUTION.md', 'docs/TAXONOMY.md', 'docs/ARCHIVE-INDEX.md', 'docs/PROGRAMS.md', 'docs/DEFERRED.md', 'docs/ROADMAP.md', 'scripts/audit-docs.sh', 'scripts/generate-index.sh', 'scripts/lint-docs.sh'];
/** Skills e agente que a v4.1 instalava, com a impressão digital de cada arquivo: só sai o que você não alterou. */
const OLD_PIPELINE = {
  ...PIPELINE_EN,
  'skills/cria-prd/assets/prd-template.md': '24b91009a446',
  'skills/cria-prd/SKILL.md': '6c30fa3ee42c',
  'skills/cria-techspec/assets/techspec-template.md': '16ffe82dddd4',
  'skills/cria-techspec/SKILL.md': 'c3ddb1346b3b',
  'skills/criar-tasks/assets/task-template.md': '683e7e15cd46',
  'skills/criar-tasks/assets/tasks-template.md': '1dd7a6008347',
  'skills/criar-tasks/SKILL.md': 'f5dfe52ba122',
  'skills/executar-bugfix/assets/bugfix-report-template.md': '0839479c6c2f',
  'skills/executar-bugfix/SKILL.md': 'ce33e27f3f5b',
  'skills/executar-qa/assets/bugs-template.md': '96dbe02f3892',
  'skills/executar-qa/assets/qa-report-template.md': '4d890fe982e8',
  'skills/executar-qa/references/playwright-tools.md': '346121dbc7b3',
  'skills/executar-qa/SKILL.md': 'b01bb9f91e04',
  'skills/executar-review/assets/review-report-template.md': '2ce48ce0e44e',
  'skills/executar-review/references/code-quality-checklist.md': '44806592798f',
  'skills/executar-review/SKILL.md': 'eed5f9fc2c92',
  'skills/executar-task/SKILL.md': '92bb61a4ddde',
  'skills/task-review/assets/review-artifact-template.md': 'd65c3b235b74',
  'skills/task-review/references/code-standards.md': '1c83d62c4897',
  'skills/task-review/SKILL.md': 'eb132ff07eec',
  'agents/task-reviewer.md': '154c69b72dfe',
};

/** O workflow que a v4 e a v4.1 instalavam. Diferente disto, é do projeto. */
const OLD_GATES = ['6f2801ebd650', GATE_EN];
const GATE = '.github/workflows/docs-gate.yml';
/** Comandos do specctl antigo que a v5 não tem, ou que nela pedem outras opções. */
const OLD_COMMAND = /\bspecctl(?:\.mjs)?["'`]?[\s,]+["'`]?(?:self-test|audit|index|verify|stamp|digest|rollup|entrypoints|capsule|log|check|new|activate|archive|next|lint --strict)\b/;

/** Que geração do SDD está aqui. A v2 não tem manifesto e se apresenta no título de docs/RULES.md; a v3 também instala scripts/lint-docs.sh. */
export function oldVersion({ manifest = {}, rules = '', scripts = false }) {
  if (manifest.schema) return `v${manifest.template_revision ?? manifest.schema.replace(/^sdd-/, '')}`;
  const title = /^# .*SPEC-driven.*$/m.exec(rules)?.[0];
  const named = /\bv(\d+(?:\.\d+)?)\b/.exec(title ?? '')?.[1];
  if (named) return `v${named}`;
  return title || scripts || /SPEC-driven/.test(rules) ? 'v3' : null;
}
/** SPEC aberta no formato velho: a da v5 sempre guarda o pedido do usuário numa seção própria. */
const isOldSpec = (main) => !/^## Pedido\s*$/m.test(main);

export function planMigration(root, { keepOpen = false, leftovers = false } = {}) {
  const at = (...parts) => path.join(root, ...parts);
  const exists = (file) => fs.existsSync(at(file));
  const read = (file) => (exists(file) ? normalize(fs.readFileSync(at(file), 'utf8')) : '');
  /** Documento do processo antigo, com os marcadores em português mesmo quando o projeto os escrevia em inglês. */
  const readOld = (file) => toPortuguese(read(file));
  const list = (dir) => (exists(dir) ? fs.readdirSync(at(dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) : []);
  const walk = (dir) => list(dir).flatMap((item) => (item.isDirectory() ? walk(`${dir}/${item.name}`) : [`${dir}/${item.name}`]));
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

  let manifest = {};
  try {
    manifest = JSON.parse(read('docs/.spec-system.json') || '{}');
  } catch {
    throw new Error('docs/.spec-system.json não é um JSON válido; corrija antes de migrar');
  }
  const done = manifest.schema === 'sdd-5';
  if (done && !leftovers) throw new Error('este projeto já está na v5. Se o merge de uma branch antiga trouxe SPEC ou área no formato velho, rode com --restos');
  if (leftovers && !done) throw new Error('--restos é para projeto que já está na v5; aqui rode a migração inteira, sem essa opção');
  const version = done ? 'restos antigos' : oldVersion({ manifest, rules: read('docs/RULES.md'), scripts: exists('scripts/lint-docs.sh') });
  if (!version) throw new Error('não achei um SDD v2, v3 ou v4 aqui. Para começar do zero, use instalar.mjs');
  const status = git('status', '--porcelain');
  if (status.status !== 0) throw new Error('a migração precisa de um repositório git, para poder ser conferida e desfeita');
  if (status.stdout.trim()) throw new Error('há mudanças não commitadas. Commite ou guarde antes: a migração precisa aparecer sozinha no git diff');
  const conflicts = git('grep', '-lE', '^<{7,} ', '--', 'docs/*.md').stdout.split('\n').filter(Boolean);
  if (conflicts.length) throw new Error(`há marca de conflito de merge em ${conflicts.join(', ')}. Resolva antes: no texto de uma SPEC em andamento, vale o da branch dela`);
  const open = list('docs/active').filter((item) => item.isDirectory() && SPEC_DIR.test(item.name) && (!done || isOldSpec(read(`docs/active/${item.name}/main.md`)))).map(({ name }) => name);
  if (open.length && !keepOpen && !done) throw new Error(`há ${plural(open.length, 'SPEC aberta', 'SPECs abertas')} nesta branch: ${open.join(', ')}. Feche com a versão antiga antes de migrar, ou rode com --guardar-abertas: cada uma vai para docs/future com o contrato e o que já foi anotado, e volta com "specctl abrir"`);

  const writes = new Map();
  const moves = [];
  const removals = [];
  const notes = [];
  const total = { regras: 0, decisões: 0, armadilhas: 0, rejeitados: 0 };
  const isDir = (file) => exists(file) && fs.statSync(at(file)).isDirectory();

  // O que os mapas antigos sabiam sobre cada área entra na própria área.
  const architecture = readArchitecture(readOld('docs/ARCHITECTURE.md'));
  const taxonomy = new Map();
  for (const line of withoutComments(readOld('docs/TAXONOMY.md')).split('\n')) {
    const match = /^- ([a-z0-9/-]+)\s*(?:—|–|-|:)\s*(.+)$/.exec(line);
    if (!match) continue;
    const aliases = /\(aliases[^:]*:\s*([^)]+)\)/i.exec(match[2]);
    taxonomy.set(match[1], { summary: match[2].replace(/\s*\(aliases[^)]*\)/i, '').trim(), keywords: (aliases?.[1] ?? '').split(',').map((item) => item.split(/→|->/)[0].trim()).filter(Boolean) });
  }
  const tracked = new Set(git('ls-files', '-z').stdout.split('\0'));
  // docs/features/x/main.md é a área x, e continua onde está: mudar o arquivo de lugar quebraria os links do arquivo morto para ela.
  const areaOf = (file) => {
    const name = file.slice('docs/features/'.length, -3);
    const folder = name.endsWith('/main') ? name.slice(0, -'/main'.length) : '';
    return folder && !exists(`docs/features/${folder}.md`) ? folder : name;
  };
  const everywhere = walk('docs/features').filter((file) => file.endsWith('.md') && !file.endsWith('.history.md'));
  // Na v5 nenhuma área mora em <área>/main.md: quem está lá veio de uma branch antiga.
  const places = new Map(everywhere.filter((file) => !done || (file.endsWith('/main.md') && !areaOf(file).endsWith('/main'))).map((file) => [areaOf(file), file]));
  const back = done ? everywhere.filter((file) => areaOf(file).endsWith('/main')) : [];
  if (back.length) notes.push(`${plural(back.length, 'área voltou', 'áreas voltaram')} no texto antigo, ao lado da reescrita: ${back.join(', ')}. O que a branch mudou nelas vira regra com o reescrever.mjs (preparar --ramo <branch>), que tira esses arquivos ao montar`);
  // Muitas SPECs podem ter nascido no mesmo minuto: nesse caso a origem é citada pelo id inteiro.
  const everyId = ['active', 'future', 'archive', 'discard'].flatMap((phase) => list(`docs/${phase}`)).filter((item) => item.isDirectory() && SPEC_DIR.test(item.name)).map((item) => item.name)
    .concat(walk('docs/future').map((file) => /^Id na versão antiga: (\S+)$/m.exec(file.endsWith('.md') ? read(file) : '')?.[1]).filter(Boolean));
  const origin = (cited) => {
    const same = unique(everyId.filter((id) => shortSpec(id) === shortSpec(cited)));
    const whole = same.find((id) => id === cited) ?? (same.length === 1 ? same[0] : null);
    return whole && same.length > 1 && /^SPEC-\d{8}-\d{4}-[a-z0-9-]+$/.test(whole) ? whole : shortSpec(cited);
  };
  const own = [];
  let retired = 0;
  let prose = 0;
  for (const [name, place] of places) {
    const text = readOld(place);
    const extraFiles = architecture.map.filter(({ area, region }) => area === name).flatMap(({ region }) => regionPaths(region, isDir, exists)).filter((file) => (file.endsWith('/**') ? exists(file.slice(0, -3)) : /[*?{]/.test(file) || exists(file)));
    const known = taxonomy.get(name) ?? {};
    const area = migrateArea(name, text, { isDir, extraFiles, extraKeywords: known.keywords, summary: known.summary, tracked, origin });
    writes.set(place, area.text);
    for (const key of Object.keys(total)) total[key] += area.counts[key];
    retired += area.retired;
    notes.push(...area.doubts);
    if (area.prose) {
      prose++;
      notes.push(`${place}: ${area.prose} caracteres de texto corrido ficaram em "Estado atual"; continuam aparecendo na leitura, e o reescrever.mjs os transforma em regras`);
    }
    if (area.others.length) own.push({ name, place, titles: area.others });
  }
  if (own.length > 6) notes.push(`${own.length} áreas têm seções próprias em texto corrido. Ficaram como estavam: a leitura mostra o trecho que fala do pedido, com as linhas, e o reescrever.mjs as transforma em regras`);
  else for (const { place, titles } of own) notes.push(`${place}: seções próprias mantidas: ${titles.join(', ')}`);
  if (retired) notes.push(`${plural(retired, 'decisão já substituída saiu', 'decisões já substituídas saíram')} das áreas; continuam no git`);

  // Se a constituição voltou numa branch antiga, só o que ela tem de novo entra: o resto já está na área, talvez reescrito.
  const migrated = (file) => (done && manifest.migrado_de ? toPortuguese(git('show', `${manifest.migrado_de}:${file}`).stdout ?? '') : '');
  const oldPrinciples = new Set(readPrinciples(migrated('docs/CONSTITUTION.md')).map(({ text }) => text));
  // E o que o lado da v5 já dizia no último merge, mesmo reescrito depois da migração, não foi a branch antiga que trouxe.
  const ours = (done ? git('log', '-1', '--merges', '--format=%P').stdout.trim().split(' ') : []).filter((side) => side && /"schema":\s*"sdd-5"/.test(git('show', `${side}:docs/.spec-system.json`).stdout ?? ''));
  const oldFlows = new Set([migrated('docs/ARCHITECTURE.md'), ...ours.map((side) => toPortuguese(git('show', `${side}:docs/ARCHITECTURE.md`).stdout ?? ''))].flatMap((text) => readArchitecture(text).flows));
  const principles = readPrinciples(read('docs/CONSTITUTION.md')).filter(({ text }) => !oldPrinciples.has(text));
  const flows = architecture.flows.filter((flow) => !oldFlows.has(flow));
  if (principles.length || flows.length) {
    const file = `docs/features/${PROJECT_AREA}.md`;
    const base = (writes.get(file) ?? read(file)) || `# Feature: ${PROJECT_AREA}\n\n**Keywords:** ${PROJECT_AREA}, princípio, regra geral\n**Arquivos principais:**\n**Resumo:** O que vale no projeto inteiro.\n\n## Regras vigentes\n\n## Decisões arquiteturais ativas\n`;
    const sections = splitSections(base);
    const used = new Set([...base.matchAll(/^- \*\*([a-z0-9-]+)\*\*/gm)].map(([, slug]) => slug));
    const add = (pattern, title, lines) => {
      if (!lines.length) return;
      if (!sections.some((section) => section.title && pattern.test(section.title))) sections.push({ title, lines: [] });
      const section = sections.find((item) => item.title && pattern.test(item.title));
      section.lines = [...section.lines.join('\n').trimEnd().split('\n'), ...lines, ''];
    };
    add(/^Regras/, 'Regras vigentes', principles.map((item) => entry(used.has(item.slug) ? freeSlug(used, item.slug) : (used.add(item.slug), item.slug), item.text)));
    add(/^Decis/, 'Decisões arquiteturais ativas', flows.map((flow) => entry(freeSlug(used, `fluxo ${flow}`), flow)));
    if (done) notes.push(`${file}: a branch trouxe ${[principles.length && plural(principles.length, 'princípio novo', 'princípios novos'), flows.length && plural(flows.length, 'fluxo novo', 'fluxos novos')].filter(Boolean).join(' e ')}. Se algum só reescreve o que já estava lá, deixe um`);
    writes.set(file, joinSections(sections));
    total.regras += principles.length;
    total.decisões += flows.length;
  }

  // Backlog: cada SPEC planejada vira um pedido guardado, com a ordem e as dependências que já tinha.
  const future = list('docs/future').filter((item) => item.isDirectory() && SPEC_DIR.test(item.name)).map(({ name }) => name).concat(open);
  const slugOf = new Map();
  const stored = walk('docs/future').filter((file) => /^docs\/future\/[^/]+\.md$/.test(file)).map((file) => [path.posix.basename(file, '.md'), /^Id na versão antiga: (\S+)$/m.exec(read(file))?.[1]]);
  const taken = new Set(stored.map(([slug]) => slug));
  for (const [slug, id] of stored) if (id) slugOf.set(id, slug);
  const moved = new Map();
  // Quem apontava para a constituição e para os mapas passa a apontar para onde o conteúdo foi.
  if (exists(`docs/features/${PROJECT_AREA}.md`) || writes.has(`docs/features/${PROJECT_AREA}.md`)) moved.set('docs/CONSTITUTION.md', `docs/features/${PROJECT_AREA}.md`);
  moved.set('docs/TAXONOMY.md', 'docs/INDEX.md');
  if (!architecture.loose.length) moved.set('docs/ARCHITECTURE.md', 'docs/INDEX.md');
  for (const id of future) {
    const dir = `docs/${open.includes(id) ? 'active' : 'future'}/${id}`;
    if (!slugOf.has(id)) slugOf.set(id, freeSlug(taken, id.replace(/^SPEC-\d{8}-\d{4}-?/, '').replace(/-/g, ' ') || id));
    const demand = `docs/future/${slugOf.get(id)}`;
    for (const place of [dir, ...['main', 'state', 'memory', 'digest'].map((name) => `${dir}/${name}.md`)]) moved.set(place, `${demand}.md`);
    moved.set(`${dir}/journal.md`, `${demand}.md`);
    for (const file of walk(dir)) {
      const name = file.slice(dir.length + 1);
      if (!goesAlong(name, () => read(file))) continue;
      moves.push([file, `${demand}/${name}`]);
      moved.set(file, `${demand}/${name}`);
      for (let folder = path.posix.dirname(name); folder !== '.'; folder = path.posix.dirname(folder)) moved.set(`${dir}/${folder}`, `${demand}/${folder}`);
    }
  }
  const archived = list('docs/archive').filter((item) => item.isDirectory() && SPEC_DIR.test(item.name)).map(({ name }) => name);
  /** A SPEC de que uma citação fala: pelo nome inteiro ou, se só ela tem aquela data e hora, pelo começo. */
  const known = [...slugOf.keys(), ...archived];
  const specOf = (cited) => {
    if (known.includes(cited)) return cited;
    const near = known.filter((id) => SPEC.exec(id)[0] === SPEC.exec(cited)[0]);
    return near.length === 1 ? near[0] : null;
  };
  const nameDemands = (text, file) => text.replace(CITED, (whole, fence, offset) => {
    const cited = /^`?(SPEC-\d{8}-\d{4}[\w-]*)`?$/.exec(whole)?.[1];
    const id = cited && specOf(cited);
    if (!id || !slugOf.has(id)) return whole;
    // "(SPEC-…)" no fim de uma regra é a origem dela, num formato que o specctl lê.
    if (/^- \*\*.*\($/.test(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset)) && /^\)(?:\n|$)/.test(text.slice(offset + whole.length))) return whole;
    const place = `docs/future/${slugOf.get(id)}.md`;
    return place === file ? slugOf.get(id) : `[${slugOf.get(id)}](${path.posix.relative(path.posix.dirname(file), place)})`;
  });
  /** Quem apontava para a pasta de uma SPEC planejada, ou a citava pelo id, passa a apontar para a demanda. */
  const settle = (text, from, file) => {
    const linked = rebase(text, from, file, moved, exists).replace(OLD_PATH, (whole, cited) => (slugOf.has(specOf(cited)) ? `docs/future/${slugOf.get(specOf(cited))}.md` : whole));
    return isLiving(file) ? nameDemands(linked, file) : linked;
  };
  const depends = new Map();
  const elsewhere = new Map();
  // O programa continua em docs/programs, agora com a lista refeita pelo specctl. A demanda leva o nome dele, a posição na lista e as dependências.
  const programOf = new Map();
  const position = new Map();
  const discarded = list('docs/discard').map(({ name }) => name);
  const programs = [];
  for (const file of walk('docs/programs').filter((name) => name.endsWith('.md') && readOld(name).split('\n').some((line) => PROGRAM_LINE.test(line)))) {
    const base = path.posix.basename(file, '.md');
    const name = /^[a-z0-9][\w-]*$/.test(base) ? base : slugify(base, 8);
    const closed = [];
    for (const line of readOld(file).split('\n')) {
      const [, elsewhereToo, cited, needs] = PROGRAM_LINE.exec(line) ?? [];
      const owner = cited && !elsewhereToo && specOf(cited);
      if (!owner) continue;
      programOf.set(owner, name);
      if (slugOf.has(owner)) position.set(owner, position.size + 1);
      else closed.push(owner.slice(19));
      for (const item of needs.split(',').map((part) => part.trim())) {
        const other = SPEC_FULL.exec(item)?.[0];
        if (!other) continue;
        const target = /^[\w.-]+:SPEC-/.test(item) ? elsewhere : depends;
        target.set(owner, [...(target.get(owner) ?? []), target === elsewhere ? item : other]);
      }
    }
    const place = `docs/programs/${name}.md`;
    const own = programText(readOld(file), (id) => Boolean(specOf(id)) || discarded.includes(id)) || `# Programa: ${name}`;
    // As marcas e a linha das fechadas são as que o specctl refaz: o "lint --fix" da instalação completa a lista.
    writes.set(place, `${rebase(own, file, place, moved, exists)}\n\n<!-- sdd:programa: lista refeita pelo specctl; escreva fora das marcas -->\n\n${closed.length ? `Fechadas na versão antiga (${closed.length}): ${unique(closed).sort().join(', ')}\n\n` : ''}<!-- /sdd:programa -->\n`);
    if (place !== file) removals.push(file);
    programs.push(place);
  }
  if (programs.length) notes.push(`programas mantidos, com a lista agora feita pelo specctl: ${programs.join(', ')}`);
  const roadmap = roadmapText(read('docs/ROADMAP.md'));
  if (roadmapSaysMore(roadmap)) {
    const place = exists('docs/guides/roadmap.md') ? 'docs/guides/roadmap-v4.md' : 'docs/guides/roadmap.md';
    moved.set('docs/ROADMAP.md', place);
    // Link para arquivo que sai nesta migração não abre mais nada: fica só o texto dele.
    const text = rebase(roadmap, 'docs/ROADMAP.md', place, moved, exists).replace(/\[([^\]]+)\]\(([^)#\s]+)[^)]*\)/g, (whole, label, href) => (OLD_FILES.includes(path.posix.join('docs/guides', href)) ? label : whole));
    writes.set(place, `${text.trimEnd()}\n\n> Da versão antiga. A ordem e as dependências que valem agora estão em docs/programs e em cada demanda de docs/future. Leve o que ainda vale para a demanda ou a área, e apague este arquivo.\n`);
    notes.push(`o que docs/ROADMAP.md dizia além da ordem foi para ${place}. É texto antigo, e parte pode estar vencida: leve o que ainda vale para a demanda ou a área, e apague o arquivo`);
  }
  /** A demanda guardada mudou aqui e na branch antiga: junta as duas. `old` é a SPEC de antes da migração, convertida agora; sem ela, vale o texto que a migração escreveu. */
  const reconcile = (place, stored, fresh, old) => {
    const first = git('log', '--diff-filter=A', '--format=%H', '--', place).stdout.trim().split('\n').pop();
    const written = first ? normalize(git('show', `${first}:${place}`).stdout ?? '') : '';
    const base = old || written;
    if (base && base.trim() === fresh.trim()) return stored;
    if (written && written.trim() === stored.trim()) return fresh;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-demanda-'));
    try {
      const files = [stored, base, fresh].map((text, index) => {
        const file = path.join(dir, String(index));
        fs.writeFileSync(file, `${text.trimEnd()}\n`);
        return file;
      });
      const merged = base ? git('merge-file', '-p', ...files) : { status: 1 };
      notes.push(merged.status === 0
        ? `${place}: mudou aqui e na branch antiga, e as duas mudanças ficaram. Confira no git diff`
        : `${place}: mudou aqui e na branch antiga, no mesmo trecho, e vale o texto da branch. Confira no git diff o que estava aqui e traga de volta o que ainda serve`);
      return merged.status === 0 ? merged.stdout : fresh;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const order = withoutComments(read('docs/ROADMAP.md')).split('\n').map((line) => /^\s*(?:\d+[.)]|[-*])\s*(SPEC-\d{8}-\d{4}[\w-]*)/.exec(line)?.[1]).filter(Boolean).map(specOf);
  for (const id of future) {
    const dir = `docs/${open.includes(id) ? 'active' : 'future'}/${id}`;
    const place = `docs/future/${slugOf.get(id)}.md`;
    // A demanda que já estava aqui sabe a ordem e as dependências que vieram do programa; a branch antiga, não.
    const stored = done ? read(place) : '';
    const storedField = (name) => new RegExp(`^(?:- )?\\*\\*${name}:\\*\\* (.+)$`, 'm').exec(stored)?.[1] ?? '';
    /** A demanda que a pasta da SPEC vira. A pasta pode ser a de hoje ou a de um commit: `names` são os arquivos dela, e `get` os lê. */
    const convert = ({ names, get, isOpen }, warn = () => {}) => {
      const main = get('main.md');
      const declared = /^\*\*Depende de(?::\*\*|\*\*:)(.*)$/m.exec(main)?.[1].match(new RegExp(SPEC_FULL, 'g')) ?? [];
      const cited = unique([...(depends.get(id) ?? []), ...declared]);
      const needs = unique(cited.map(specOf).filter(Boolean));
      const lost = cited.filter((other) => !specOf(other));
      if (lost.length) warn(`${place} dependia de ${lost.join(', ')}, que não achei ou que mais de uma SPEC pode ser. Confira e complete o "Depende de"`);
      const before = storedField('Depende de').split(',').map((item) => item.trim()).filter(Boolean);
      const waits = unique([...needs.map((other) => slugOf.get(other)).filter(Boolean), ...before]);
      const built = unique([...needs.filter((other) => archived.includes(other)), ...storedField('Depende de SPEC já encerrada').split(',').map((item) => item.trim().replace('docs/archive/', '')).filter(Boolean)]);
      const along = names.filter((name) => goesAlong(name, () => get(name)));
      const extras = names.filter((name) => name.endsWith('.md') && !/(?:^|\/)(?:main|journal|state|memory|digest)\.md$/.test(name) && !along.includes(name)).map((name) => ({ name, text: get(name) }));
      const text = futureText({ main, id, extras, depends: waits, built, order: order.indexOf(id) + 1 || position.get(id) || Number(storedField('Ordem')) || null, kept: along.length > 0, program: programOf.get(id) ?? (storedField('Programa') || null) ?? /^\*\*Programa(?::\*\*|\*\*:)\s*([a-z0-9][\w-]*)/m.exec(main)?.[1] ?? null, notes: researchNotes({ memory: get('memory.md'), journal: get('journal.md'), state: get('state.md') }), open: isOpen });
      return settle(elsewhere.has(id) ? `${text}\nEspera também, em outro repositório: ${elsewhere.get(id).join(', ')}.\n` : text, `${dir}/main.md`, place);
    };
    const fresh = convert({ names: walk(dir).map((file) => file.slice(dir.length + 1)), get: (name) => readOld(`${dir}/${name}`), isOpen: open.includes(id) }, (note) => notes.push(note));
    const asWas = () => {
      const was = manifest.migrado_de ? git('ls-tree', '-r', '--name-only', manifest.migrado_de, `docs/future/${id}/`, `docs/active/${id}/`).stdout.split('\n').filter(Boolean) : [];
      const home = was.find((file) => file.endsWith(`/${id}/main.md`))?.slice(0, -'main.md'.length);
      return home ? convert({ names: was.filter((file) => file.startsWith(home)).map((file) => file.slice(home.length)), get: (name) => (was.includes(home + name) ? migrated(home + name) : ''), isOpen: home.startsWith('docs/active/') }) : '';
    };
    writes.set(place, stored ? reconcile(place, stored, fresh, asWas()) : fresh);
    removals.push(dir);
  }
  const seen = new Set(done && manifest.migrado_de ? git('ls-tree', '-d', '--name-only', manifest.migrado_de, 'docs/archive/').stdout.split('\n').map((dir) => path.posix.basename(dir)) : []);
  const pending = 'docs/future/aceitos-incompletos.md';
  const archiveLink = (id) => `[${id}](../archive/${id}/main.md)`;
  const carried = new Map();
  const groups = new Map();
  for (const item of archived.filter((id) => !seen.has(id)).flatMap((id) => readAccepted(id, readOld(`docs/archive/${id}/main.md`)))) {
    // O que foi levado para outra SPEC está nela: aqui, seria pedido duas vezes.
    const target = item.to && specOf(item.to);
    if (target && target !== item.id) {
      carried.set(target, (carried.get(target) ?? 0) + 1);
      continue;
    }
    const text = item.to ? `${item.text} → ${item.to}` : item.text;
    // O mesmo critério, aceito de novo em cada SPEC que o herdou, muda só no id que cita.
    const same = text.replace(/SPEC(?:-\d{8}-\d{4}[\w-]*| de origem)/g, 'SPEC').toLowerCase();
    groups.set(same, [...(groups.get(same) ?? []), { ...item, text }]);
  }
  const accepted = [...groups.values()].map((same) => (same.length === 1
    ? `- ${same[0].text} (${archiveLink(same[0].id)}): ${same[0].quote}`
    : `- ${same.at(-1).text} (aceito ${same.length} vezes): ${same.map(({ id, quote }) => `${archiveLink(id)}, ${quote}`).join('; ')}`));
  if (accepted.length && exists(pending)) {
    const before = read(pending).trimEnd();
    writes.set(pending, `${[before, ...accepted.filter((line) => !before.includes(line))].join('\n')}\n`);
  } else if (accepted.length) {
    const gone = [...carried].map(([id, count]) => `${count} em ${slugOf.has(id) ? `[${slugOf.get(id)}](${slugOf.get(id)}.md)` : archiveLink(id)}`);
    writes.set(pending, `# Critérios aceitos incompletos na versão antiga\n\nSPECs que o usuário aceitou fechar sem estes critérios, com a frase dele. Parte pode ter sido cumprida depois: confirme com ele quais ainda interessam antes de abrir uma SPEC.\n\n${gone.length ? `Os que foram levados para outra SPEC estão nela, e não aqui: ${gone.join(', ')}.\n\n` : ''}${accepted.join('\n')}\n`);
  }

  for (const file of ['CLAUDE.md', 'AGENTS.md']) {
    if (!exists(file) || done) continue;
    const text = cleanEntry(readOld(file));
    writes.set(file, text);
    const stale = splitSections(text).filter(({ title, lines }) => title && /\b(?:state|memory|journal)\.md\b|docs\/(?:RULES|active)|(?:lint|audit)-docs|generate-index/.test(lines.join('\n'))).map(({ title }) => title);
    if (stale.length) notes.push(`${file}: ${plural(stale.length, 'seção ainda fala', 'seções ainda falam')} do processo antigo; acerte ou tire: ${stale.join(', ')}`);
  }
  if (exists('docs/RULES.md')) notes.push('docs/RULES.md saiu, porque descreve o processo antigo. Se tinha regra do próprio projeto, leve-a para docs/features/projeto.md (git show HEAD:docs/RULES.md)');
  const gone = ['lint-docs.sh', 'audit-docs.sh', 'generate-index.sh'].filter((name) => exists(`scripts/${name}`));
  const users = gone.length ? git('grep', '-lF', ...gone.flatMap((name) => ['-e', name]), '--', ':!docs', ...gone.map((name) => `:!scripts/${name}`), ':!CLAUDE.md', ':!AGENTS.md').stdout.split('\n').filter(Boolean) : [];
  if (users.length) notes.push(`${gone.join(', ')} saíram de scripts/, e ainda são citados em: ${users.join(', ')}. No lugar deles, a v5 usa "node scripts/specctl.mjs lint"`);

  removals.push(...OLD_FILES.filter(exists), ...OLD_RULES.map((name) => `docs/rules/${name}.md`).filter(exists));
  // O aviso de uma SPEC que está em outra branch continua valendo na v5; os outros descrevem o que já acabou ou está aqui.
  // Na v4 a pasta dela seguia em docs/future da principal até o merge: estar lá não quer dizer que está parada.
  if (exists('docs/claims')) {
    const here = (id) => ['active', 'archive', 'discard'].some((phase) => exists(`docs/${phase}/${id}`));
    const claimed = fs.readdirSync(at('docs/claims')).filter((name) => /^SPEC-.*\.md$/.test(name));
    const flying = claimed.filter((name) => !here(name.slice(0, -3)));
    removals.push(...claimed.filter((name) => !flying.includes(name)).map((name) => `docs/claims/${name}`));
    if (flying.length) notes.push(`em desenvolvimento em outra branch, com o aviso mantido em docs/claims: ${flying.map((name) => name.slice(0, -3)).join(', ')}. Alguma já parou? Apague o aviso dela, e a demanda volta a ficar livre`);
  }
  if (exists('docs/ARCHITECTURE.md')) {
    if (!architecture.loose.length) removals.push('docs/ARCHITECTURE.md');
    else if (!done) notes.push('docs/ARCHITECTURE.md ficou: além do mapa, tem texto seu. O mapa já foi para as áreas');
  }
  const ownRules = walk('docs/rules').filter((file) => !removals.includes(file));
  if (ownRules.length && !done) notes.push(`regras de processo que não eram do kit ficaram: ${ownRules.join(', ')}. O que valer para o projeto, leve para docs/features/${PROJECT_AREA}.md`);
  if (/specctl/.test(read('.claude/commands/spec.md'))) removals.push('.claude/commands/spec.md');
  const stayed = [];
  const digest = (file) => crypto.createHash('sha256').update(read(file)).digest('hex').slice(0, 12);
  const units = unique(Object.keys(OLD_PIPELINE).map((file) => (file.startsWith('skills/') ? file.split('/').slice(0, 2).join('/') : file)));
  for (const [home, unit] of ['.claude', '.agents', '.kiro'].flatMap((folder) => units.map((name) => [folder, name]))) {
    const place = `${home}/${unit}`;
    if (!exists(place)) continue;
    const files = isDir(place) ? walk(place).filter((file) => !file.endsWith('/.gitkeep')) : [place];
    if (files.every((file) => OLD_PIPELINE[file.slice(home.length + 1)] === digest(file))) removals.push(place);
    else stayed.push(place);
  }

  if (stayed.length && !done) notes.push(`${stayed.join(', ')} ${stayed.length === 1 ? 'ficou, porque não é igual' : 'ficaram, porque não são iguais'} ao que a v4.1 instalava. A v5 não usa; apague se não quiser mais`);
  if (accepted.length) moved.set('docs/DEFERRED.md', pending);

  // Quem apontava para a pasta de uma SPEC planejada, ou para um arquivo que saiu, passa a apontar para onde o conteúdo está.
  {
    const stays = (file) => file && !removals.some((item) => file === item || file.startsWith(`${item}/`));
    const citing = git('grep', '-lE', '(future|active)/SPEC-[0-9]{8}-[0-9]{4}|\\]\\((\\.\\./)+SPEC-[0-9]{8}|\\]\\([^)]*(CONSTITUTION|TAXONOMY|ARCHITECTURE|DEFERRED)\\.md').stdout.split('\n').filter(stays);
    // Numa branch antiga trazida depois, só o que ela trouxe: o resto do projeto já passou por aqui.
    const naming = done ? [] : git('grep', '-lE', 'SPEC-[0-9]{8}-[0-9]{4}', '--', '*.md').stdout.split('\n').filter(stays);
    const places = unique([...citing, ...naming.filter(isLiving), ...writes.keys()].filter((file) => file.endsWith('.md')));
    let fixed = 0;
    for (const file of places) {
      const before = writes.get(file) ?? read(file);
      const after = settle(before, file, file);
      if (after === before) continue;
      writes.set(file, after);
      fixed++;
    }
    if (fixed) notes.push(`${plural(fixed, 'arquivo citava', 'arquivos citavam')} SPEC planejada ou documento que mudou de lugar: os links agora levam a docs/future/<nome>.md e à área que ficou com o conteúdo`);
    for (const [from, to] of moves.filter(([file]) => file.endsWith('.md'))) {
      const text = read(from);
      const after = rebase(text, from, to, moved, exists);
      if (after !== text) writes.set(to, after);
    }
    const apart = naming.filter((file) => !file.startsWith('docs/') && !isLiving(file) && !/^\.(?:claude|agents|codex|kiro)\/|(?:^|\/)evidence\//.test(file) && nameDemands(read(file), file) !== read(file));
    if (apart.length) notes.push(`citam SPEC planejada pelo id antigo, fora de docs/, e ficaram como estavam: ${apart.join(', ')}. A busca ainda acha a demanda por ele, que está no fim dela`);
    // Prova guardada em docs é registro do que rodou: não se mexe nem se aponta.
    const code = done ? [] : citing.filter((file) => !file.endsWith('.md') && !file.startsWith('docs/'));
    if (code.length) notes.push(`o caminho antigo de SPEC planejada ainda aparece fora de documentação: ${code.join(', ')}. Acerte o que for lido por programa ou por pessoa; fixture de teste e histórico ficam`);
  }

  const stale = [...writes].filter(([file]) => /^docs\/(?:future\/[^/]+|programs\/.+|guides\/roadmap[^/]*)\.md$/.test(file) || file === `docs/features/${PROJECT_AREA}.md`).flatMap(([file, text]) => {
    const terms = new Map();
    for (const [index, line] of text.split('\n').entries()) {
      for (const term of [...(line.match(OLD_TERMS) ?? []), ...(OLD_COMMAND.exec(line) ?? [])]) terms.set(term, unique([...(terms.get(term) ?? []), index + 1]));
    }
    return terms.size ? [`${file}: ${[...terms].map(([term, lines]) => `"${term}" (${lines.length === 1 ? 'linha' : 'linhas'} ${lines.join(', ')})`).join(', ')}`] : [];
  });
  if (stale.length) notes.push(`texto do processo antigo em documento que continua valendo. Troque pelo que ele quer dizer hoje, ou tire: ${stale.join('; ')}`);
  const keys = done ? [] : [...(writes.get(`docs/features/${PROJECT_AREA}.md`) ?? '').matchAll(/^- \*\*([a-z0-9-]+)\*\*/gm)].map(([, slug]) => slug);
  if (!done && total.regras + total.decisões) notes.push(`as chaves saíram do começo de cada texto, e os testes vão citá-las. O reescrever.mjs as refaz; sem ele, troque antes do primeiro uso as que não dizem o assunto${keys.length ? `. Em docs/features/${PROJECT_AREA}.md: ${keys.join(', ')}` : ''}`);

  const old = manifest.commands ?? {};
  const commands = Object.fromEntries(Object.entries({ suite: old.test, tipos: old.typecheck, lint: old.lint }).filter(([, value]) => value));
  if (old.e2e) notes.push(`a v4 tinha um comando e2e separado: \`${old.e2e}\`. Se ele deve rodar em todo fechamento, junte à suíte em docs/.spec-system.json`);
  // Só interessa a branch com commit que ainda não está aqui e com SPEC que aqui não encerrou.
  const over = new Set([...archived, ...discarded]);
  const hasOpenSpec = (ref) => git('ls-tree', '-d', '--name-only', ref, 'docs/active/').stdout.split('\n').map((dir) => path.posix.basename(dir)).some((name) => SPEC_DIR.test(name) && !over.has(name));
  const refs = git('for-each-ref', '--format=%(refname)', '--no-merged=HEAD', 'refs/heads', 'refs/remotes').stdout.split('\n').filter((ref) => ref && !ref.endsWith('/HEAD'));
  const here = git('symbolic-ref', '-q', '--short', 'HEAD').stdout.trim();
  const busy = unique(refs.filter(hasOpenSpec).map((ref) => ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, ''))).filter((name) => name !== here);
  if (busy.length && !done) notes.push(`há SPEC em andamento em outras branches: ${busy.join(', ')}. Feche cada uma com a versão antiga antes de trazer esta migração para elas; ou traga a migração e rode lá "migrar.mjs --restos" e "reescrever.mjs preparar --ramo <branch>"`);

  const gateText = read(GATE);
  const keepGate = Boolean(gateText) && !OLD_GATES.includes(digest(GATE));
  if (keepGate && !done) {
    const wrong = gateText.split('\n').flatMap((line, index) => (!/^\s*#/.test(line) && OLD_COMMAND.test(line) ? [index + 1] : []));
    notes.push(`${GATE} ficou, porque foi ajustado pelo projeto.${wrong.length ? ` ${wrong.length === 1 ? 'A linha' : 'As linhas'} ${wrong.join(', ')} ${wrong.length === 1 ? 'chama' : 'chamam'} o que a v5 não tem.` : ''} O passo que a v5 usa no PR, com BASE igual a github.event.pull_request.base.sha: node scripts/specctl.mjs lint --ci --base "$BASE"`);
  }
  // Hook que passa por um script do projeto e chega ao specctl antigo: o comando que ele pede não existe mais.
  const wrappers = new Set(done ? [] : git('grep', '-lF', 'specctl', '--', '*.mjs', '*.cjs', '*.js', '*.ts', '*.sh', '*.ps1', '*.py', ':!docs').stdout.split('\n').filter((file) => file && file !== 'scripts/specctl.mjs').map((file) => path.posix.basename(file)));
  const hookAntigo = (hook) => [...hookText(hook).matchAll(/[\w.-]+\.(?:[cm]?js|ts|sh|ps1|py)\b/g)].some(([name]) => wrappers.has(name));
  for (const file of ['.claude/settings.json', '.codex/hooks.json']) {
    let hooks = {};
    try {
      hooks = JSON.parse(read(file) || '{}').hooks ?? {};
    } catch {
      continue; // quem recusa o arquivo inválido é o instalador
    }
    const through = Object.entries(hooks).flatMap(([event, entries]) => (Array.isArray(entries) ? entries : []).flatMap((item) => item.hooks ?? []).filter(hookAntigo).map(() => event));
    if (through.length) notes.push(`${file}: ${plural(through.length, 'hook saiu', 'hooks saíram')}, porque ${through.length === 1 ? 'chegava' : 'chegavam'} ao specctl antigo por um script do projeto (${unique(through).join(', ')}). Os da v5 entraram no lugar. Se algum fazia outra coisa, está em git show HEAD:${file}`);
  }
  // Script, teste e CI do projeto que dependem do manifesto ou de comando antigo quebram calados.
  const mine = /^(?:docs\/|scripts\/specctl\.mjs$|CLAUDE\.md$|AGENTS\.md$|\.claude\/settings\.json$|\.codex\/hooks\.json$)/;
  const users5 = done ? [] : git('grep', '-lE', '\\.spec-system\\.json|specctl').stdout.split('\n').filter((file) => file && !mine.test(file) && file !== GATE && !/^\.(?:claude|agents)\/skills\/spec\//.test(file) && !stayed.some((item) => file === item || file.startsWith(`${item}/`)) && !removals.some((item) => file === item || file.startsWith(`${item}/`)));
  if (users5.length) notes.push(`leem docs/.spec-system.json ou chamam o specctl, e a v5 mudou os dois: ${users5.join(', ')}. No manifesto, commands virou comandos (test é suite, typecheck é tipos) e protected_branches virou ramos_protegidos; os comandos de agora estão em "node scripts/specctl.mjs help". Acerte antes de commitar`);

  const manifestAfter = done ? null : { schema: 'sdd-5', comandos: commands, migrado_de: git('rev-parse', 'HEAD').stdout.trim(), ...(manifest.protected_branches ? { ramos_protegidos: manifest.protected_branches } : {}) };
  return { version, writes, moves, keepGate, hookAntigo, removals: unique(removals), notes, total, prose, areas: places.size, future: future.length, principles: principles.length, manifest: manifestAfter };
}

export function migrate(root, { dry = false, keepOpen = false, leftovers = false } = {}) {
  const plan = planMigration(root, { keepOpen, leftovers });
  if (dry) return plan;
  for (const [from, to] of plan.moves) {
    fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true });
    fs.renameSync(path.join(root, from), path.join(root, to));
  }
  for (const item of plan.removals) {
    fs.rmSync(path.join(root, item), { recursive: true, force: true });
    const parent = path.join(root, path.dirname(item));
    if (parent !== root && fs.existsSync(parent) && !fs.readdirSync(parent).length) fs.rmdirSync(parent);
  }
  for (const [file, text] of plan.writes) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  if (plan.manifest) fs.writeFileSync(path.join(root, 'docs/.spec-system.json'), `${JSON.stringify(plan.manifest, null, 2)}\n`);
  // O workflow da v4 também chama "specctl.mjs lint", mas com opções e comandos que a v5 não tem.
  return { ...plan, installed: install(root, { trocarCi: Boolean(plan.manifest) && !plan.keepGate, manterCi: plan.keepGate, hookAntigo: plan.hookAntigo }) };
}

/** O que se perde com cada comando em branco. */
const EMPTY = { suite: 'sem ela nenhuma SPEC fecha', rapida: 'os testes sem os lentos; sem ela, o meio do trabalho roda a suíte', arquivo: 'para rodar só os testes afetados, com {arquivos}, {pastas}, {nomes} ou {cargo}', tipos: 'verificação de tipos', lint: 'lint' };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dry = args.includes('--ver');
  const root = path.resolve(args.find((arg) => !arg.startsWith('--')) ?? '.');
  try {
    const plan = migrate(root, { dry, keepOpen: args.includes('--guardar-abertas'), leftovers: args.includes('--restos') });
    console.log([
      plan.manifest ? `${dry ? 'migraria' : 'migrado'} de ${plan.version} para v5: ${root}` : `${dry ? 'converteria' : 'convertidos'} os restos do formato antigo: ${root}`,
      `  ${plural(plan.areas, 'área', 'áreas')}: ${Object.entries(plan.total).map(([name, count]) => `${count} ${name}`).join(', ')}`,
      ...(plan.principles ? [`  constituição: ${plural(plan.principles, 'princípio', 'princípios')} em docs/features/${PROJECT_AREA}.md, que entra em toda leitura`] : []),
      ...(plan.future ? [`  ${plural(plan.future, 'SPEC planejada', 'SPECs planejadas')} em docs/future`] : []),
      `  saíram: ${plan.removals.filter((item) => !item.endsWith('/.gitkeep') && !/^docs\/(?:future|active)\/SPEC-/.test(item)).join(', ') || 'nada além das pastas das SPECs planejadas'}`,
      ...(plan.moves.length ? [`  journal e provas de SPEC que não terminou: ${plural(plan.moves.length, 'arquivo', 'arquivos')} em ${unique(plan.moves.map(([, to]) => `${to.split('/').slice(0, 3).join('/')}/`)).join(', ')}`] : []),
      '  em docs/archive e docs/discard, só mudou link para o que saiu do lugar',
      ...(plan.notes.length ? ['', 'confira:', ...plan.notes.map((note) => `  - ${note}`)] : []),
      ...(plan.installed ? ['', 'comandos:', ...Object.entries(plan.installed.manifest.comandos).map(([name, value]) => `  ${name}: ${value || `(vazio: ${EMPTY[name] ?? name})`}`), `  tempo_limite_min: ${plan.installed.manifest.tempo_limite_min}. Se a suíte inteira demora mais que isso, aumente em docs/.spec-system.json`, '', plan.installed.lint, '', 'nada foi commitado: confira com git status e git diff. Para voltar atrás: git stash -u'] : []),
    ].join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
