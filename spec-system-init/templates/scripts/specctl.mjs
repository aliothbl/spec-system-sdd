#!/usr/bin/env node
/**
 * specctl: a ferramenta do SDD v5. Node >= 18, sem dependências.
 *
 * Veio trabalhar no projeto? Não leia este arquivo: são dezenas de milhares de tokens que não ajudam
 * na sua tarefa. Cada saída diz o próximo passo, e "node scripts/specctl.mjs help <comando>" traz o
 * formato e tudo o que o comando confere.
 *
 * Os MDs de docs/ são a fonte da verdade do projeto. Esta ferramenta entrega a leitura certa em
 * cada etapa, confere o contrato, roda os testes e é a única que grava estado.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VERSION = '5.0.0';
const SCHEMA = 'sdd-5';
const SELF = fileURLToPath(import.meta.url);
const TOOL = 'node scripts/specctl.mjs';
const MANIFEST = 'docs/.spec-system.json';

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const KEY = `(?:${SLUG}/)+${SLUG}`;
const SPEC_ID = /SPEC-\d{8}-\d{4}-[a-z0-9-]+/;
const ACTIONS = ['nova', 'muda', 'vale', 'remove', 'entrega'];
const CONTRACT_LINE = new RegExp(`^(?:- \\[( |x|X)\\] )?(${ACTIONS.join('|')}) ((?:${SLUG}/)*${SLUG}): +(.+)$`);
const MEMORY_LINE = new RegExp(`^- ((?:${SLUG}/)*${SLUG}) (decisão|decisao|armadilha|rejeitado|arquivos|palavras|resumo)(?: (${SLUG}))?: +(.+)$`);
const TASK_LINE = /^- T(\d+)\s+(.+)$/;

const SECTIONS = {
  rules: { title: 'Regras vigentes', match: /^Regras/i },
  decisions: { title: 'Decisões arquiteturais ativas', match: /^Decis/i },
  traps: { title: 'Gotchas', match: /^(Gotchas|Armadilhas)/i },
  rejected: { title: 'Alternativas consideradas e rejeitadas', match: /^(Alternativas|Rejeitad)/i },
};
const MEMORY_SECTION = { decisão: 'decisions', decisao: 'decisions', armadilha: 'traps', rejeitado: 'rejected' };

// ───────────────────────────────────────────── base

/** Parada esperada: a mensagem vai para quem chamou, sem pilha de erro. */
class Stop extends Error {}
const fail = (message) => {
  throw new Stop(message);
};
// Quem lê pode fechar a saída antes do fim (`| head`): o comando já fez o que tinha de fazer.
process.stdout.on('error', (error) => {
  if (error.code !== 'EPIPE') throw error;
});
const say = (...lines) => lines.flat().length && process.stdout.write(`${lines.flat().join('\n')}\n`);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const unique = (list) => [...new Set(list)];
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
const plain = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const oneLine = (text, max = 160) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
/** Duas versões de uma linha do contrato: a chave e a parte em que diferem, com um pouco do que vem antes. Cortadas pelo começo, poderiam parecer iguais. */
function whereTheyDiffer(before, after, max) {
  const [a, b] = [before, after].map((text) => text.replace(/\s+/g, ' ').trim());
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  const from = at < max / 2 ? 0 : a.lastIndexOf(' ', at - 40) + 1;
  return [a, b].map((text) => oneLine(from ? `${text.slice(0, text.indexOf(': ') + 2)}…${text.slice(from)}` : text, max));
}
/** Itens separados por vírgula. A de dentro das chaves, em "src/{a,b}.js", não separa. */
const splitList = (text) => (text ?? '').split(/,(?![^{}]*\})/).map((item) => item.replace(/`/g, '').trim()).filter(Boolean);

function now(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function findRoot(from = process.cwd()) {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, MANIFEST))) return dir;
    if (dir === path.dirname(dir)) return null;
  }
}

let root = findRoot();
/** Caminho como vai para o texto: com barras normais ele funciona em qualquer terminal, inclusive no bash do Windows. */
const shown = (file) => file.replace(/\\/g, '/');
const at = (...parts) => path.join(root, ...parts);
const exists = (file) => fs.existsSync(at(file));
const read = (file) => (exists(file) ? fs.readFileSync(at(file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n') : '');
const readJson = (file, fallback) => {
  try {
    return JSON.parse(read(file));
  } catch {
    return fallback;
  }
};

/** Grava por troca de arquivo, para nunca deixar um MD pela metade, e mantém o fim de linha que ele já usava. */
function write(file, text) {
  const target = at(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const crlf = typeof text === 'string' && fs.existsSync(target) && fs.readFileSync(target, 'utf8').includes('\r\n');
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, crlf ? text.replace(/\n/g, '\r\n') : text);
  try {
    retry(() => fs.renameSync(temporary, target));
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
const writeJson = (file, value) => write(file, `${JSON.stringify(value, null, 2)}\n`);

/** No Windows, antivírus e editores seguram arquivos por instantes. */
function retry(action, attempts = 8) {
  for (let attempt = 1; ; attempt++) {
    try {
      return action();
    } catch (error) {
      if (attempt >= attempts || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * attempt);
    }
  }
}

function git(args, { input, soft = false } = {}) {
  const result = spawnSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (result.error) fail(`git não executou: ${result.error.message}`);
  if (result.status !== 0 && !soft) fail(`git ${args[0]} falhou: ${(result.stderr || result.stdout).trim()}`);
  return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
}
const gitText = (args) => {
  const result = git(args, { soft: true });
  return result.ok ? result.out.trim() : '';
};
/** Lista separada por NUL: nomes com espaço ou acento chegam intactos. O -z vem antes de um eventual "--". */
const gitList = ([command, ...args]) => git([command, '-z', ...args]).out.split('\0').filter(Boolean);
/** Raiz do repositório e pasta .git deste checkout, inclusive em worktree. Do disco: cada processo git custa dezenas de ms no Windows. */
const repository = (() => {
  let found;
  return () => {
    for (let dir = root; !found; dir = path.dirname(dir)) {
      const candidate = path.join(dir, '.git');
      if (fs.existsSync(candidate)) found = { top: dir, dir: fs.statSync(candidate).isDirectory() ? candidate : path.resolve(dir, fs.readFileSync(candidate, 'utf8').replace(/^gitdir:\s*/, '').trim()) };
      else if (dir === path.dirname(dir)) return null;
    }
    return found;
  };
})();
const gitDir = () => repository()?.dir ?? null;
/** Guarda, fora do versionamento, pedidos do usuário, logs e suítes já aprovadas. */
const privateFile = (name) => path.join(gitDir() ?? path.join(root, '.git'), 'sdd', name);
const currentBranch = () => /^ref: refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(gitDir(), 'HEAD'), 'utf8'))?.[1].trim() ?? '';
const headCommit = () => gitText(['rev-parse', '-q', '--verify', 'HEAD']);

function manifest() {
  const value = readJson(MANIFEST, {});
  return {
    comandos: {},
    provas: [],
    ramos_protegidos: ['main', 'master'],
    aprovacao: 'autonoma',
    commit: 'automatico',
    commit_rodape: [],
    segredos_ignorar: [],
    tempo_limite_min: 20,
    ...value,
  };
}

/** "src/{a,b}.js" vira "src/a.js" e "src/b.js": o git não entende chaves num pathspec. Sem vírgula dentro, a chave é do nome. */
function openBraces(glob) {
  const [group, options] = /\{([^{}]*,[^{}]*)\}/.exec(glob) ?? [];
  return group ? options.split(',').flatMap((option) => openBraces(glob.replace(group, () => option.trim()))) : [glob];
}
/** Os padrões na forma que o git recebe. */
export const pathspecs = (globs) => globs.flatMap(openBraces).map((glob) => `:(glob)${glob}`);
function globToRegex(glob) {
  const source = glob
    .replace(/[.+^$(){}|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, (token) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[token]);
  return new RegExp(`^${source}$`);
}
const matcher = (globs) => {
  const list = globs.flatMap(openBraces).map(globToRegex);
  return (file) => list.some((regex) => regex.test(file));
};
/** Documentação e a própria ferramenta: mudam sem invalidar a suíte e não contam como código da SPEC. */
const isDocs = (file) => /^(?:docs|\.claude|\.codex|\.agents)\//.test(file) || ['CLAUDE.md', 'AGENTS.md', 'scripts/specctl.mjs', '.github/workflows/docs-gate.yml'].includes(file);
const isTest = (() => {
  let match;
  return (file) => (match ??= matcher(manifest().provas))(file) && !isDocs(file);
})();
/** Em Rust o teste mora no fim do próprio arquivo de código: de `#[cfg(test)]` em diante é teste. Devolve a linha em que ele começa. */
const testsStart = (file) => {
  if (!file.endsWith('.rs') || isTest(file) || !exists(file)) return Infinity;
  return read(file).split('\n').findIndex((line) => /^\s*#\[cfg\(test\)\]/.test(line)) + 1 || Infinity;
};

// ───────────────────────────────────────────── MDs: áreas (memória viva)

/** Divide um MD em cabeçalho e seções `## `, sem se confundir com blocos de código. */
export function splitSections(text) {
  const sections = [{ title: null, lines: [] }];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = !fenced && /^## (.+?)\s*$/.exec(line);
    if (heading) sections.push({ title: heading[1], lines: [] });
    else sections.at(-1).lines.push(line);
  }
  return sections;
}
export function joinSections(sections) {
  const body = sections.map(({ title, lines }) => {
    const text = lines.join('\n').trim();
    if (title === null) return text;
    return text ? `## ${title}\n\n${text}` : `## ${title}`;
  });
  return `${body.filter(Boolean).join('\n\n')}\n`;
}

const PASSAGE = 1_600;
/** Um MD em trechos, cada um com as suas linhas: todo título abre um, e seção comprida se divide entre parágrafos e tópicos. */
export function splitPassages(text) {
  const passages = [];
  const lines = text.split('\n');
  let section = null;
  let title = '';
  let start = 0;
  let size = 0;
  let fenced = false;
  const close = (end) => {
    while (end > start && !lines[end - 1].trim()) end--;
    while (start < end && !lines[start].trim()) start++;
    const own = lines.slice(start, end);
    if (own.slice(/^#/.test(own[0] ?? '') ? 1 : 0).join('').trim()) passages.push({ section, title, line: start + 1, end, text: own.join('\n') });
  };
  for (const [index, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = !fenced && /^(#{1,6}) (.+?)\s*$/.exec(line);
    if (heading || (!fenced && size > PASSAGE && /^(?:$|[-*|>\d])/.test(line))) {
      close(index);
      start = index;
      size = 0;
      if (heading) title = heading[2].replace(/\(?\[([^\]]+)\]\([^)]*\)\)?/g, '$1');
      if (heading && heading[1].length <= 2) section = heading[1].length === 2 ? heading[2] : null;
    }
    size += line.length;
  }
  close(lines.length);
  return passages;
}

const RULE = new RegExp(`^- \\*\\*(${SLUG})\\*\\*\\s*(?:—|:|-)\\s*(.+?)(?:\\s*\\((SPEC-\\d{8}-\\d{4}(?:-[a-z0-9-]+)?)\\))?$`);
const ruleLine = (slug, text, spec) => `- **${slug}** — ${text}${spec ? ` (${spec})` : ''}`;
const shortId = (id) => /^SPEC-\d{8}-\d{4}/.exec(id)?.[0] ?? id;
/** Como uma regra cita a SPEC de que veio: pela data e hora ou, se outra SPEC tem as mesmas, pelo id inteiro. */
const originOf = (id) => (['active', 'archive', 'discard'].some((phase) => specDirs(phase).some((other) => other !== id && shortId(other) === shortId(id))) ? id : shortId(id));

function headerField(lines, names) {
  const start = lines.findIndex((line) => names.some((name) => line.startsWith(`**${name}:**`)));
  if (start === -1) return '';
  const values = [lines[start].replace(/^\*\*[^*]+:\*\*\s*/, '')];
  for (const line of lines.slice(start + 1)) {
    if (!/^\s+- /.test(line)) break;
    values.push(line.replace(/^\s+- /, ''));
  }
  return values.filter(Boolean).join(', ').trim();
}

/** Campo opcional da área: links para o que ela tem em docs/guides e não é regra. */
export const GUIDES = 'Material de referência';

export function parseArea(name, text) {
  const sections = splitSections(text);
  const header = sections[0].lines;
  const linesOf = (kind) => sections.filter((section) => section.title && SECTIONS[kind].match.test(section.title)).flatMap((section) => section.lines);
  const rules = new Map();
  const problems = [];
  for (const line of linesOf('rules')) {
    if (!line.startsWith('- ')) continue;
    const match = RULE.exec(line);
    if (!match) problems.push(`regra sem chave: "${oneLine(line, 70)}"`);
    else if (rules.has(match[1])) problems.push(`chave repetida: ${name}/${match[1]}`);
    else rules.set(match[1], { text: match[2], spec: match[3] ?? null });
  }
  const bullets = (kind) => linesOf(kind).filter((line) => line.startsWith('- '));
  for (const field of ['Resumo', 'Keywords', 'Arquivos principais']) if (header.filter((line) => line.startsWith(`**${field}:**`)).length > 1) problems.push(`campo repetido: ${field}`);
  return {
    name,
    sections,
    rules,
    problems,
    summary: headerField(header, ['Resumo']),
    keywords: splitList(headerField(header, ['Keywords', 'Palavras'])),
    // "src/fila/" é a pasta com o que está dentro dela.
    files: splitList(headerField(header, ['Arquivos principais', 'Arquivos'])).map((file) => (file.endsWith('/') ? `${file}**` : file)),
    guides: splitList(headerField(header, [GUIDES])),
    decisions: bullets('decisions').filter((line) => !/\[(obsoleta|substitu)/.test(line)),
    traps: bullets('traps'),
    rejected: bullets('rejected'),
    legacy: sections.filter((section) => /^Estado atual/i.test(section.title ?? '')).flatMap((section) => section.lines).join('\n').trim(),
    prose: splitPassages(text).filter(({ section }) => section && !/^Specs desta feature/i.test(section) && !Object.values(SECTIONS).some(({ match }) => match.test(section))),
  };
}

/** A área mora em docs/features/<área>.md. Em projeto antigo pode estar em docs/features/<área>/main.md, e fica onde está: os links para ela continuam valendo. */
const areaFile = (name) => {
  const nested = `docs/features/${name}/main.md`;
  return !exists(`docs/features/${name}.md`) && exists(nested) ? nested : `docs/features/${name}.md`;
};
function loadAreas() {
  const areas = new Map();
  const walk = (dir, prefix) => {
    if (!exists(dir)) return;
    for (const entry of fs.readdirSync(at(dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) walk(`${dir}/${entry.name}`, `${prefix}${entry.name}/`);
      else if (/\.md$/.test(entry.name) && !/\.history\.md$/.test(entry.name)) {
        const folder = prefix.slice(0, -1);
        const name = entry.name === 'main.md' && folder && !exists(`docs/features/${folder}.md`) ? folder : `${prefix}${entry.name.slice(0, -3)}`;
        areas.set(name, parseArea(name, read(`${dir}/${entry.name}`)));
      }
    }
  };
  walk('docs/features', '');
  return areas;
}
/** A ordem em que `loadAreas` percorre as pastas: sem ela, o índice que o close grava não é o que o lint espera. */
function inFolderOrder(areas) {
  const places = [...areas].map((entry) => ({ entry, parts: areaFile(entry[0]).split('/') }));
  places.sort((a, b) => {
    const level = a.parts.findIndex((part, index) => part !== b.parts[index]);
    return level < 0 ? 0 : a.parts[level].localeCompare(b.parts[level]);
  });
  return new Map(places.map(({ entry }) => entry));
}
/** `docs/features/web/main.md` guarda a área `web`. Escrita como `web/main`, viraria uma área nova por cima daquela. */
const ownerOf = (name, areas) => (areas.has(name) ? name : name.replace(/\/main$/, ''));
/** Área opcional com o que vale no projeto inteiro (a constituição): entra em todo recorte. */
const COMMON_AREA = 'projeto';
/** Tipo dos trechos de uma área que ainda são texto corrido. */
const PROSE = 'texto';
const splitKey = (key) => [key.slice(0, key.lastIndexOf('/')), key.slice(key.lastIndexOf('/') + 1)];
const findRule = (areas, key) => {
  const [area, slug] = splitKey(key);
  return areas.get(area)?.rules.get(slug) ?? null;
};
const allKeys = (areas) => [...areas.values()].flatMap((area) => [...area.rules.keys()].map((slug) => `${area.name}/${slug}`));

function newAreaText(name, { summary = '', keywords = [], files = [] }) {
  return [
    `# Feature: ${name}`,
    '',
    `**Keywords:** ${keywords.join(', ')}`,
    `**Arquivos principais:** ${files.join(', ')}`,
    `**Resumo:** ${summary}`,
    '',
    ...Object.values(SECTIONS).flatMap(({ title }) => [`## ${title}`, '']),
  ].join('\n');
}

function buildIndex(areas) {
  const rows = [...areas.values()].map((area) => `- [${area.name}](${areaFile(area.name).slice('docs/'.length)}): ${area.summary || '(sem resumo)'}${area.keywords.length ? ` · ${area.keywords.slice(0, 8).join(', ')}` : ''}`);
  return ['# Áreas do projeto', '', '> Gerado pelo specctl a partir de `docs/features/`. Não edite.', '', ...rows, ''].join('\n');
}

// ───────────────────────────────────────────── SPEC: contrato, tarefas, estado

const specDirs = (phase) =>
  exists(`docs/${phase}`)
    ? fs.readdirSync(at(`docs/${phase}`), { withFileTypes: true }).filter((entry) => entry.isDirectory() && SPEC_ID.test(entry.name)).map((entry) => entry.name).sort()
    : [];

export function parseContractLine(line) {
  const match = CONTRACT_LINE.exec(line.trim());
  if (!match) return null;
  const [, box, action, key, rest] = match;
  const [, text, kind, how] = /^(.*?)(?:\s*\|\s*(manual|comando):\s*(.+))?$/.exec(rest);
  return { action, key, text: text.trim(), done: Boolean(box?.trim()), check: kind ? { kind, how: how.replace(/^`|`$/g, '') } : null };
}
const contractText = ({ action, key, text, check }) => `${action} ${key}: ${text}${check ? ` | ${check.kind}: ${check.kind === 'comando' ? `\`${check.how}\`` : check.how}` : ''}`;
const contractLine = (item, done = item.done) => `- [${done ? 'x' : ' '}] ${contractText(item)}`;

function parseTask(line) {
  const match = TASK_LINE.exec(line);
  if (!match) return null;
  const [title, ...fields] = match[2].split('|').map((part) => part.trim());
  const field = (name) => fields.find((part) => plain(part).startsWith(`${name}:`))?.replace(/^[^:]+:\s*/, '') ?? '';
  return {
    number: Number(match[1]),
    title,
    files: splitList(field('arquivos')),
    keys: splitList(field('regras')),
    depends: [...field('depende').matchAll(/T?(\d+)/g)].map((found) => Number(found[1])),
  };
}

function loadSpec(phase, id) {
  const dir = `docs/${phase}/${id}`;
  const sections = splitSections(read(`${dir}/main.md`));
  const head = sections[0].lines.join('\n');
  const field = (name) => new RegExp(`\\*\\*${name}:\\*\\*\\s*([^|\\n]*)`).exec(head)?.[1].trim() ?? '';
  const bodyOf = (title) => sections.find((section) => section.title && plain(section.title) === plain(title))?.lines ?? [];
  const contract = [];
  const problems = [];
  for (const line of bodyOf('Contrato')) {
    if (!line.trim() || /^\s+/.test(line) || line.startsWith('<!--')) continue;
    const item = parseContractLine(line);
    if (item) contract.push(item);
    else problems.push(`linha do contrato fora do formato: "${oneLine(line, 80)}"`);
  }
  return {
    id,
    dir,
    phase,
    sections,
    contract,
    problems,
    title: (/^# SPEC-[\w-]+:\s*(.+)$/m.exec(head)?.[1] ?? id).trim(),
    size: field('Porte').toUpperCase() || 'M',
    areas: splitList(field('Áreas') || field('Features')),
    branch: field('Branch'),
    base: field('Base'),
    depends: field('Depende de').match(new RegExp(SPEC_ID, 'g')) ?? [],
    tasks: bodyOf('Tarefas').map(parseTask).filter(Boolean),
    memory: bodyOf('Memória').filter((line) => line.startsWith('- ')),
    request: bodyOf('Pedido').map((line) => line.replace(/^>\s?/, '')).join('\n').trim(),
    text: (title) => bodyOf(title).join('\n').trim(),
    state: (name, fallback = null) => readJson(`${dir}/.estado/${name}.json`, fallback),
    save: (name, value) => writeJson(`${dir}/.estado/${name}.json`, value),
  };
}

/** Uma SPEC ativa por branch: os comandos não precisam receber o id. */
function activeSpec(flags = {}) {
  const ids = specDirs('active');
  if (flags.spec) {
    const id = ids.find((candidate) => candidate.startsWith(flags.spec) || candidate.endsWith(flags.spec));
    return id ? loadSpec('active', id) : fail(`SPEC não encontrada em docs/active: ${flags.spec}`);
  }
  if (ids.length === 0) fail(`nenhuma SPEC ativa nesta branch. Abra uma: ${TOOL} open "<título>" --size P|M|G --areas a,b`);
  if (ids.length > 1) fail(`há mais de uma SPEC ativa; escolha com --spec:\n${ids.map((id) => `  ${id}`).join('\n')}`);
  return loadSpec('active', ids[0]);
}

function saveSections(spec, replacements) {
  const sections = [...spec.sections];
  for (const [title, body] of Object.entries(replacements)) {
    const lines = body.trim().split('\n');
    const index = sections.findIndex((section) => section.title && plain(section.title) === plain(title));
    if (index >= 0) sections[index] = { title: sections[index].title, lines };
    else sections.push({ title, lines });
  }
  write(`${spec.dir}/main.md`, joinSections(sections));
  return loadSpec(spec.phase, spec.id);
}

/** Outras SPECs em voo, lidas direto das branches: o Git é o registro, ninguém preenche reserva à mão. */
const claimFile = (id) => `docs/claims/${id}.md`;

/** Avisos na branch principal: a SPEC está numa branch que este clone talvez nem tenha. Vale também o formato da v4.1. */
function claims() {
  if (!exists('docs/claims')) return [];
  const names = fs.readdirSync(at('docs/claims')).map((name) => name.replace(/\.md$/, '')).filter((name) => SPEC_ID.test(name));
  return names.map((id) => {
    const text = read(claimFile(id));
    const field = (label) => new RegExp(`^\\*\\*(?:${label}):\\*\\* *(.+)$`, 'm').exec(text)?.[1].trim() ?? '';
    const over = ['archive', 'discard'].some((phase) => exists(`docs/${phase}/${id}`));
    return { id, over, title: field('Título') || id, branch: field('Branch').replace(/^—$/, '') || 'branch não informada', since: field('Desde|Ativada em'), who: field('Quem|Owner'), areas: splitList(field('Áreas|Features')) };
  });
}

function specsInOtherBranches() {
  const seen = specsInOtherRefs();
  const announced = claims().filter((claim) => !claim.over && !exists(`docs/active/${claim.id}`));
  return [
    ...seen.filter(({ id }) => !announced.some((claim) => claim.id === id)),
    ...announced.map((claim) => ({ keys: seen.find(({ id }) => id === claim.id)?.keys ?? [], ...claim })),
  ];
}

function specsInOtherRefs() {
  const skip = new Set([currentBranch(), ...manifest().ramos_protegidos]);
  const refs = gitText(['for-each-ref', '--sort=-committerdate', '--count=60', '--format=%(refname)', 'refs/heads', 'refs/remotes'])
    .split('\n')
    .filter((ref) => ref && !ref.endsWith('/HEAD') && !skip.has(ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, '')));
  if (refs.length === 0) return [];
  const found = new Map();
  const { out } = git(['grep', '-E', '^(# SPEC-|- \\[)', ...refs, '--', 'docs/active'], { soft: true });
  for (const line of out.split('\n')) {
    const match = /^(refs\/[^:]+):(?:.*\/)?(SPEC-\d{8}-\d{4}-[a-z0-9-]+)\/main\.md:(.*)$/.exec(line);
    if (!match) continue;
    const [, ref, id, text] = match;
    if (!found.has(id)) found.set(id, { id, ref, branch: ref.replace(/^refs\/(heads|remotes)\//, ''), title: id, keys: [] });
    const spec = found.get(id);
    if (spec.ref !== ref) continue;
    if (text.startsWith('# ')) spec.title = text.replace(/^# SPEC-[\w-]+:\s*/, '');
    const item = parseContractLine(text);
    if (item) spec.keys.push({ action: item.action, key: item.key });
  }
  return [...found.values()].filter((spec) => !exists(`docs/active/${spec.id}`) && !exists(`docs/archive/${spec.id}`));
}

export function similarity(a, b) {
  const grams = (text) => new Set([...plain(text)].slice(0, -1).map((char, index, list) => char + (list[index + 1] ?? '')).concat(plain(text).slice(-2)));
  const [left, right] = [grams(a), grams(b)];
  const shared = [...left].filter((gram) => right.has(gram)).length;
  return (2 * shared) / (left.size + right.size || 1);
}
const closest = (value, options, minimum = 0.55) =>
  options.map((option) => [similarity(value, option), option]).filter(([score]) => score >= minimum).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, option]) => option);

/** Problemas de formato e de coerência do contrato com a memória das áreas. */
function contractProblems(spec, areas) {
  const problems = [...spec.problems];
  const seen = new Set();
  if (spec.contract.length === 0) problems.push('o contrato está vazio');
  for (const item of spec.contract) {
    const { action, key } = item;
    if (seen.has(key)) problems.push(`chave repetida no contrato: ${key}`);
    seen.add(key);
    if (action === 'entrega') {
      if (!item.check) problems.push(`entrega ${key}: diga como conferir, com "| manual: ..." ou "| comando: ..."`);
      continue;
    }
    if (!key.includes('/')) {
      problems.push(`${action} ${key}: a chave é area/regra`);
      continue;
    }
    const [area, slug] = splitKey(key);
    if (ownerOf(area, areas) !== area) problems.push(`${action} ${key}: a área se chama ${ownerOf(area, areas)}; "main" é só o arquivo dela. Escreva ${ownerOf(area, areas)}/${slug}`);
    const known = findRule(areas, key);
    if (action === 'nova' && known) problems.push(`nova ${key}: essa regra já existe. Use "muda" (ou "vale", se ela só se aplica aqui)`);
    if (action !== 'nova' && !known) {
      const options = closest(key, allKeys(areas));
      problems.push(`${action} ${key}: não existe na memória${options.length ? `. Parecidas: ${options.join(', ')}` : ''}`);
    }
  }
  return problems;
}

/** O que mudou no contrato depois do lacre. Redução só passa com a palavra do usuário. */
function sealChanges(spec) {
  const seal = spec.state('lacre');
  if (!seal) return null;
  const current = new Map(spec.contract.map((item) => [item.key, contractText(item)]));
  const removed = [];
  const changed = [];
  for (const { key, text } of seal.linhas) {
    if (!current.has(key)) removed.push({ key, text });
    else if (current.get(key) !== text) changed.push({ key, before: text, after: current.get(key) });
  }
  const sealed = new Set(seal.linhas.map((line) => line.key));
  return { seal, removed, changed, added: spec.contract.filter((item) => !sealed.has(item.key)) };
}

/** Lacra o contrato, ou atualiza o lacre com o que foi acrescentado. */
function sealContract(spec, areas, { reason, approval, dry } = {}) {
  const changes = sealChanges(spec);
  const lines = spec.contract.map((item) => ({ key: item.key, text: contractText(item) }));
  const before = Object.fromEntries(spec.contract.filter((item) => ['muda', 'remove'].includes(item.action)).map((item) => [item.key, findRule(areas, item.key)?.text ?? null]));
  if (!changes) {
    if (!dry) spec.save('lacre', { em: now(), aprovado: approval ?? null, linhas: lines, antes: before, emendas: [], reducoes: [] });
    return 'novo';
  }
  const { seal, removed, changed, added } = changes;
  if (removed.length) {
    fail([
      'o contrato encolheu depois do lacre:',
      ...removed.map((line) => `  - ${line.text}`),
      'Só o usuário reduz o contrato. Devolva a linha, ou registre a decisão dele:',
      `  ${TOOL} postpone <chave> --quote "<frase do usuário>"`,
    ].join('\n'));
  }
  if (changed.length && !reason) {
    fail([
      'o texto do contrato mudou depois do lacre:',
      ...changed.map((line) => `  antes:  ${line.before}\n  agora:  ${line.after}`),
      `Se é correção, registre o motivo; ele aparece no fechamento: ${TOOL} contract --reason "<por quê>"`,
    ].join('\n'));
  }
  if (dry || (!changed.length && !added.length && !approval && !reason)) return 'igual';
  spec.save('lacre', {
    ...seal,
    aprovado: approval ?? seal.aprovado,
    linhas: lines,
    antes: reason ? { ...seal.antes, ...before } : { ...before, ...seal.antes },
    emendas: [...seal.emendas, ...changed.map((line) => ({ em: now(), chave: line.key, antes: line.before, depois: line.after, motivo: reason })), ...added.map((item) => ({ em: now(), chave: item.key, antes: null, depois: contractText(item), motivo: reason ?? 'acréscimo' }))],
  });
  return changed.length ? 'emendado' : 'ampliado';
}

/** Regra mudada com o teste de antes não está provada: ele prova o que valia. Vale linha nova no trecho que cita a chave, até a próxima citação. */
function staleRules(spec, status, proofs) {
  const rules = status.filter((item) => item.action === 'muda' && item.ok);
  if (!rules.length) return [];
  const touched = diffLines(spec, unique(rules.flatMap(({ key }) => proofs.get(key).map(({ file }) => file))));
  const isFresh = ({ file, line }) => {
    const later = unique([...proofs.values()].flat().filter((place) => place.file === file && place.line > line).map((place) => place.line)).sort((a, b) => a - b);
    // Citações coladas são do mesmo teste.
    const end = later.find((next, index) => next - (later[index - 1] ?? line) > 1) ?? Infinity;
    return touched.get(file).added.some((entry) => entry.line >= line && entry.line < end);
  };
  return rules.filter(({ key }) => !proofs.get(key).some(isFresh)).map(({ key, proof }) => `${key}: a regra mudou, e o teste que a cita (${proof}) é o de antes`);
}

/** Requisito numerado do pedido que nenhuma linha cita: no PRD de quinze itens, é o que some calado. */
function forgottenRequirements(spec) {
  const ids = (text) => unique((text.match(/\bRN?F-?\d+\b/g) ?? []).map((id) => id.replace('-', '')));
  const told = ids([...spec.contract.map(contractText), spec.text('Fora'), ...spec.state('lacre', { reducoes: [] }).reducoes.map((item) => item.texto)].join('\n'));
  return unique(spec.text('Pedido').match(/\bRN?F-?\d+\b/g) ?? []).filter((id) => !told.includes(id.replace('-', '')));
}

/** Ondas de tarefas: respeita dependências e nunca põe dois donos no mesmo arquivo ao mesmo tempo. */
export function planWaves(tasks) {
  const problems = [];
  const notes = [];
  const byNumber = new Map(tasks.map((task) => [task.number, task]));
  if (byNumber.size !== tasks.length) problems.push('há duas tarefas com o mesmo número');
  for (const task of tasks) {
    if (task.files.length === 0) problems.push(`T${task.number} não declara arquivos`);
    for (const number of task.depends) if (!byNumber.has(number)) problems.push(`T${task.number} depende de T${number}, que não existe`);
  }
  const waves = [];
  const placed = new Map();
  let pending = [...tasks];
  while (pending.length && problems.length === 0) {
    const ready = pending.filter((task) => task.depends.every((number) => placed.has(number)));
    if (ready.length === 0) {
      problems.push(`dependência em círculo: ${pending.map((task) => `T${task.number}`).join(', ')}`);
      break;
    }
    const wave = [];
    for (const task of ready) {
      const clash = wave.find((other) => other.files.some((file) => task.files.includes(file)));
      if (clash) notes.push(`T${task.number} foi para depois de T${clash.number}: as duas mexem em ${task.files.filter((file) => clash.files.includes(file)).join(', ')}`);
      else wave.push(task);
    }
    waves.push(wave);
    for (const task of wave) placed.set(task.number, waves.length);
    pending = pending.filter((task) => !placed.has(task.number));
  }
  return { waves, problems, notes };
}

// ───────────────────────────────────────────── código: árvore, mudanças, provas

const isAncestor = (older, newer) => git(['merge-base', '--is-ancestor', older, newer], { soft: true }).ok;

/** Commit de onde a SPEC partiu. Se a base avançou e foi trazida para cá, vale o ponto mais novo. */
const bases = new Map();
function baseCommit(spec) {
  if (!bases.has(spec.id)) bases.set(spec.id, findBase(spec));
  return bases.get(spec.id);
}
function findBase(spec) {
  const opened = spec.state('abertura', {}).base;
  if (opened === EMPTY_TREE) return opened;
  const merged = spec.base ? gitText(['merge-base', 'HEAD', spec.base]) : '';
  if (merged && merged === opened) return opened;
  if (!opened || !isAncestor(opened, 'HEAD')) return merged || headCommit();
  return merged && isAncestor(opened, merged) ? merged : opened;
}

const blobOf = (file) => (exists(file) ? git(['hash-object', '--', file]).out.trim() : '');

/** O que já se leu do git nesta execução. Depois de rodar um comando do projeto, ou de commitar, os arquivos podem ser outros: `forget`. */
let fromGit = {};
const forget = () => {
  fromGit = {};
};
const remembered = (name, find) => (fromGit[name] ??= find());

/** O que difere do índice, num processo só: apagados (R), mudados (C) e novos (?). */
const unstaged = () =>
  remembered('unstaged', () => {
    const files = { R: [], C: [], '?': [] };
    for (const entry of gitList(['ls-files', '-t', '--deleted', '--modified', '--others', '--exclude-standard'])) files[entry[0]]?.push(entry.slice(2));
    return files;
  });
const untracked = () => unstaged()['?'];
/** Arquivos de código diferentes da base, com o que ainda não foi commitado. */
function changedFiles(spec) {
  const tracked = gitList(['diff', '--name-only', '--no-renames', '--relative', baseCommit(spec)]);
  const before = spec.state('abertura', {}).sujos ?? {};
  return unique([...tracked, ...untracked()]).filter((file) => !isDocs(file) && !(file in before && before[file] === blobOf(file))).sort();
}

/** Impressão digital do conteúdo do código. Depende só do conteúdo: é a mesma antes e depois do commit. */
const codeTree = () => remembered('codeTree', findCodeTree);
function findCodeTree() {
  const entries = new Map();
  for (const line of gitList(['ls-files', '--stage'])) {
    const [, blob, file] = /^\d+ ([0-9a-f]+) \d\t([\s\S]+)$/.exec(line);
    entries.set(file, blob);
  }
  const gone = new Set(unstaged().R);
  const dirty = unique([...unstaged().C, ...untracked()]).filter((file) => !gone.has(file) && !isDocs(file) && !file.endsWith('/'));
  if (dirty.length) {
    // --stdin-paths conta os caminhos a partir da raiz do repositório, não da pasta atual
    const prefix = path.relative(repository().top, root).replace(/\\/g, '/');
    const hashes = git(['hash-object', '--stdin-paths'], { input: dirty.map((file) => `${path.posix.join(prefix, file)}\n`).join('') }).out.trim().split('\n');
    dirty.forEach((file, index) => entries.set(file, hashes[index]));
  }
  const lines = [...entries].filter(([file]) => !gone.has(file) && !isDocs(file)).map(([file, blob]) => `${file} ${blob}`);
  return sha(lines.sort().join('\n'));
}

/** Onde cada regra é provada: a chave aparece no título do teste ou num comentário dele. */
function findProofs(areaNames) {
  const proofs = new Map();
  if (areaNames.length === 0) return proofs;
  const names = areaNames.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const token = new RegExp(`(?<![\\w/.-])((?:${names})/${SLUG})(?![\\w/-]|\\.\\w)`, 'g');
  const { out } = git(['grep', '-n', '-I', '--untracked', '-E', `(${names})/[a-z0-9]`, '--', ...pathspecs([...manifest().provas, '**/*.rs'])], { soft: true });
  for (const line of out.split('\n')) {
    const match = /^(.+?):(\d+):(.*)$/.exec(line);
    if (!match || isDocs(match[1])) continue;
    if (match[1].endsWith('.rs') && !isTest(match[1]) && Number(match[2]) < testsStart(match[1])) continue;
    for (const [, key] of match[3].matchAll(token)) {
      if (!proofs.has(key)) proofs.set(key, []);
      proofs.get(key).push({ file: match[1], line: Number(match[2]) });
    }
  }
  return proofs;
}
const areaNamesOf = (areas, spec) => unique([...areas.keys(), ...(spec?.contract ?? []).filter((item) => item.key.includes('/')).map((item) => splitKey(item.key)[0])]);

/** Situação de cada linha do contrato, calculada; caixa marcada à mão não vale nada. */
function contractStatus(spec, areas, proofs) {
  const manual = spec.state('manuais', {});
  const commands = spec.state('comandos', {});
  return spec.contract.map((item) => {
    if (item.action === 'entrega') {
      if (item.check?.kind === 'manual') return { ...item, ok: Boolean(manual[item.key]), proof: manual[item.key]?.evidencia ?? null, missing: `confira e registre: ${TOOL} prove ${item.key} "<o que você viu>"` };
      const run = commands[item.key];
      return { ...item, ok: Boolean(run?.ok) && run.comando === item.check?.how, proof: run?.ok ? `\`${run.comando}\`` : null, missing: 'o comando ainda não passou' };
    }
    const places = proofs.get(item.key) ?? [];
    if (item.action === 'remove') return { ...item, ok: places.length === 0, proof: 'nenhum teste cita a regra', missing: `ainda há teste citando a regra: ${places[0]?.file}:${places[0]?.line}` };
    return { ...item, ok: places.length > 0, proof: places[0] ? `${places[0].file}:${places[0].line}` : null, missing: `nenhum teste cita ${item.key}` };
  });
}

// ───────────────────────────────────────────── testes: escolha, execução, leitura da falha

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const COUNTERS = [
  /^(?:ℹ|#) tests (\d+)/gm, // node:test
  /^\s*Tests:?\s.*?(\d+) passed/gm, // jest, vitest
  /^(?:=+ )?(?:\d+ [a-z]+, )*(\d+) passed\b.*\bin [\d.]+s/gm, // pytest, com ou sem -q
  /^Ran (\d+) tests? in /gm, // unittest
  /test result: \w+\. (\d+) passed/g, // cargo
  /^\s*Summary \[[^\]]*\]\s+[\d/]+ tests? run: (\d+) passed/gm, // cargo-nextest
  /^ {2}(\d+) passed \([\d.]+(?:ms|s|m|h)\)$/gm, // playwright
  /^\s*(\d+) passing/gm, // mocha
  /OK \((\d+) tests?/g, // phpunit
  /^(?:\[\w+\] )?Tests run: (\d+), Failures: \d+, Errors: \d+, Skipped: \d+$/gm, // maven, linha do total
  /^(\d+) examples?, \d+ failures?/gm, // rspec
  /Passed:\s+(\d+)/g, // dotnet
  /Executed (\d+) tests?/g, // xcode
  /\+(\d+)(?: ~\d+)?: All tests passed/g, // flutter
];
const NO_TESTS = /No tests? (?:found|ran|files? found|were (?:found|executed))|collected 0 items|no tests to run/i;

/** Quantos testes a saída diz que rodaram, somando os executores da suíte; null quando o formato não é conhecido. */
export function countTests(output) {
  const found = COUNTERS.flatMap((pattern) => [...output.matchAll(pattern)]);
  if (found.length) return found.reduce((total, match) => total + Number(match[1]), 0);
  const goWithoutTests = /\[no test files\]/.test(output) && !/^(?:ok|FAIL)\s/m.test(output);
  return goWithoutTests || NO_TESTS.test(output) ? 0 : null;
}

const NOISE = /^\s*(?:✔|√|✓|ok \d+|PASS\b|\(node:\d+\)|at .*(?:node:|node_modules)|npm (?:ERR!|error)|test .+ \.\.\. (?:ok|ignored)\b|running \d+ tests?$|test result: ok\b|(?:Compiling|Checking|Finished|Running|Doc-tests|Blocking) |note: run with `RUST_BACKTRACE|$)/;
const FAILURE_SECTION = /failing tests:|Failed Tests|=+ FAILURES =+|^failures:$|^\s*● /m;
const FAILURE_MARK = /✖|✗|✕|×|not ok|\bFAIL(?:ED)?\b|AssertionError|\b\w*Error\b|error(?: TS\d+|\[|:)|panicked|Traceback/;

/** O trecho que explica a falha: os detalhes, sem testes que passaram nem pilha de bibliotecas. */
export function failureExcerpt(output, maxLines = 70, maxChars = 6000) {
  const section = FAILURE_SECTION.exec(output);
  const lines = (section ? output.slice(section.index) : output).split('\n').map((line) => line.trimEnd()).filter((line) => !NOISE.test(line));
  const first = section ? 0 : Math.max(0, lines.findIndex((line) => FAILURE_MARK.test(line)) - 1);
  const picked = [];
  let size = 0;
  for (const line of lines.slice(first, first + maxLines)) {
    size += line.length + 1;
    if (size > maxChars) break;
    picked.push(line);
  }
  const left = lines.length - first - picked.length;
  return [...picked, ...(left > 0 ? [`… mais ${plural(left, 'linha', 'linhas')} no log`] : [])];
}

function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

/** Roda um comando do projeto. A saída inteira fica num log; quem chamou recebe só o resumo. */
function runCommand(name, command) {
  const started = Date.now();
  const limit = manifest().tempo_limite_min * 60_000;
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn(forShell(command), { cwd: root, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', NODE_TEST_CONTEXT: undefined } });
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      killTree(child);
    }, limit);
    const finish = (status, extra = '') => {
      clearTimeout(timer);
      const output = Buffer.concat(chunks).toString('utf8').replace(ANSI, '').replace(/\r\n/g, '\n') + extra;
      const log = privateFile(`logs/${name}.log`);
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.writeFileSync(log, output);
      resolve({ name, command, ok: status === 0, ms: Date.now() - started, output, log });
    };
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => finish(1, `\n${error.message}\n`));
    child.on('close', (status) => finish(expired ? 1 : status, expired ? `\nError: passou do limite de ${manifest().tempo_limite_min} min e foi interrompido\n` : ''));
  });
}

const quoteArg = (file) => (/^[\w./@+=:-]+$/.test(file) ? file : `"${file}"`);
/** Pacote do Cargo dono do arquivo: o do Cargo.toml mais próximo que declara [package]. */
function cargoPackage(file) {
  for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
    const prefix = dir === '.' ? '' : `${dir}/`;
    const [, section = ''] = /^\[package\]([\s\S]*?)(?:^\[|$(?![\s\S]))/m.exec(read(`${prefix}Cargo.toml`)) ?? [];
    const name = /^name\s*=\s*"([^"]+)"/m.exec(section)?.[1];
    if (name) return { name, prefix };
    if (!prefix) return null;
  }
}
/** Seleção do Cargo por pacote: tests/x.rs é o alvo x; arquivo de src, os testes que moram no próprio código. */
function cargoSelections(files) {
  const packages = new Map();
  for (const file of files) {
    const owner = cargoPackage(file);
    if (!owner) continue;
    const target = /^tests\/([^/]+)(?:\.rs|\/main\.rs)$/.exec(file.slice(owner.prefix.length))?.[1];
    const inside = exists(`${owner.prefix}src/lib.rs`) ? '--lib' : '--bins';
    packages.set(owner.name, new Set([...(packages.get(owner.name) ?? []), target ? `--test ${target}` : inside]));
  }
  return [...packages].map(([name, targets]) => `-p ${name} ${[...targets].sort().join(' ')}`);
}

/**
 * Comando que roda só estes testes: {arquivos} são eles, {pastas} os pacotes (Go) e {nomes} as classes (Java, C#).
 * Depois de dois-pontos vai o que separa um do outro: "--tests {nomes: --tests }".
 * Com {cargo} (Rust), o comando se repete por pacote, com os alvos de cada um.
 */
export function testCommand(template, files) {
  if (template.includes('{cargo}')) return cargoSelections(files).map((selection) => template.replace('{cargo}', selection)).join(' && ');
  const lists = {
    arquivos: () => files.map(quoteArg),
    pastas: () => unique(files.map((file) => `./${path.posix.dirname(file)}`)).map(quoteArg),
    nomes: () => unique(files.map((file) => path.posix.basename(file).replace(/\.[^.]+$/, ''))),
  };
  return template.replace(/\{(arquivos|pastas|nomes)(?::([^}]*))?\}/g, (_, name, separator) => lists[name]().join(separator ?? (name === 'nomes' ? ',' : ' ')));
}
/** O cmd do Windows aceita 8 mil caracteres. Com mais testes do que cabe, vale o comando que roda tudo. */
const COMMAND_LIMIT = process.platform === 'win32' ? 8000 : 100_000;
const partialCommand = (template, files) => {
  const command = template ? testCommand(template, files) : '';
  return command.length < COMMAND_LIMIT ? command : '';
};
/** O cmd do Windows só acha "./mvnw" e "vendor/bin/phpunit" com a barra invertida. */
export const forShell = (command, platform = process.platform) => (platform === 'win32' ? command.replace(/(^|&&\s*)((?:\.\/)?[\w.-]+(?:\/[\w.-]+)*)(?=\s|$)/g, (_, before, program) => before + program.replace(/\//g, '\\')) : command);
const isSlow = (() => {
  let match;
  return (file) => (match ??= matcher(manifest().provas_lentas ?? []))(file);
})();

const HAS_TESTS = /\b(?:test|it|describe|suite|specify|testWidgets)(?:\.\w+)*\s*\(|\bdef test_|\bfunc Test|#\[(?:\w+::)?test|@Test\b|\[(?:Fact|Theory|Test|TestMethod)\b|\bRSpec\b|extends TestCase/;

/** Em Rust o módulo também é testado por dentro: arquivo de src que mudou, num pacote com teste no próprio código, conta como teste. */
function inlineTests(code) {
  const sources = code.filter((file) => file.endsWith('.rs') && /(?:^|\/)src\//.test(file) && exists(file));
  const tested = new Map();
  const hasTests = (prefix) => tested.get(prefix) ?? tested.set(prefix, Boolean(git(['grep', '-l', '--untracked', '-E', '#\\[(\\w+::)?test', '--', `:(glob)${prefix}src/**/*.rs`], { soft: true }).out.trim())).get(prefix);
  return sources.filter((file) => {
    const owner = cargoPackage(file);
    return owner && hasTests(owner.prefix);
  });
}

/** Em Rust o nome do módulo só vale junto do crate dele: `store::` há em todo lugar, `loja_nucleo::store` não. */
function rustUsers(code) {
  const modules = new Map();
  for (const file of code) {
    const owner = file.endsWith('.rs') && cargoPackage(file);
    const [, name] = (owner && /([^/]+)(?:\/mod)?\.rs$/.exec(file)) || [];
    if (!name || ['lib', 'main', 'mod', 'src'].includes(name)) continue;
    const crate = owner.name.replace(/-/g, '_');
    modules.set(crate, [...(modules.get(crate) ?? []), name]);
  }
  if (!modules.size) return [];
  const uses = [...modules].map(([crate, names]) => new RegExp(`\\b${crate}::(?:(?:\\w+::)*|\\{[^;]*?\\b)(?:${names.join('|')})\\b`));
  const { out } = git(['grep', '-l', '--untracked', '-E', `(${[...modules.keys()].join('|')})::`, '--', ...pathspecs(manifest().provas)], { soft: true });
  return out.split('\n').filter((file) => file.endsWith('.rs') && isTest(file) && uses.some((use) => use.test(read(file))));
}

/**
 * Testes que valem a pena rodar agora: provas do contrato e das áreas tocadas, testes alterados e os que importam o que mudou.
 * `near`: só as provas do contrato e os testes alterados, para quando a suíte completa vem logo depois.
 */
function affectedTests({ spec, areas, proofs, changed, near = false }) {
  const files = new Set(changed.filter((file) => isTest(file) && exists(file)));
  const addProofs = (key) => (proofs.get(key) ?? []).forEach((place) => files.add(place.file));
  for (const item of spec?.contract ?? []) addProofs(item.key);
  if (near) return [...files].filter((file) => HAS_TESTS.test(read(file)) && !isSlow(file)).sort();
  const code = changed.filter((file) => !isTest(file));
  for (const area of areas.values()) {
    if (area.files.length && code.some(matcher(area.files))) [...area.rules.keys()].forEach((slug) => addProofs(`${area.name}/${slug}`));
  }
  const support = changed.filter((file) => isTest(file) && exists(file) && !HAS_TESTS.test(read(file)));
  rustUsers(code).forEach((file) => files.add(file));
  const modules = unique([...code.filter((file) => !file.endsWith('.rs')), ...support].map((file) => path.posix.basename(file).replace(/\.[^.]+$/, ''))).filter((name) => /^[\w.-]{3,}$/.test(name) && name !== 'index');
  if (modules.length) {
    const names = modules.join('|');
    // -f -: com centenas de arquivos, o padrão não cabe na linha de comando
    const { out } = git(['grep', '-l', '--untracked', '-E', '-f', '-', '--', ...pathspecs(manifest().provas)], { input: `[/."'](${names})(\\.[a-z]+)?["']|(from|import) [A-Za-z0-9_.]*(${names})\n`, soft: true });
    out.split('\n').filter((file) => file && isTest(file)).forEach((file) => files.add(file));
  }
  const chosen = [...files].filter((file) => HAS_TESTS.test(read(file)));
  return [...chosen, ...inlineTests(code)].filter((file) => !isSlow(file)).sort();
}

const suiteCache = () => {
  try {
    return JSON.parse(fs.readFileSync(privateFile('suites.json'), 'utf8'));
  } catch {
    return {};
  }
};
function rememberSuite(key, value) {
  const entries = Object.entries({ ...suiteCache(), [key]: value }).slice(-20);
  fs.mkdirSync(path.dirname(privateFile('suites.json')), { recursive: true });
  fs.writeFileSync(privateFile('suites.json'), JSON.stringify(Object.fromEntries(entries), null, 1));
}
const checkCommands = () => {
  const { tipos, lint } = manifest().comandos;
  return [['tipos', tipos], ['lint', lint]].filter(([, command]) => command);
};
const suiteKey = (tree) => `${tree}-${sha(JSON.stringify([manifest().comandos.suite, checkCommands()]))}`;
/** A suíte completa que já passou neste mesmo conteúdo de código, se houver. */
const greenSuite = () => suiteCache()[suiteKey(codeTree())] ?? null;

const NO_COMMAND = /is not recognized as an internal or external command|não é reconhecido como um comando|command not found|: not found$|No module named|não foi encontrado o comando/im;

function describeRun(result) {
  const count = countTests(result.output);
  const empty = result.ok && result.isTest && count === 0;
  const ok = result.ok && !empty;
  const detail = empty ? 'nenhum teste rodou' : count !== null && result.isTest ? plural(count, 'teste', 'testes') : '';
  const lines = [`${result.name}: ${ok ? 'ok' : 'FALHOU'}${detail ? `, ${detail}` : ''} em ${seconds(result.ms)}`];
  if (!ok) lines.push(...failureExcerpt(result.output).map((line) => `  ${line}`), `  log inteiro: ${shown(result.log)}`);
  if (!result.ok && result.output.trim().split('\n').length <= 4 && NO_COMMAND.test(result.output)) lines.push(`  o comando não existe nesta máquina. Confira "comandos" em ${MANIFEST}: \`${result.command}\``);
  return { ...result, ok, count, lines };
}

async function runAll(commands) {
  const results = await Promise.all(commands.map(async ({ name, command, isTest: test }) => describeRun({ ...(await runCommand(name, command)), command, isTest: test })));
  forget();
  return { ok: results.every((result) => result.ok), results, lines: results.flatMap((result) => result.lines) };
}

/** Sinal de que falhou algo além de teste: formato, lint, tipos. Aí não há o que reconferir. */
const OTHER_FAILURE = /^(?:Diff in |would reformat )|\berror TS\d+|✖ \d+ problems?|^\s*\d+:\d+\s+error\s/m;
const RETRY_LIMIT = 5;

/** O que falhou numa saída do cargo, por alvo. Null se houve erro que não é de teste, ou se faltou algum nome. */
export function failedCargoTests(output) {
  const groups = [];
  let names = [];
  for (const line of output.split('\n')) {
    const [, name] = /^test (\S+)(?: - should panic)? \.\.\. FAILED$/.exec(line.trim()) ?? [];
    const [, target] = /^error: test failed, to rerun pass `([^`]+)`/.exec(line) ?? [];
    if (name) names.push(name);
    else if (target) {
      if (!names.length) return null;
      groups.push({ target, names });
      names = [];
    } else if (/^error(?:\[|:)/.test(line) && !/^error: \d+ targets? failed:/.test(line)) return null;
  }
  return groups.length && !names.length ? groups : null;
}

/** Em que arquivo mora um teste do Rust, como o git procura: `cmd::onboard::tests::x` em `--lib` fica em onboard.rs. */
function rustTestPlaces(target, name) {
  const [, file] = /--test (\S+)/.exec(target) ?? [];
  if (file) return [`*tests/${file}.rs`, `*tests/${file}/*`];
  const module = name.split('::').slice(0, -1).filter((part) => !/^tests?$/.test(part)).at(-1);
  return module ? [`*/${module}.rs`, `*/${module}/*`] : ['*src/lib.rs', '*src/main.rs', '*src/tests.rs'];
}

/** O comando que roda só o que falhou, e quais desses testes já existiam na base. Null quando não dá para isolar. */
function retryOf(output, spec, changed) {
  if (OTHER_FAILURE.test(output)) return null;
  const { arquivo } = manifest().comandos;
  const base = spec ? baseCommit(spec) : 'HEAD';
  const groups = failedCargoTests(output);
  if (groups) {
    const names = groups.flatMap((group) => group.names);
    if (names.length > RETRY_LIMIT) return null;
    const call = (target) => (arquivo?.includes('{cargo}') ? arquivo.replace('{cargo}', target) : `cargo test ${target}`);
    const old = groups.flatMap(({ target, names: tests }) => tests.filter((name) => git(['grep', '-l', '-E', `fn +${name.split('::').at(-1)} *\\(`, base, '--', ...rustTestPlaces(target, name)], { soft: true }).out.trim()));
    return { names, old, command: groups.map(({ target, names: tests }) => `${call(target)}${/ -- /.test(call(target)) ? '' : ' --'} --exact ${tests.map(quoteArg).join(' ')}`).join(' && ') };
  }
  if (!arquivo || arquivo.includes('{cargo}')) return null;
  const home = root.replace(/\\/g, '/').toLowerCase();
  const local = (word) => {
    const file = word.replace(/\\/g, '/').replace(/^file:\/+(?=[a-z]:)/i, '').replace(/^file:\/\//, '');
    return (file.toLowerCase().startsWith(`${home}/`) ? file.slice(home.length + 1) : file).replace(/^\.\//, '');
  };
  const names = unique(failureExcerpt(output, 400, 60_000).flatMap((line) => (line.match(/[\w@.:/\\-]+\.[a-z]+/gi) ?? []).map(local))).filter((file) => !path.isAbsolute(file) && exists(file) && isTest(file) && HAS_TESTS.test(read(file)));
  if (!names.length || names.length > RETRY_LIMIT) return null;
  return { names, old: names.filter((file) => !changed.includes(file) && git(['cat-file', '-e', `${base}:./${file}`], { soft: true }).ok), command: testCommand(arquivo, names) };
}

/**
 * Teste que falha no meio dos outros e passa sozinho, no mesmo código, é instável. Se já existia antes da SPEC, não é ela que o conserta:
 * sai em `unstable`, e quem chamou decide. Se nasceu nela, continua sendo falha.
 */
async function recheck(outcome, spec, changed) {
  const failed = outcome.results.filter((result) => !result.ok);
  const again = failed.length === 1 && failed[0].isTest && failed[0].count ? retryOf(failed[0].output, spec, changed) : null;
  if (!again) return outcome;
  const alone = await runAll([{ name: 'só o que falhou', command: again.command, isTest: true }]);
  const told = (line) => ({ ...outcome, lines: [...outcome.lines, line] });
  if (!alone.ok || alone.results[0].count < again.names.length) return told(`rodei só o que falhou, e falhou de novo em ${seconds(alone.results[0].ms)}: não é acaso`);
  const mine = again.names.filter((name) => !again.old.includes(name));
  if (mine.length) return told(`falhou junto com os outros e passou sozinho: ${mine.join(', ')}. É instável e é desta SPEC, então conserte: depende de ordem, de tempo ou de algo que outro teste muda`);
  const known = spec?.state('instaveis', []) ?? [];
  spec?.save('instaveis', unique([...known, ...again.names]));
  return { ...told(`falhou junto com os outros, passou sozinho e já existia antes desta SPEC: ${again.names.join(', ')}. É instável; não gaste tempo com ele agora`), unstable: again.names };
}

/** Suíte completa, com tipos e lint ao lado. Não repete o que já passou no mesmo código. */
async function fullSuite({ force = false, spec = null, changed = [] } = {}) {
  const { suite } = manifest().comandos;
  if (!suite) fail(`falta o comando da suíte em ${MANIFEST}: comandos.suite`);
  const tree = codeTree();
  const known = suiteCache()[suiteKey(tree)];
  if (known && !force) return { ok: true, reused: true, evidence: known, lines: [`suíte completa: já passou neste mesmo código às ${known.em.slice(11)} (${seconds(known.ms)}); não precisa repetir`] };
  const started = Date.now();
  const outcome = await recheck(await runAll([{ name: 'suíte completa', command: suite, isTest: true }, ...checkCommands().map(([name, command]) => ({ name, command }))]), spec, changed);
  const evidence = { em: now(), ms: Date.now() - started, testes: outcome.results[0].count, comando: suite };
  const changedMeanwhile = codeTree() !== tree;
  if (outcome.ok && !changedMeanwhile) rememberSuite(suiteKey(tree), evidence);
  if (outcome.ok && changedMeanwhile) return { ok: false, lines: [...outcome.lines, 'o código mudou enquanto a suíte rodava, então o resultado não vale. Se os próprios testes geram arquivos, ponha-os no .gitignore'] };
  if (outcome.unstable && spec && !changedMeanwhile) {
    spec.save('suite-instavel', { chave: suiteKey(tree), evidencia: { ...evidence, instaveis: outcome.unstable } });
    outcome.lines.push(`Fora isso, a suíte passou. Se nada do que você mudou mexe no que esse teste usa (variável de ambiente, estado global, porta, arquivo em comum), feche com: ${TOOL} close --flaky "<por quê>". A suíte não roda de novo`);
  }
  return { ok: outcome.ok, unstable: outcome.unstable, evidence, lines: outcome.lines };
}

/** Testes do que mudou, com tipos e lint ao lado. `whole`: não há comando para rodar só uma parte, então seria a suíte inteira. */
function changedJobs(files, changed) {
  const { arquivo, rapida, suite } = manifest().comandos;
  const jobs = checkCommands().map(([name, command]) => ({ name, command }));
  // Com {cargo}, teste de outra linguagem não tem comando próprio aqui.
  const outside = arquivo?.includes('{cargo}') ? files.filter((file) => !cargoPackage(file)) : [];
  const command = files.length > outside.length ? partialCommand(arquivo, files) : '';
  if (command) jobs.unshift({ name: `testes do que mudou (${plural(files.length - outside.length, 'arquivo', 'arquivos')})`, command, isTest: true });
  else if (files.length || changed.length) jobs.unshift({ name: rapida ? 'testes rápidos' : 'suíte completa', command: rapida || suite || fail(`falta comandos.suite em ${MANIFEST}`), isTest: true });
  return { jobs, whole: !command && !rapida, outside: command ? outside : [] };
}

/** Roda os testes do que mudou. `near`: a suíte vem logo depois, então não repete o que já passou neste código e, do que falta, roda só estes. */
async function runChanged(spec, files, changed, { near = null } = {}) {
  let { jobs, whole, outside } = changedJobs(files, changed);
  if (!jobs.length) return { ok: true, lines: ['nada mudou desde a base: não há o que testar'] };
  if (near && whole) return { ok: true, lines: [] };
  const tree = codeTree();
  const keyOf = (list) => sha(`${tree}|${list.map((job) => job.command).join('|')}`);
  if (near && spec.state('parcial') === keyOf(jobs)) return { ok: true, lines: [] };
  if (near) {
    ({ jobs, whole, outside } = changedJobs(near, changed));
    if (!near.length || whole || spec.state('parcial') === keyOf(jobs)) return { ok: true, lines: [] };
  }
  const key = keyOf(jobs);
  const outcome = await recheck(await runAll(jobs), spec, changed);
  outcome.ok ||= Boolean(outcome.unstable);
  if (spec && outcome.ok) {
    spec.save('parcial', key);
    spec.save('ritmo', outcome.results.find((result) => result.isTest)?.ms ?? 0);
  }
  if (outside.length) outcome.lines.push(`não rodei, porque comandos.arquivo só roda Rust: ${outside.join(', ')}`);
  return outcome;
}

/** Entregas com comando que ainda não passou neste código. */
function waitingDeliveries(spec, tree) {
  const saved = spec.state('comandos', {});
  return spec.contract.filter((item) => item.check?.kind === 'comando' && !(saved[item.key]?.ok && saved[item.key].arvore === tree && saved[item.key].comando === item.check.how));
}

/** Roda os comandos citados em "entrega ... | comando:" que ainda não passaram neste código. */
async function runDeliveries(spec) {
  const tree = codeTree();
  const saved = spec.state('comandos', {});
  const pending = waitingDeliveries(spec, tree);
  if (pending.length === 0) return { ok: true, lines: [] };
  const commands = unique(pending.map((item) => item.check.how));
  const outcome = await runAll(commands.map((command, index) => ({ name: `entrega-${index + 1}`, command })));
  for (const item of pending) saved[item.key] = { ok: outcome.results[commands.indexOf(item.check.how)].ok, comando: item.check.how, arvore: tree, em: now() };
  spec.save('comandos', saved);
  return { ok: outcome.ok, lines: outcome.results.flatMap((result, index) => (result.ok ? [`entrega: \`${commands[index]}\` ok em ${seconds(result.ms)}`] : [`entrega: \`${commands[index]}\``, ...result.lines])) };
}

// ───────────────────────────────────────────── conferência mecânica do diff

/** O terceiro valor marca o que também aparece em exemplo e em teste, e por isso não conta lá. */
const SECRET_PATTERNS = [
  ['chave da AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['chave privada', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['token do GitHub', /\bgh[pousr]_[A-Za-z0-9]{36}\b/],
  ['token do Slack', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['chave de API', /\b(?:sk|rk)[-_](?:live|proj|ant)[-_][A-Za-z0-9_-]{16,}/],
  ['chave do Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['token do GitHub', /\bgithub_pat_\w{50,}/],
  ['token JWT', /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{10,}/, true],
  ['endereço com senha', /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s:/@"'`<>]+:(?!(?:senha|password|pass|secret|pwd|token|x+|\*+|\.+)@)[^\s@/"'`<>${}]{4,}@(?!localhost|127\.|[\w.-]*\bexample\b)[\w-]+\.[\w.-]+/i, true],
  ['senha escrita', /(?:password|passwd|senha|secret|token|api[_-]?key)["']?\s*[:=]\s*["'](?=[^"']*\d)(?=[^"']*[a-z])[^"'\s$<{]{12,}["']/i, true],
];
const secretIn = (text, place, weakToo = true) => {
  const name = SECRET_PATTERNS.find(([, pattern, weak]) => (weakToo || !weak) && pattern.test(text))?.[0];
  return name && !manifest().segredos_ignorar.some((item) => place.includes(item) || text.includes(item)) ? name : null;
};
/** Só em texto digitado, onde esconder demais não trava ninguém: o corpo da chave privada e a senha sem aspas, como sai de um .env. */
const TYPED_SECRETS = [
  ['chave privada', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|$)/],
  ...SECRET_PATTERNS,
  ['senha', /(?<=\b[A-Z0-9_]*(?:PASSWORD|PASSWD|SENHA|SECRET|TOKEN|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*)(?![<$"'{])(?=\S*\d)[^\s"'`,;]{8,}/],
  ['senha', /(?<=(?:password|passwd|senha|secret|token|api[_-]?key)=)(?![<$"'{])(?=\S*\d)[^\s"'`,;&]{8,}/i],
];
/** O que chega digitado vira documento e commit; a senha que veio junto, não. */
function hideSecrets(text) {
  const hidden = new Set();
  const ignored = manifest().segredos_ignorar;
  let clean = text;
  for (const [name, pattern] of TYPED_SECRETS) {
    clean = clean.replace(new RegExp(pattern.source, `${pattern.flags}g`), (found) => {
      if (ignored.some((item) => found.includes(item) || item.includes(found))) return found;
      hidden.add(name);
      return `<oculto: ${name}>`;
    });
  }
  if (hidden.size) say(`tirei do texto antes de gravar: ${[...hidden].join(', ')}. Segredo fica no cofre ou no .env, não em docs/`);
  return clean;
}

/** Segredo no que o fechamento vai gravar em docs/. Numa área, só o que é novo: exemplo que já estava lá não trava ninguém. */
function secretsInDocs(writes) {
  return writes.filter(([, content]) => !content.includes('\0')).flatMap(([file, content]) => {
    const before = new Set(file.startsWith('docs/features/') ? read(file).split('\n') : []);
    const found = String(content).split('\n').map((line, index) => [index + 1, before.has(line) ? null : secretIn(line, file)]);
    return found.filter(([, name]) => name).map(([line, name]) => `${file}:${line}: parece ${name}. Tire do texto (se for exemplo, inclua em segredos_ignorar no ${MANIFEST})`);
  });
}
const FOCUSED = /\b(?:describe|it|test|context|suite)\.only\s*\(|\bf(?:it|describe)\s*\(/;
const SKIPPED = /\b(?:describe|it|test|context|suite)\.(?:skip|todo)\s*\(|\bx(?:it|describe|test)\s*\(|@pytest\.mark\.(?:skip|xfail)|@unittest\.skip|\bt\.Skip\(|@(?:Disabled|Ignore)\b|#\[ignore|\bskip:\s*true/;
const SUPPRESSED = /eslint-disable|@ts-(?:ignore|nocheck)|#\s*(?:noqa|type:\s*ignore|pylint:\s*disable|nosec)|@SuppressWarnings|(?:istanbul|c8|v8) ignore|\/\/\s*nolint/;
const ASSERTION = /\b(?:assert|expect|should|verify)\b/;

/** Caminhos em lotes que cabem na linha de comando do Windows, de 32 mil caracteres. */
function inBatches(paths, limit = 20_000) {
  const batches = [];
  let size = Infinity;
  for (const file of paths) {
    if (size + file.length > limit) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(file);
    size += file.length + 3;
  }
  return batches;
}
/** Linhas acrescentadas e removidas desde a base, por arquivo de código. */
function diffLines(spec, changed) {
  const files = new Map(changed.map((file) => [file, { added: [], removed: [], isNew: false }]));
  const scopes = changed.length ? inBatches(changed.map((file) => `:(literal)${file}`)) : [['.']];
  const out = scopes.map((scope) => git(['diff', '--no-color', '--no-renames', '--unified=0', '--relative', '--src-prefix=a/', '--dst-prefix=b/', baseCommit(spec), '--', ...scope]).out).join('');
  let entry = null;
  let line = 0;
  for (const text of out.split('\n')) {
    if (text.startsWith('diff --git ')) entry = null;
    else if (!entry && text.startsWith('--- ')) continue;
    else if (!entry && text.startsWith('+++ ')) continue;
    else if (text.startsWith('@@')) line = Number(/\+(\d+)/.exec(text)[1]);
    if (text.startsWith('diff --git ')) entry = files.get(changed.find((file) => text.endsWith(` b/${file}`))) ?? null;
    else if (entry && text.startsWith('new file mode')) entry.isNew = true;
    else if (entry && line > 0 && text.startsWith('+') && !text.startsWith('+++ b/')) entry.added.push({ line: line++, text: text.slice(1) });
    else if (entry && line > 0 && text.startsWith('-') && !text.startsWith('--- a/')) entry.removed.push(text.slice(1));
    if (text.startsWith('diff --git ')) line = 0;
  }
  for (const file of untracked().filter((name) => files.has(name))) {
    if (fs.statSync(at(file)).size > 2_000_000) continue;
    files.set(file, { added: read(file).split('\n').map((text, index) => ({ line: index + 1, text })), removed: [], isNew: true });
  }
  return files;
}

/** O que uma máquina enxerga melhor que um revisor. "bloqueia" não fecha; "explicar" fecha com motivo registrado. */
function inspectDiff(spec, changed) {
  const blocking = [];
  const explain = [];
  for (const [file, { added, removed, isNew }] of diffLines(spec, changed)) {
    const start = testsStart(file);
    const mixed = start < Infinity;
    for (const { line, text } of added) {
      const test = isTest(file) || line >= start;
      const place = `${file}:${line}`;
      if (/^(?:<{7}|>{7}) /.test(text)) blocking.push(`${place}: marca de conflito de merge`);
      if (/^\s*debugger;?\s*$/.test(text)) blocking.push(`${place}: debugger esquecido`);
      if (test && FOCUSED.test(text)) blocking.push(`${place}: teste isolado com .only esconde os outros`);
      if (test && SKIPPED.test(text)) explain.push(`${place}: teste desligado`);
      if (SUPPRESSED.test(text)) explain.push(`${place}: aviso do verificador silenciado`);
      const secret = secretIn(text, place, !test);
      if (secret) blocking.push(`${place}: parece ${secret}. Tire do código (se for exemplo, inclua em segredos_ignorar no ${MANIFEST})`);
    }
    if ((isTest(file) || mixed) && !isNew) {
      const lost = removed.filter((text) => ASSERTION.test(text)).length - added.filter(({ text }) => ASSERTION.test(text)).length;
      if (!exists(file)) explain.push(`${file}: arquivo de teste apagado`);
      else if (lost > 0) explain.push(`${file}: ficou com ${plural(lost, 'verificação', 'verificações')} a menos`);
    }
    if (isNew && !isTest(file) && /\.(?:log|tmp|har|dmp)$|(?:^|\/)(?:dump|trace)[^/]*\.(?:json|txt|sql|gz|zip)$/i.test(file)) explain.push(`${file}: parece arquivo temporário`);
    if (exists(file) && fs.statSync(at(file)).size > 5_000_000) explain.push(`${file}: arquivo com mais de 5 MB`);
  }
  return { blocking, explain };
}

// ───────────────────────────────────────────── desafio: quebrar o código de propósito e ver se algum teste percebe

const HASH_COMMENTS = /\.(?:py|rb|sh|ya?ml|ex|exs|r)$/;
const SOURCE = /\.(?:[cm]?[jt]sx?|py|go|rs|rb|php|java|kt|kts|swift|cs|dart|scala|ex|exs|vue|svelte)$/;
/** Arquivos que apagam dados ou rodam processos ficam de fora: uma condição trocada ali poderia causar dano de verdade. */
const DANGEROUS = /\b(?:rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|rimraf|rmtree|child_process|execSync|spawnSync|subprocess|os\.remove|os\.system|ProcessBuilder|RemoveAll|remove_dir_all|deleteRecursively|deleteMany|destroyAll)\b|\bDROP (?:TABLE|DATABASE)\b|\bTRUNCATE\b|\bDELETE FROM\b/i;

/** Troca textos e comentários por espaços, mantendo as posições: só o código é quebrado. */
export function maskLiterals(text, hashComments = false) {
  const OPEN = [['"""', 'tripla'], ["'''", 'tripla'], ['/*', 'bloco'], ['//', 'linha'], ...(hashComments ? [['#', 'linha']] : []), ['"', '"'], ["'", "'"], ['`', '`']];
  const CLOSE = { tripla: ['"""', "'''"], bloco: ['*/'], linha: [], '"': ['"'], "'": ["'"], '`': ['`'] };
  const blank = (part) => part.replace(/[^\n]/g, ' ');
  let out = '';
  let state = null;
  let index = 0;
  while (index < text.length) {
    let size = 1;
    if (text[index] === '\n') {
      if (['linha', '"', "'"].includes(state)) state = null;
      out += '\n';
    } else if (state === null) {
      const [mark, next] = OPEN.find(([start]) => text.startsWith(start, index)) ?? [];
      if (mark) {
        state = next;
        size = mark.length;
      }
      out += mark ? blank(mark) : text[index];
    } else {
      const end = CLOSE[state].find((mark) => text.startsWith(mark, index));
      if (end) state = null;
      size = end ? end.length : text[index] === '\\' && !['linha', 'bloco'].includes(state) ? 2 : 1;
      out += blank(text.slice(index, index + size));
    }
    index += size;
  }
  return out;
}

const BREAKS = [
  [/(?<![<>=!-])>=/g, '>'], [/(?<![<>=!])<=(?!>)/g, '<'], [/(?<=[\w)\]] )>(?= [\w(-])/g, '>='], [/(?<=[\w)\]] )<(?= [\w(-])/g, '<='],
  [/!==/g, '==='], [/===/g, '!=='], [/(?<![=!<>])==(?!=)/g, '!='], [/!=(?!=)/g, '=='],
  [/&&/g, '||'], [/\|\|(?!=)/g, '&&'], [/\band\b/g, 'or'], [/\bor\b/g, 'and'],
  [/(?<=[\w)\]] )\+(?= [\w(])/g, '-'], [/(?<=[\w)\]] )-(?= [\w(])/g, '+'], [/(?<=[\w)\]] )\*(?= [\w(])/g, '/'], [/(?<=[\w)\]] )\/(?= [\w(])/g, '*'], [/(?<= )\+=/g, '-='], [/(?<= )-=/g, '+='],
  [/(?<![\w.$#-])\d+(?![\w.])/g, (number) => String(Number(number) + 1)], [/\btrue\b/g, 'false'], [/\bfalse\b/g, 'true'], [/\bTrue\b/g, 'False'], [/\bFalse\b/g, 'True'],
  [/\bMath\.(?:round|ceil)\b/g, 'Math.floor'], [/\bMath\.floor\b/g, 'Math.ceil'], [/\bMath\.min\b/g, 'Math.max'], [/\bMath\.max\b/g, 'Math.min'], [/\.some\(/g, '.every('], [/\.every\(/g, '.some('],
];
const PYTHON_ONLY = new Set(['or', 'and']);
const SKIPPED_LINE = /^\s*(?:import\b|export (?:\*|\{)|from\b|package\b|using\b|require\b|@|#|\/\/|\*|console\.|log(?:ger)?\.|print|super\b)/;
const WHOLE_STATEMENT = /^\s*(?:(?:await\s+)?[\w$]+(?:\.[\w$]+)*\([^{}]*\);?|if \([^{}]*\) (?:throw|return|continue|break)\b[^{}]*;?|throw\b[^{}]*;)\s*$/;

/** Quebras possíveis numa linha, da mais reveladora para a mais grosseira. */
export function breaksFor(line, masked, file = 'x.js') {
  if (!masked.trim() || SKIPPED_LINE.test(line)) return [];
  const python = file.endsWith('.py');
  const found = [];
  for (const [pattern, swap] of BREAKS) {
    if (PYTHON_ONLY.has(swap) && !python) continue;
    for (const match of masked.matchAll(pattern)) {
      const after = typeof swap === 'function' ? swap(match[0]) : swap;
      found.push({ text: line.slice(0, match.index) + after + line.slice(match.index + match[0].length), what: `\`${match[0].trim()}\` virou \`${after.trim()}\`` });
    }
  }
  const balanced = (masked.match(/[([]/g) ?? []).length === (masked.match(/[)\]]/g) ?? []).length;
  if (balanced && WHOLE_STATEMENT.test(masked)) found.push({ text: python ? `${/^\s*/.exec(line)[0]}pass` : '', what: 'linha apagada' });
  if (!found.length) {
    const condition = /\bif \((.+)\)(?= (?:\{|return|throw))/.exec(masked);
    if (condition) found.push({ text: `${line.slice(0, condition.index)}if (!(${line.slice(condition.index + 4, condition.index + 4 + condition[1].length)}))${line.slice(condition.index + 5 + condition[1].length)}`, what: 'condição invertida' });
  }
  return found;
}

/** Pastas de dependências: entram na cópia por atalho. O resto que o git ignora só entra se for pequeno, e nunca um .env. */
const DEPENDENCIES = /(?:^|\/)(?:node_modules|\.venv|venv|vendor)$/;
const COPY_LIMIT = { arquivos: 3000, bytes: 60_000_000 };

/** Cópia do projeto para quebrar à vontade. O original nunca é tocado. */
function makeCopy(target, files, ignored) {
  const copy = (file) => {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.copyFileSync(at(file), path.join(target, file));
  };
  files.forEach(copy);
  let left = { ...COPY_LIMIT };
  const small = (name) => {
    const stat = fs.lstatSync(at(name));
    if (stat.isSymbolicLink() || /(?:^|\/)\.env/.test(name)) return [];
    if (stat.isDirectory()) return fs.readdirSync(at(name)).flatMap((entry) => (left.arquivos > 0 && left.bytes > 0 ? small(`${name}/${entry}`) : []));
    left = { arquivos: left.arquivos - 1, bytes: left.bytes - stat.size };
    return [name];
  };
  for (const name of ignored.map((item) => item.replace(/\/$/, '')).filter(exists)) {
    if (DEPENDENCIES.test(name)) {
      fs.mkdirSync(path.dirname(path.join(target, name)), { recursive: true });
      fs.symlinkSync(at(name), path.join(target, name), 'junction');
      continue;
    }
    left = { ...COPY_LIMIT };
    const inside = small(name);
    if (left.arquivos >= 0 && left.bytes >= 0) inside.forEach(copy);
  }
}

/** Apaga as cópias. Antes, os atalhos, um a um, para nunca seguir para dentro das dependências de verdade. */
function removeCopies(base) {
  const unlink = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      // No Windows a ligação é uma junção, que sai como pasta; no Linux e no macOS é um link, e rmdir o recusa.
      if (entry.isSymbolicLink()) fs[process.platform === 'win32' ? 'rmdirSync' : 'unlinkSync'](path.join(dir, entry.name));
      else if (entry.isDirectory()) unlink(path.join(dir, entry.name));
    }
  };
  let stuck = false;
  for (const folder of fs.readdirSync(base).map((name) => path.join(base, name))) {
    try {
      retry(() => {
        unlink(folder);
        fs.rmSync(folder, { recursive: true, force: true });
      }, 4);
    } catch {
      // Alguém ainda segura a pasta (antivírus, processo de um teste). O resultado do desafio vale igual; removeLeftovers volta aqui.
      stuck = true;
    }
  }
  if (!stuck) fs.rmdirSync(base);
}
const COPY_PREFIX = 'sdd-desafio-';
/** Cópia que ficou para trás: desafio interrompido no meio, ou pasta que estava presa. */
function removeLeftovers() {
  for (const name of fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith(COPY_PREFIX))) {
    const folder = path.join(os.tmpdir(), name);
    try {
      if (Date.now() - fs.statSync(folder).mtimeMs > 30 * 60_000) removeCopies(folder);
    } catch {
      // de outro usuário: não é nossa
    }
  }
}

function runQuiet(command, cwd, limit) {
  return new Promise((resolve) => {
    const child = spawn(forShell(command), { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: 'ignore', env: { ...process.env, NO_COLOR: '1', UV_NO_SYNC: '1', NODE_TEST_CONTEXT: undefined } });
    const timer = setTimeout(() => killTree(child), limit);
    const finish = (ok) => {
      clearTimeout(timer);
      resolve(ok);
    };
    child.on('error', () => finish(false));
    child.on('close', (status) => finish(status === 0));
  });
}

/** Escolhe as quebras: uma por linha antes de repetir linha, para cobrir a mudança inteira. */
function planBreaks(spec, changed, known) {
  const perLine = [];
  const skipped = [];
  for (const [file, { added }] of diffLines(spec, changed.filter((name) => SOURCE.test(name) && !isTest(name) && exists(name)))) {
    const text = read(file);
    if (DANGEROUS.test(text)) {
      skipped.push(file);
      continue;
    }
    const lines = text.split('\n');
    const masked = maskLiterals(text, HASH_COMMENTS.test(file)).split('\n');
    const start = testsStart(file);
    for (const { line } of added.filter((item) => item.line < start)) {
      const options = breaksFor(lines[line - 1] ?? '', masked[line - 1] ?? '', file).map((item) => ({ ...item, file, line, before: lines[line - 1], id: sha(`${file}|${lines[line - 1]}|${item.text}`) }));
      const fresh = options.filter((item) => !known.has(item.id));
      if (fresh.length) perLine.push(fresh);
    }
  }
  const ordered = [];
  for (let round = 0; perLine.some((options) => options[round]); round++) ordered.push(...perLine.map((options) => options[round]).filter(Boolean));
  return { breaks: ordered, skipped };
}

const CHALLENGE = { segundos: 40, quebras: 80 };

/**
 * Roda os testes afetados contra versões levemente quebradas do que mudou, em cópias do projeto.
 * Teste que continua verde com a regra quebrada não prova a regra: as quebras que ninguém percebeu voltam para quem escreveu.
 */
async function challenge(spec, changed, tests) {
  const config = manifest();
  const { arquivo, rapida, suite } = config.comandos;
  const command = (tests.length && partialCommand(arquivo, tests)) || rapida || suite;
  const budget = (config.desafio?.segundos ?? CHALLENGE.segundos) * 1000;
  if (!budget || !command) return null;
  const saved = spec.state('desafio', { percebidas: [], vistas: [], passaram: [] });
  const tree = codeTree();
  if (saved.arvore === tree || saved.desistiu) return { ...saved, novas: 0 };
  const { breaks, skipped } = planBreaks(spec, changed, new Set(saved.percebidas));
  const settle = (values) => {
    const result = { ...saved, arvore: tree, fora: skipped, motivo: undefined, novas: 0, ...values };
    spec.save('desafio', { ...result, vistas: unique([...saved.vistas, ...result.passaram.map((item) => item.id)]) });
    return { ...result, vistas: saved.vistas };
  };
  if (!breaks.length) return settle({ passaram: [] });
  if (/\b(?:poetry|pipenv) run\b/.test(command)) return settle({ motivo: 'o ambiente Python deste projeto é preso à pasta dele' });
  const slow = (ms) => `uma rodada dos testes leva ${seconds(ms)}, demais para repetir`;
  const lastRun = spec.state('ritmo', 0);
  if (lastRun > budget) return settle({ motivo: slow(lastRun) });

  const started = Date.now();
  const files = unique([...gitList(['ls-files']), ...untracked()]).filter((file) => exists(file) && fs.statSync(at(file)).isFile());
  const ignored = gitList(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory']);
  removeLeftovers();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), COPY_PREFIX));
  try {
    const copies = [];
    const addCopy = () => {
      const folder = path.join(base, String(copies.length));
      makeCopy(folder, files, ignored);
      copies.push(folder);
    };
    addCopy();
    const warm = Date.now();
    // O que impede a cópia de passar (compilar do zero, arquivo que só existe aqui) continua valendo na próxima vez.
    if (!(await runQuiet(command, copies[0], 60_000))) return settle({ motivo: 'os testes não passam numa cópia do projeto em 1 min', desistiu: true });
    const pace = Date.now() - warm;
    const cost = Math.max(1, warm - started);
    const most = files.length > 5000 ? 2 : Math.min(8, Math.max(2, Math.floor(os.cpus().length / 3)));
    if (pace * 3 > budget) return settle({ motivo: slow(pace) });
    while (copies.length < Math.min(most, breaks.length) && cost * copies.length < budget / 4) addCopy();

    /** Verdadeiro se os testes continuam verdes com o arquivo assim. */
    const survives = async (folder, file, change) => {
      const target = path.join(folder, file);
      const original = fs.readFileSync(target, 'utf8');
      const eol = original.includes('\r\n') ? '\r\n' : '\n';
      fs.writeFileSync(target, change(original.split(eol)).join(eol));
      const green = await runQuiet(command, folder, Math.max(8000, pace * 5));
      fs.writeFileSync(target, original);
      return green;
    };
    const inParallel = async (queue, limit, work) => {
      await Promise.all(copies.map(async (folder) => {
        while (queue.length && Date.now() - started < limit) await work(folder, queue.shift());
      }));
    };
    const noticed = [];
    const missed = [];
    await inParallel(breaks.slice(0, config.desafio?.quebras ?? CHALLENGE.quebras), budget, async (folder, item) => {
      const green = await survives(folder, item.file, (lines) => lines.map((line, index) => (index === item.line - 1 ? item.text : line)));
      (green ? missed : noticed).push(item);
    });
    // Arquivo em que nada foi percebido: ilegível, algum teste reclama? Se não, nenhum teste o carrega, e é isso que se diz.
    const blind = new Set();
    const silent = unique(missed.map((item) => item.file)).filter((file) => !noticed.some((item) => item.file === file));
    await inParallel(silent, budget * 1.25, async (folder, file) => {
      if (await survives(folder, file, (lines) => ['}{ (( SDD', ...lines])) blind.add(file);
    });
    const shown = [
      ...[...blind].sort().map((file) => ({ id: sha(`sem teste|${file}`), onde: file, o_que: 'nenhum teste carrega este arquivo' })),
      ...missed.filter((item) => !blind.has(item.file)).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line).map(({ id, file, line, what, before }) => ({ id, onde: `${file}:${line}`, o_que: `${what} em \`${oneLine(before, 110)}\`` })),
    ];
    return settle({ percebidas: [...saved.percebidas, ...noticed.map((item) => item.id)], passaram: shown, novas: noticed.length + missed.length, ms: Date.now() - started });
  } finally {
    removeCopies(base);
  }
}

/** Falta tão pouco que já vale desafiar os testes: quem escreve recebe tudo numa viagem só. */
function almostProven(status) {
  const rules = status.filter((item) => item.action !== 'entrega');
  const missing = rules.filter((item) => !item.ok).length;
  return missing === 0 || (rules.length >= 4 && missing <= Math.max(1, Math.floor(rules.length / 10)));
}

/** Quebras que passaram e ainda não foram mostradas a quem escreve. */
const freshMisses = (result) => (result?.passaram ?? []).filter((item) => !result.vistas.includes(item.id));

function challengeLines(result) {
  if (!result) return [];
  const out = result.fora?.length ? [`fora do desafio, porque apagam dados ou rodam processos: ${result.fora.join(', ')}`] : [];
  if (result.motivo) return [`desafio: não se aplica aqui (${result.motivo})`, ...out];
  if (!result.novas) return [];
  const fresh = freshMisses(result);
  const again = result.passaram.length - fresh.length;
  const tail = again ? `${fresh.length ? '; ' : ''}${plural(again, 'já mostrada continua passando', 'já mostradas continuam passando')}` : '';
  const head = `desafio: quebrei o código de ${plural(result.novas, 'jeito', 'jeitos')} em ${seconds(result.ms)}; `;
  if (!result.passaram.length) return [`${head}os testes perceberam todas`, ...out];
  if (!fresh.length) return [`${head}${tail}`, ...out];
  return [
    `${head}sem nenhum teste perceber${tail ? `, ${plural(fresh.length, 'nova', 'novas')}${tail}` : ''}:`,
    ...fresh.slice(0, 12).map((item) => `  ${item.onde}: ${item.o_que}`),
    ...(fresh.length > 12 ? [`  … mais ${fresh.length - 12}`] : []),
    '  Onde a quebra muda o que alguém vê, falta teste: escreva todos de uma vez. Onde não muda nada, siga.',
    ...out,
  ];
}

// ───────────────────────────────────────────── do contrato para a memória das áreas

const STOPWORDS = new Set('a o os as um uma uns umas de do da dos das e em no na nos nas para por pelo pela com que se ao aos sao ser foi ja the of and to in is on for with be'.split(' '));
const CLOCK_OR_DATE = /\b\d{1,2}:\d{2}(?::\d{2})?\b|\b\d{4}-\d{2}-\d{2}\b/g; // não dizem nada num nome; "30 dias" diz
export function slugify(text, words = 5) {
  const split = (value) => value.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const all = split(plain(text));
  const strong = split(plain(text).replace(CLOCK_OR_DATE, ' ')).filter((word) => !STOPWORDS.has(word));
  return (strong.length ? strong : all).slice(0, words).join('-').slice(0, 48).replace(/-+$/, '') || 'item';
}

/** Edição de uma área em memória, linha a linha, sem tocar no que não mudou. */
export function editArea(text) {
  const sections = splitSections(text);
  const sectionOf = (kind) => {
    let section = sections.find(({ title }) => title && SECTIONS[kind].match.test(title));
    if (!section) sections.push((section = { title: SECTIONS[kind].title, lines: [] }));
    return section;
  };
  const span = (lines, slug) => {
    const start = lines.findIndex((line) => line.startsWith(`- **${slug}**`));
    if (start === -1) return null;
    let end = start + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    return [start, end - start];
  };
  const trimEnd = (lines) => {
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    return lines;
  };
  return {
    has: (kind, slug) => Boolean(span(sectionOf(kind).lines, slug)),
    set(kind, slug, line) {
      const { lines } = sectionOf(kind);
      const place = span(lines, slug);
      if (place) lines.splice(place[0], place[1], line);
      else trimEnd(lines).push(line);
      return Boolean(place);
    },
    drop(kind, slug) {
      const { lines } = sectionOf(kind);
      const place = span(lines, slug);
      if (place) lines.splice(...place);
      return Boolean(place);
    },
    header(names, label, value) {
      const { lines } = sections[0];
      const start = lines.findIndex((line) => names.some((name) => line.startsWith(`**${name}:**`)));
      const field = `**${label}:** ${value}`;
      if (start === -1) return trimEnd(lines).push(field);
      let end = start + 1;
      while (end < lines.length && /^\s+- /.test(lines[end])) end++;
      return lines.splice(start, end - start, field);
    },
    text: () => joinSections(sections),
  };
}

export function parseMemoryLine(line) {
  const forget = new RegExp(`^- ((?:${SLUG}/)*${SLUG}) esquecer (${SLUG}): +(.+)$`).exec(line);
  if (forget) return { area: forget[1], kind: 'esquecer', slug: forget[2], text: forget[3] };
  const match = MEMORY_LINE.exec(line);
  return match ? { area: match[1], kind: match[2].replace('decisao', 'decisão'), slug: match[3] ?? null, text: match[4].trim() } : null;
}

/** Regra como ela fica na memória: sem a marca de suposição, que só interessa ao usuário no fechamento. */
const ASSUMED = /\s*\(suposto\)\s*$/i;
const settled = (text) => text.replace(ASSUMED, '');
/** Na memória da área, a regra vai sem os números do pedido: (RF-1), (AC-3, D-2). A SPEC arquivada os guarda. */
const asRule = (text) => settled(text).replace(/\s*\((?:(?:RN?F|AC|US|EO|D)-?[\w-]*\d[\w-]*(?:, | e )?)+\)/g, '');
/** Linha "vale" que decide algo que a regra não dizia. */
const decidesHere = (item) => item.action === 'vale' && ASSUMED.test(item.text);

/** Aplica contrato e memória às áreas, só em memória. Devolve os textos novos e os problemas; nada é gravado aqui. */
function planMemory(spec, areas, changed) {
  const problems = [];
  const notes = [];
  const editors = new Map();
  const created = new Set();
  const summaries = new Set();
  const seal = spec.state('lacre', { antes: {} });
  const origin = originOf(spec.id);
  const editor = (name) => {
    if (!editors.has(name)) {
      if (!areas.has(name)) created.add(name);
      editors.set(name, editArea(areas.has(name) ? read(areaFile(name)) : newAreaText(name, { summary: spec.title, keywords: [name] })));
    }
    return editors.get(name);
  };
  const counts = new Map();
  const count = (area, label) => counts.set(area, [...(counts.get(area) ?? []), label]);

  for (const item of spec.contract) {
    if (!['nova', 'muda', 'remove'].includes(item.action)) continue;
    const [area, slug] = splitKey(item.key);
    const current = findRule(areas, item.key)?.text ?? null;
    if (item.action !== 'nova' && seal.antes?.[item.key] && current !== seal.antes[item.key]) {
      problems.push(`${item.key} mudou depois que você escreveu o contrato.\n    era:    ${seal.antes[item.key]}\n    agora:  ${current}\n    Ajuste o contrato ao texto de agora e confirme: ${TOOL} contract --reason "<por quê>"`);
      continue;
    }
    if (item.action === 'remove') editor(area).drop('rules', slug);
    else editor(area).set('rules', slug, ruleLine(slug, asRule(item.text), origin));
    count(area, { nova: '+', muda: '~', remove: '-' }[item.action] + slug);
  }

  const files = new Map([...areas.values()].map((area) => [area.name, area.files]));
  const keywords = new Map([...areas.values()].map((area) => [area.name, area.keywords]));
  for (const line of spec.memory) {
    const memory = parseMemoryLine(line);
    if (!memory) {
      problems.push(`linha de memória fora do formato: "${oneLine(line, 80)}". Use: - area decisão|armadilha|rejeitado|resumo|arquivos|palavras: texto`);
      continue;
    }
    const { kind, text } = memory;
    const area = ownerOf(memory.area, areas);
    const target = editor(area);
    let label = kind;
    if (kind === 'esquecer') {
      const dropped = ['decisions', 'traps', 'rejected'].some((section) => target.drop(section, memory.slug));
      if (!dropped) problems.push(`não achei "${memory.slug}" em ${area} para esquecer (regra se retira pelo contrato, com "remove")`);
    } else if (MEMORY_SECTION[kind]) {
      const slug = memory.slug ?? slugify(text);
      target.set(MEMORY_SECTION[kind], slug, ruleLine(slug, text, origin));
      label = `${kind} ${slug}`;
    } else if (kind === 'resumo') {
      target.header(['Resumo'], 'Resumo', text);
      summaries.add(area);
    } else if (kind === 'arquivos') files.set(area, unique([...(files.get(area) ?? []), ...splitList(text)]));
    else keywords.set(area, unique([...(keywords.get(area) ?? [area]), ...splitList(text)]));
    count(area, label);
  }
  // "vale" não mexe na regra, mas o que se decidiu ali sem o usuário não pode ficar só na SPEC arquivada.
  const told = spec.memory.map(parseMemoryLine).filter(Boolean);
  for (const item of spec.contract.filter(decidesHere)) {
    const [area, slug] = splitKey(item.key);
    const text = settled(item.text);
    if (told.some((memory) => memory.kind === 'decisão' && sameIdea(memory.text, text) >= 0.6)) continue;
    const name = `${slug.split('-').slice(0, 3).join('-')}-em-${slugify(spec.title, 3)}`;
    editor(area).set('decisions', name, ruleLine(name, text, origin));
    count(area, `decisão ${name}`);
  }
  for (const area of [...created].filter((name) => !summaries.has(name))) {
    if (area === COMMON_AREA) editor(area).header(['Resumo'], 'Resumo', 'O que vale no projeto inteiro.');
    else problems.push(`área nova "${area}": diga o que ela é, em ## Memória: - ${area} resumo: <uma frase>`);
  }

  // O mapa arquivo → área se mantém sozinho: é ele que escolhe os testes afetados.
  const claimed = [...files.values()].flat();
  const owned = matcher(claimed);
  const atBase = new Set(changed.length ? gitList(['ls-tree', '-r', '--name-only', baseCommit(spec)]) : []);
  const orphans = changed.filter((file) => !atBase.has(file) && exists(file) && !owned(file) && !isTest(file) && /\.(?!md$|json$|ya?ml$|lock$|txt$|svg$|png$|jpe?g$)\w+$/i.test(file) && !/(?:^|\/)\.|\.config\./.test(file));
  const main = spec.areas.find((name) => areas.has(name) || created.has(name)) ?? [...editors.keys()][0];
  if (orphans.length && main) {
    files.set(main, unique([...(files.get(main) ?? []), ...orphans]));
    notes.push(`${orphans.join(', ')}: entrou no mapa de arquivos de ${main}`);
  }
  for (const [area, list] of files) {
    const kept = list.filter((file) => /[*?{]/.test(file) || exists(file));
    if (kept.join() !== (areas.get(area)?.files ?? []).join()) editor(area).header(['Arquivos principais', 'Arquivos'], 'Arquivos principais', kept.join(', '));
  }
  for (const [area, list] of keywords) {
    if (list.join() !== (areas.get(area)?.keywords ?? []).join()) editor(area).header(['Keywords', 'Palavras'], 'Keywords', list.join(', '));
  }

  const texts = new Map([...editors].map(([name, target]) => [name, target.text()]));
  const after = new Map(areas);
  for (const [name, text] of texts) {
    const parsed = parseArea(name, text);
    const known = new Set(areas.get(name)?.problems ?? []);
    problems.push(...parsed.problems.filter((problem) => !known.has(problem)).map((problem) => `${areaFile(name)}: ${problem}`));
    after.set(name, parsed);
  }
  const sorted = inFolderOrder(after);
  return { problems, notes, texts, after: sorted, index: buildIndex(sorted), counts };
}

/** A base pode ter mudado a mesma regra enquanto esta SPEC andava. Compara com a ponta dela antes de fechar. */
function baseConflicts(spec) {
  if (!spec.base || !git(['rev-parse', '--verify', '--quiet', `${spec.base}^{commit}`], { soft: true }).ok) return [];
  if (isAncestor(spec.base, 'HEAD')) return [];
  const problems = [];
  const seal = spec.state('lacre', { antes: {} });
  const cache = new Map();
  for (const { action, key } of spec.contract) {
    if (!['nova', 'muda', 'remove'].includes(action)) continue;
    const [name, slug] = splitKey(key);
    if (!cache.has(name)) cache.set(name, parseArea(name, git(['show', `${spec.base}:./${areaFile(name)}`], { soft: true }).out.replace(/\r\n/g, '\n')));
    const theirs = cache.get(name).rules.get(slug)?.text ?? null;
    const before = action === 'nova' ? null : seal.antes?.[key] ?? null;
    if (theirs !== before) problems.push(`${key} também mudou em ${spec.base}${theirs ? `: "${oneLine(theirs, 90)}"` : ' (foi retirada)'}. Traga a base (git merge ${spec.base}) e concilie`);
  }
  return problems;
}

// ───────────────────────────────────────────── entrada de texto e pedidos do usuário

/** Lê o heredoc, se houver. Sem "-" espera só um instante, para nunca travar com a entrada aberta. */
function readInput(explicit) {
  return new Promise((resolve) => {
    if (!explicit && process.stdin.isTTY) return resolve('');
    const chunks = [];
    const done = () => {
      // Fechar uma entrada que já terminou (/dev/null, arquivo) derruba o Node 24 e o 26 no próximo processo filho
      if (!process.stdin.readableEnded) process.stdin.destroy();
      resolve(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim());
    };
    const timer = explicit ? null : setTimeout(done, 250);
    process.stdin.on('data', (chunk) => {
      if (timer) clearTimeout(timer);
      chunks.push(chunk);
    });
    process.stdin.on('end', done);
    process.stdin.on('error', done);
    return undefined;
  });
}

/** O que os hooks guardam fora do versionamento, uma fala por linha. Linha cortada no meio não derruba as outras. */
function heard(name) {
  const file = privateFile(name);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}
/** Acrescenta no fim, porque hooks de vários subagentes gravam ao mesmo tempo. O arquivo é aparado de vez em quando. */
function keepHeard(name, items) {
  if (!items.length) return;
  const file = privateFile(name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = items.map((item) => JSON.stringify({ em: now(), ms: Date.now(), ramo: currentBranch(), ...item }));
  const old = heard(name);
  if (old.length > 200) fs.writeFileSync(file, `${[...old.slice(-60).map((item) => JSON.stringify(item)), ...lines].join('\n')}\n`);
  else fs.appendFileSync(file, `${lines.join('\n')}\n`);
}
/** O que o usuário digitou ou respondeu: é o que vale como citação. */
const userPrompts = () => heard('pedidos.jsonl');
const squash = (text) => plain(text).replace(/[^a-z0-9]+/g, ' ').trim();

/** Uma citação do usuário só vale se ele a escreveu. Sem o hook ativo não dá para conferir, e isso fica registrado. */
function checkQuote(quote) {
  if (!quote || quote === true || squash(quote).length < 2) fail('falta a frase do usuário: --quote "<o que ele escreveu>"');
  const prompts = userPrompts();
  if (prompts.length === 0) return { citacao: quote, conferida: false };
  if (!prompts.some(({ texto }) => squash(texto).includes(squash(quote)))) fail(`não achei essa frase no que o usuário escreveu: "${quote}"\nPergunte a ele e use a resposta, palavra por palavra.`);
  return { citacao: quote, conferida: true };
}

// ───────────────────────────────────────────── journal: o que aconteceu e por quê

const JOURNAL_HEAD = ['# Journal', '', 'O que aconteceu nesta SPEC e por quê, na ordem. Só cresce. O que vale hoje está no main.md e nas áreas.', '', ''].join('\n');
const ENTRY = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · \*\*(.+?)\*\* — /;
const NOTE_KINDS = ['decisão', 'tentativa', 'descoberta', 'dúvida', 'nota'];
/** Texto que o próprio Claude Code ou outro agente põe no lugar da mensagem do usuário: relatório de subagente, tarefa que acabou, outra sessão. */
const AUTOMATIC = /^\s*(?:<(?:task-notification|agent-message|cross-session-message|teammate-message|system-reminder|local-command)|\[SYSTEM NOTIFICATION|Another Claude session sent|This session is being continued)/i;
/** Destes, os que só servem à própria ferramenta, e o aviso de que algo terminou bem: não contam história. */
const INTERNAL = /^\s*(?:<(?:system-reminder|local-command)|This session is being continued)/i;
const FINISHED = /^.*\b(?:Background command|Agent) ".*" (?:completed|finished)\b.*$/gm;
/** Mensagem que só manda seguir ou pergunta como vai: não conta história. */
const GO_AHEAD = /^(?:(?:ok|okay|sim|pode|seguir|segue|siga|continuar|continua|continue|vai|vamos|isso|certo|beleza|blz|obrigad[oa]|valeu|manda|ver|ta|bom|boa|perfeito|otimo|show|yes|go|ahead|please|por|favor|entao|agora|qual|o|e|de|novo|status|retom[ae]r?|terminou|ja)\b[\s,.!?]*)+$/;
/** Palavras de quem decide, explica ou descobre. O resto de uma resposta é andamento, e não conta a história. */
const TELLING = /\b(?:decid|escolh|optei|optamos|prefer|em vez d|no lugar d|porque|por isso|ja que|causa|motivo|razao|descobr|percebi|na verdade|falh|quebr|defeito|bug\b|erro\b|problema|corrig|consert|mudei|mudou|troquei|troca|mantive|mantid|descart|rejeit|recus|adiei|adiad|risco|limit|bloque|pendente|pendencia|falta\b|faltou|nao (?:funcion|passa|deu|cabe|da para)|because|instead|decid|chose|root cause|turned out|fail|broke|fixed|reject|trade-?off)/;

/** As frases que explicam alguma coisa, sem código, tabela nem título. */
export function telling(text, { sentences = 5, size = 700 } = {}) {
  const kept = [];
  let used = 0;
  for (const line of text.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '').replace(/<(?!oculto:)\/?[a-z][^>\n]*>/gi, '').split('\n')) {
    if (/^\s*(?:#|\||>|- \[[ x]\])/i.test(line)) continue;
    for (const raw of line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').replace(/\*\*/g, '').split(/(?<=[.!?])\s+(?=[\p{Lu}`"])/u)) {
      const sentence = raw.trim();
      if (sentence.length < 25 || !TELLING.test(plain(sentence)) || kept.length >= sentences) continue;
      const short = oneLine(sentence, 300);
      if (used + short.length > size) continue;
      used += short.length;
      kept.push(short);
    }
  }
  return kept.join(' ');
}

/**
 * O que o modelo disse, o que os subagentes entregaram e o que o próprio Claude Code avisou, na transcrição da sessão. O raciocínio
 * interno fica de fora. Serve à do Claude Code e à do Codex; linha que não reconhece, ignora.
 */
export function spokenIn(lines, clean = (text) => text) {
  const said = [];
  const textOf = (content) => (typeof content === 'string' ? content : [content].flat().filter((part) => /^(?:text|output_text|input_text)$/.test(part?.type)).map(({ text }) => text).join('\n'));
  const gist = (content) => telling(clean(textOf(content ?? '')));
  for (const line of lines) {
    if (!/"(?:text|output_text|input_text|content|prompt)"/.test(line)) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain) continue;
    const ms = Date.parse(entry.timestamp);
    const add = (quem, texto) => texto && said.push({ ms, quem, texto, ramo: entry.gitBranch ?? null });
    const fromUser = (text, human) => {
      if (AUTOMATIC.test(text)) add('aviso automático', INTERNAL.test(text) ? '' : telling(clean(text.replace(FINISHED, ''))));
      else if (human && !text.startsWith('<')) add('usuário', text.trim());
    };
    if (entry.type === 'assistant') add('modelo', gist(entry.message?.content));
    else if (entry.type === 'user') {
      const { status, agentId, agentType = '', content } = entry.toolUseResult ?? {};
      if (agentId && status === 'completed') add(`subagente ${agentType}`.trim(), gist(content));
      fromUser(textOf(entry.message?.content ?? ''), entry.origin?.kind === 'human');
    } else if (entry.attachment?.type === 'queued_command') fromUser(textOf(entry.attachment.prompt ?? ''), entry.attachment.origin?.kind === 'human');
    else if (entry.type === 'response_item' && entry.payload?.role === 'assistant') add('modelo', gist(entry.payload.content));
    else if (entry.type === 'response_item' && entry.payload?.type === 'agent_message') add(`subagente ${entry.payload.author ?? ''}`.trim(), gist(entry.payload.content));
  }
  return said;
}

/** As linhas inteiras que entraram no arquivo depois do ponto dado. Uma sessão longa passa de 100 MB: o que já foi lido não se lê de novo. */
function linesSince(file, from) {
  const size = fs.statSync(file).size;
  const start = Math.max(from > size ? 0 : from, size - 64 * 1024 * 1024);
  const buffer = Buffer.alloc(size - start);
  const handle = fs.openSync(file, 'r');
  try {
    fs.readSync(handle, buffer, 0, buffer.length, start);
  } finally {
    fs.closeSync(handle);
  }
  const end = buffer.lastIndexOf(10) + 1;
  return { lines: buffer.toString('utf8', 0, end).split('\n'), end: start + end };
}

/** A transcrição desta sessão, pelo que o hook guardou quando o usuário escreveu. */
function transcript() {
  const session = process.env.CLAUDE_CODE_SESSION_ID ?? process.env.CODEX_THREAD_ID;
  const known = heard('pedidos.jsonl').filter(({ transcricao }) => transcricao);
  const file = (known.filter(({ sessao }) => sessao === session).at(-1) ?? known.at(-1))?.transcricao;
  return file && fs.existsSync(file) ? file : null;
}

/** Acrescenta no fim, sem reler nem regravar: subagentes anotam ao mesmo tempo, e nada do que um escreveu pode sumir. */
function writeJournal(spec, entries) {
  const lines = entries.map(({ em = now(), kind, text }) => [em, kind, hideSecrets(text).trim().replace(/\s*\n\s*/g, ' ')]).filter(([, , text]) => text).map(([em, kind, text]) => `- ${em} · **${kind}** — ${text}`);
  if (!lines.length) return 0;
  const file = at(`${spec.dir}/journal.md`);
  try {
    fs.writeFileSync(file, JOURNAL_HEAD, { flag: 'ax' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const before = fs.readFileSync(file, 'utf8');
  const end = before.includes('\r\n') ? '\r\n' : '\n';
  retry(() => fs.appendFileSync(file, `${before.endsWith('\n') ? '' : end}${lines.join(end)}${end}`));
  return lines.length;
}

/** Até onde cada SPEC já ouviu. Fica fora do Git: em outra máquina a conversa é outra. */
const markFile = (id) => privateFile(`journal/${id}.json`);
function marks() {
  const dir = privateFile('journal');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.json')).flatMap((name) => {
    try {
      return [{ id: name.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) }];
    } catch {
      return [];
    }
  });
}

/** Um processo de cada vez. Quem não consegue a vez segue sem ouvir: o próximo comando ouve o que faltou. */
function alone(name, action) {
  const lock = privateFile(name);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      fs.mkdirSync(lock);
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 10_000) fs.rmSync(lock, { recursive: true, force: true });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      continue;
    }
    try {
      return action();
    } finally {
      fs.rmSync(lock, { recursive: true, force: true });
    }
  }
}

/** Passa para o journal o que foi dito nesta SPEC desde a última vez. A história começa no pedido, antes de a SPEC abrir. */
function catchUp(spec) {
  const { em, hora, desde } = spec.state('abertura', {});
  const opened = Date.parse(hora ?? String(em).replace(' ', 'T')) || 0;
  const start = Date.parse(desde) || opened;
  const known = marks();
  const mark = known.find(({ id }) => id === spec.id) ?? { ate: 0, lido: {} };
  const elsewhere = Math.max(0, ...known.filter(({ id }) => id !== spec.id).map((other) => other.em));
  const branch = currentBranch();
  // O Claude Code diz em que branch cada fala foi dita. No Codex, vale o que veio depois da última SPEC ouvida.
  const mine = ({ ms: at, ramo }) => at > start && (ramo ? ramo === branch || (at <= opened && ramo === spec.base) : at > elsewhere);
  const file = transcript();
  const typed = heard('pedidos.jsonl');
  // Na primeira vez, a leitura começa no pedido: o que vem antes numa sessão longa são dezenas de MB de outro assunto.
  const first = typed.filter(({ transcricao, ms: at }) => transcricao === file && at <= start).at(-1);
  const fresh = file ? linesSince(file, mark.lido[file] ?? first?.lido ?? 0) : null;
  const squashed = typed.map(({ ms: at, texto }) => ({ at, text: squash(texto) }));
  // O que o usuário escreve chega pelo hook; pela transcrição, só o que o hook não viu.
  const spoken = (fresh ? spokenIn(fresh.lines, hideSecrets) : []).filter(({ quem, ms: at, texto }) => quem !== 'usuário' || !squashed.some((item) => item.text === squash(texto) && Math.abs(item.at - at) < 600_000));
  const quoted = (text) => `"${oneLine(hideSecrets(text), 700)}"`;
  const said = [...typed.filter(({ ms: at }) => at > mark.ate).map((item) => ({ ...item, quem: item.pergunta ? 'resposta do usuário' : 'usuário' })), ...spoken]
    .filter((item) => mine(item) && (item.quem !== 'usuário' || !GO_AHEAD.test(plain(item.texto).trim())))
    .sort((a, b) => a.ms - b.ms);
  writeJournal(spec, said.map(({ ms: at, quem, texto, pergunta }) => ({ em: now(new Date(at)), kind: quem, text: quem.includes('usuário') ? `${quoted(texto)}${pergunta ? ` (à pergunta: ${quoted(pergunta)})` : ''}` : texto })));
  fs.mkdirSync(path.dirname(markFile(spec.id)), { recursive: true });
  fs.writeFileSync(markFile(spec.id), JSON.stringify({ em: Date.now(), ate: Math.max(mark.ate, ...typed.map(({ ms: at }) => at ?? 0)), lido: { ...mark.lido, ...(fresh ? { [file]: fresh.end } : {}) } }));
}

const journalEntries = (dir) => read(`${dir}/journal.md`).split('\n').map((text, index) => ({ text, line: index + 1 })).filter(({ text }) => ENTRY.test(text));

// ───────────────────────────────────────────── leitura em camadas

const isFile = (file) => exists(file) && fs.statSync(at(file)).isFile();
const lineCount = (file) => (isFile(file) ? read(file).split('\n').length : 0);

function areaHead(area) {
  const listed = area.files.slice(0, 25).map((file) => (isFile(file) ? `${file} (${lineCount(file)})` : file));
  return [
    `## ${area.name}${area.summary ? `: ${area.summary}` : ''}`,
    `arquivos (linhas): ${listed.join(', ') || '(nenhum registrado)'}${area.files.length > 25 ? ` e mais ${area.files.length - 25}` : ''}`,
    ...(area.guides.length ? [`material de referência: ${area.guides.map((link) => link.replace(/^\[(.+)\]\(.*\)$/, '$1')).join(', ')}`] : []),
  ];
}

/** Texto que ainda não virou regra, decisão ou armadilha, fora o "Estado atual", que tem lugar próprio na leitura. */
const ownProse = (area) => area.prose.filter(({ section }) => !/^Estado atual/i.test(section));
const span = ({ line, end }) => (line === end ? `${line}` : `${line}-${end}`);
/** "Título" (28-61): os trechos seguidos de um mesmo título contam como um lugar só. */
function outline(passages, limit) {
  const places = new Map();
  for (const { title, line, end } of passages) {
    const known = places.get(title);
    places.set(title, known ? { line: Math.min(known.line, line), end: Math.max(known.end, end) } : { line, end });
  }
  const list = [...places].map(([title, place]) => `"${oneLine(title, 70)}" (${span(place)})`);
  return `${list.slice(0, limit).join(', ')}${list.length > limit ? ` e mais ${list.length - limit}` : ''}`;
}

/** Uma área resumida para quem vai mexer nela. Níveis maiores encurtam, e o texto sempre diz o que foi encurtado. */
function areaCard(area, level = 0) {
  const cut = (line, from) => (level >= from ? oneLine(line, 110) : line);
  const lines = areaHead(area);
  for (const [slug, rule] of area.rules) lines.push(cut(`- ${area.name}/${slug}: ${rule.text}`, 3));
  if (area.legacy) lines.push('estado atual, ainda sem chave (vai mudar ou citar algo daqui? antes, passe a linha para "Regras vigentes", como "- **chave** — texto"):', ...(level >= 3 ? [oneLine(area.legacy, 600)] : area.legacy.split('\n').filter(Boolean)));
  const block = (title, items, dropAt) => {
    if (!items.length) return;
    if (level >= dropAt) lines.push(`${title}: ${items.length}, em ${areaFile(area.name)}`);
    else lines.push(`${title}:`, ...items.map((line) => cut(line, 2)));
  };
  block('decisões', area.decisions, 4);
  block('armadilhas', area.traps, 5);
  block('já rejeitado', area.rejected, 1);
  const own = ownProse(area);
  if (own.length) lines.push(`${level ? 'também há texto corrido' : 'texto corrido, por linha'} em ${areaFile(area.name)}: ${outline(own, level ? 12 : 60)}`);
  if (level >= 2) lines.push(`(resumido; texto completo em ${areaFile(area.name)})`);
  return lines;
}

/** Tudo o que uma área guarda, item a item: regras, decisões, armadilhas, caminhos rejeitados e os trechos de texto corrido. */
function areaItems({ name, rules, decisions, traps, rejected, prose }) {
  const named = (kind, list) => list.map((line) => ({ name, kind, slug: /\*\*(.+?)\*\*/.exec(line)?.[1] ?? oneLine(line.replace(/^- /, ''), 40), line }));
  return [
    ...[...rules].map(([slug, rule]) => ({ name, kind: 'regras', slug, line: `- ${name}/${slug}: ${rule.text}` })),
    ...named('decisões', decisions), ...named('armadilhas', traps), ...named('já rejeitado', rejected),
    ...prose.map((passage) => ({ name, kind: PROSE, slug: passage.title, line: passage.text, passage })),
  ];
}

/** Palavras de um texto para comparar com outro: o começo, que junta "devolver" e "devolução", e a inteira, que separa um nome de função dos parecidos. */
const searchWords = (text) => squash(text).split(' ').filter((word) => word.length > 1 && !STOPWORDS.has(word) && !VAGUE.has(word)).flatMap((word) => (word.length > 5 && /[a-z]/.test(word) ? [word.slice(0, 5), `=${word}`] : [word]));

/**
 * Quanto cada texto fala do assunto, como num buscador (BM25): pesa mais a palavra rara no conjunto e a que o assunto repete,
 * e um texto curto vale mais que um comprido com as mesmas palavras. `least`: quantas palavras diferentes do assunto o texto precisa ter.
 */
function scores(texts, about, least = 1) {
  const wanted = new Map();
  for (const word of searchWords(about)) wanted.set(word, (wanted.get(word) ?? 0) + 1);
  const rows = texts.map((text) => {
    const words = searchWords(text);
    const found = new Map();
    for (const word of words) if (wanted.has(word)) found.set(word, (found.get(word) ?? 0) + 1);
    return { found, size: words.length };
  });
  const average = rows.reduce((sum, { size }) => sum + size, 0) / rows.length || 1;
  const uses = new Map();
  for (const { found } of rows) for (const word of found.keys()) uses.set(word, (uses.get(word) ?? 0) + 1);
  const weight = (word) => Math.log(1 + (rows.length - uses.get(word) + 0.5) / (uses.get(word) + 0.5)) * (1 + Math.log(wanted.get(word)));
  const enough = Math.min(least, [...wanted.keys()].filter((word) => !word.startsWith('=')).length);
  return rows.map(({ found, size }) => [...found.keys()].filter((word) => !word.startsWith('=')).length < enough ? 0 : [...found].reduce((sum, [word, times]) => sum + (weight(word) * times * 2.2) / (times + 0.3 + (0.9 * size) / average), 0));
}

/** Áreas grandes demais para ir inteiras: o que fala do assunto vai completo, o resto só pelo nome, com o arquivo em que está. */
function focusedPack(names, areas, budget, about) {
  const all = [...areas.values()].flatMap(areaItems);
  const points = scores(all.map((item) => item.line), about);
  // O que vale no projeto inteiro entra sempre. Texto corrido, se não for curto, só o que fala do assunto perto do que fala o melhor trecho.
  const ranked = all.map((item, index) => ({ item, points: item.name === COMMON_AREA && item.kind !== PROSE ? Infinity : points[index] })).filter(({ item }) => names.includes(item.name)).sort((a, b) => b.points - a.points);
  const bestProse = ranked.find(({ item }) => item.kind === PROSE)?.points ?? 0;
  const items = names.flatMap((name) => all.filter((item) => item.name === name));
  const whole = new Set();
  const render = () => names.flatMap((name) => {
    const area = areas.get(name);
    const mine = items.filter((item) => item.name === name);
    const kinds = unique(mine.map((item) => item.kind)).filter((kind) => kind !== PROSE);
    const prose = mine.filter((item) => item.kind === PROSE && whole.has(item)).map(({ passage }) => passage);
    const rest = ranked.filter(({ item }) => item.name === name && item.kind === PROSE && !prose.some(({ title }) => title === item.slug)).map(({ item }) => item.passage);
    const left = kinds.map((kind) => [kind, mine.filter((item) => item.kind === kind && !whole.has(item))]).filter(([, list]) => list.length);
    return [
      ...areaHead(area),
      ...kinds.flatMap((kind) => {
        const lines = mine.filter((item) => item.kind === kind && whole.has(item)).map((item) => item.line);
        return lines.length && kind !== 'regras' ? [`${kind}:`, ...lines] : lines;
      }),
      ...(left.length ? [`só pelo nome, porque não parecem falar deste pedido (texto completo em ${areaFile(name)}): ${left.map(([kind, list]) => `${kind} ${list.map((item) => item.slug).join(', ')}`).join('; ')}`] : []),
      ...(prose.length ? [`texto corrido de ${areaFile(name)} que fala deste pedido (a sua mudança desmente um trecho? corrija-o no mesmo trabalho):`] : []),
      ...prose.flatMap((passage) => [`[${passage.title}, linhas ${span(passage)}]`, passage.text.replace(/^#{1,6} .*\n+/, '')]),
      ...(rest.length ? [`outros trechos ${prose.length ? 'do arquivo' : `de ${areaFile(name)}`}, do mais próximo do pedido ao mais distante: ${outline(rest, 8)}`] : []),
      '',
    ];
  }).join('\n').trimEnd();
  const costOf = (item) => item.line.length + (item.kind === PROSE ? 30 : -item.slug.length);
  let room = budget - render().length;
  const short = ranked.reduce((sum, { item }) => sum + (item.kind === PROSE ? costOf(item) : 0), 0) <= Math.min(room, 4_000);
  for (const { item, points: own } of ranked) {
    if (costOf(item) > room || (!short && item.kind === PROSE && own < bestProse * 0.4)) continue;
    room -= costOf(item);
    whole.add(item);
  }
  return render();
}

/** O que ler das áreas antes de mexer nelas. `about`: o assunto, para escolher o que vai inteiro quando não cabe tudo. */
function contextPack(names, areas, { budget = 16_000, about = '' } = {}) {
  const known = unique([COMMON_AREA, ...names]).filter((name) => areas.has(name));
  const everything = known.flatMap((name) => [...areaCard(areas.get(name)), '']).join('\n').trimEnd();
  const hasSubject = stems(about).size > 0;
  if (everything.length <= budget && !(hasSubject && known.some((name) => ownProse(areas.get(name)).length))) return everything;
  if (hasSubject) return focusedPack(known, areas, budget, about);
  let text = '';
  for (let level = 0; level <= 5; level++) {
    text = known.flatMap((name) => [...areaCard(areas.get(name), level), '']).join('\n').trimEnd();
    if (text.length <= budget) break;
  }
  return text;
}

function suggestAreas(text, areas, limit = 4) {
  const flat = ` ${squash(text)} `;
  const words = new Set(flat.trim().split(' '));
  const has = (term) => (term.includes(' ') ? flat.includes(` ${term} `) : words.has(term) || words.has(`${term}s`) || (term.endsWith('s') && words.has(term.slice(0, -1))));
  const byName = [...areas.values()]
    .map((area) => {
      const terms = unique([area.name.split('/').at(-1), ...area.keywords].map(squash).filter(Boolean));
      const summary = unique(squash(area.summary).split(' ')).filter((word) => word.length > 4 && words.has(word)).length;
      return { name: area.name, score: terms.filter(has).length * 3 + summary };
    })
    .filter(({ name, score }) => score >= 3 && name !== COMMON_AREA)
    .sort((a, b) => b.score - a.score)
    .map(({ name }) => name);
  // Área de projeto antigo, quase sem palavras-chave: quem fala por ela é o texto corrido.
  const prose = [...areas.values()].filter(({ name }) => name !== COMMON_AREA).flatMap(areaItems).filter(({ kind }) => kind === PROSE);
  const points = scores(prose.map(({ line }) => line), text);
  const byText = unique(prose.map((item, index) => ({ item, points: points[index] })).filter((hit) => hit.points > 0).sort((a, b) => b.points - a.points).map(({ item }) => item.name));
  return unique([...byName.filter((name) => !areas.get(name).prose.length), ...byText, ...byName]).slice(0, limit);
}

// ───────────────────────────────────────────── o que já foi escrito fora das áreas

/** Os MDs de docs/ que não são área nem índice, em trechos. `owner` junta os arquivos de uma mesma SPEC. */
function writtenPassages(folders = ['docs']) {
  const found = [];
  const walk = (dir) => {
    if (!exists(dir)) return;
    for (const entry of fs.readdirSync(at(dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        // A SPEC aberta fica de fora: quem procura já tem o pedido dela na mão.
        if (file !== 'docs/features' && file !== 'docs/active') walk(file);
      } else if (entry.name.endsWith('.md') && file !== 'docs/INDEX.md') {
        const owner = /^docs\/\w+\/SPEC-\d{8}-\d{4}[^/]*(?=\/)/.exec(file)?.[0] ?? file;
        for (const passage of splitPassages(read(file))) found.push({ ...passage, file, owner });
      }
    }
  };
  folders.forEach(walk);
  return found;
}

/** O título de uma SPEC ou demanda; sem título, a primeira frase do objetivo. */
function documentTitle(owner) {
  const text = read(owner.endsWith('.md') ? owner : `${owner}/main.md`);
  const title = /^# (?:SPEC-[\w-]+)?[ \t]*(?::|—|-)?[ \t]*(.*)$/m.exec(text)?.[1].trim() ?? '';
  const goal = text.slice(Math.max(text.search(/^## /m), 0)).split('\n').find((line) => line.trim() && !/^[#>|]/.test(line.trim())) ?? '';
  return oneLine((title || goal || text).replace(/\*\*/g, ''), 170);
}

/** SPECs encerradas e demandas guardadas sobre o mesmo assunto, cada uma com os trechos que mais falam dele. */
function precedents(about, limit = 5) {
  // O cabeçalho de uma SPEC é só controle: data, status, dependências.
  const passages = writtenPassages(['docs/archive', 'docs/discard', 'docs/future']).filter(({ section, file, owner, text }) => (section || file === owner || !file.endsWith('/main.md')) && !(file.endsWith('/journal.md') && /^- .* · \*\*/m.test(text)));
  const points = scores(passages.map(({ title, text }) => `${title} ${text}`), about, 3);
  const ranked = passages.map((passage, index) => ({ ...passage, points: points[index] })).filter((hit) => hit.points > 0).sort((a, b) => b.points - a.points);
  const groups = new Map();
  for (const hit of ranked) {
    if (hit.points < ranked[0].points * 0.4) break;
    const mine = groups.get(hit.owner) ?? [];
    if (mine.length < 3 && !mine.some(({ file, title }) => file === hit.file && title === hit.title)) groups.set(hit.owner, [...mine, hit]);
  }
  const list = [...groups].slice(0, limit);
  if (!list.length) return [];
  return [
    'já escrito sobre isto, do mais próximo ao mais distante. Explica por que o código é assim e o que já deu errado; leia os trechos que decidem algo do seu desenho, não o arquivo todo:',
    ...list.flatMap(([owner, hits]) => [
      `- ${owner}: ${documentTitle(owner)}`,
      `  trechos: ${hits.map((hit) => `${hit.file === owner ? 'linhas ' : `${hit.file.slice(owner.length + 1)}:`}${span(hit)} "${oneLine(hit.title, 60)}"`).join(' · ')}`,
    ]),
  ];
}

const VAGUE = new Set('nao porque tambem entao ainda dele dela deles delas quem hoje assim apenas mais menos como quando onde qual este esta esse essa isso cada todo toda todos todas tudo nada nunca sem so sobre entre ate depois antes mesmo mesma outro outra seu sua tem ter vai pode deve fica ficar passa passar vale regra regras nova novo novas novos seja parte'.split(' '));
/** Começo das palavras que dizem algo: "devolução", "devoluções" e "devolver" contam como a mesma. */
const stemList = (text) => squash(text).split(' ').filter((word) => word.length >= 4 && /[a-z]/.test(word) && !STOPWORDS.has(word) && !VAGUE.has(word)).map((word) => word.slice(0, 5));
export const stems = (text) => new Set(stemList(text));

/** Quanto da frase mais curta está dita na outra, de 0 a 1. Compara palavras: em texto longo, pares de letras fazem quase tudo parecer igual. */
export function sameIdea(a, b) {
  const [short, long] = [stems(a), stems(b)].sort((x, y) => x.size - y.size);
  return short.size ? [...short].filter((stem) => long.has(stem)).length / short.size : 0;
}

/**
 * Regras de áreas que ninguém abriu, mas que falam do mesmo assunto. Palavra rara no projeto pesa mais que palavra comum.
 * Um pedido inteiro traz muitas palavras, então a regra precisa ter boa parte das dela ali; numa busca curta (`search`), uma palavra rara basta.
 */
export function relatedRules(text, areas, skip, { search = false, limit = search ? 6 : 5 } = {}) {
  const rules = [...areas.values()].flatMap((area) => [...area.rules].map(([slug, rule]) => ({ area: area.name, key: `${area.name}/${slug}`, text: rule.text, stems: [...stems(rule.text)] })));
  const seen = new Map();
  for (const rule of rules) for (const stem of rule.stems) seen.set(stem, (seen.get(stem) ?? 0) + 1);
  const weigh = (list) => list.reduce((total, stem) => total + Math.log((rules.length + 1) / seen.get(stem)), 0);
  const subject = stems(text);
  return rules
    .filter(({ area, key }) => area !== COMMON_AREA && !skip.has(area) && !skip.has(key))
    .map((rule) => {
      const shared = rule.stems.filter((stem) => subject.has(stem));
      if (search) return { ...rule, score: weigh(shared) };
      return { ...rule, score: shared.length < 2 ? 0 : weigh(shared) ** 2 / (weigh(rule.stems) || 1) };
    })
    .filter(({ score }) => score > (search ? 0.4 : 0.65) * Math.log(rules.length + 1))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
const relatedLines = (title, found) => (found.length ? [title, ...found.map(({ key, text }) => `- ${key}: ${oneLine(text, 260)}`)] : []);

/** Regras vizinhas que o contrato não cita. Quem emenda o contrato não recebe de novo as que já viu. */
function uncited(spec, areas) {
  const shown = spec.state('vizinhas', []);
  const text = [spec.title, spec.request, ...spec.contract.map((item) => item.text)].join('\n');
  const found = relatedRules(text, areas, new Set([...spec.areas, ...spec.contract.map((item) => item.key)])).filter(({ key }) => !shown.includes(key));
  if (found.length) spec.save('vizinhas', [...shown, ...found.map(({ key }) => key)]);
  return relatedLines('regras de outras áreas sobre o mesmo assunto. Se alguma se aplica aqui, cumpra e cite a chave no teste, sem mexer no contrato:', found);
}

/** Nomes de áreas vindos da linha de comando. "+nome" cria área; nome desconhecido é erro, para não nascer área por engano. */
function resolveAreas(list, areas) {
  return list.map((name) => {
    const fresh = name.startsWith('+');
    const clean = ownerOf(fresh ? name.slice(1) : name, areas);
    if (areas.has(clean)) return clean;
    if (!new RegExp(`^${SLUG}(?:/${SLUG})*$`).test(clean)) fail(`nome de área inválido: ${clean} (use minúsculas, números e hífen)`);
    if (fresh) return clean;
    const options = closest(clean, [...areas.keys()], 0.4);
    return fail(`área desconhecida: ${clean}.${options.length ? ` Parecidas: ${options.join(', ')}.` : ''} Para criar, escreva +${clean}`);
  });
}

// ───────────────────────────────────────────── próximo passo

const SIZES = { P: 'um comportamento, uma área', M: 'várias regras ou contrato novo', G: 'módulo novo, várias áreas ou mudança difícil de desfazer' };

/** O porte se escolhe antes de ler o código; P que cresceu passa a ser tratado como M. */
const isSmall = (spec) => spec.size === 'P' && spec.contract.length <= 3;

/** Revisão por alguém que não escreveu o código: sempre no G; no M, quando o risco paga o custo. */
function reviewReason(spec, changed) {
  if (spec.size === 'G') return 'porte G';
  const sensitive = isSmall(spec) ? [] : unique(spec.contract.filter((item) => item.key.includes('/')).map((item) => splitKey(item.key)[0])).filter((area) => (manifest().areas_sensiveis ?? []).includes(area));
  if (sensitive.length) return `mexe em área sensível (${sensitive.join(', ')})`;
  const lines = [...diffLines(spec, changed.filter((file) => !isTest(file))).values()].reduce((total, { added, removed }) => total + added.length + removed.length, 0);
  return lines > 400 ? `${lines} linhas de código mudaram` : null;
}

const reviewCall = () => `subagente spec-revisor (sem ele, um de uso geral): "Rode \`${TOOL} review\` em ${shown(root)} e faça o que ele diz."`;

const taskDone = (task, status, changed) => {
  const mine = status.filter((item) => task.keys.includes(item.key));
  return task.files.some((file) => changed.includes(file)) && mine.every((item) => item.ok);
};

function waveLines(spec, status, changed) {
  const { waves, notes } = planWaves(spec.tasks);
  const lines = [];
  const current = waves.findIndex((wave) => wave.some((task) => !taskDone(task, status, changed)));
  waves.forEach((wave, index) => {
    const state = current === -1 || index < current ? 'feita' : index === current ? 'agora' : 'depois';
    lines.push(`onda ${index + 1} (${state}): ${wave.map((task) => `T${task.number} ${task.title}`).join(' | ')}`);
  });
  lines.push(...notes.map((note) => `  ${note}`));
  if (current >= 0) {
    const open = waves[current].filter((task) => !taskDone(task, status, changed));
    lines.push(
      open.length > 1
        ? `próximo: dispare ${open.length} subagentes na mesma mensagem, um por tarefa, cada um só com este pedido: "Rode \`${TOOL} task <n>\` em ${shown(root)} e faça o que ele diz." (${open.map((task) => `T${task.number}`).join(', ')})`
        : `próximo: faça a T${open[0].number} aqui mesmo (${TOOL} task ${open[0].number} mostra o recorte dela)`,
    );
  }
  return { lines, open: current >= 0 };
}

const closeHint = (spec, lead = 'próximo: feche', reviewed = false) => [
  `${lead}, contando o que a próxima pessoa não veria no código${spec.size === 'P' ? ' (se houver)' : ''}, uma frase por item:`,
  `  ${TOOL} close --message "<o commit, no estilo do projeto; rodapé de coautoria, se você usa, vai aqui>" - <<'FIM'`,
  ...(reviewed ? ['  achado 1: o que você corrigiu, ou por que não procede (uma linha por achado da revisão)'] : []),
  '  - area decisão nome-curto: o que foi escolhido e o que se perde com isso',
  '  - area armadilha nome-curto: o que engana quem mexe aqui',
  '  - area rejeitado nome-curto: caminho descartado e por quê',
  '  - projeto decisão fluxo-nome: a → b → c, só se esta mudança criou, desviou ou cortou um caminho entre áreas',
  '  FIM',
  `  Ele roda os testes, confere provas, diff e força dos testes, leva as regras do contrato para as áreas e commita código e docs juntos. Faltou algo, ele diz tudo de uma vez e não grava nada (${TOOL} help close).`,
];

function nextSteps(spec, status, changed) {
  if (spec.contract.length === 0) return [`próximo: escreva o contrato (${TOOL} contract - <<'FIM')`];
  if (spec.tasks.length) {
    const { lines, open } = waveLines(spec, status, changed);
    if (open) return lines;
  }
  const missing = status.filter((item) => !item.ok);
  if (missing.length) {
    const screen = missing.some((item) => item.check?.kind === 'manual') && changed.some((file) => /\.(?:[jt]sx|vue|svelte|css|scss|html|dart)$/.test(file));
    return [`falta ${plural(missing.length, 'prova', 'provas')}:`, ...missing.map((item) => `  ${item.key}: ${item.missing}`), ...(screen ? ['  o que olhar numa tela: .claude/skills/spec-test/tela.md'] : [])];
  }
  const review = spec.state('revisao');
  const reason = review ? null : reviewReason(spec, changed);
  if (reason) {
    return [
      `próximo: revisão independente (${reason}), com um ${reviewCall()} Já está rodando? Só espere o relatório.`,
      ...closeHint(spec, 'Com o relatório, vá direto ao close', true),
    ];
  }
  const unanswered = (review?.achados ?? []).filter((finding) => !finding.resposta && finding.nivel !== 'menor');
  if (unanswered.length) return ['achados da revisão sem resposta:', ...unanswered.map((finding) => `  ${finding.n}. [${finding.nivel}] ${finding.texto}`), `próximo: corrija o que procede, sem medir de novo o que já veio medido, e responda cada um direto no close ("achado 1: corrigido em ...")`];
  return closeHint(spec);
}

function statusLines(spec, status) {
  return status.map((item) => `- [${item.ok ? 'x' : ' '}] ${contractText(item)}`);
}

/** As caixas do contrato são calculadas; a ferramenta só as reflete no arquivo. */
function markContract(spec, status) {
  const done = new Map(status.map((item) => [item.key, item.ok]));
  const section = spec.sections.find(({ title }) => title && plain(title) === 'contrato');
  if (!section) return spec;
  const lines = section.lines.map((line) => {
    const item = /^\s/.test(line) ? null : parseContractLine(line);
    return item ? contractLine(item, done.get(item.key)) : line;
  });
  return lines.join('\n') === section.lines.join('\n') ? spec : saveSections(spec, { Contrato: lines.join('\n') });
}

/** Acrescenta ou atualiza linhas do contrato e troca as seções enviadas; o que não veio fica como está. */
function mergeText(spec, input) {
  const [head, ...sections] = splitSections(input);
  const loose = [...head.lines];
  const replacements = {};
  for (const { title, lines } of sections) {
    if (plain(title) === 'contrato') loose.push(...lines);
    else if (plain(title) === 'memoria') replacements['Memória'] = unique([...spec.memory, ...lines.filter((line) => line.trim())]).join('\n');
    else replacements[title] = lines.join('\n');
  }
  const current = spec.sections.find(({ title }) => title && plain(title) === 'contrato')?.lines.filter((line) => line.trim() && !line.startsWith('<!--')) ?? [];
  for (const line of loose.filter((text) => text.trim())) {
    const item = /^\s/.test(line) ? null : parseContractLine(line);
    if (!item) {
      current.push(line);
      continue;
    }
    const index = current.findIndex((other) => !/^\s/.test(other) && parseContractLine(other)?.key === item.key);
    if (index >= 0) current[index] = contractLine(item);
    else current.push(contractLine(item));
  }
  if (loose.some((text) => text.trim())) replacements.Contrato = current.join('\n');
  return Object.keys(replacements).length ? saveSections(spec, replacements) : spec;
}

// ───────────────────────────────────────────── mapa do código

const mapFile = (spec, name) => `${spec.dir}/mapa-${name}.md`;
const mapNames = (spec) => fs.readdirSync(at(spec.dir)).map((entry) => /^mapa-(.+)\.md$/.exec(entry)?.[1]).filter(Boolean).sort();
const CITED_PATH = /[\w.@-]+(?:\/[\w.@-]+)+/g;

/** Uma linha que lembra do mapa: quem teve o contexto resumido volta por ela, e não relendo o código. */
function mapLine(spec) {
  const names = mapNames(spec);
  return names.length ? [`mapa do código: ${names.map((name) => `${name} (${plural(lineCount(mapFile(spec, name)), 'linha', 'linhas')})`).join(', ')}. ${TOOL} map mostra: leia-o em vez de reler os arquivos`] : [];
}

/** O que os mapas dizem sobre os arquivos de uma tarefa, até onde couber. */
function mapFor(spec, files, budget = 9_000) {
  const names = files.map((file) => path.posix.basename(file));
  const passages = mapNames(spec).flatMap((name) => splitPassages(read(mapFile(spec, name))).map(({ text }) => ({ name, text, hits: names.reduce((sum, file) => sum + text.split(file).length - 1, 0) })));
  const useful = passages.filter(({ hits }) => hits);
  let room = budget;
  const kept = new Set([...useful].sort((a, b) => b.hits - a.hits).filter(({ text }) => (text.length <= room ? ((room -= text.length), true) : false)));
  const more = unique(useful.filter((passage) => !kept.has(passage)).map(({ name }) => name));
  return [...useful.filter((passage) => kept.has(passage)).map(({ text }) => text), ...(more.length ? [`(há mais sobre os seus arquivos: ${TOOL} map ${more.join(' ou map ')})`] : [])];
}

/** Referências de um mapa que o código desmente: arquivo que não existe, ou linha depois do fim. */
function wrongReferences(text) {
  const cited = unique([...text.matchAll(/((?:[\w.@-]+\/)+[\w.@-]+\.\w+):(\d+)/g)].map(([, file, line]) => `${file}:${line}`));
  return cited.filter((reference) => {
    const [, file, line] = /^(.*):(\d+)$/.exec(reference);
    return !exists(file) || Number(line) > lineCount(file);
  });
}

/** Quanto código a memória cita sobre um pedido. Mais que isto não cabe no contexto de quem ainda vai desenhar e escrever. */
const TOO_MUCH_CODE = 350_000;
function codeCited(text) {
  const files = unique([...text.matchAll(CITED_PATH)].map(([file]) => file.replace(/\.+$/, ''))).filter((file) => !isDocs(file) && exists(file) && fs.statSync(at(file)).isFile());
  return files.reduce((sum, file) => ({ files: sum.files + 1, lines: sum.lines + lineCount(file), chars: sum.chars + read(file).length }), { files: 0, lines: 0, chars: 0 });
}

function readingPlan({ files, lines, chars }) {
  if (chars < TOO_MUCH_CODE) return [];
  return [
    `código citado acima: ${plural(files, 'arquivo', 'arquivos')}, ${lines} linhas, uns ${Math.round(chars / 3_500)} mil tokens. Não cabe no seu contexto junto com o trabalho: quando ele enche, vira resumo, e você relê tudo.`,
    'Não comece lendo. Mande subagentes mapearem em paralelo, um por módulo, com o pedido que este comando monta:',
    `  ${TOOL} map <módulo> --read <arquivos>`,
    '',
  ];
}

// ───────────────────────────────────────────── comandos do ciclo

const commands = {};

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const onProtected = () => manifest().ramos_protegidos.includes(currentBranch());

function dirtyFiles() {
  const files = unique([...gitList(['diff', '--name-only', '--no-renames', '--relative', headCommit() || EMPTY_TREE]), ...untracked()]).filter((file) => !isDocs(file));
  return Object.fromEntries(files.map((file) => [file, blobOf(file)]));
}

const contractHelp = (size, area, mapFirst = false) => [
  ...(size === 'G' ? ['porte G: leia antes .claude/skills/spec-plan/grande.md (como fatiar, mapear o código, desenhar e dividir em tarefas paralelas)'] : []),
  `próximo: ${mapFirst ? 'com o mapa na mão,' : 'leia o código que importa e'} escreva o contrato, uma linha por regra que nasce, muda ou morre:`,
  '',
  `${TOOL} contract - <<'FIM'`,
  `nova ${area}/<regra>: comportamento novo, com os números e limites`,
  `muda ${area}/<regra existente>: texto novo da regra (o teste que a cita muda junto)`,
  `remove ${area}/<regra existente>: por que deixa de valer`,
  `vale ${area}/<regra existente>: só se o código a descumpria, ou se você teve de interpretá-la aqui`,
  'entrega <nome>: o que não vira regra | manual: como conferir      (ou | comando: `...`)',
  '## Fora',
  '- o que alguém poderia esperar e não entra',
  ...(size === 'P' ? [] : ['## Desenho', size === 'G' ? 'módulos, interfaces com assinatura, dados, ordem de entrada em produção, riscos' : '(só se houver decisão que o código não mostra)']),
  ...(size === 'G' ? ['## Tarefas', `- T1 título | arquivos: src/a.js, test/a.test.js | regras: ${area}/x | depende: T2`] : []),
  'FIM',
  '',
  'Poucas linhas, e cheias: o que se decide junto fica junto. Costuma dar de 1 a 3 no P, de 3 a 8 no M e até 25 no G.',
  'Regra antiga que só se aplica não ganha linha: cumpra, e cite a chave dela no teste que a exercita. O fechamento recolhe essas citações.',
  'Chaves curtas, em minúsculas com hífen. O texto de nova e muda vira a memória da área: escreva a regra como ela vai valer, sem "hoje", "agora" nem "passa a". "(suposto)" no fim da linha marca o que você decidiu sem o usuário; ele vê isso no fechamento.',
  'Cada linha precisa de um teste que cite a chave, no título ou num comentário.',
  'Não precisa nascer completo: linha a mais entra a qualquer hora, linha mudada pede --reason, linha a menos só com a palavra do usuário.',
];

/** Na entrada da abertura, o pedido vem antes e o contrato depois. Linha de contrato torta fica no contrato, onde vira erro: no pedido ela sumiria calada. */
const LOOKS_LIKE_CONTRACT = /^(?:- )?(?:\[.\] )?(?:nova|muda|vale|remove) \S*\/\S*:/;
const CONTRACT_SECTION = /^## (?:Contrato|Fora|Desenho|Tarefas)\s*$/i;
function splitOpening(input) {
  const lines = input.split('\n');
  const isLine = (line) => Boolean(parseContractLine(line)) || LOOKS_LIKE_CONTRACT.test(line.trim());
  if (!lines.some(isLine)) return { request: input, contract: '' };
  const start = lines.findIndex((line) => isLine(line) || CONTRACT_SECTION.test(line));
  return { request: lines.slice(0, start).join('\n').trim(), contract: lines.slice(start).join('\n') };
}

/** SPEC aberta na principal: alguém fez o merge antes de fechar, e ali ela trava toda demanda nova. */
const strayOpen = (open) => open.map((id) => `${id} chegou à ${currentBranch()} sem ter sido fechada. Feche na branch dela e traga de novo: git switch ${loadSpec('active', id).branch} (com -c, se a branch não existe mais)`).join('\n');

commands.open = async (rest, flags) => {
  const areas = loadAreas();
  const open = specDirs('active');
  const words = rest.filter((word) => word !== '-');
  if (open.length && flags['include-changes'] && !words.length) {
    const spec = activeSpec(flags);
    spec.save('abertura', { ...spec.state('abertura', {}), sujos: {} });
    return say(`${spec.id}: o que já estava alterado antes agora faz parte dela`);
  }
  if (open.length && onProtected()) fail(strayOpen(open));
  if (open.length) fail(`já existe SPEC ativa nesta branch: ${open.join(', ')}\nContinue (${TOOL} status) e feche. Se a outra é mais urgente: ${TOOL} pause "<onde parou>", git switch ${loadSpec('active', open[0]).base} e abra de lá.`);
  if (!words.length) fail(`uso: ${TOOL} open "<título curto>" --size P|M|G --areas a,b\n${Object.entries(SIZES).map(([size, text]) => `  ${size}: ${text}`).join('\n')}`);
  const slug = words.length === 1 && exists(`docs/future/${words[0]}.md`) ? words[0] : slugify(words.join(' '), 8);
  const size = String(flags.size ?? 'M').toUpperCase();
  const program = programName(flags);
  if (!SIZES[size]) fail(`porte inválido: ${flags.size}. Use P, M ou G`);

  const stub = `docs/future/${slug}.md`;
  const stored = exists(stub) ? read(stub) : '';
  // Demanda que veio de uma versão antiga do SDD volta com o id que tinha: é por ele que commits, provas e outras SPECs a citam.
  const former = /^Id na versão antiga: (SPEC-\d{8}-\d{4}-[\w-]+)\s*$/m.exec(stored)?.[1];
  const taken = former && ['active', 'archive', 'discard'].some((phase) => specDirs(phase).some((other) => other.startsWith(former.slice(0, 18))));
  const fromFuture = stored.replace(FUTURE_FIELDS, '').trim();
  const input = splitOpening(hideSecrets(await readInput(rest.includes('-'))));
  // Resposta a uma pergunta com opções não é pedido.
  const prompt = userPrompts().filter(({ pergunta }) => !pergunta).at(-1);
  const lastPrompt = prompt?.texto ?? '';
  const file = typeof flags.request === 'string' ? path.resolve(flags.request) : null;
  if (file && !fs.existsSync(file)) fail(`não achei o arquivo do pedido: ${flags.request}`);
  const guessed = !file && !input.request && !fromFuture;
  const request = hideSecrets((file ? fs.readFileSync(file, 'utf8') : input.request || fromFuture || lastPrompt).replace(/\r\n/g, '\n').trim());
  const phrase = words.join(' ').trim();
  const title = (/\s/.test(phrase) ? phrase : phrase.replace(/-/g, ' ')).replace(/^./, (char) => char.toUpperCase());

  const chosen = flags.areas ? resolveAreas(splitList(flags.areas), areas) : suggestAreas(`${title} ${request}`, areas);
  if (!chosen.length) fail(`diga as áreas com --areas a,b (+nome cria uma nova).\nÁreas: ${[...areas.keys()].join(', ') || '(nenhuma ainda)'}`);

  const before = flags['include-changes'] ? {} : dirtyFiles();
  let branch = currentBranch();
  const created = !branch || onProtected();
  const base = created ? branch || headCommit() : manifest().ramos_protegidos.find((name) => git(['rev-parse', '--verify', '-q', name], { soft: true }).ok) ?? branch;
  const claimed = claims().find((claim) => !claim.over && (claim.id === former || claim.id.slice(19) === slug));
  if (claimed) fail(`${claimed.id} já está em desenvolvimento${claimed.who ? `, por ${claimed.who}` : ''}, na branch ${claimed.branch}: git switch ${claimed.branch}\nSe aquele trabalho foi abandonado, apague ${claimFile(claimed.id)} e abra de novo.`);
  if (created) {
    branch = `spec/${slug}`;
    const result = git(['switch', '-c', branch], { soft: true });
    if (!result.ok) fail(`não consegui criar a branch ${branch}: ${result.err.trim()}\nSe ela já existe, continue nela: git switch ${branch}`);
  }
  const id = former && !taken ? former : `SPEC-${now().replace(/[-:]/g, '').replace(' ', '-')}-${slug}`;
  const dir = `docs/active/${id}`;
  // O journal e as provas que a demanda já tinha seguem com a SPEC.
  const kept = exists(`docs/future/${slug}`) ? filesUnder(`docs/future/${slug}`) : [];
  if (kept.length) {
    fs.mkdirSync(at('docs/active'), { recursive: true });
    retry(() => fs.renameSync(at(`docs/future/${slug}`), at(dir)));
  }
  write(`${dir}/main.md`, [
    `# ${id}: ${title}`,
    '',
    `**Porte:** ${size} | **Áreas:** ${chosen.join(', ')} | **Branch:** ${branch} | **Base:** ${base}`,
    ...(program ? [`**Programa:** ${program}`] : []),
    ...(stored.match(FUTURE_FIELDS) ?? []).map((line) => line.trim()).filter((line) => !program || !programOf(line)).filter((line) => line !== `Id na versão antiga: ${id}`),
    '',
    '## Pedido',
    '',
    ...(request || '(escreva aqui o pedido do usuário, com as palavras dele)').split('\n').map((line) => `> ${line}`.trimEnd()),
    '',
    '## Contrato',
    '',
    '## Memória',
    '',
  ].join('\n'));
  // Várias SPECs podem nascer do mesmo pedido: a história de cada uma começa onde a da anterior parou.
  const since = Math.max(prompt?.ms ?? Date.now(), ...marks().map((mark) => mark.em));
  // Em texto: treze dígitos seguidos parecem número de cartão para quem procura segredo no projeto.
  writeJson(`${dir}/.estado/abertura.json`, { em: now(), hora: new Date().toISOString(), desde: new Date(Math.min(since, Date.now())).toISOString(), base: headCommit() || EMPTY_TREE, sujos: before, ...(id === former ? { id_antigo: id } : {}), ...(stored ? { guardada: slug } : {}) });
  if (stored) fs.rmSync(at(stub));
  refreshPrograms();

  const others = specsInOtherBranches().filter((spec) => spec.keys.some(({ key }) => chosen.includes(splitKey(key)[0])) || spec.areas?.some((area) => chosen.includes(area)));
  const dirty = Object.keys(before);
  say(
    `aberta: ${id} · porte ${size} · branch ${branch}${created ? ` (criada a partir de ${base})` : ''}`,
    `arquivo: ${dir}/main.md${request ? '' : ' (o pedido ficou em branco: preencha com as palavras do usuário)'}`,
    ...(kept.length ? [`veio com a demanda: ${unique(kept.map((file) => file.slice(`docs/future/${slug}/`.length).replace(/\/.*$/, '/'))).join(', ')} (${plural(kept.length, 'arquivo', 'arquivos')}), agora em ${dir}`] : []),
    ...(guessed && request ? [`pedido, pela última mensagem do usuário: "${oneLine(request, 160)}". Se não é este, troque em ## Pedido`] : []),
    ...(flags.areas ? [] : [`áreas escolhidas pelas palavras do pedido: ${chosen.join(', ')}`]),
    ...(dirty.length ? [`já estavam alterados e ficam fora desta SPEC: ${dirty.slice(0, 8).join(', ')}${dirty.length > 8 ? '…' : ''}`, `  se fazem parte dela: ${TOOL} open --include-changes`] : []),
    ...others.map((spec) => `em voo na branch ${spec.branch}: ${spec.title} (${spec.keys.map(({ action, key }) => `${action} ${key}`).join(', ') || spec.areas.join(', ')})`),
    ...(git(['remote'], { soft: true }).out.trim() ? [`outro clone só fica sabendo desta SPEC com ${TOOL} announce`] : []),
  );
  if (input.contract) say(acceptContract(mergeText(loadSpec('active', id), input.contract), areas));
  else {
    const related = relatedLines('regras de outras áreas sobre o mesmo assunto (se alguma se aplica aqui, cumpra e cite a chave no teste):', relatedRules(`${title}\n${request}`, areas, new Set(chosen)));
    const written = precedents(`${title}\n${request}`);
    const pack = contextPack(chosen, areas, { budget: size === 'G' ? 22_000 : 16_000, about: `${title}\n${request}` });
    const plan = readingPlan(codeCited(`${request}\n${pack}`));
    say('', pack, '', ...(related.length ? [...related, ''] : []), ...(written.length ? [...written, ''] : []), ...plan, ...contractHelp(size, chosen[0], plan.length > 0));
  }
  return 0;
};

commands.context = async (rest) => {
  const areas = loadAreas();
  const named = rest.flatMap((word) => word.split(',')).filter(Boolean);
  const byName = named.length && named.every((name) => areas.has(name));
  const names = byName ? named : suggestAreas(rest.join(' '), areas);
  const related = byName ? [] : relatedLines('regras de outras áreas sobre o mesmo assunto:', relatedRules(rest.join(' '), areas, new Set(names), { search: true }));
  if (!names.length && !related.length) fail(`nenhuma área casa com isso. Áreas: ${[...areas.keys()].join(', ')}`);
  const [open] = byName ? specDirs('active') : [];
  const spec = open && loadSpec('active', open);
  const about = spec ? [spec.title, spec.text('Pedido'), ...spec.contract.map((item) => item.text)].join('\n') : byName ? '' : rest.join(' ');
  const written = about ? precedents(about) : [];
  say(contextPack(names, areas, { about }), ...(related.length ? ['', ...related] : []), ...(written.length ? ['', ...written] : []));
  return 0;
};

/** A forma do código, para o subagente. A sessão principal lê o mesmo no CLAUDE.md, antes de desenhar. */
const CODE_SHAPE = 'No código, a menor mudança, com o que já existe. Entrada que falta ou vem com outro tipo é recusada antes de tudo. Função que não cabe numa tela se divide: conferir, calcular, aplicar.';

/** O que fica sem teste com mais frequência, e que a quebra proposital não alcança. */
const WEAK_SPOTS = 'Prove também onde a regra costuma quebrar: os dois lados de cada limite, a contagem que atravessa mudança de estado, as operações em outra ordem e toda recusa deixando tudo como estava.';

/** Confere e lacra o contrato que está no main.md; devolve o que dizer a quem escreveu. */
function acceptContract(spec, areas, flags = {}) {
  const problems = contractProblems(spec, areas);
  const plan = planWaves(spec.tasks);
  const keys = new Set(spec.contract.map((item) => item.key));
  problems.push(...plan.problems, ...spec.tasks.flatMap((task) => task.keys.filter((key) => !keys.has(key)).map((key) => `T${task.number} cita ${key}, que não está no contrato`)));
  if (spec.size === 'G' && !spec.text('Desenho')) problems.push('porte G precisa de ## Desenho: módulos, interfaces com assinatura, dados e riscos');
  if (problems.length) fail(`o contrato ainda não fecha:\n${problems.map((problem) => `  - ${problem}`).join('\n')}\nMande só as linhas corrigidas, com ${TOOL} contract - <<'FIM'; as outras já estão em ${spec.dir}/main.md`);

  const needsUser = manifest().aprovacao === 'usuario' && !isSmall(spec) && !spec.state('lacre')?.aprovado;
  const approval = flags.approved ? { em: now(), ...checkQuote(flags.approved) } : undefined;
  const change = sealChanges(spec);
  const result = sealContract(spec, areas, { reason: typeof flags.reason === 'string' ? flags.reason : undefined, approval });
  writeJournal(spec, [
    ...(change?.changed ?? []).map(({ before, after }) => ({ kind: 'contrato', text: `mudou "${whereTheyDiffer(before, after, 300).join('" para "')}". Motivo: ${flags.reason}` })),
    ...(change?.added ?? []).map((item) => ({ kind: 'contrato', text: `entrou "${oneLine(contractText(item), 300)}"${typeof flags.reason === 'string' ? `. Motivo: ${flags.reason}` : ''}` })),
    ...(approval ? [{ kind: 'contrato', text: `aprovado pelo usuário: "${approval.citacao}"${approval.conferida ? '' : ' (citação não conferida)'}` }] : []),
  ]);
  const by = (action) => spec.contract.filter((item) => item.action === action).length;
  const forgotten = forgottenRequirements(spec);
  const assumed = spec.contract.filter((item) => ASSUMED.test(item.text));
  const others = specsInOtherBranches().flatMap((other) => other.keys.filter(({ key, action }) => keys.has(key) && action !== 'vale').map(({ key }) => `${key} também está em ${other.id}, na branch ${other.branch}`));
  const lines = [
    `contrato ${{ novo: 'lacrado', emendado: 'emendado', ampliado: 'ampliado', igual: 'sem mudança' }[result]}: ${ACTIONS.filter(by).map((action) => `${by(action)} ${action}`).join(', ')}. A partir daqui só o usuário reduz.`,
    ...(assumed.length ? [`suposições suas, para o usuário ver no fim: ${assumed.map((item) => item.key).join(', ')}`] : []),
    ...(assumed.some(decidesHere) ? [`as que são "vale" viram decisão na área quando a SPEC fechar`] : []),
    ...others.map((text) => `atenção: ${text}`),
    ...(forgotten.length ? [`o pedido também numera ${forgotten.join(', ')}, e nenhuma linha os cita: cubra, ou diga em ## Fora por que não entram`] : []),
    ...(['novo', 'ampliado'].includes(result) ? uncited(spec, areas) : []),
  ];
  if (needsUser && !approval) return [...lines, `próximo: mostre o contrato ao usuário e espere. Com o ok dele: ${TOOL} contract --approved "<o que ele respondeu>"`];
  if (spec.tasks.length) return [...lines, ...waveLines(spec, contractStatus(spec, areas, findProofs(areaNamesOf(areas, spec))), changedFiles(spec)).lines];
  const cite = `Cada teste cita a chave da regra que prova, no título ou num comentário. ${WEAK_SPOTS}`;
  const reviewed = spec.state('revisao');
  const review = reviewed ? null : reviewReason(spec, []);
  if (review) {
    return [
      ...lines,
      `próximo: escreva o código do contrato inteiro. Com ele de pé, dispare a revisão independente (${review}) em segundo plano e escreva os testes enquanto ela lê:`,
      `  ${reviewCall()}`,
      `${cite} Quem relê o código inteiro é o revisor, não você.`,
      ...closeHint(spec, 'Com testes e relatório prontos, vá direto ao close', true),
    ];
  }
  return [...lines, `próximo: escreva os testes e o código do contrato inteiro. ${cite}`, ...closeHint(spec, 'Depois, vá direto ao close', Boolean(reviewed?.achados.length))];
}

/** Quem volta a trabalhar já leu a nota da pausa. */
const resume = (spec) => spec?.state('pausa') && spec.save('pausa', null);

commands.contract = async (rest, flags) => {
  const areas = loadAreas();
  const input = hideSecrets(await readInput(rest.includes('-')));
  let spec = activeSpec(flags);
  resume(spec);
  if (input) spec = mergeText(spec, input);
  say(acceptContract(spec, areas, flags));
  return 0;
};

commands.task = async (rest, flags) => {
  const spec = activeSpec(flags);
  const areas = loadAreas();
  const number = Number(String(rest[0] ?? '').replace(/^t/i, ''));
  const task = spec.tasks.find((item) => item.number === number) ?? fail(`tarefa não encontrada: ${rest[0] ?? ''}. Existem: ${spec.tasks.map((item) => `T${item.number}`).join(', ') || 'nenhuma'}`);
  const mine = spec.contract.filter((item) => task.keys.includes(item.key));
  const names = unique(mine.filter((item) => item.key.includes('/')).map((item) => splitKey(item.key)[0]));
  const tests = task.files.filter(isTest);
  const map = mapFor(spec, task.files);
  say(
    `# T${task.number}: ${task.title}`,
    `Parte de ${spec.id}. Outros agentes trabalham ao mesmo tempo nesta mesma pasta, cada um nos arquivos dele.`,
    '',
    `Seus arquivos (só mexa neles): ${task.files.join(', ')}`,
    '',
    'Regras que você cumpre e prova:',
    ...mine.map((item) => `- ${contractText(item)}`),
    '',
    ...(spec.text('Desenho') ? ['Desenho combinado (siga as assinaturas à risca; os outros contam com elas):', spec.text('Desenho'), ''] : []),
    ...(spec.text('Fora') ? ['Fora do escopo:', spec.text('Fora'), ''] : []),
    ...(map.length ? ['Mapa do código, de quem já o leu para esta SPEC (as linhas podem ter andado):', ...map, ''] : []),
    contextPack(names, areas, { budget: 7000, about: [task.title, ...mine.map(contractText)].join('\n') }),
    '',
    'Como trabalhar:',
    '- Leia só o código de que precisa, siga o estilo dele e escreva o teste junto. Cada regra acima aparece pela chave no título de um teste ou num comentário dele.',
    `- ${CODE_SHAPE}`,
    `- ${WEAK_SPOTS}`,
    `- Rode seus testes quando tudo estiver escrito: ${TOOL} test ${tests.join(' ') || '<seus testes>'}`,
    '- Falhou por causa de um arquivo que não é seu? Outro agente está no meio dele: espere um minuto e repita, sem mexer nele.',
    '- Não rode a suíte completa, não edite docs/ e não use git add, commit, stash, switch nem restore: quem coordena faz isso.',
    '- Precisa de algo fora dos seus arquivos? Não mexa: diga na resposta.',
    '',
    'Responda em até 8 linhas: o que ficou pronto, o que decidiu que não estava no contrato, o que a próxima pessoa precisa saber e o que faltou.',
  );
  return 0;
};

commands.map = async (rest, flags) => {
  const spec = activeSpec(flags);
  const names = mapNames(spec);
  const [name] = rest.filter((word) => word !== '-').map((word) => slugify(word, 6));
  if (!name) {
    say(names.length ? names.map((item) => `# ${item} (${mapFile(spec, item)})\n\n${read(mapFile(spec, item)).trim()}\n`) : `nenhum mapa ainda. Para encomendar um a um subagente: ${TOOL} map <módulo> --read <arquivos>`);
    return 0;
  }
  if (rest.includes('-')) {
    const text = await readInput(true);
    if (!text) fail(`uso: ${TOOL} map ${name} - <<'FIM' ... FIM`);
    write(mapFile(spec, name), `${text.trim()}\n`);
    const wrong = wrongReferences(text);
    say(`mapa guardado: ${mapFile(spec, name)} (${plural(text.trim().split('\n').length, 'linha', 'linhas')})`, ...(wrong.length ? [`não existe no código, confira e grave de novo: ${wrong.slice(0, 12).join(', ')}`] : []));
    return 0;
  }
  if (!flags.read) {
    if (!names.includes(name)) fail(`não há mapa "${name}"${names.length ? `; existem: ${names.join(', ')}` : ''}. Para encomendar a um subagente: ${TOOL} map ${name} --read <arquivos>`);
    say(read(mapFile(spec, name)).trim());
    return 0;
  }
  const files = splitList(flags.read).map((file) => file.replace(/\\/g, '/'));
  const missing = files.filter((file) => !exists(file));
  if (missing.length) fail(`não existe: ${missing.join(', ')}`);
  const written = precedents(`${spec.title} ${files.map((file) => path.posix.basename(file).replace(/\.\w+$/, '')).join(' ')}`, 3);
  say(
    `# Mapa de ${name}, para ${spec.id}: ${spec.title}`,
    'Você lê o código para quem vai mudá-lo sem ter lido. Não edite nada nem use git. Outros agentes mapeiam outras partes ao mesmo tempo.',
    '',
    'Pedido do usuário:',
    spec.request,
    '',
    `Leia: ${files.map((file) => (fs.statSync(at(file)).isFile() ? `${file} (${lineCount(file)} linhas)` : `${file}/`)).join(', ')}.`,
    'Só esses, e neles só o que o pedido toca: `grep -n` das assinaturas primeiro, depois os trechos. De arquivo fora da lista, diga com `grep` quem usa o quê e onde, sem abrir; se um deles decide o desenho, anote "abrir depois", com arquivo:linha.',
    'Umas 15 chamadas costumam bastar. Quem vai mudar o código abre o trecho na hora: você aponta, não esgota.',
    ...(written.length ? ['', ...written] : []),
    '',
    'Escreva até umas 80 linhas curtas, tudo com arquivo:linha:',
    '- onde a mudança entra: a função, o que ela faz ali e o que o pedido muda nela;',
    '- as assinaturas exatas que a mudança usa ou altera (tipos, campos, variantes, erros), e quem mais depende de cada uma;',
    '- o que este código garante e não pode deixar de garantir: ordem, retomada depois de queda, limites, mensagens que algum teste confere;',
    '- os testes que o cobrem, o que cada um prova, e as funções de apoio que montam o cenário;',
    '- armadilhas, e o que o pedido supõe e o código desmente.',
    'Trecho de código, só quando o texto exato importa. O que procurou e não achou, diga.',
    '',
    'Grave com o comando abaixo. Ele confere as referências sozinho; não as confira uma a uma:',
    `${TOOL} map ${name} - <<'FIM'`,
    '...',
    'FIM',
    'Depois responda em até 5 linhas: onde a mudança entra e o que surpreendeu. O mapa não precisa vir na resposta.',
  );
  return 0;
};

commands.test = async (rest, flags) => {
  const given = rest.filter((word) => word !== '-');
  const config = manifest().comandos;
  const areas = loadAreas();
  if (given.length) {
    const missing = given.filter((file) => !exists(file));
    if (missing.length) fail(`não existe: ${missing.join(', ')}`);
    if (!config.arquivo) fail(`falta o comando para rodar só alguns arquivos, em ${MANIFEST}: comandos.arquivo (use {arquivos}, {pastas}, {nomes} ou {cargo})`);
    const command = testCommand(config.arquivo, given);
    if (!command) fail(`comandos.arquivo (${config.arquivo}) não sabe rodar ${given.join(', ')}`);
    const open = specDirs('active').length ? activeSpec(flags) : null;
    const outcome = await recheck(await runAll([{ name: 'testes', command, isTest: true }]), open, open ? changedFiles(open) : Object.keys(dirtyFiles()));
    say(outcome.lines);
    return outcome.ok || outcome.unstable ? 0 : 1;
  }

  let spec = specDirs('active').length ? activeSpec(flags) : null;
  if (spec?.contract.length) {
    const problems = contractProblems(spec, areas);
    if (problems.length) fail(`o contrato tem problema:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    sealContract(spec, areas);
  }
  const proofs = findProofs(areaNamesOf(areas, spec));
  const changed = spec ? changedFiles(spec) : Object.keys(dirtyFiles());
  let outcome;
  let files = [];
  if (flags.all) {
    const [suite, deliveries] = await Promise.all([fullSuite({ force: Boolean(flags.again), spec, changed }), spec ? runDeliveries(spec) : { ok: true, lines: [] }]);
    outcome = { ok: suite.ok && deliveries.ok, unstable: deliveries.ok && suite.unstable, lines: [...suite.lines, ...deliveries.lines] };
  } else {
    files = affectedTests({ spec, areas, proofs, changed });
    outcome = await runChanged(spec, files, changed);
  }
  say(outcome.lines);
  if (!spec) return outcome.ok ? 0 : 1;
  const status = contractStatus(spec, areas, proofs);
  spec = markContract(spec, status);
  resume(spec);
  if (status.length) say(`contrato: ${status.filter((item) => item.ok).length} de ${status.length} com prova`, ...staleRules(spec, status, proofs).map((text) => `atenção: ${text}`));
  if (!outcome.ok) {
    if (!outcome.unstable) say('próximo: corrija a causa e rode de novo só depois de mudar algo.');
    return 1;
  }
  if (!flags.all && status.length && almostProven(status)) say(challengeLines(await challenge(spec, changed, files)));
  say(nextSteps(spec, status, changed));
  return 0;
};

commands.prove = async (rest, flags) => {
  const spec = activeSpec(flags);
  const [key, ...words] = rest;
  const item = spec.contract.find((entry) => entry.key === key) ?? fail(`não está no contrato: ${key ?? ''}`);
  if (item.check?.kind !== 'manual') fail(`${key} não é conferência manual: ${item.action === 'entrega' ? 'o comando dela prova' : 'a prova é um teste que cite a chave'}`);
  const evidence = words.join(' ').trim();
  if (evidence.length < 10) fail(`diga o que você viu: ${TOOL} prove ${key} "<passos e resultado>"`);
  spec.save('manuais', { ...spec.state('manuais', {}), [key]: { em: now(), evidencia: evidence } });
  say(`${key}: conferência registrada`);
  return 0;
};

const FINDING = /^(?:[-*]|\d+[.)])?\s*\[(bloqueia|importa|menor)\]\s*(.+)$/i;

commands.review = async (rest, flags) => {
  const spec = activeSpec(flags);
  const areas = loadAreas();
  const input = await readInput(rest.includes('-'));
  if (input) {
    const lines = input.split('\n').map((line) => line.trim()).filter(Boolean);
    const findings = lines.map((line) => FINDING.exec(line)).filter(Boolean).map(([, level, text], index) => ({ n: index + 1, nivel: level.toLowerCase(), texto: text, resposta: null }));
    if (!findings.length && !/nenhum/i.test(input)) fail('formato: uma linha por achado, "[bloqueia|importa|menor] arquivo:linha: o que acontece e quando", ou "nenhum achado"');
    spec.save('revisao', { em: now(), arvore: codeTree(), achados: findings });
    say(findings.length ? `registrados: ${plural(findings.length, 'achado', 'achados')}` : 'registrado: nenhum achado');
    return 0;
  }
  const changed = changedFiles(spec);
  const inContract = new Set(spec.contract.map((item) => item.key));
  const touched = [...areas.values()].filter((area) => area.name === COMMON_AREA || spec.areas.includes(area.name) || changed.some(matcher(area.files)));
  const standing = touched.flatMap((area) => [...area.rules].filter(([slug]) => !inContract.has(`${area.name}/${slug}`)).map(([slug, rule]) => `- ${area.name}/${slug}: ${oneLine(rule.text, 200)}`));
  say(
    `# Revisão de ${spec.id}: ${spec.title}`,
    'Você não escreveu este código. Procure onde ele falha de verdade; não edite nada.',
    '',
    'Pedido do usuário:',
    spec.request,
    '',
    'Contrato:',
    ...spec.contract.map((item) => `- ${contractText(item)}`),
    '',
    ...(spec.text('Fora') ? ['Fora do escopo:', spec.text('Fora'), ''] : []),
    ...(spec.text('Desenho') ? ['Desenho:', spec.text('Desenho'), ''] : []),
    ...(standing.length ? ['Regras que já valiam nas áreas tocadas e continuam valendo:', ...standing, ''] : []),
    `Arquivos (${changed.length}): ${changed.join(', ')}`,
    `Diff: git diff ${baseCommit(spec).slice(0, 12)} -- ${changed.length > 25 ? '<arquivos>' : changed.map(quoteArg).join(' ')}   (arquivo ainda não versionado: leia inteiro)`,
    '',
    'Confira, nesta ordem:',
    '1. Pedido × contrato × código: algo pedido que ficou de fora, feito pela metade, contrário ao pedido, ou feito sem ninguém pedir?',
    '2. Cada regra: o código a cumpre nos limites (zero, vazio, malformado, repetido, último instante, ordem trocada, falha no meio)?',
    '3. Regras que já valiam: alguma foi quebrada, ou reimplementada em vez de reusada?',
    '4. O que se paga caro depois: dado corrompido, dinheiro errado, corrida, vazamento, erro engolido, segurança, custo que cresce com o histórico (laço dentro de laço, livro inteiro relido a cada item).',
    'O que bloqueia ou importa, confirme lendo o código ou rodando um caso curto num script fora do repositório. O que é menor, aponte sem medir. Só registre o que tem cenário concreto de falha; gosto pessoal não entra.',
    'Quem escreveu está esperando: leia tudo uma vez, confirme o que pesa e registre. Não monte um segundo sistema para comparar nem rode testes em massa; a suíte e a força dos testes já são conferidas por fora.',
    ...(contractStatus(spec, areas, findProofs(areaNamesOf(areas, spec))).every((item) => item.ok) ? [] : ['Os testes estão sendo escritos enquanto você lê: teste que falta não é achado.']),
    '',
    'Registre com:',
    `${TOOL} review - <<'FIM'`,
    '[bloqueia] src/a.js:10: com X, acontece Y; o contrato pede Z',
    '[importa] ...',
    '[menor] ...',
    'FIM',
    'Sem achados, registre "nenhum achado". Depois responda só com a mesma lista.',
  );
  return 0;
};

// ───────────────────────────────────────────── fechamento

/** Tira do texto do fechamento as respostas aos achados; o resto é memória. */
function mergeClosing(spec, input) {
  const answers = [];
  const rest = [];
  for (const line of input.split('\n')) {
    const match = /^\s*(?:-\s*)?achado (\d+):\s*(.+)$/i.exec(line);
    if (match) answers.push([Number(match[1]), match[2].trim()]);
    else rest.push(line);
  }
  const review = spec.state('revisao');
  if (answers.length) {
    if (!review) fail('não há revisão registrada para responder');
    for (const [number, text] of answers) {
      const finding = review.achados.find(({ n }) => n === number) ?? fail(`não existe o achado ${number}`);
      finding.resposta = text;
    }
    spec.save('revisao', review);
  }
  const text = rest.join('\n').trim();
  if (!text) return spec;
  const loose = splitSections(text);
  const memory = [...loose[0].lines, ...loose.slice(1).flatMap(({ lines }) => lines)].filter((line) => line.trim());
  // Memória com a mesma chave substitui a anterior: corrigir um fechamento recusado não duplica linhas.
  const keyOf = (line) => {
    const parsed = parseMemoryLine(line);
    return parsed ? `${parsed.area}|${parsed.kind}|${parsed.slug ?? slugify(parsed.text)}` : line;
  };
  const merged = new Map([...spec.memory.filter(parseMemoryLine), ...memory].map((line) => [keyOf(line), line]));
  return saveSections(spec, { Memória: [...merged.values()].join('\n') });
}

const filesUnder = (dir, skip = new Set()) => fs.readdirSync(at(dir), { withFileTypes: true }).filter((entry) => !skip.has(`${dir}/${entry.name}`)).flatMap((entry) => (entry.isDirectory() ? filesUnder(`${dir}/${entry.name}`, skip) : [`${dir}/${entry.name}`]));
/**
 * O que mais há na pasta da SPEC. `files` (mapa, pesquisa, PRD, captura de tela) vai byte por byte. `ignored` é o que o git ignora, como o
 * tmp/ de uma ferramenta: não entra em commit e pode ter gigabytes, então só muda de pasta, sem ninguém ler. O estado da ferramenta fica para trás.
 */
function attachments(spec, target) {
  const hidden = new Set(gitList(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--', spec.dir]).map((file) => file.replace(/\/$/, '')));
  const files = [];
  const ignored = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(at(dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      const name = file.slice(spec.dir.length + 1);
      if (name === 'main.md' || name === '.estado') continue;
      if (hidden.has(file)) ignored.push([file, `${target}/${name}`]);
      else if (entry.isDirectory()) visit(file);
      else files.push([`${target}/${name}`, fs.readFileSync(at(file))]);
    }
  };
  visit(spec.dir);
  return { files, ignored };
}
/** No destino a regra do .gitignore pode não valer: aí o que era só desta máquina entraria no próximo commit de tudo. */
function ignoredLines(moves) {
  if (!moves.length) return [];
  const bare = moves.map(([, to]) => to).filter((to) => !git(['check-ignore', '-q', '--', to], { soft: true }).ok);
  return [
    `o que o git ignora foi junto, sem entrar no commit: ${moves.slice(0, 5).map(([, to]) => to).join(', ')}${moves.length > 5 ? ` e mais ${moves.length - 5}` : ''}`,
    ...(bare.length ? [`atenção: no lugar novo o .gitignore não cobre ${bare.slice(0, 5).join(', ')}. Apague, ou acrescente a regra, antes de um git add de tudo`] : []),
  ];
}

/** Grava tudo ou nada: se algo falhar no meio, os arquivos voltam a ser o que eram. */
/**
 * Link em linha, como referência ou em HTML. O primeiro grupo é código, onde nada muda; o segundo par, o destino que aceita espaço.
 * Sem \s: no texto lido byte a byte, metade de um "à" passaria por espaço.
 */
const LINK = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|(\]\(<|^ {0,3}\[[^\]]+\]:[ \t]+<|\b(?:href|src)=")([^"#?:<>]+)(?=["#?:>])|(\]\(|^ {0,3}\[[^\]]+\]:[ \t]+)([^)#?:<> \t\r]+)(?=[)#?: \t\r]|$)/g;
/**
 * SPEC encerrada muda de pasta, e os links dos outros documentos vão atrás, inclusive os que levavam à demanda de que ela nasceu.
 * Ao abrir ninguém mexe neles: na principal o rascunho continua lá, e duas SPECs em paralelo acertando linhas vizinhas do mesmo
 * roteiro dariam conflito no merge. `move`: a pasta que está mudando agora.
 * `writes`: o que já vai ser gravado, para acertar o link no texto novo. `busy`: rascunhos do usuário, que ficam como estão.
 * `only`: não mexe em link de outra SPEC.
 */
function movedLinks({ move = null, writes = new Map(), busy = new Set(), only = false } = {}) {
  const moving = move && { id: path.posix.basename(move.from), dir: move.to };
  // Nome repetido: vale a SPEC mais nova.
  const closed = ['archive', 'discard'].flatMap((phase) => specDirs(phase).map((id) => ({ id, dir: `docs/${phase}/${id}` })));
  const homes = [...(moving ? [moving] : []), ...closed.sort((a, b) => (a.id < b.id ? 1 : -1))];
  const nameOf = (id) => id.slice(shortId(id).length + 1);
  const stored = (id) => readJson(`docs/active/${id}/.estado/abertura.json`, {}).guardada;
  const open = specDirs('active').filter((id) => id !== moving?.id).map((id) => ({ id, from: stored(id) }));
  const origin = moving && stored(moving.id);
  const homeOfDemand = (slug) => {
    if (moving && (origin === slug || nameOf(moving.id) === slug)) return moving;
    // Demanda de SPEC ainda aberta: o link espera ela fechar.
    if (open.some(({ id, from }) => from === slug || bornFrom(id, slug))) return null;
    return homes.find(({ id }) => nameOf(id) === slug) ?? homes.find(({ id }) => bornFrom(id, slug));
  };
  // O texto é lido byte a byte e o link pode vir codificado: o nome no disco é um destes.
  const there = (file) => [file, Buffer.from(file, 'latin1').toString('utf8')].some((name) => {
    try {
      return exists(name) || exists(decodeURIComponent(name));
    } catch {
      return false;
    }
  });
  const findHome = (target) => {
    if (move && `${target}/`.startsWith(`${move.from}/`)) return `${move.to}${target.slice(move.from.length)}`;
    const [, slug, inside] = /^docs\/future\/([\w-]+)(?:\.md|(\/.+))$/.exec(target) ?? [];
    const [, id, rest = ''] = /^docs\/(?:active|archive|discard)\/(SPEC-\d{8}-\d{4}-[\w-]+)(\/.*)?$/.exec(target) ?? [];
    if ((!slug && !id) || there(target)) return null;
    const home = slug ? homeOfDemand(slug) : homes.find((spec) => spec.id === id);
    if (!home || (only && home !== moving)) return null;
    // O que a demanda trazia na pasta dela só se segue quando está mesmo com a SPEC.
    if (inside) return there(`${home === moving ? move.from : home.dir}${inside}`) ? `${home.dir}${inside}` : null;
    const found = `${home.dir}${slug ? '/main.md' : rest}`;
    return home === moving || there(found) ? found : null;
  };
  const seen = new Map();
  const homeOf = (target) => {
    if (!seen.has(target)) seen.set(target, findHome(target));
    return seen.get(target);
  };
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(at(dir), { withFileTypes: true })) {
      const file = dir === '.' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (dir === '.' ? file === 'docs' : !/^(?:\.|node_modules$)/.test(entry.name) && !['docs/archive', 'docs/discard', 'docs/active'].includes(file)) walk(file);
      } else if (entry.isFile() && file.endsWith('.md')) files.push(file);
    }
  };
  walk('.');
  const fresh = [...writes.keys()].filter((file) => file.endsWith('.md') && !files.includes(file) && !/^docs\/(?:archive|discard|active)\//.test(file));
  const changed = new Map();
  const left = [];
  for (const file of [...files, ...fresh]) {
    const written = writes.get(file);
    if (written !== undefined && typeof written !== 'string') continue;
    // Byte a byte: acento em outra codificação, BOM e fim de linha ficam como o arquivo os tinha.
    const text = written ?? fs.readFileSync(at(file), 'latin1');
    if (!/\.md|SPEC-\d/.test(text)) continue;
    const from = path.posix.dirname(file);
    const inCode = fenceReader();
    const next = text.split('\n').map((line) => {
      if (inCode(line)) return line;
      return line.replace(LINK, (whole, code, wideOpen, wide, narrowOpen, narrow) => {
        if (code) return whole;
        const link = wide ?? narrow;
        const rooted = link.startsWith('/');
        const home = homeOf(path.posix.normalize(rooted ? link.slice(1) : path.posix.join(from, link)));
        return home ? `${wideOpen ?? narrowOpen}${rooted ? '/' : ''}${path.posix.relative(rooted ? '' : from, home)}${link.endsWith('/') ? '/' : ''}` : whole;
      });
    }).join('\n');
    if (next === text) continue;
    if (written === undefined && (busy.has(file) || !canWrite(file))) left.push(file);
    else changed.set(file, written === undefined ? Buffer.from(next, 'latin1') : next);
  }
  return { changed, left };
}
/**
 * Diz, linha a linha, se ela está num bloco de código, com cerca ou só recuado. A cerca fecha com o mesmo sinal, do mesmo tamanho ou
 * maior, sem nada depois e sem recuo de quem está dentro dela, ou junto com a citação em que foi aberta. Recuo de quatro espaços só é
 * código fora de lista e depois de linha vazia.
 */
function fenceReader() {
  let open = null;
  let list = false;
  let blank = true;
  let block = false;
  const quotes = (text) => text.split('>').length - 1;
  return (raw) => {
    const line = raw.replace(/\t/g, '    ').trimEnd();
    if (open && quotes(/^[\s>]*/.exec(line)[0]) < open.quotes) open = null;
    const [, before, mark, rest] = /^([\s>]*(?:(?:[-*+]|\d{1,9}[.)])\s+)*)(`{3,}|~{3,})([^]*)$/.exec(line) ?? [];
    if (open) {
      if (mark && !rest && !/[^\s>]/.test(before) && mark[0] === open.mark[0] && mark.length >= open.mark.length && before.length < open.column + 4) open = null;
      return true;
    }
    if (!line) {
      blank = true;
      return block;
    }
    const width = line.search(/\S/);
    if (/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(line) && (width < 4 || list)) list = true;
    else if (width < 2 && (blank || line.startsWith('#'))) list = false;
    block = width >= 4 && !list && (blank || block);
    blank = false;
    if (!block && mark && !(mark[0] === '`' && rest.includes('`'))) open = { mark, column: before.length, quotes: quotes(before) };
    return block || open !== null;
  };
}
function canWrite(file) {
  try {
    fs.accessSync(at(file), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
/** Documentos com mudança que o usuário ainda não commitou: um commit da SPEC não pode levá-los junto. */
const draftDocs = (own = []) => new Set([...gitList(['diff', '--name-only', '--no-renames', '--relative', headCommit() || EMPTY_TREE]), ...untracked()].filter((file) => file.endsWith('.md') && !own.includes(file)));
const leftLinks = (files) => (files.length ? [`link para a SPEC que mudou de pasta ficou como estava, porque o arquivo tem mudança sua ou está protegido: ${files.join(', ')}. Depois: ${TOOL} lint --fix`] : []);

/** `moves`: o que só muda de pasta, sem ser lido nem copiado. */
function transaction(writes, removals, action, moves = []) {
  const backup = new Map();
  const moved = [];
  const prune = (file) => {
    for (let dir = path.dirname(at(file)); dir !== at('docs') && fs.existsSync(dir) && !fs.readdirSync(dir).length; dir = path.dirname(dir)) fs.rmdirSync(dir);
  };
  const relocate = (from, to) => {
    fs.mkdirSync(path.dirname(at(to)), { recursive: true });
    retry(() => fs.renameSync(at(from), at(to)));
  };
  const keep = (file) => backup.set(file, exists(file) ? fs.readFileSync(at(file)) : null);
  const gone = removals.flatMap((name) => (!exists(name) ? [] : fs.statSync(at(name)).isDirectory() ? filesUnder(name, new Set(moves.map(([from]) => from))) : [name]));
  [...writes.keys(), ...gone].forEach(keep);
  try {
    for (const [file, content] of writes) write(file, content);
    for (const [from, to] of moves) {
      relocate(from, to);
      moved.push([from, to]);
    }
    for (const dir of removals) retry(() => fs.rmSync(at(dir), { recursive: true, force: true }));
    return action?.();
  } catch (error) {
    for (const [from, to] of moved) {
      relocate(to, from);
      prune(to);
    }
    for (const [file, content] of backup) {
      if (content === null) {
        fs.rmSync(at(file), { force: true });
        prune(file);
      } else {
        fs.mkdirSync(path.dirname(at(file)), { recursive: true });
        fs.writeFileSync(at(file), content);
      }
    }
    throw error;
  }
}

const TRAILER = /^[a-z][\w-]*: \S/i;
const KNOWN_TRAILER = /^(?:[a-z]+-[\w-]+|spec|refs?|fixes|closes): /i;
/** Mensagem com a linha da SPEC. O git só lê como rodapé o último parágrafo: se a mensagem já traz um, a linha entra nele, senão a coautoria se perde. */
export function commitMessage(text, id) {
  const parts = text.replace(/\r\n/g, '\n').trim().split(/\n\s*\n/);
  const last = parts.at(-1).split('\n');
  const hasTrailers = parts.length > 1 && last.every((line) => TRAILER.test(line)) && last.some((line) => KNOWN_TRAILER.test(line));
  const trailers = unique([`Spec: ${id}`, ...(hasTrailers ? last : []), ...manifest().commit_rodape]);
  return `${[...(hasTrailers ? parts.slice(0, -1) : parts), trailers.join('\n')].join('\n\n')}\n`;
}

/** Commita exatamente estes caminhos, sem levar junto o que o usuário deixou preparado. */
function commitPaths(paths, message) {
  const head = headCommit() || EMPTY_TREE;
  const chunks = inBatches(paths.map((file) => `:(literal)${file}`));
  const files = unique(chunks.flatMap((chunk) => [...gitList(['diff', '--name-only', '--no-renames', '--relative', head, '--', ...chunk]), ...gitList(['ls-files', '--others', '--exclude-standard', '--', ...chunk])]));
  if (!files.length) return null;
  const list = files.map((file) => `:(literal)${file}`).join('\0');
  git(['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list });
  const messageFile = privateFile('mensagem.txt');
  fs.mkdirSync(path.dirname(messageFile), { recursive: true });
  fs.writeFileSync(messageFile, message);
  const result = git(['commit', '-q', '--only', '-F', messageFile, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list, soft: true });
  if (!result.ok) {
    git(['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list, soft: true });
    fail(`o commit foi recusado, e o fechamento foi desfeito:\n${(result.err || result.out).trim()}`);
  }
  forget();
  return gitText(['rev-parse', '--short', 'HEAD']);
}

/** Regras antigas que os testes desta SPEC exercitam: quem escreveu citou a chave, sem precisar de linha no contrato. */
function alsoProven(spec, areas, proofs, changed) {
  const inContract = new Set(spec.contract.map((item) => item.key));
  const others = [...proofs].filter(([key]) => !inContract.has(key) && findRule(areas, key));
  if (!others.length) return [];
  const added = new Map([...diffLines(spec, changed)].map(([file, diff]) => [file, new Set(diff.added.map(({ line }) => line))]));
  return others.filter(([, places]) => places.some(({ file, line }) => added.get(file)?.has(line))).map(([key]) => key).sort();
}

function closingSection(spec, { status, evidence, explain, reason, plan, assumed, honored }) {
  const seal = spec.state('lacre', { emendas: [], reducoes: [] });
  const review = spec.state('revisao');
  const manual = Object.entries(spec.state('manuais', {}));
  const changes = seal.emendas.filter(({ antes }) => antes);
  const lines = [
    `${now()} · branch ${spec.branch} · base ${baseCommit(spec).slice(0, 10)}`,
    '',
    `- Contrato: ${status.length} de ${status.length} com prova`,
    ...(honored.length ? [`- Regras que já valiam e ganharam teste: ${honored.join(', ')}`] : []),
    `- Suíte completa: ${evidence.testes === null ? 'passou' : plural(evidence.testes, 'teste', 'testes')} em ${seconds(evidence.ms)} (\`${evidence.comando}\`)`,
    `- Memória: ${[...plan.counts].map(([area, items]) => `${area} (${items.join(', ')})`).join('; ') || 'nada a registrar'}`,
  ];
  const shaky = spec.state('instaveis', []);
  if (shaky.length) lines.push(`- Testes instáveis, de antes desta SPEC: ${shaky.join(', ')} (falharam junto com os outros e passaram sozinhos)${evidence.motivo ? `. ${evidence.motivo}` : ''}`);
  const challenged = spec.state('desafio');
  const breaks = (challenged?.percebidas.length ?? 0) + (challenged?.passaram.length ?? 0);
  if (breaks) lines.push(`- Desafio: ${challenged.percebidas.length} de ${breaks} quebras de propósito percebidas pelos testes`);
  if (review) lines.push(`- Revisão: ${review.achados.length ? plural(review.achados.length, 'achado', 'achados') : 'nenhum achado'}`, ...review.achados.map((finding) => `  - [${finding.nivel}] ${finding.texto}${finding.resposta ? ` → ${finding.resposta}` : ''}`));
  lines.push(...manual.map(([key, { evidencia }]) => `- Conferido à mão, ${key}: ${evidencia}`));
  if (assumed.length) lines.push(`- Decidido sem o usuário: ${assumed.map((item) => item.key).join(', ')}`);
  lines.push(...changes.map((item) => `- Contrato emendado, ${item.chave}: ${item.motivo} (era: "${oneLine(item.antes, 120)}")`));
  lines.push(...seal.reducoes.map((item) => `- ${item.desistiu ? 'Dispensado' : 'Adiado'} pelo usuário, ${item.chave}: "${item.citacao}"${item.conferida ? '' : ' (citação não conferida)'}`));
  if (explain.length) lines.push(`- Exceções aceitas (${reason}):`, ...explain.map((text) => `  - ${text}`));
  return lines.join('\n');
}

/** O `close --dry`: conta o que falta sem rodar, gravar nem fechar. O que só se sabe rodando, ele diz que ainda vai rodar. */
function previewClosing(spec, pending) {
  const tree = codeTree();
  const known = suiteCache()[suiteKey(tree)];
  const ahead = [
    ...waitingDeliveries(spec, tree).map((item) => `a entrega ${item.key} (\`${item.check.how}\`)`),
    ...(known ? [] : ['os testes do que mudou']),
    ...(spec.state('desafio') ? [] : ['as quebras de propósito']),
    ...(known ? [] : [`a suíte completa (\`${manifest().comandos.suite}\`)`]),
  ];
  say(
    ...(pending.length ? ['falta para fechar:', ...pending.map((text) => `  - ${text}`)] : []),
    ...(known ? [`suíte completa: já passou neste mesmo código às ${known.em.slice(11)}`] : []),
    ...(ahead.length ? [`o close ainda vai rodar: ${ahead.join(', ')}`] : []),
    `pronta para fechar: ${pending.length ? 'não' : ahead.length ? 'sim, se o que falta rodar passar' : 'sim'}. Só conferi: nada foi rodado, gravado nem fechado`,
  );
  return pending.length ? 1 : 0;
}

commands.close = async (rest, flags) => {
  const input = hideSecrets(await readInput(rest.includes('-')));
  if (flags.dry && (input || flags.message || flags.flaky)) fail(`o --dry só confere e não guarda nada: mande as linhas de memória, --message e --flaky no ${TOOL} close, sem ele`);
  let spec = activeSpec(flags);
  if (input) spec = mergeClosing(spec, input);
  if (typeof flags.message === 'string') spec.save('mensagem', hideSecrets(flags.message));
  const areas = loadAreas();
  const changed = changedFiles(spec);
  const reason = typeof flags.reason === 'string' ? flags.reason : null;

  // A última suíte só falhou em teste instável de antes, e quem fecha responde por isso: vale como passada, neste mesmo código.
  const shaky = spec.state('suite-instavel');
  if (typeof flags.flaky === 'string' && shaky?.chave === suiteKey(codeTree())) rememberSuite(shaky.chave, { ...shaky.evidencia, motivo: flags.flaky });

  // Primeiro o que é barato conferir; nada é gravado enquanto houver pendência.
  const code = [];
  const docs = [];
  if (onProtected()) code.push(`você está em ${currentBranch()}; a SPEC se fecha na branch dela (${spec.branch})`);
  const contract = contractProblems(spec, areas);
  code.push(...contract);
  if (!contract.length) sealContract(spec, areas, { dry: flags.dry });
  const deliveries = contract.length || flags.dry ? { ok: true, lines: [] } : await runDeliveries(spec);
  if (!deliveries.ok) code.push(...deliveries.lines);
  const proofs = findProofs(areaNamesOf(areas, spec));
  const status = contractStatus(spec, areas, proofs);
  if (!contract.length) code.push(...status.filter((item) => !item.ok && !(flags.dry && item.check?.kind === 'comando')).map((item) => `${item.key}: ${item.missing}`));
  const { blocking, explain } = inspectDiff(spec, changed);
  code.push(...blocking);
  if (!contract.length) explain.push(...staleRules(spec, status, proofs));
  if (explain.length && !reason) code.push(...explain.map((text) => `${text}. Acerte, ou feche com --reason "<por que é correto>"`));
  const review = spec.state('revisao');
  const why = review ? null : reviewReason(spec, changed);
  if (why) code.push(`falta a revisão independente (${why}): ${reviewCall()}`);
  code.push(...(review?.achados ?? []).filter((finding) => !finding.resposta && finding.nivel !== 'menor').map((finding) => `achado ${finding.n} sem resposta: [${finding.nivel}] ${finding.texto}`));
  code.push(...baseConflicts(spec));

  const plan = contract.length ? { problems: [], notes: [], texts: new Map(), counts: new Map() } : planMemory(spec, areas, changed);
  docs.push(...plan.problems, ...forgottenRequirements(spec).map((id) => `${id} está no pedido, e nenhuma linha o cita: cubra, ou diga em ## Fora por que não entra`));
  docs.push(...secretsInDocs([[`${spec.dir}/main.md`, read(`${spec.dir}/main.md`)], ...attachments(spec, spec.dir).files, ...[...plan.texts].map(([name, text]) => [areaFile(name), text])]));
  if (!isSmall(spec) && !spec.memory.length && !flags['no-memory']) docs.push('nada foi registrado para a próxima pessoa. Conte decisões, armadilhas e caminhos rejeitados (- area decisão: ...), ou confirme que não há com --no-memory');
  if (flags.dry) return previewClosing(spec, [...code, ...docs]);

  // Uma tentativa conta tudo o que falta: primeiro os testes do que mudou, depois as quebras, e a suíte inteira só com o resto em ordem.
  const files = affectedTests({ spec, areas, proofs, changed });
  const near = affectedTests({ spec, areas, proofs, changed, near: true });
  const partial = contract.length || onProtected() ? { ok: true, lines: [] } : await runChanged(spec, files, changed, { near });
  // Quebra que ninguém percebeu volta uma vez para quem escreveu; se ela não importa, fechar de novo passa.
  const ready = partial.ok && !contract.length && !blocking.length && !why && !onProtected() && almostProven(status);
  const challenged = ready ? await challenge(spec, changed, files) : null;
  const misses = freshMisses(challenged).length > 0;
  // Com o código pronto, a suíte já roda: se só faltar texto, a próxima tentativa não a repete.
  const suite = !partial.ok ? partial : code.length || misses ? { ok: true, lines: partial.lines } : await fullSuite({ spec, changed });
  if (code.length || docs.length || misses || !suite.ok) {
    const pending = [...code, ...docs].map((text) => `  - ${text}`);
    say(
      ...suite.lines,
      ...(misses ? challengeLines(challenged) : []),
      ...(pending.length ? ['não dá para fechar ainda:', ...pending] : []),
      `nada foi gravado na memória das áreas. ${misses && !pending.length && suite.ok ? 'Escreva os testes que faltam, ou repita o close se nenhuma dessas quebras importa.' : suite.unstable && !pending.length ? '' : 'Resolva tudo e chame de novo.'}`.trim(),
      ...(input || typeof flags.message === 'string' ? [`A mensagem e as linhas de memória já estão guardadas na SPEC: da próxima vez, basta ${TOOL} close`] : []),
    );
    return 1;
  }

  const assumed = spec.contract.filter((item) => ASSUMED.test(item.text));
  const { reducoes, emendas } = spec.state('lacre');
  const unsteady = spec.state('instaveis', []);
  const closed = markContract(spec, status);
  const sections = closed.sections.filter(({ title, lines }) => title === null || lines.join('').trim());
  sections.push({ title: 'Fechamento', lines: closingSection(closed, { status, evidence: suite.evidence, explain, reason, plan, assumed, honored: alsoProven(spec, areas, proofs, changed) }).split('\n') });
  const archive = `docs/archive/${spec.id}`;
  const writes = new Map([[`${archive}/main.md`, joinSections(sections)], ...[...plan.texts].map(([name, text]) => [areaFile(name), text]), ['docs/INDEX.md', plan.index]]);
  const { files: attached, ignored } = attachments(spec, archive);
  for (const [file, content] of attached) writes.set(file, content);
  for (const { file, text } of stalePrograms({ [spec.id]: 'archive' })) writes.set(file, text);
  // O que a própria SPEC mudou vai no commit dela: não é rascunho.
  const links = movedLinks({ move: { from: spec.dir, to: archive }, writes, busy: draftDocs([...changed, ...spec.areas.map(areaFile)]) });
  for (const [file, text] of links.changed) writes.set(file, text);

  const config = manifest();
  const automatic = config.commit === 'automatico' && !flags['no-commit'];
  const message = commitMessage(spec.state('mensagem') ?? spec.title, spec.id);
  const claim = claimFile(spec.id);
  const commit = transaction(writes, [spec.dir, claim], () => (automatic ? commitPaths([...changed, ...writes.keys(), ...spec.areas.map(areaFile), spec.dir, 'docs/future', 'docs/programs', claim], message) : null), ignored);

  const leftovers = commit ? unique([...gitList(['diff', '--name-only', '--no-renames', '--relative', 'HEAD']), ...untracked()]) : [];
  say(
    ...suite.lines,
    `fechada: ${spec.id} → ${archive}/main.md`,
    `memória atualizada: ${[...plan.counts].map(([area, items]) => `${area} (${items.join(', ')})`).join('; ') || 'sem mudança'}`,
    ...plan.notes,
    ...ignoredLines(ignored),
    ...leftLinks(links.left),
    ...(commit ? [`commit ${commit} na branch ${currentBranch()}, com código, memória e arquivo da SPEC; ${leftovers.length ? `fora dele: ${leftovers.slice(0, 6).join(', ')}` : 'a pasta ficou limpa'}. Já está tudo conferido: não precisa reabrir os arquivos`] : [`nada foi commitado${automatic ? '' : ' (commit manual): inclua o código e docs/ no mesmo commit, com a linha "Spec: ' + spec.id + '"'}`]),
    '',
    'conte ao usuário:',
    `- o que passou a valer (${plural(status.length, 'linha', 'linhas')} do contrato, todas com prova)`,
    ...assumed.map((item) => `- decidido sem ele, ${item.key}: ${settled(item.text)}`),
    ...emendas.filter(({ antes }) => antes).map((item) => `- mudou no meio, ${item.chave}: era "${whereTheyDiffer(item.antes, item.depois, 160).join('", ficou "')}" (${item.motivo})`),
    ...reducoes.map((item) => `- ${item.desistiu ? 'saiu de vez' : 'ficou para depois'}, a pedido dele: ${item.chave}`),
    ...explain.map((text) => `- exceção aceita: ${text}`),
    ...unsteady.map((name) => `- teste instável do projeto, que vale consertar à parte: ${name}`),
    `e pergunte o destino da branch: merge em ${spec.base}, pull request ou deixar como está. Não faça merge nem push sem o ok.`,
  );
  return 0;
};

commands.postpone = async (rest, flags) => {
  const spec = activeSpec(flags);
  const item = spec.contract.find((entry) => entry.key === rest[0]) ?? fail(`não está no contrato: ${rest[0] ?? ''}`);
  if (spec.contract.length === 1) fail('é a única linha do contrato: para desistir de tudo, use descartar');
  const quote = checkQuote(flags.quote);
  const areas = loadAreas();
  if (!spec.state('lacre')) sealContract(spec, areas);
  const seal = spec.state('lacre');
  const section = spec.sections.find(({ title }) => title && plain(title) === 'contrato');
  const kept = section.lines.filter((line) => /^\s/.test(line) || parseContractLine(line)?.key !== item.key);
  saveSections(spec, { Contrato: kept.join('\n') });
  spec.save('lacre', { ...seal, linhas: seal.linhas.filter((line) => line.key !== item.key), reducoes: [...seal.reducoes, { em: now(), chave: item.key, texto: contractText(item), ...quote, ...(flags.drop ? { desistiu: true } : {}) }] });
  writeJournal(spec, [{ kind: 'contrato', text: `${flags.drop ? 'saiu de vez' : 'ficou para depois'} "${oneLine(contractText(item), 300)}". Usuário: "${quote.citacao}"` }]);
  if (flags.drop) return say(`saiu do contrato: ${item.key}. Nada foi guardado para depois`);
  const slug = slugify(item.key.replace(/\//g, ' '), 8);
  const file = `docs/future/${slug}.md`;
  const program = programOf(headOf(read(`${spec.dir}/main.md`)));
  write(file, keepFormer(`${program ? `**Programa:** ${program}\n\n` : ''}${contractText(item)}\n\nAdiado na ${spec.id}, em ${now()}. Usuário: "${quote.citacao}"\n`, read(file)));
  refreshPrograms();
  say(`adiado: ${item.key} → docs/future/${slug}.md${quote.conferida ? '' : '\na citação não pôde ser conferida (hook de pedidos inativo): mostre ao usuário no fechamento'}`);
  return 0;
};

/** Campos de uma demanda guardada, que ao abrir vão para o cabeçalho da SPEC; o resto do arquivo é o pedido. */
const FUTURE_FIELDS = /^(?:\*\*(?:Programa|Ordem|Depende de):\*\*|Id na versão antiga:).*\n?/gm;

/** O id que a demanda tinha antes da v5: é por ele que commits, provas e outras SPECs a citam. SPEC aberta por um kit mais velho o tem no pedido, depois de "> ". */
const FORMER = /^(?:> )?(Id na versão antiga: (SPEC-\d{8}-\d{4}[\w-]*).*)$/m;
export const formerId = (text) => FORMER.exec(text)?.[2] ?? null;
/** Quem grava por cima de uma demanda, ou devolve a SPEC que nasceu dela, não perde essa linha. */
function keepFormer(text, ...sources) {
  const line = [text, ...sources].map((source) => FORMER.exec(source)?.[1]).find(Boolean);
  return !line || text.split('\n').includes(line) ? text : `${text.trimEnd()}\n\n${line}\n`;
}

/** Se a SPEC nasceu desta demanda. A migração tira do nome as palavras vazias do id: "SPEC-…-ideia-para-a-entrega" virou ideia-entrega. */
export function bornFrom(id, slug) {
  const own = id.slice(shortId(id).length + 1);
  return own === slug || [5, 6, 7, 8].some((words) => slugify(own, words) === slug);
}

commands.save = async (rest, flags) => {
  const slug = slugify(rest.filter((word) => word !== '-').join(' '), 8);
  const input = hideSecrets(await readInput(rest.includes('-')));
  if (!rest.length || !input) fail(`uso: ${TOOL} save <slug> [--program nome] [--depends outro-slug] [--order 1] - <<'FIM' ... FIM`);
  const depends = splitList(flags.depends);
  const file = `docs/future/${slug}.md`;
  const program = programName(flags) ?? programOf(read(file));
  const fields = [...(program ? [`**Programa:** ${program}`] : []), ...(flags.order ? [`**Ordem:** ${flags.order}`] : []), ...(depends.length ? [`**Depende de:** ${depends.join(', ')}`] : [])];
  const open = specDirs('active').filter((id) => bornFrom(id, slug)).map((id) => loadSpec('active', id));
  const former = open.map((spec) => (spec.state('abertura')?.id_antigo ? `Id na versão antiga: ${spec.id}` : read(`${spec.dir}/main.md`)));
  write(file, keepFormer(`${fields.length ? `${fields.join('\n')}\n\n` : ''}${input}\n`, read(file), ...former));
  refreshPrograms();
  say(`guardado: docs/future/${slug}.md${program ? `, no programa ${program} (${programFile(program)})` : ''}. Para começar: ${TOOL} open ${slug}`);
  return 0;
};

/** Uma linha sobre a demanda: o título e, depois de dois-pontos, o começo do texto. */
const demandSummary = (text) => oneLine(text.replace(FUTURE_FIELDS, '').replace(/^#+\s*(.+?)\s*$/gm, (_, title) => (/[.:!?]$/.test(title) ? title : `${title}:`)).trim().replace(/:$/, ''), 110);
const futureNames = () => (exists('docs/future') ? fs.readdirSync(at('docs/future')).filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -3)).sort() : []);

/** Demandas guardadas, com o que falta para cada uma poder começar. */
function futureList() {
  const names = futureNames();
  const claimed = claims().map(({ id }) => id);
  // Com aviso, a demanda fica aqui até o merge, mas já não está livre para começar.
  const free = names.filter((name) => !claimed.some((id) => id.slice(19) === name || read(`docs/future/${name}.md`).includes(`Id na versão antiga: ${id}`)));
  const open = [...specDirs('active'), ...claimed, ...names.map((name) => formerId(read(`docs/future/${name}.md`)))].filter(Boolean);
  const list = free.map((name) => {
    const text = read(`docs/future/${name}.md`);
    const depends = dependencies(text).filter((other) => names.includes(other) || open.some((id) => id === other || shortId(id) === other || bornFrom(id, other)));
    return { name, depends, order: Number(/^\*\*Ordem:\*\*\s*(\d+)/m.exec(text)?.[1] ?? Infinity), summary: demandSummary(text) };
  });
  return list.sort((a, b) => a.depends.length - b.depends.length || a.order - b.order || a.name.localeCompare(b.name));
}

const REFERENCE = new RegExp(`^(?:${SLUG}|SPEC-\\d{8}-\\d{4}[\\w-]*)$`);
/** O que as linhas "Depende de" citam por nome ou por id, direto ou num link. O resto é prosa: observação, chamado, "nenhuma". */
function dependencies(text) {
  const named = (link) => /SPEC-\d{8}-\d{4}[\w-]*/.exec(link)?.[0] ?? /^(?:\.\/|(?:\.\.\/)*(?:docs\/)?future\/)?([\w-]+)\.md(?:#.*)?$/.exec(link)?.[1] ?? '';
  return [...text.matchAll(/^\*\*Depende de:\*\*[ \t]*(.*)$/gm)]
    .flatMap(([, value]) => splitList(value.replace(/\[[^\]]*\]\(([^)]*)\)/g, (_, link) => named(link)).replace(/\([^()]*\)/g, '')))
    .filter((name) => REFERENCE.test(name) && !/^(?:nada|nenhuma?)$/.test(name));
}

/** Dependência que ninguém acha: demanda que mudou de nome, id digitado errado. */
function lostDependencies() {
  const names = futureNames();
  const stored = names.map((name) => [`docs/future/${name}.md`, read(`docs/future/${name}.md`)]);
  const specs = ['active', 'archive', 'discard'].flatMap((phase) => specDirs(phase).map((id) => ({ id, phase, file: `docs/${phase}/${id}/main.md` })));
  const open = specs.filter(({ phase }) => phase === 'active').map(({ file }) => [file, splitSections(read(file))[0].lines.join('\n')]);
  const cited = [...stored, ...open].flatMap(([file, text]) => dependencies(text).map((name) => ({ file, name })));
  if (!cited.length) return [];
  const ids = specs.map(({ id }) => id);
  const everyId = [...ids, ...[...stored.map(([, text]) => text), ...specs.map(({ file }) => read(file))].map(formerId).filter(Boolean)];
  const known = (name) => names.includes(name) || everyId.some((id) => id === name || shortId(id) === name) || ids.some((id) => bornFrom(id, name));
  return cited.filter(({ name }) => !known(name)).map(({ file, name }) => {
    const [option] = closest(name, [...names, ...everyId]);
    return `${file}: depende de ${name}, que não é demanda nem SPEC${option ? ` (seria ${option}?)` : ''}`;
  });
}

// ───────────────────────────────────────────── programas: várias SPECs com um objetivo só

/*
 * Um arquivo curto por programa, docs/programs/<nome>.md, para saber o que falta sem abrir nenhuma SPEC.
 * Quem manda é a linha "**Programa:** nome" de cada demanda e de cada SPEC: a lista entre as marcas é refeita dela, e o texto fora das marcas é do projeto.
 * Quando uma SPEC fecha, só a primeira linha do item dela muda; posição, dependências e resumo ficam. Assim, duas que fecham em paralelo não brigam no merge.
 */
const PROGRAM_START = '<!-- sdd:programa: lista refeita pelo specctl; escreva fora das marcas -->';
const PROGRAM_END = '<!-- /sdd:programa -->';
const PROGRAM_BLOCK = /<!-- sdd:programa\b[\s\S]*<!-- \/sdd:programa -->/;
const OLDER = 'Fechadas na versão antiga';
const programFile = (name) => `docs/programs/${name}.md`;
const headOf = (text) => text.split(/^## /m, 1)[0];
const programOf = (text) => /^\*\*Programa:\*\*[ \t]*([a-z0-9][\w-]*)/m.exec(text)?.[1] ?? null;
const ownName = (id) => id.slice(shortId(id).length + 1) || id;
function programName(flags) {
  if (flags.program === undefined) return null;
  if (typeof flags.program !== 'string' || !/[a-z0-9]/i.test(flags.program)) fail('diga o nome do programa: --program cobranca');
  return /^[a-z0-9][\w-]*$/.test(flags.program) ? flags.program : slugify(flags.program, 8);
}

/** Todos os programas, com o texto que o arquivo de cada um deveria ter. `moved` diz para onde vai a SPEC que está fechando. */
function programs(moved = {}) {
  const waiting = futureNames().map((name) => {
    const text = read(`docs/future/${name}.md`);
    return { name, phase: 'future', head: (text.match(FUTURE_FIELDS) ?? []).join(''), summary: demandSummary(text) };
  });
  const specs = (phase) => specDirs(phase).map((id) => {
    const head = headOf(read(`docs/${phase}/${id}/main.md`));
    return { id, name: ownName(id), phase: moved[id] ?? phase, head, summary: oneLine(/^# [^:\n]*:\s*(.+)$/m.exec(head)?.[1] ?? '', 110) };
  });
  const open = [...waiting, ...specs('active')];
  const files = exists('docs/programs') ? fs.readdirSync(at('docs/programs')).filter((file) => file.endsWith('.md') && PROGRAM_BLOCK.test(read(`docs/programs/${file}`))).map((file) => file.slice(0, -3)) : [];
  const names = unique([...files, ...open.map(({ head }) => programOf(head)).filter(Boolean)]).sort();
  if (!names.length) return [];
  // Só com programa no projeto vale a pena ler o cabeçalho de tudo o que já fechou.
  const items = [...open, ...specs('archive'), ...specs('discard')].map((item) => ({
    ...item, key: slugify(item.name, 8), program: programOf(item.head), order: Number(/^\*\*Ordem:\*\*\s*(\d+)/m.exec(item.head)?.[1] ?? Infinity),
    depends: dependencies(item.head).map((ref) => (SPEC_ID.test(ref) ? ownName(ref) : ref)), old: ['archive', 'discard'].includes(item.phase) && !/\*\*Áreas:\*\*/.test(item.head),
  }));
  return names.map((name) => {
    const file = programFile(name);
    const before = read(file);
    const block = PROGRAM_BLOCK.exec(before)?.[0] ?? '';
    const told = new Map([...block.matchAll(/^- \[.\] ([\w-]+).*\n {2}(\S.*)$/gm)].map(([, item, summary]) => [slugify(item, 8), summary]));
    const mine = items.filter((item) => item.program === name);
    const older = unique([...mine.filter(({ old, phase }) => old && phase === 'archive').map((item) => item.name), ...splitList(new RegExp(`^${OLDER} \\(\\d+\\): (.+)$`, 'm').exec(block)?.[1])]).sort();
    // A mesma demanda guardada de novo depois de fechada volta a estar por fazer.
    const left = mine.filter((item, index) => !item.old && mine.findIndex(({ key }) => key === item.key) === index).sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
    const list = [];
    while (left.length) {
      const next = left.findIndex(({ depends }) => !depends.some((ref) => left.some(({ key }) => key === slugify(ref, 8))));
      list.push(...left.splice(Math.max(next, 0), 1));
    }
    const rows = list.flatMap((item) => [
      `- [${{ archive: 'x', discard: '-' }[item.phase] ?? ' '}] ${item.name}${item.depends.length ? ` · depois de ${item.depends.join(', ')}` : ''}${item.phase === 'archive' ? ` · ${shortId(item.id)}` : item.phase === 'discard' ? ` · descartada, ${shortId(item.id)}` : ''}`,
      `  ${(item.phase === 'future' ? item.summary : told.get(item.key) ?? item.summary) || '(sem resumo)'}`,
    ]);
    const fresh = [PROGRAM_START, '', ...(rows.length ? [...rows, ''] : []), ...(older.length ? [`${OLDER} (${older.length}): ${older.join(', ')}`, ''] : []), PROGRAM_END].join('\n');
    const text = block ? before.replace(PROGRAM_BLOCK, () => fresh) : `${before.trim() || `# Programa: ${name}`}\n\n${fresh}\n`;
    return { name, file, text, stale: text !== before, list, closed: list.filter(({ phase }) => phase === 'archive').length + older.length, total: list.filter(({ phase }) => phase !== 'discard').length + older.length };
  });
}
const stalePrograms = (moved) => programs(moved).filter(({ stale }) => stale);
const refreshPrograms = () => stalePrograms().forEach(({ file, text }) => write(file, text));

/** Uma linha por programa que ainda tem o que fazer. */
function programLines(future) {
  return programs().filter(({ closed, total }) => closed < total).map(({ name, file, list, closed, total }) => {
    const pending = list.filter(({ phase }) => phase === 'future' || phase === 'active');
    const free = future.filter((item) => !item.depends.length && pending.some((other) => other.phase === 'future' && other.name === item.name)).map((item) => item.name);
    const going = pending.filter((item) => item.phase === 'active' || !future.some((other) => other.name === item.name)).map((item) => item.name);
    return `${name}: ${closed} de ${total} ${total === 1 ? 'fechada' : 'fechadas'}${going.length ? ` · em desenvolvimento: ${going.join(', ')}` : ''}${free.length ? ` · livre: ${free.slice(0, 5).join(', ')}${free.length > 5 ? ` e mais ${free.length - 5}` : ''}` : ''} · ${file}`;
  });
}

commands.discard = async (rest, flags) => {
  const spec = activeSpec(flags);
  if (typeof flags.reason !== 'string') fail(`diga por quê: ${TOOL} discard --reason "<razão>". O código fica como está; só a SPEC sai de active.`);
  const areas = loadAreas();
  const lessons = spec.memory.map(parseMemoryLine).filter((memory) => memory && MEMORY_SECTION[memory.kind] && areas.has(ownerOf(memory.area, areas)));
  const editors = new Map();
  for (const { area: name, kind, slug, text } of lessons) {
    const area = ownerOf(name, areas);
    if (!editors.has(area)) editors.set(area, editArea(read(areaFile(area))));
    editors.get(area).set(MEMORY_SECTION[kind], slug ?? slugify(text), ruleLine(slug ?? slugify(text), text, originOf(spec.id)));
  }
  const sections = [...spec.sections.filter(({ title, lines }) => title === null || lines.join('').trim()), { title: 'Descarte', lines: [`${now()}: ${flags.reason}`] }];
  const discard = `docs/discard/${spec.id}`;
  const { files: attached, ignored } = attachments(spec, discard);
  const writes = new Map([[`${discard}/main.md`, joinSections(sections)], ...attached, ...[...editors].map(([area, editor]) => [areaFile(area), editor.text()])]);
  for (const { file, text } of stalePrograms({ [spec.id]: 'discard' })) writes.set(file, text);
  const links = movedLinks({ move: { from: spec.dir, to: discard }, writes, busy: draftDocs() });
  for (const [file, text] of links.changed) writes.set(file, text);
  transaction(writes, [spec.dir, claimFile(spec.id)], null, ignored);
  say(`descartada: docs/discard/${spec.id}/main.md${lessons.length ? `, com ${plural(lessons.length, 'aprendizado levado', 'aprendizados levados')} para as áreas` : ''}`, 'o código não foi tocado.', ...ignoredLines(ignored), ...leftLinks(links.left));
  return 0;
};

/** O aviso vai direto para a principal, num commit à parte: a pasta de trabalho e a branch da SPEC não mudam. */
commands.announce = async (rest, flags) => {
  const spec = activeSpec(flags);
  const file = claimFile(spec.id);
  const remote = git(['remote'], { soft: true }).out.split('\n')[0].trim();
  const base = manifest().ramos_protegidos.find((name) => [`refs/remotes/${remote}/${name}`, `refs/heads/${name}`].some((ref) => git(['rev-parse', '--verify', '-q', ref], { soft: true }).ok)) ?? fail('não achei a branch principal neste clone');
  const shared = remote && git(['rev-parse', '--verify', '-q', `refs/remotes/${remote}/${base}`], { soft: true }).ok;
  const parent = gitText(['rev-parse', shared ? `refs/remotes/${remote}/${base}` : `refs/heads/${base}`]);
  if (git(['cat-file', '-e', `${parent}:${file}`], { soft: true }).ok) return say(`já avisada na ${base}: ${file}`);
  const text = [`**SPEC:** ${spec.id}`, `**Título:** ${spec.title}`, `**Branch:** ${spec.branch}`, `**Áreas:** ${spec.areas.join(', ')}`, `**Desde:** ${spec.state('abertura', {}).em ?? now()}`, `**Quem:** ${git(['config', 'user.name'], { soft: true }).out.trim() || 'não informado'}`, '', 'Em desenvolvimento nessa branch: a SPEC de lá é a que vale. Este aviso sai quando ela fechar.', ''].join('\n');
  const index = path.join(os.tmpdir(), `specctl-aviso-${process.pid}`);
  const plumb = (args, input) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input, env: { ...process.env, GIT_INDEX_FILE: index } });
    if (result.status !== 0) fail(`git ${args[0]}: ${result.stderr.trim()}`);
    return result.stdout.trim();
  };
  try {
    plumb(['read-tree', parent]);
    plumb(['update-index', '--add', '--cacheinfo', `100644,${plumb(['hash-object', '-w', '--stdin'], text)},${gitText(['rev-parse', '--show-prefix'])}${file}`]);
    const commit = plumb(['commit-tree', plumb(['write-tree']), '-p', parent, '-m', `docs: avisa que ${spec.id} está em desenvolvimento`]);
    say(`aviso pronto: ${file}, no commit ${commit.slice(0, 12)}, sobre a ${base}. Falta publicar, com o ok do usuário:`, shared ? `  git push ${remote} ${commit}:refs/heads/${base}` : `  na ${base}: git merge --ff-only ${commit}`);
  } finally {
    fs.rmSync(index, { force: true });
  }
  return 0;
};

commands.status = async (rest, flags) => {
  const areas = loadAreas();
  const lines = [];
  if (specDirs('active').length) {
    const spec = activeSpec(flags);
    const status = contractStatus(spec, areas, findProofs(areaNamesOf(areas, spec)));
    const changed = changedFiles(spec);
    const pause = spec.state('pausa');
    lines.push(`${spec.id}: ${spec.title} · porte ${spec.size} · branch ${spec.branch}`, `arquivo: ${spec.dir}/main.md`, '', 'pedido:', spec.request, '');
    if (status.length) lines.push(`contrato (${status.filter((item) => item.ok).length} de ${status.length} com prova):`, ...statusLines(spec, status), '');
    if (pause) lines.push(`parou em ${pause.em}: ${pause.nota}`, '');
    lines.push(...mapLine(spec));
    if (changed.length) lines.push(`código alterado: ${changed.join(', ')}`);
    if (changed.length && greenSuite()) lines.push('suíte completa: verde neste código');
    lines.push(...nextSteps(spec, status, changed));
  } else lines.push(`nenhuma SPEC ativa em ${currentBranch() || 'HEAD'}`);
  const others = specsInOtherBranches();
  if (others.length) lines.push('', 'em outras branches:', ...others.map((spec) => `- ${spec.title} (${spec.branch}): ${spec.id}`));
  const future = futureList();
  const plans = programLines(future);
  if (plans.length) lines.push('', 'programas:', ...plans.map((line) => `- ${line}`));
  if (future.length) lines.push('', 'guardadas em docs/future:', ...future.map((item) => `- ${item.name}${item.depends.length ? ` (espera ${item.depends.join(', ')})` : ''}: ${item.summary}`));
  say(lines);
  return 0;
};

commands.pause = async (rest, flags) => {
  const spec = activeSpec(flags);
  const note = hideSecrets(rest.join(' ').trim());
  if (note.length < 10) fail(`conte onde parou e o que vem depois: ${TOOL} pause "<nota>"`);
  if (onProtected()) fail(`você está em ${currentBranch()}; pause na branch da SPEC (${spec.branch})`);
  spec.save('pausa', { em: now(), nota: note });
  writeJournal(spec, [{ kind: 'pausa', text: note }]);
  const commit = manifest().commit === 'automatico' && !flags['no-commit'] ? commitPaths([...changedFiles(spec), spec.dir, 'docs/future', 'docs/programs'], commitMessage(`wip: ${spec.title}\n\n${note}`, spec.id)) : null;
  say(`pausada${commit ? `, com o trabalho salvo no commit ${commit}` : ''}. Para voltar: git switch ${spec.branch} e ${TOOL} status`);
  return 0;
};

commands.note = async (rest, flags) => {
  const input = await readInput(rest.includes('-'));
  const text = [rest.filter((word) => word !== '-').join(' '), input].filter(Boolean).join('\n');
  if (text.trim().length < 10) fail(`uso: ${TOOL} note "decisão: <o que foi escolhido, e por quê>"\nTipos: ${NOTE_KINDS.join(', ')}`);
  const spec = activeSpec(flags);
  const entries = text.split('\n').filter((line) => line.trim()).map((line) => {
    const [, given, body] = /^\s*(?:-\s*)?([\p{L}]+):\s+(.+)$/u.exec(line) ?? [];
    const kind = NOTE_KINDS.find((name) => plain(name) === plain(given ?? ''));
    return kind ? { kind, text: body } : { kind: 'nota', text: line.replace(/^\s*-\s+/, '') };
  });
  say(`${plural(writeJournal(spec, entries), 'anotação', 'anotações')} em ${spec.dir}/journal.md`);
  return 0;
};

/** De onde veio uma regra: as SPECs que a criaram ou mudaram, e o que cada uma registrou sobre ela. */
commands.why = async (rest) => {
  const areas = loadAreas();
  const key = rest[0] ?? fail(`uso: ${TOOL} why <area/regra>`);
  const rule = key.includes('/') ? findRule(areas, key) : null;
  const words = `${key.replace(/[/-]/g, ' ')} ${rule?.text ?? ''}`;
  const cites = new RegExp(`(?<![\\w/-])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-])`);
  const born = rule?.spec ? new RegExp(`^${rule.spec}`) : null;
  const specs = ['active', 'archive', 'discard'].flatMap((phase) => specDirs(phase).map((id) => ({ id, dir: `docs/${phase}/${id}` })))
    .map((spec) => ({ ...spec, main: read(`${spec.dir}/main.md`) }))
    .filter(({ id, main }) => born?.test(id) || cites.test(main)).sort((a, b) => a.id.localeCompare(b.id));
  if (!rule && !specs.length) {
    const near = closest(key, allKeys(areas));
    fail(`nada registrado sobre ${key}.${near.length ? ` Parecidas: ${near.join(', ')}.` : ''} Por assunto: ${TOOL} search <termos>`);
  }
  say(`${key}: ${rule?.text ?? '(não vale mais)'}${rule?.spec ? ` (${rule.spec})` : ''}`);
  const area = areas.get(splitKey(key)[0]);
  const notes = area ? [...area.decisions, ...area.traps, ...area.rejected] : [];
  const near = scores(notes, words, 3).map((points, index) => ({ points, text: notes[index] })).filter(({ points }) => points > 0).sort((a, b) => b.points - a.points).slice(0, 3);
  if (near.length) say(`na área ${area.name}:`, ...near.map(({ text }) => `  ${oneLine(text, 260)}`));
  for (const { id, dir, main } of specs.slice(-6)) {
    const lines = main.split('\n').map((text, index) => ({ text, line: index + 1, file: 'main.md' })).filter(({ text }) => cites.test(text));
    const others = filesUnder(dir).filter((file) => file.endsWith('.md') && !file.endsWith('/main.md')).flatMap((file) => {
      const name = file.slice(dir.length + 1);
      const entries = name === 'journal.md' ? journalEntries(dir) : [];
      return (entries.length ? entries : splitPassages(read(file)).map(({ text, line }) => ({ text, line }))).map((entry) => ({ ...entry, file: name }));
    });
    const points = scores(others.map(({ text }) => text), words, 3);
    const told = others.map((entry, index) => ({ ...entry, points: cites.test(entry.text) ? Infinity : points[index] })).filter((entry) => entry.points > 0).sort((a, b) => b.points - a.points).slice(0, 4).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    say(`${dir}: ${documentTitle(dir)}`, ...[...lines.slice(0, 6), ...told].map(({ file, line, text }) => `  ${file}:${line} ${oneLine(text.replace(/^- (?:\[.\] )?/, ''), 320)}`));
  }
  if (specs.length > 6) say(`e mais ${specs.length - 6} SPECs anteriores`);
  return 0;
};

// ───────────────────────────────────────────── consulta e conferência

/** A frase do trecho que mais tem palavras da busca. */
function glimpse(text, wanted) {
  const hits = (part) => new Set(searchWords(part).filter((word) => wanted.has(word))).size;
  const parts = text.replace(/^#{1,6} .*$/gm, '').split(/\n|(?<=[.;:!?]) /).map((part) => part.trim()).filter(Boolean);
  return parts.map((part) => [hits(part), part]).sort((a, b) => b[0] - a[0])[0]?.[1] ?? '';
}

commands.search = async (rest) => {
  const about = rest.join(' ');
  const wanted = new Set(searchWords(about));
  if (!wanted.size) fail(`uso: ${TOOL} search <termos>`);
  const LABEL = { regras: 'regra', decisões: 'decisão em', armadilhas: 'armadilha em', 'já rejeitado': 'rejeitado em' };
  const own = [...loadAreas().values()].flatMap(areaItems).map(({ name, kind, slug, line, passage }) =>
    passage ? { ...passage, file: areaFile(name), owner: name } : { owner: `${name}/${slug}`, title: '', text: line, place: `${LABEL[kind]} ${kind === 'regras' ? `${name}/${slug}` : name}` });
  const entries = [...own, ...writtenPassages()];
  const points = scores(entries.map(({ title, text }) => `${title} ${text}`), about);
  const seen = new Map();
  const hits = entries.map((entry, index) => ({ ...entry, points: points[index] })).filter((hit) => hit.points > 0).sort((a, b) => b.points - a.points)
    .filter(({ owner }) => seen.set(owner, (seen.get(owner) ?? 0) + 1).get(owner) <= 2);
  const lines = hits.slice(0, 12).map(({ place, file, title, text, ...where }) => (place
    ? `- ${place}: ${oneLine(text.replace(/^- (?:\S+\/\S+: )?/, ''), 220)}`
    : `- ${file}:${span(where)} "${oneLine(title, 60)}": ${oneLine(glimpse(text, wanted), 220)}`));
  say(lines.length ? [...lines, ...(hits.length > 12 ? [`… há mais; use termos mais específicos`] : [])] : 'nada encontrado na memória do projeto');
  return 0;
};

/** Depois de um merge por união, "Arquivos" e "Keywords" podem vir em dobro: juntar as listas é sempre certo. */
function joinRepeatedLists(area) {
  const lines = area.sections[0].lines;
  let fixed = false;
  for (const label of ['Keywords', 'Arquivos principais']) {
    const same = lines.filter((line) => line.startsWith(`**${label}:**`));
    if (same.length < 2) continue;
    const joined = unique(same.flatMap((line) => splitList(line.slice(label.length + 5))));
    const first = lines.indexOf(same[0]);
    lines.splice(0, lines.length, ...lines.map((line, index) => (index === first ? `**${label}:** ${joined.join(', ')}` : line)).filter((line, index) => index === first || !line.startsWith(`**${label}:**`)));
    fixed = true;
  }
  if (fixed) write(areaFile(area.name), joinSections(area.sections));
  return fixed;
}

/** Para quem fecha a SPEC sem o specctl, por outra ferramenta: a pasta já está em archive ou discard, e os links dos outros documentos vão atrás. */
commands.links = async ([id = '']) => {
  const phase = ['archive', 'discard'].find((name) => specDirs(name).includes(id));
  if (!phase) fail(`uso: ${TOOL} links <SPEC que já está em docs/archive ou docs/discard>`);
  const { changed, left } = movedLinks({ move: { from: `docs/active/${id}`, to: `docs/${phase}/${id}` }, only: true });
  for (const [file, text] of changed) write(file, text);
  // Criar a lista é do save e do open; aqui só se refaz a que existe, mesmo com a SPEC ainda em active.
  const lists = stalePrograms({ [id]: phase }).filter(({ file }) => PROGRAM_BLOCK.test(read(file)));
  for (const { file, text } of lists) write(file, text);
  say(`links para ${id} acertados em ${plural(changed.size, 'documento', 'documentos')}`, ...lists.map(({ file }) => `lista refeita: ${file}`), ...leftLinks(left));
  return 0;
};

commands.lint = async (rest, flags) => {
  const problems = [];
  const notes = [];
  // No dia a dia só avisa, para não travar quem está no meio do trabalho; no CI, barra.
  const strict = flags.ci ? problems : notes;
  if (!readJson(MANIFEST, null)) problems.push(`${MANIFEST} não é um JSON válido`);
  let areas = loadAreas();
  let prosaic = 0;
  if (flags.fix && [...areas.values()].filter(joinRepeatedLists).length) areas = loadAreas();
  for (const area of areas.values()) {
    problems.push(...area.problems.map((problem) => `${areaFile(area.name)}: ${problem}`));
    if (/^(?:<{7}|>{7}|={7})(?: |$)/m.test(read(areaFile(area.name)))) problems.push(`${areaFile(area.name)}: marca de conflito de merge`);
    if (!area.summary) notes.push(`${area.name}: sem resumo`);
    if (area.legacy) notes.push(`${area.name}: tem texto em "Estado atual" que ainda não virou regra com chave`);
    else if (!area.rules.size && area.prose.length) prosaic++;
    if (area.rules.size > 60) notes.push(`${area.name}: ${area.rules.size} regras; divida a área para a leitura continuar leve`);
  }
  if (prosaic) notes.push(`${plural(prosaic, 'área ainda é', 'áreas ainda são')} só texto corrido. A leitura mostra o trecho que fala do pedido; para virar regra com chave e prova, reescrever.mjs, do kit`);
  const index = buildIndex(areas);
  if (read('docs/INDEX.md').trim() !== index.trim()) {
    if (flags.fix) write('docs/INDEX.md', index);
    else strict.push(`docs/INDEX.md está desatualizado: ${TOOL} lint --fix`);
  }
  // --no-links é para cópia parcial do projeto: sem todas as demandas, nem link nem programa se confere.
  for (const { file, text } of flags['no-links'] ? [] : stalePrograms()) {
    if (flags.fix) write(file, text);
    else strict.push(`${file} está desatualizado: ${TOOL} lint --fix`);
  }
  const over = claims().filter((claim) => claim.over);
  if (over.length && flags.fix) for (const { id } of over) fs.rmSync(at(claimFile(id)));
  else notes.push(...over.map(({ id }) => `${claimFile(id)}: a SPEC já encerrou; lint --fix apaga o aviso`));
  strict.push(...lostDependencies());
  const links = flags['no-links'] ? { changed: new Map(), left: [] } : movedLinks();
  notes.push(...leftLinks(links.left));
  for (const [file, text] of links.changed) {
    if (flags.fix) write(file, text);
    else strict.push(`${file}: tem link para uma SPEC que mudou de pasta: ${TOOL} lint --fix`);
  }
  if (!flags.ci && onProtected() && specDirs('active').length) problems.push(strayOpen(specDirs('active')));
  const specs = specDirs('active').map((id) => loadSpec('active', id));
  const pending = specs.flatMap((spec) => spec.contract.filter((item) => item.action === 'nova').map((item) => item.key));
  const proofs = findProofs([...areas.keys()]);
  const keys = new Set([...allKeys(areas), ...pending]);
  // Só o que parece regra escrita errado: "tools/list" e "providers/default" são texto comum do código.
  const loose = [...proofs].filter(([key]) => !keys.has(key)).map(([key, [place]]) => ({ key, place, option: closest(key, [...keys], 0.7)[0] }));
  notes.push(...loose.filter(({ option }) => option).slice(0, 10).map(({ key, place, option }) => `${place.file}:${place.line} cita ${key}, que não é regra (seria ${option}?)`));
  const total = allKeys(areas).length;
  const proven = allKeys(areas).filter((key) => proofs.has(key)).length;

  if (flags.ci) {
    if (specs.length) problems.push(`SPEC ainda aberta: ${specs.map((spec) => spec.id).join(', ')}. Feche antes do merge`);
    const base = typeof flags.base === 'string' ? gitText(['merge-base', 'HEAD', flags.base]) : '';
    if (typeof flags.base === 'string' && !base) problems.push(`não achei a base ${flags.base}; o checkout precisa do histórico (fetch-depth: 0)`);
    if (base) {
      const files = gitList(['diff', '--name-only', '--no-renames', '--relative', base, 'HEAD']);
      let file = '';
      for (const line of git(['diff', '--no-color', '--no-renames', '--unified=0', '--relative', '--dst-prefix=b/', base, 'HEAD', '--', 'docs']).out.split('\n')) {
        if (line.startsWith('+++ ')) file = line.slice(6);
        const secret = line.startsWith('+') && secretIn(line, file);
        if (secret) problems.push(`${file}: parece ${secret}. Troque a credencial e tire do texto (se for exemplo, inclua em segredos_ignorar no ${MANIFEST})`);
      }
      // Fechada aqui é a que a base não tinha arquivada: migração e acerto de link também tocam nas antigas.
      const before = new Set(gitList(['ls-tree', '--name-only', base, 'docs/archive/']));
      const closed = unique(files.map((file) => /^docs\/archive\/(SPEC-[^/]+)\//.exec(file)?.[1]).filter(Boolean)).filter((id) => !before.has(`docs/archive/${id}`) && exists(`docs/archive/${id}/main.md`));
      const free = /^Spec: livre/m.test(gitText(['log', '--format=%B', `${base}..HEAD`]));
      if (files.some((file) => !isDocs(file) && !file.startsWith('.github/')) && !closed.length && !free) problems.push('há mudança de código sem SPEC fechada. Se ela não altera comportamento, um commit precisa dizer "Spec: livre, <motivo>"');
      const shut = closed.map((id) => loadSpec('archive', id));
      // Vale a hora do fechamento: demanda da versão antiga fecha hoje com um id de meses atrás.
      const shutAt = (spec) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.exec(spec.text('Fechamento'))?.[0] ?? spec.id.replace(/^SPEC-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2}).*$/, '$1-$2-$3 $4:$5');
      const removedSince = (key, time) => shut.some((spec) => shutAt(spec) >= time && spec.contract.some((item) => item.action === 'remove' && item.key === key));
      for (const spec of shut) {
        for (const { action, key } of spec.contract) {
          if (!['nova', 'muda'].includes(action)) continue;
          if (findRule(areas, key)) {
            if (!proofs.has(key)) problems.push(`${spec.id}: nenhum teste cita ${key}`);
          } else if (!removedSince(key, shutAt(spec))) problems.push(`${spec.id}: ${action} ${key} não está em ${areaFile(splitKey(key)[0])}`);
        }
      }
    }
  }
  say(...problems.map((problem) => `erro: ${problem}`), ...notes.map((note) => `aviso: ${note}`), `${plural(areas.size, 'área', 'áreas')}, ${plural(total, 'regra', 'regras')}, ${proven} com teste que as cita${problems.length ? '' : ' · sem erros'}`);
  return problems.length ? 1 : 0;
};

// ───────────────────────────────────────────── hooks do Claude Code e do Codex

/** Início de sessão, retomada, /clear e compactação: o mapa do projeto e onde o trabalho parou. */
/** O fim da história, para quem volta de um resumo de contexto: três linhas curtas. */
function lastNotes(spec) {
  const entries = journalEntries(spec.dir).filter(({ text }) => !/\*\*pausa\*\*/.test(text));
  return entries.length ? [`journal (${plural(entries.length, 'anotação', 'anotações')}, em ${spec.dir}/journal.md), as últimas:`, ...entries.slice(-3).map(({ text }) => `  ${oneLine(text.replace(/\*\*/g, ''), 200)}`)] : [];
}

commands.brief = async () => {
  const areas = loadAreas();
  const { projeto } = manifest();
  const lines = [`SDD · ${projeto ?? path.basename(root)} · branch ${currentBranch() || 'HEAD'}`];
  for (const id of specDirs('active')) {
    const spec = loadSpec('active', id);
    const status = contractStatus(spec, areas, findProofs(areaNamesOf(areas, spec)));
    const pause = spec.state('pausa');
    lines.push(
      `SPEC ativa: ${id} · ${spec.title} · porte ${spec.size} · ${status.filter((item) => item.ok).length} de ${status.length} com prova`,
      `pedido: ${oneLine(spec.request, 500)}`,
      ...statusLines(spec, status).map((line) => oneLine(line, 200)),
      ...(pause ? [`parou em ${pause.em}: ${pause.nota}`] : []),
      ...lastNotes(spec),
      ...nextSteps(spec, status, changedFiles(spec)).slice(0, 8),
    );
  }
  const others = specsInOtherBranches();
  if (others.length) lines.push(`em outras branches: ${others.slice(0, 8).map((spec) => `${spec.title} (${spec.branch})`).join('; ')}${others.length > 8 ? ` e mais ${others.length - 8}` : ''}`);
  const future = futureList();
  lines.push(...programLines(future).slice(0, 5).map((line) => `programa ${line}`));
  if (future.length) lines.push(`guardadas em docs/future: ${future.slice(0, 12).map((item) => item.name).join(', ')}${future.length > 12 ? ` e mais ${future.length - 12}` : ''}`);
  lines.push(`Áreas (regras em docs/features/<área>.md; ${TOOL} context <área> mostra as de uma):`);
  const map = (max) => [...areas.values()].map((area) => `- ${area.name}${area.rules.size ? ` (${plural(area.rules.size, 'regra', 'regras')})` : ''}: ${oneLine(area.summary, max)}`);
  const used = lines.join('\n').length;
  // Nenhuma área some do mapa: sem espaço para os resumos, eles encurtam; se ainda não couber, ficam os nomes.
  const fits = [map(400), map(110)].find((rows) => used + rows.join('\n').length < 9000);
  lines.push(...(fits ?? [[...areas.keys()].join(', ')]));
  if (!areas.size) lines.push('- nenhuma ainda: a primeira SPEC cria a sua com --areas +nome');
  say(lines);
  return 0;
};

/** Guarda o que o usuário disse, fora do Git: o pedido entra literal na SPEC, as citações podem ser conferidas e o journal conta a história. */
commands.ouvir = async () => {
  const event = JSON.parse((await readInput(true)) || '{}');
  const from = { sessao: event.session_id ?? null, ...(event.transcript_path ? { transcricao: event.transcript_path, lido: fs.statSync(event.transcript_path, { throwIfNoEntry: false })?.size ?? 0 } : {}) };
  if (event.tool_name === 'AskUserQuestion') {
    const answers = Object.entries(event.tool_response?.answers ?? event.tool_input?.answers ?? {});
    return keepHeard('pedidos.jsonl', answers.map(([pergunta, answer]) => ({ ...from, texto: [answer].flat().join(', '), pergunta })).filter(({ texto }) => texto));
  }
  // No Claude Code a skill vem como /spec; no Codex, como $spec ou como link para o arquivo dela.
  const text = String(event.prompt ?? '').replace(/^(?:\[\$spec(?:-\w+)?\]\([^)]*\)|[/$]spec(?:-\w+)?)(?=\s|$)\s*/, '').trim();
  return keepHeard('pedidos.jsonl', text && !AUTOMATIC.test(text) ? [{ ...from, texto: text.slice(0, 60_000) }] : []);
};

/** Impede editar à mão o que é gerado ou já foi fechado. */
commands.guarda = async () => {
  const event = JSON.parse((await readInput(true)) || '{}');
  const input = event.tool_input ?? {};
  // O Codex edita por patch: um texto só, com um ou mais arquivos.
  const patch = String(input.command ?? input.patch ?? input.input ?? '');
  const patched = [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map(([, file]) => file);
  const targets = [input.file_path ?? input.notebook_path, ...patched].filter(Boolean);
  const reasons = targets.flatMap((target) => {
    const file = path.relative(root, path.resolve(root, target)).replace(/\\/g, '/');
    if (file === 'docs/INDEX.md') return [`${file} é gerado: ${TOOL} lint --fix`];
    if (/^docs\/(?:archive|discard)\//.test(file)) return [`${file} é registro de SPEC encerrada. Mudança nova é SPEC nova`];
    if (/^docs\/active\/[^/]+\/\.estado\//.test(file)) return [`${file} é o lacre do contrato, e só a ferramenta grava ali: ${TOOL} status mostra o que falta`];
    return [];
  });
  if (!reasons.length) return 0;
  // Resposta em JSON, e não código de saída: o PowerShell troca o 2 por 1, e aí a edição passaria.
  say(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reasons.join('\n') } }));
  return 0;
};

/** Formato e conferências de cada comando: o que alguém iria procurar no código. */
const HELP = {
  open: () => [
    `${TOOL} open "<título curto>" --size P|M|G --areas a,b [--request arquivo] [--program nome] [- <<'FIM']`,
    ...Object.entries(SIZES).map(([size, text]) => `  ${size}: ${text}`),
    'Cria a branch spec/<título> (se você está num ramo protegido) e docs/active/<SPEC>/main.md, e mostra as regras das áreas.',
    '- áreas: as do mapa (brief); "+nome" cria uma nova.',
    '- pedido: entra sozinho, com as palavras do usuário. Se o hook que o guarda não roda aqui, mande o texto na entrada ou com --request.',
    '- contrato: se você já sabe as linhas, mande na mesma entrada (formato em "help contract"), e ele já sai lacrado.',
    '- título igual a um nome de docs/future abre a demanda guardada.',
    '- --program: a SPEC é a primeira de várias com um objetivo só (veja "help save"). Demanda guardada já leva o programa dela.',
    '- o que já estava alterado na pasta fica fora da SPEC; para incluir: open --include-changes',
  ],
  contract: () => [
    ...contractHelp('G', 'area').slice(3),
    '',
    'O que cada linha faz no fechamento: nova e muda gravam o texto na área; remove tira de lá; vale não muda a regra, só exige a prova, e com "(suposto)" a sua interpretação vira decisão na área; entrega não vira regra.',
    'Confere: "nova" não pode existir na área; "muda", "vale" e "remove" precisam existir; "entrega" diz como conferir; no porte G há ## Desenho. As seções Fora, Desenho e Tarefas são livres e opcionais no P e no M.',
    'Mande quantas vezes quiser: linha com a mesma chave substitui a anterior, seção enviada substitui a seção inteira.',
  ],
  map: () => [
    `${TOOL} map <módulo> --read <arquivo,arquivo>   o pedido pronto para um subagente ler esses arquivos e gravar o mapa`,
    `${TOOL} map <módulo> - <<'FIM'                 grava o mapa na pasta da SPEC, e confere se cada arquivo:linha existe`,
    `${TOOL} map [módulo]                           mostra os mapas`,
    'Para quando o código da demanda não cabe com folga num contexto só. O mapa sobrevive ao resumo do contexto, entra no recorte de cada tarefa e vai para o arquivo com a SPEC, onde a próxima demanda o encontra.',
  ],
  task: () => [`${TOOL} task <n>`, 'O recorte de uma tarefa de ## Tarefas para um subagente: arquivos, regras, desenho, contexto das áreas e limites.'],
  test: () => [
    `${TOOL} test [arquivos] [--all] [--again]`,
    '- sem nada: provas do contrato, testes alterados, testes das áreas tocadas e dos módulos mudados, com tipos e lint ao lado. Teste lento (provas_lentas no manifesto) fica para o close.',
    '- com arquivos: só eles.',
    '- --all: a suíte completa; não repete se já passou neste mesmo código (--again força).',
    'Diz o que falta provar. Com tudo provado, ou quase, quebra de propósito as linhas mudadas, em cópias da pasta, e conta as quebras que nenhum teste percebeu.',
    `Prova é o teste que cita a chave da regra (area/regra) no título ou num comentário. Entrega manual se registra com: ${TOOL} prove <nome> "<o que você viu>"`,
  ],
  prove: () => [`${TOOL} prove <entrega> "<passos e resultado>"`, 'Registra a conferência de uma linha "entrega ... | manual:". Regra se prova com teste, não aqui.'],
  review: () => [
    `${TOOL} review        o recorte para quem vai revisar`,
    `${TOOL} review - <<'FIM'   registra os achados, um por linha: [bloqueia|importa|menor] arquivo:linha: o que acontece e quando`,
    'Pedida no porte G, em área sensível (areas_sensiveis no manifesto), menos no P de até três linhas de contrato, e em mudança de mais de 400 linhas de código. Achado que bloqueia ou importa precisa de resposta no close.',
  ],
  close: () => [
    `${TOOL} close [--message "<commit>"] [--reason "<por quê>"] [--flaky "<por quê>"] [--no-memory] [--no-commit] - <<'FIM'`,
    `${TOOL} close --dry     só confere: diz o que falta e o que ainda vai rodar, sem rodar teste, gravar nem fechar`,
    '',
    '- area decisão nome-curto: o que foi escolhido e o que se perde com isso',
    '- area armadilha nome-curto: o que engana quem mexe aqui',
    '- area rejeitado nome-curto: caminho descartado e por quê',
    '- projeto decisão fluxo-nome: caminho entre áreas que nasceu ou mudou (a → b → c), e o que acontece se uma ponta falha',
    '- area esquecer nome-antigo: por que a anotação deixou de valer',
    '- area resumo: ...            (obrigatório em área nova; também dá para mandar arquivos: e palavras:)',
    'achado 1: corrigido em src/a.js',
    'FIM',
    '',
    'As regras do contrato vão sozinhas para as áreas, e arquivo novo entra sozinho no mapa da área. Não edite docs/features nem docs/INDEX.md para isso.',
    'Confere tudo antes de gravar, e lista todas as pendências de uma vez:',
    '- cada linha nova, muda ou vale tem teste que cita a chave; regra removida não é mais citada; entrega tem a conferência registrada ou o comando passando;',
    '- o diff e os documentos não têm segredo, nem o código marca de conflito, debugger ou .only; teste desligado, verificação a menos, aviso silenciado ou arquivo temporário pede --reason;',
    '- regra mudada (muda) tem linha nova no teste que a cita; se só a redação mudou, --reason;',
    '- todo requisito numerado do pedido (RF-1) aparece numa linha do contrato ou em ## Fora;',
    '- achados da revisão respondidos, quando ela foi pedida;',
    '- nos portes M e G há memória registrada, ou --no-memory;',
    '- ninguém mudou as mesmas regras na base enquanto isso;',
    '- os testes percebem o código quebrado de propósito: quebra que passou aparece uma vez, e repetir o comando aceita;',
    '- suíte completa, tipos e lint passam (não roda de novo se já passaram neste código). O que falha roda sozinho uma vez: passou, e já existia antes da SPEC, é instável, e --flaky fecha sem repetir a suíte.',
    'Grava áreas, índice e docs/archive, e faz um commit só com o código da SPEC e os docs. --message é o commit inteiro, com rodapé de coautoria se você usa; a linha "Spec: ..." entra sozinha.',
  ],
  postpone: () => [`${TOOL} postpone <chave> --quote "<frase do usuário, palavra por palavra>"`, 'Tira uma linha do contrato e a guarda em docs/future; com --drop, quando ele não a quer mais, não guarda. Só vale com a palavra dele: a frase é conferida com o que ele digitou.'],
  save: () => [`${TOOL} save <slug> [--program nome] [--depends outro-slug] [--order 1] - <<'FIM'`, 'o que é, para quem, e o que o pedido diz sobre isso', 'FIM', `Fica em docs/future/<slug>.md. Para começar: ${TOOL} open <slug>`, 'Com --program, as demandas de um mesmo objetivo ganham um arquivo curto, docs/programs/<nome>.md: o que fechou, o que falta, na ordem, e o que cada uma espera. A ferramenta o refaz ao guardar, abrir, fechar e descartar; objetivo e decisões do programa se escrevem ali, fora das marcas.'],
  discard: () => [`${TOOL} discard --reason "<razão>"`, 'Encerra a SPEC sem fechar. O código fica como está; a seção Memória dela vai para as áreas.'],
  pause: () => [`${TOOL} pause "<onde parou e o que vem depois>"`, 'Commita o trabalho na branch da SPEC, com a nota. Quem voltar vê a nota no início da sessão.'],
  announce: () => [`${TOOL} announce`, 'Anuncia a SPEC na branch principal, em docs/claims/<SPEC>.md, para quem trabalha em outro clone ou máquina. Monta o commit e mostra o push; quem publica é você, com o ok do usuário.', 'O open recusa a demanda que já tem aviso. O close e o discard apagam o aviso.'],
  status: () => [`${TOOL} status`, 'Pedido, contrato com o que já tem prova, código alterado, próximo passo, SPECs em outras branches, programas em andamento e demandas guardadas.'],
  context: () => [`${TOOL} context <área,área | assunto>`, 'Regras, decisões, armadilhas e arquivos das áreas. A área "projeto", se existir, vem sempre junto. Com um assunto (ou SPEC aberta), traz também os trechos das SPECs encerradas que falam dele.'],
  note: () => [`${TOOL} note "decisão: <o que foi escolhido, e por quê>"`, `Tipos: ${NOTE_KINDS.join(', ')}. Várias de uma vez, uma por linha, com "-" e a entrada.`, 'Vai para o journal.md da SPEC, que segue com ela para o arquivo. Entram sozinhos: o que o usuário escreveu ou respondeu, as frases que explicam algo nas suas respostas e nas dos subagentes, mudança de contrato, adiamento e pausa.'],
  links: () => [`${TOOL} links <SPEC>`, 'Para SPEC fechada sem o specctl: leva para o arquivo os links dos outros documentos e refaz a lista do programa dela. O close já faz isso sozinho.'],
  why: () => [`${TOOL} why <area/regra>`, 'De onde veio a regra: as SPECs que a criaram ou mudaram, com as linhas do contrato, do fechamento e do journal que falam dela.'],
  search: () => [`${TOOL} search <termos>`, 'Procura em todo o docs/ (áreas, SPECs encerradas, demandas guardadas, guias) e devolve os trechos que mais falam disso, com arquivo e linhas.'],
  lint: () => [`${TOOL} lint [--fix] [--ci --base origin/main]`, 'Confere o formato das áreas, o índice, os programas e se cada "Depende de" aponta para demanda ou SPEC que existe. --fix refaz o índice e os programas.', '--ci transforma em erro o aviso de índice, de programa e de dependência, e barra SPEC aberta, código sem SPEC e, na SPEC que fechou desde a base, regra sem teste ou que não chegou à área.'],
};

commands.help = async (rest) => {
  const name = ALIASES[rest[0]] ?? rest[0];
  if (HELP[name]) return say(HELP[name]());
  say(
    `specctl ${VERSION}: ${TOOL} <comando>`,
    '',
    'ciclo:',
    '  open "<título>" --size P|M|G --areas a,b    cria a branch e a SPEC, e mostra as regras das áreas',
    '  contract -                      recebe, confere e lacra o contrato (também Desenho, Fora e Tarefas)',
    '  map [módulo] [--read arquivos]  mapa do código, feito por subagentes quando ele não cabe no seu contexto',
    '  task <n>                        recorte de uma tarefa, para um subagente',
    '  test [arquivos] [--all]         só o que a mudança afeta; --all roda a suíte, sem repetir código já aprovado',
    '  prove <chave> "<evidência>"     registra uma conferência manual',
    '  note "decisão: <o quê, e por quê>"   guarda no journal da SPEC o que explica o caminho',
    '  review [-]                      recorte para o revisor, ou registro dos achados',
    '  close - [--message "..."]       confere tudo, atualiza as áreas, arquiva e commita',
    '',
    'gestão:',
    '  status | pause "<nota>" | discard --reason "..."',
    '  postpone <chave> --quote "<frase do usuário>"   só ele reduz o contrato',
    '  save <slug> -                   demanda para depois, em docs/future',
    '  announce                        anuncia a SPEC na branch principal, para os outros clones',
    '',
    'consulta:',
    '  context <áreas ou assunto> | why <area/regra> | search <termos> | lint [--fix] [--ci --base origin/main]',
    '',
    `Formato e tudo o que um comando confere: ${TOOL} help <comando>. Está tudo lá; não precisa abrir o código.`,
  );
  return 0;
};

// ───────────────────────────────────────────── entrada

/** Os nomes em português são os primeiros da v5, e o resto vem da v4: continuam valendo, mas a ferramenta só ensina os novos. */
const ALIASES = {
  abrir: 'open', contrato: 'contract', mapa: 'map', tarefa: 'task', testar: 'test', provar: 'prove', anotar: 'note', revisao: 'review', 'revisão': 'review', fechar: 'close',
  adiar: 'postpone', guardar: 'save', descartar: 'discard', pausar: 'pause', avisar: 'announce', contexto: 'context', porque: 'why', buscar: 'search', ajuda: 'help', retomar: 'status',
  new: 'open', verify: 'test', next: 'status', '--help': 'help', '-h': 'help',
};
const OLD_FLAGS = {
  porte: 'size', pedido: 'request', 'inclui-alteracoes': 'include-changes', motivo: 'reason', aprovado: 'approved', ler: 'read', tudo: 'all', 'de-novo': 'again', mensagem: 'message',
  instavel: 'flaky', 'sem-memoria': 'no-memory', 'sem-commit': 'no-commit', cita: 'quote', 'de-vez': 'drop', depende: 'depends', ordem: 'order', corrigir: 'fix', 'sem-links': 'no-links',
};
const SWITCHES = new Set(['all', 'again', 'include-changes', 'no-memory', 'no-commit', 'no-links', 'dry', 'fix', 'ci']);

export function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let index = 0; index < argv.length; index++) {
    const match = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(argv[index]);
    const name = match && (OLD_FLAGS[match[1]] ?? match[1]);
    if (!match) rest.push(argv[index]);
    else if (match[2] !== undefined) flags[name] = match[2];
    else if (SWITCHES.has(name) || argv[index + 1] === undefined || argv[index + 1].startsWith('--')) flags[name] = true;
    else flags[name] = argv[++index];
  }
  return { flags, rest };
}

const FLAGS = {
  open: ['size', 'areas', 'request', 'program', 'include-changes'],
  contract: ['reason', 'approved'],
  map: ['read'],
  test: ['all', 'again'],
  close: ['dry', 'reason', 'message', 'flaky', 'no-memory', 'no-commit'],
  postpone: ['quote', 'drop'],
  save: ['program', 'depends', 'order'],
  discard: ['reason'],
  pause: ['no-commit'],
  lint: ['fix', 'ci', 'base', 'no-links'],
};

/** Comandos que passam o que foi dito para o journal. Os outros só leem. */
const TELLS = new Set(['contract', 'test', 'review', 'note', 'postpone', 'pause', 'close', 'discard']);

async function main(argv) {
  const [given = 'help', ...others] = argv;
  if (given === '--version') return say(`specctl ${VERSION}`);
  const name = ALIASES[given] ?? given;
  const hook = ['brief', 'ouvir', 'guarda'].includes(name);
  if (!commands[name]) fail(`comando desconhecido: ${given}. Parecidos: ${unique(closest(given, [...Object.keys(commands), ...Object.keys(ALIASES)], 0.3).map((near) => ALIASES[near] ?? near)).join(', ') || 'nenhum'}. Lista: ${TOOL} help`);
  if (name === 'help') return commands.help(others);
  if (!root) return hook ? 0 : fail(`não achei ${MANIFEST} daqui para cima: rode na pasta do projeto`);
  const { flags, rest } = parseArgs(others);
  if (!hook) {
    const unknown = Object.keys(flags).filter((flag) => flag !== 'spec' && !(FLAGS[name] ?? []).includes(flag));
    if (unknown.length) fail(`opção desconhecida em ${name}: ${unknown.map((flag) => `--${flag}`).join(', ')}. Aceitas: ${(FLAGS[name] ?? []).map((flag) => `--${flag}`).join(', ') || 'nenhuma'}`);
    if (!gitDir()) fail('o projeto precisa ser um repositório git: rode git init');
    if (TELLS.has(name) && !flags.dry && specDirs('active').length === 1 && !onProtected()) {
      // A história não pode parar o trabalho: se ela falhar, avisa e segue.
      try {
        alone('journal.vez', () => catchUp(activeSpec()));
      } catch (error) {
        say(`aviso: o journal não foi atualizado (${error.message})`);
      }
    }
  }
  return commands[name](rest, flags);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = typeof code === 'number' ? code : 0;
    },
    (error) => {
      // Um hook nunca atrapalha a sessão por defeito dele mesmo.
      if (['brief', 'ouvir', 'guarda'].includes(process.argv[2])) return;
      process.stderr.write(`${error instanceof Stop ? error.message : error.stack}\n`);
      process.exitCode = 1;
    },
  );
}
