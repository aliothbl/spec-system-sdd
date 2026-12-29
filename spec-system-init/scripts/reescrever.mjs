#!/usr/bin/env node
/**
 * Conduz a reescrita da memória antiga na forma da v5: uma regra por linha, com chave, SPEC de origem e o teste que a prova.
 * A migração (migrar.mjs) guarda o texto corrido como está; aqui ele vira regra. Quem escreve são subagentes, em lotes;
 * este script divide o trabalho, confere cada área, aponta o que revisar e monta o resultado no projeto.
 *
 * uso: node reescrever.mjs <comando> [pasta] [opções]
 *   preparar     cria .reescrita/ com os textos antigos, os lotes e as instruções
 *                  --areas a,b      só estas áreas      --todas   também as que já estão na forma nova
 *                  --lotes N        quantos subagentes vão escrever
 *                  --de <commit>    lê o texto antigo deste commit, e não da pasta
 *                  --desde <commit> só o que mudou no texto antigo desde este commit, que já foi reescrito
 *                  --nativa <commit> onde está essa reescrita, se não for na pasta
 *                  --ramo <branch>  só o que uma branch antiga mudou no texto antigo, para trazê-la a um projeto já reescrito
 *   situacao     quanto falta, por área
 *   conferir     [área ...] formato, origem, provas e destino de cada trecho
 *   repetidas    regras que duas áreas dizem
 *   suspeitas    --revisores N: as regras que costumam calar uma exceção
 *   amostra      --revisores N [--por-area 2] [--semente 1]: sorteio para medir a qualidade
 *   montar       [--ver] grava as áreas, cita as regras nos testes e leva o texto antigo para o arquivo
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GUIDES, bornFrom, editArea, formerId, parseArea, sameIdea, splitPassages, stems } from '../templates/scripts/specctl.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEXTS = path.join(HERE, '..', 'templates', 'reescrita');
const WORK = '.reescrita';
const SPEC = /^SPEC-\d{8}-\d{4}/;
const ITEM = /^- \*\*([a-z0-9]+(?:-[a-z0-9]+)*)\*\* — (.+?)(?: \((SPEC-\d{8}-\d{4}(?:-[a-z0-9-]+)?)\))?$/;
const CITATION = /^\s*(?:\/\/|#|--) ([a-z0-9-]+(?:\/[a-z0-9-]+)+)\s*$/;
const MAX_RULES = 60;
const CONTRACT_NOTE = '> Levantado na migração para a v5: as regras de hoje que nasceram nesta SPEC.';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const unique = (list) => [...new Set(list)];
const normalize = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const flat = (area) => area.replaceAll('/', '--');
const rows = (text) => text.split('\n').filter((line) => line.trim()).map((line) => line.split('\t').map((cell) => cell.trim()));
const passageId = (index) => `P${String(index + 1).padStart(3, '0')}`;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ───────────────────────────────────────────── projeto

export function openProject(root) {
  const at = (...parts) => path.join(root, ...parts);
  const exists = (file) => fs.existsSync(at(file));
  const read = (file) => (exists(file) ? normalize(fs.readFileSync(at(file), 'utf8')) : '');
  const git = (args, input) => spawnSync('git', args, { cwd: root, encoding: 'utf8', input, maxBuffer: 1024 * 1024 * 1024 });
  const list = (dir) => (exists(dir) ? fs.readdirSync(at(dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) : []);
  const walk = (dir) => list(dir).flatMap((item) => (item.isDirectory() ? walk(`${dir}/${item.name}`) : [`${dir}/${item.name}`]));
  /** Mantém o fim de linha que o arquivo já tinha. */
  const write = (file, text) => {
    const crlf = exists(file) && fs.readFileSync(at(file), 'utf8').includes('\r\n');
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), crlf ? text.replace(/\n/g, '\r\n') : text);
  };
  const commit = (ref) => {
    const found = git(['rev-parse', '--verify', '-q', `${ref}^{commit}`]).stdout.trim();
    if (!found) throw new Error(`não achei o commit ${ref}`);
    return found;
  };
  const filesAt = (ref, ...dirs) => git(['ls-tree', '-r', '-z', '--name-only', ref, '--', ...dirs]).stdout.split('\0').filter(Boolean);
  /** Muitos arquivos de um commit com um processo só. */
  const readAt = (ref, files) => {
    const found = new Map();
    if (!files.length) return found;
    const { stdout } = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: files.map((file) => `${ref}:${file}`).join('\n'), maxBuffer: 1024 * 1024 * 1024 });
    let offset = 0;
    for (const file of files) {
      const end = stdout.indexOf(10, offset);
      const [, type, size] = stdout.toString('utf8', offset, end).split(' ');
      offset = end + 1;
      if (type !== 'blob') continue;
      found.set(file, normalize(stdout.toString('utf8', offset, offset + Number(size))));
      offset += Number(size) + 1;
    }
    return found;
  };
  /** As pastas das SPECs encerradas. Várias podem ter nascido no mesmo minuto, com a mesma data e hora no nome. */
  const specs = ['archive', 'discard'].flatMap((phase) => list(`docs/${phase}`).filter(({ name }) => SPEC.test(name)).map(({ name }) => `docs/${phase}/${name}`));
  /** A pasta de uma SPEC citada: pelo nome inteiro ou, se só ela tem aquela data e hora, pelo id curto. */
  const specDir = (id) => {
    if (!id) return undefined;
    const exact = specs.find((dir) => dir.endsWith(`/${id}`));
    if (exact || SPEC.exec(id)?.[0] !== id) return exact;
    const same = specs.filter((dir) => dir.includes(`/${id}`));
    return same.length === 1 ? same[0] : undefined;
  };
  /** A casa de um trecho. Nome errado não atrapalha se só uma SPEC tem aquela data e hora. */
  const homeOf = (home) => specDir(home) ?? specDir(SPEC.exec(home)?.[0]);
  return { root, at, exists, read, git, list, walk, write, commit, filesAt, readAt, specs, specDir, homeOf };
}

/** docs/features/x/main.md (v2 e v3) e docs/features/x.md são a mesma área x. */
export const areaOf = (file) => file.slice('docs/features/'.length, -3).replace(/\/main$/, '');
const isArea = (file) => /^docs\/features\/.+\.md$/.test(file) && !file.endsWith('.history.md');
const nativeFile = (area) => `docs/features/${area}.md`;
/** Onde mora o texto antigo que saiu das áreas. */
const MATERIAL = /^docs\/(?:guides\/areas\/|archive\/[^/]+\/fechamento-)[^/]+\.md$/;

// ───────────────────────────────────────────── testes e citações

const commentOf = (file) => (/\.(?:py|rb|sh|exs?|ya?ml)$/.test(file) ? '#' : /\.(?:sql|lua|hs)$/.test(file) ? '--' : '//');
const named = (file) => /\.(?:rs|py|go|java|kt|cs|rb|php|swift|dart)$/.test(file);

/** Linha em que o teste começa. Onde o teste é função vale o nome dela; em JavaScript, o título. */
/** Rust também declara teste por macro, `dual_store_test!(nome, ...)` ou uma lista deles entre chaves. Devolve o nome declarado nesta linha. */
function macroTest(lines, at) {
  const [, opened, name] = /^\s*(\w+!\s*[({[]\s*)?([a-z]\w*)\s*(?:,|=>|\))/.exec(lines[at]) ?? [];
  if (!name) return null;
  if (opened) return /test/.test(opened) ? name : null;
  const above = lines.slice(Math.max(0, at - 200), at).findLast((line) => /^\s*(?:\w+!\s*[({[]\s*$|[)\]}];?\s*$|(?:pub |async )*fn )/.test(line));
  return above && /test\w*!/.test(above) ? name : null;
}

export function findTest(lines, file, name) {
  if (!named(file)) return lines.findIndex((line) => line.includes(name));
  const own = new RegExp(`(?:\\bfn|\\bdef|\\bfunc|\\bfun|\\bfunction|\\bvoid|\\bTask)\\s+(?:\\([^)]*\\)\\s*)?${escape(name)}\\s*[(<]`);
  const at = lines.findIndex((line) => own.test(line));
  if (at >= 0) return at;
  return /\.rs$/.test(file) ? lines.findIndex((line, index) => line.includes(name) && macroTest(lines, index) === name) : lines.findIndex((line) => line.includes(name));
}

/** Sobe do teste até antes dos atributos e comentários dele: é ali que a citação entra. */
function aboveTest(lines, at, file) {
  const own = (line) => /^\s*(?:#\[|\/\/|\/\*|\*|@|#(?!!)|--|\[[A-Z])/.test(line);
  while (at > 0) {
    if (own(lines[at - 1])) at--;
    else if (/\]\s*$/.test(lines[at - 1]) && !/[{};]/.test(lines[at - 1])) {
      // Fim de um atributo escrito em várias linhas: sobe até onde ele abre.
      const open = lines.slice(Math.max(0, at - 25), at).findLastIndex((line) => /^\s*(?:#\[|@|\[)/.test(line));
      if (open < 0) break;
      at = Math.max(0, at - 25) + open;
    } else break;
  }
  return at;
}

/** Nome do teste logo abaixo de uma citação. */
function testBelow(lines, at, file) {
  for (const [index, line] of lines.slice(at + 1, at + 40).entries()) {
    if (named(file)) {
      const declared = /\.rs$/.test(file) && macroTest(lines, at + 1 + index);
      if (declared) return declared;
      const name = /(?:\bfn|\bdef|\bfunc|\bfun|\bfunction|\bvoid|\bTask)\s+(?:\([^)]*\)\s*)?(\w+)\s*[(<]/.exec(line)?.[1];
      if (name) return name;
    } else {
      const title = /\b(?:it|test|describe|scenario)(?:\.\w+)*\(\s*(['"`])(.+?)\1/.exec(line)?.[2];
      if (title) return title;
    }
  }
  return null;
}

/** O corpo do teste, para saber se ele mudou entre dois commits. */
function testBody(text, file, name) {
  const lines = text.split('\n');
  const start = findTest(lines, file, name);
  if (start < 0) return null;
  const indent = /^\s*/.exec(lines[start])[0];
  const end = lines.findIndex((line, index) => index > start && (/\.py$/.test(file) ? line.trim() && /^\s*/.exec(line)[0].length <= indent.length : line.startsWith(`${indent}}`)));
  return lines.slice(start, end < 0 ? start + 60 : end + 1).join('\n');
}

/** As citações escritas em linha própria: chave → "arquivo::teste". */
export function readCitations(files) {
  const found = [];
  for (const [file, text] of files) {
    if (!text.includes('/')) continue;
    const lines = text.split('\n');
    for (const [index, line] of lines.entries()) {
      const key = CITATION.exec(line)?.[1];
      const test = key && testBelow(lines, index, file);
      if (test) found.push({ key, file, test });
    }
  }
  return found;
}

// ───────────────────────────────────────────── área de trabalho

function openWork(project) {
  const dir = (...parts) => [WORK, ...parts].join('/');
  if (!project.exists(dir('config.json'))) throw new Error('não há reescrita em andamento aqui. Comece com "preparar"');
  const config = JSON.parse(project.read(dir('config.json')));
  const files = (area) => [
    [area, dir('areas', `${area}.md`)],
    ...project.list(dir('areas', area)).filter((item) => item.isFile() && item.name.endsWith('.md')).map(({ name }) => [`${area}/${name.slice(0, -3)}`, dir('areas', area, name)]).filter(([name]) => !config.areas.includes(name)),
  ];
  const parsed = (area) => files(area).filter(([, file]) => project.exists(file)).map(([name, file]) => parseArea(name, project.read(file)));
  const table = (kind, area) => rows(project.read(dir(kind, `${flat(area)}.tsv`)));
  const passages = (area) => {
    const all = numbered(project.read(dir('original', `${flat(area)}.md`)));
    const chosen = new Set(rows(project.read(dir('passagens', `${flat(area)}.txt`))).map(([id]) => id));
    return all.filter(({ id }) => chosen.has(id));
  };
  return { dir, config, files, parsed, passages, proofs: (area) => table('provas', area), homes: (area) => table('destinos', area) };
}

/** Linhas novas do lado de cá de um diff sem contexto. */
function changedLines(diff) {
  const changed = new Set();
  for (const [, start, count] of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) for (let line = Number(start); line < Number(start) + Number(count ?? 1); line++) changed.add(line);
  return changed;
}

/** Os trechos numerados de um texto antigo. O cabeçalho só entra quando diz mais que os campos dele. */
function numbered(text) {
  const all = splitPassages(text);
  const loose = (item) => item.text.split('\n').filter((line) => !/^#|^\*\*(?:Keywords|Palavras|Arquivos[^*]*|Resumo):?\*\*/.test(line)).join('\n').trim();
  return all.filter((item) => item.line > 1 || item.section || loose(item).length > 300).map((item, index) => ({ ...item, id: passageId(index) }));
}

export function prepare(root, options = {}) {
  const project = openProject(root);
  const { read, git, write } = project;
  const manifest = JSON.parse(read('docs/.spec-system.json') || '{}');
  if (manifest.schema !== 'sdd-5') throw new Error('este projeto ainda não está na v5. Rode antes o migrar.mjs');
  if (project.exists(`${WORK}/config.json`)) throw new Error(`já há uma reescrita em ${WORK}/. Continue com "situacao", ou apague a pasta para recomeçar`);
  if (options.ramo && !manifest.migrado_de) throw new Error('o manifesto não diz de que commit este projeto foi migrado ("migrado_de"). Use --de <branch> --desde <commit de onde ela saiu>');
  const from = options.ramo ?? options.de ? project.commit(options.ramo ?? options.de) : null;
  const since = options.ramo ? project.commit(git(['merge-base', from, manifest.migrado_de]).stdout.trim() || manifest.migrado_de) : options.desde ? project.commit(options.desde) : null;
  const native = options.nativa ? project.commit(options.nativa) : null;
  if (since && !from) throw new Error('--desde compara dois textos antigos: diga em --de qual é o mais novo');

  const nowFiles = from ? project.filesAt(from, 'docs/features').filter(isArea) : project.walk('docs/features').filter(isArea);
  const now = from ? project.readAt(from, nowFiles) : new Map(nowFiles.map((file) => [file, read(file)]));
  const before = since ? project.readAt(since, project.filesAt(since, 'docs/features').filter(isArea)) : new Map();
  // Área na forma nova: só regra, e ao menos uma provada por teste. A que o migrar.mjs acabou de converter ainda não tem prova.
  const cited = (area, rules) => rules.size > 0 && git(['grep', '-qF', '-f', '-', '--', ':!docs'], [...rules.keys()].map((slug) => `${area}/${slug}`).join('\n')).status === 0;
  const everyone = [...now.keys()].map(areaOf);
  const familyOf = (key) => everyone.filter((area) => key.startsWith(`${area}/`)).sort((a, b) => b.length - a.length)[0];

  // Teste que mudou de arquivo continua valendo; o que sumiu ou mudou por dentro, o subagente precisa rever.
  const review = new Map(everyone.map((area) => [area, []]));
  const proofs = new Map(everyone.map((area) => [area, []]));
  const nativeAreas = new Map();
  if (since) {
    const files = native ? project.filesAt(native, 'docs/features').filter(isArea) : project.walk('docs/features').filter(isArea);
    const texts = native ? project.readAt(native, files) : new Map(files.map((file) => [file, read(file)]));
    for (const [file, text] of texts) nativeAreas.set(areaOf(file), text);
    const tests = git(['grep', '-lE', '^\\s*(//|#|--) [a-z0-9-]+(/[a-z0-9-]+)+\\s*$', ...(native ? [native] : []), '--', ':!docs']).stdout.split('\n').filter(Boolean).map((line) => (native ? line.slice(native.length + 1) : line));
    const citations = readCitations(native ? project.readAt(native, tests) : new Map(tests.map((file) => [file, read(file)])));
    const old = project.readAt(native ?? since, unique(citations.map(({ file }) => file)));
    const clean = (text) => text?.split('\n').filter((line) => !CITATION.test(line)).join('\n');
    const known = new Map([...nativeAreas].flatMap(([name, text]) => [...parseArea(name, text).rules.keys()].map((slug) => [`${name}/${slug}`, familyOf(`${name}/${slug}`)])));
    for (const { key, file, test } of citations) {
      const area = known.get(key);
      if (!area) continue;
      const slug = key.slice(area.length + 1);
      let place = testBody(read(file), file, test) === null ? null : file;
      if (!place && named(file)) {
        const others = git(['grep', '-lwE', `(fn|def|func|fun|void) +${escape(test)}`, '--', ':!docs']).stdout.split('\n').filter(Boolean);
        if (others.length === 1) place = others[0];
      }
      if (!place) {
        review.get(area).push(`sumiu\t${slug}\t${file}::${test}`);
        continue;
      }
      proofs.get(area).push(`${slug}\t${place}::${test}`);
      if (clean(testBody(old.get(file) ?? '', file, test)) !== clean(testBody(read(place), place, test))) review.get(area).push(`mudou\t${slug}\t${place}::${test}`);
    }
  }

  const chosen = [];
  const ready = [];
  for (const [file, text] of now) {
    const area = areaOf(file);
    if (options.areas && !options.areas.includes(area)) continue;
    if (since && before.get(file) === text && !review.get(area).length) continue;
    const parsed = parseArea(area, text);
    if (!since && !options.todas && !options.areas && !parsed.prose.length && cited(area, parsed.rules)) ready.push(area);
    else chosen.push({ area, file, text });
  }
  const unknown = (options.areas ?? []).filter((area) => !everyone.includes(area));
  if (unknown.length) throw new Error(`não achei ${unknown.join(', ')} em docs/features`);
  if (!chosen.length) return { areas: [], ready, lots: 0 };
  const names = chosen.map(({ area }) => area).sort();

  write(`${WORK}/.gitignore`, '*\n');
  const sizes = new Map();
  for (const { area, file, text } of chosen) {
    const lines = numbered(text);
    let pick = lines;
    let weight = text.length;
    if (since) {
      const diff = git(['diff', '-U0', since, from, '--', file]).stdout;
      const changed = changedLines(diff);
      pick = before.has(file) ? lines.filter(({ line, end }) => [...changed].some((number) => number >= line && number <= end)) : lines;
      write(`${WORK}/mudancas/${flat(area)}.diff`, git(['diff', '-U2', since, from, '--', file]).stdout);
      const parts = [...nativeAreas].filter(([name]) => name === area || (name.startsWith(`${area}/`) && familyOf(`${name}/x`) === area));
      for (const [name, body] of parts) for (const place of ['areas', 'semente']) write(`${WORK}/${place}/${name}.md`, body);
      const places = unique(parts.flatMap(([name, body]) => parseArea(name, body).files)).map((item) => `:(glob)${item}`);
      const code = places.length ? git(['diff', '--stat=160', '--stat-count=60', since, from, '--', ...places]).stdout : '';
      write(`${WORK}/codigo/${flat(area)}.txt`, `# Provas que sumiram ou mudaram por dentro\n\n${review.get(area).join('\n') || 'nenhuma'}\n\n# Código da área que mudou\n\n${code || 'nada'}\n`);
      write(`${WORK}/provas/${flat(area)}.tsv`, `${unique(proofs.get(area)).join('\n')}\n`);
      weight = diff.length + 400 * review.get(area).length + 4 * code.length;
    }
    write(`${WORK}/original/${flat(area)}.md`, text);
    write(`${WORK}/passagens/${flat(area)}.txt`, `${pick.map(({ id, line, end, title }) => `${id}\tlinhas ${line}-${end}\t${title}`).join('\n')}\n`);
    sizes.set(area, weight + 6000);
  }
  write(`${WORK}/config.json`, `${JSON.stringify({ areas: names, de: from, desde: since, nativa: native, arquivos: Object.fromEntries(chosen.map(({ area, file }) => [area, file])) }, null, 2)}\n`);

  // Lotes parecidos em tamanho: a área maior vai primeiro, sempre para o lote mais leve.
  const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  const count = Math.min(names.length, options.lotes ?? Math.min(10, Math.max(1, Math.round(total / 130_000))));
  const lots = Array.from({ length: count }, () => ({ size: 0, areas: [] }));
  for (const [area, size] of [...sizes].sort((a, b) => b[1] - a[1])) {
    const lot = lots.reduce((least, item) => (item.size < least.size ? item : least));
    lot.areas.push(area);
    lot.size += size;
  }
  for (const [index, { areas }] of lots.entries()) write(`${WORK}/lote-${index + 1}.md`, `# Lote ${index + 1}\n\nSiga \`${WORK}/${since ? 'ATUALIZAR' : 'ESCREVER'}.md\` para estas áreas, nesta ordem:\n\n${areas.map((area) => `- ${area}`).join('\n')}\n`);
  const fill = (text) => text.replaceAll('{{PROJETO}}', path.resolve(root).replace(/\\/g, '/')).replaceAll('{{FERRAMENTA}}', path.join(HERE, 'reescrever.mjs').replace(/\\/g, '/'));
  for (const name of fs.readdirSync(TEXTS)) write(`${WORK}/${name}`, fill(normalize(fs.readFileSync(path.join(TEXTS, name), 'utf8'))));
  return { areas: names, ready, lots: lots.length, gone: names.flatMap((area) => review.get(area)).filter((line) => line.startsWith('sumiu')).length };
}

// ───────────────────────────────────────────── conferência

const LINK = /\]\((?!https?:|mailto:|#|\/)([^)\s#]+)(#[^)\s]*)?\)/g;
const LOST_SPEC = 'não está no arquivo, ou outra SPEC tem a mesma data e hora: use o nome inteiro da pasta';
const NOTES = [['decisions', 'decisão'], ['traps', 'armadilha'], ['rejected', 'rejeitado']];

export function checkArea(project, work, area) {
  const errors = [];
  const warnings = [];
  const [main] = work.files(area);
  if (!project.exists(main[1])) return { errors: [`falta ${main[1]}`], warnings, rules: 0, proven: 0, passages: 0 };
  const items = new Set();
  const rules = new Map();
  for (const [name, file] of work.files(area)) {
    const text = project.read(file);
    const parsed = parseArea(name, text);
    errors.push(...parsed.problems.map((problem) => `${name}: ${problem}`));
    if (!parsed.summary) errors.push(`${name}: falta o Resumo`);
    if (parsed.keywords.length < 3) errors.push(`${name}: Keywords precisa de 4 a 14 termos`);
    if (!parsed.files.length && area !== 'projeto') errors.push(`${name}: falta Arquivos principais`);
    if (parsed.files.length > 25) warnings.push(`${name}: ${parsed.files.length} arquivos principais; a leitura mostra 25. Prefira pastas com /**`);
    for (const item of parsed.files) {
      const base = item.replace(/\/?[*?{].*$/, '');
      if (!base || !project.exists(base)) errors.push(`${name}: Arquivos principais cita ${item}, que não existe`);
    }
    if (parsed.prose.length) errors.push(`${name}: sobrou texto corrido fora das quatro seções: ${unique(parsed.prose.map(({ section }) => section)).join(', ')}`);
    if (parsed.rules.size > MAX_RULES) errors.push(`${name}: ${parsed.rules.size} regras. Passou de ${MAX_RULES}: divida por assunto em areas/${area}/<parte>.md`);
    for (const [, link] of text.matchAll(LINK)) {
      const target = path.posix.join(path.posix.dirname(nativeFile(name)), link);
      // O material de referência pode estar só na reescrita guardada em outro commit; montar o traz.
      if (!project.exists(target) && !work.config.areas.includes(areaOf(target)) && !MATERIAL.test(target)) errors.push(`${name}: link para ${link} não abre a partir de ${nativeFile(name)}`);
    }
    const seen = new Set(parsed.rules.keys());
    for (const [slug, { text: rule, spec }] of parsed.rules) {
      rules.set(`${name}/${slug}`, rule);
      items.add(slug);
      if (slug.split('-').length > 6) warnings.push(`${name}/${slug}: chave comprida; até 5 palavras`);
      if (rule.length < 30) errors.push(`${name}/${slug}: curta demais para dizer algo`);
      if (rule.length > 650) warnings.push(`${name}/${slug}: ${rule.length} caracteres; é mais de uma regra?`);
      if (!spec) warnings.push(`${name}/${slug}: sem a SPEC de origem no fim`);
      else if (!project.specDir(spec)) errors.push(`${name}/${slug}: ${spec} ${LOST_SPEC}`);
    }
    for (const [kind, label] of NOTES) {
      for (const line of parsed[kind]) {
        const match = ITEM.exec(line);
        if (!match) errors.push(`${name}: ${label} fora do formato: ${line.slice(0, 90)}`);
        else if (seen.has(match[1])) errors.push(`${name}: chave repetida: ${match[1]}`);
        else if (match[3] && !project.specDir(match[3])) errors.push(`${name}/${match[1]}: ${match[3]} ${LOST_SPEC}`);
        if (match) items.add(match[1]) && seen.add(match[1]);
      }
    }
    const list = [...parsed.rules];
    for (const [index, [slug, { text: rule }]] of list.entries()) for (const [other, { text: later }] of list.slice(index + 1)) if (sameIdea(rule, later) >= 0.8) warnings.push(`${name}: ${slug} e ${other} dizem quase o mesmo`);
  }

  const proven = new Set();
  for (const [slug, target = ''] of work.proofs(area)) {
    const key = `${area}/${slug}`;
    const [file, test] = [target.slice(0, target.indexOf('::')), target.slice(target.indexOf('::') + 2)];
    if (!rules.has(key)) errors.push(`provas: ${key} não é regra`);
    else if (!target.includes('::') || !project.exists(file)) errors.push(`provas: ${slug}: arquivo não existe: ${target}`);
    else if (findTest(project.read(file).split('\n'), file, named(file) ? test.split('::').at(-1) : test) < 0) errors.push(`provas: ${slug}: não achei ${test} em ${file}`);
    else proven.add(key);
  }

  const passages = work.passages(area).map(({ id }) => id);
  const homes = new Map(work.homes(area).map(([id, keys = '-', home = '']) => [id, { keys, home }]));
  const missing = passages.filter((id) => !homes.has(id));
  if (missing.length) errors.push(`destinos: ${missing.length === 1 ? 'falta' : 'faltam'} ${plural(missing.length, 'trecho', 'trechos')}: ${missing.slice(0, 20).join(', ')}`);
  for (const [id, { keys, home }] of homes) {
    if (!passages.includes(id)) errors.push(`destinos: ${id} não está na lista de trechos`);
    const listed = keys === '-' || !keys ? [] : keys.split(',').map((key) => key.trim().split('/').at(-1));
    for (const key of listed) if (!items.has(key)) errors.push(`destinos: ${id} aponta ${key}, que não está na área`);
    if (!['guia', 'nada'].includes(home) && !project.homeOf(home)) errors.push(`destinos: ${id}: "${home}" ${SPEC.test(home) ? LOST_SPEC : 'não é SPEC arquivada, guia nem nada'}`);
    if (!listed.length && home === 'nada') warnings.push(`destinos: ${id} não vai a lugar nenhum; só vale para lista de links ou campo de controle`);
  }
  return { errors, warnings, rules: rules.size, proven: proven.size, passages: passages.length };
}

/** Todas as regras da reescrita, com o texto que tinham antes, quando é uma atualização. */
function allRules(project, work) {
  return work.config.areas.flatMap((area) => {
    const old = new Map(work.files(area).flatMap(([name]) => [...parseArea(name, project.read(work.dir('semente', `${name}.md`))).rules].map(([slug, { text }]) => [`${name}/${slug}`, text])));
    return work.parsed(area).flatMap(({ name, rules }) => [...rules].map(([slug, { text, spec }]) => ({ area, name, key: `${name}/${slug}`, text, spec, fresh: old.get(`${name}/${slug}`) !== text })));
  });
}

/** Pares de áreas diferentes que dizem a mesma coisa. Só compara quem divide alguma palavra rara. */
export function repeatedRules(rules, minimum = 0.65) {
  const long = rules.filter(({ text }) => text.length > 60).map((rule) => ({ ...rule, words: stems(rule.text) }));
  const byWord = new Map();
  for (const rule of long) for (const word of rule.words) byWord.set(word, [...(byWord.get(word) ?? []), rule]);
  const rare = Math.max(8, long.length / 25);
  const pairs = [];
  for (const rule of long) {
    const near = new Set([...rule.words].filter((word) => byWord.get(word).length <= rare).flatMap((word) => byWord.get(word)));
    for (const other of near) {
      if (other.area === rule.area || other.key <= rule.key) continue;
      const [short, wide] = rule.words.size <= other.words.size ? [rule.words, other.words] : [other.words, rule.words];
      const score = [...short].filter((word) => wide.has(word)).length / short.size;
      if (score >= minimum) pairs.push({ score, rule, other });
    }
  }
  return pairs.sort((a, b) => b.score - a.score);
}

const ABSOLUTE = /(?:^|[^\p{L}])(?:só|somente|apenas|nunca|jamais|sempre|tod[oa]s?|nenhuma?|qualquer|únic[oa]s?)(?![\p{L}])/iu;
const LIMIT = /limite|teto|máximo|mínimo|até|acima|abaixo|passar|segundos|minutos|dias|bytes|KiB|MiB|caracteres/i;
/** Regra absoluta ou com número: é onde a exceção costuma ficar calada. */
export const isRisky = (text) => ABSOLUTE.test(text) || (/\d/.test(text) && LIMIT.test(text));

/** Reparte por área, sem separar as partes de uma mesma área. */
function share(groups, count) {
  const parts = Array.from({ length: count }, () => ({ size: 0, groups: [] }));
  for (const group of [...groups].sort((a, b) => b.size - a.size)) {
    const part = parts.reduce((least, item) => (item.size < least.size ? item : least));
    part.groups.push(group);
    part.size += group.size;
  }
  return parts.filter(({ groups: own }) => own.length);
}
const byArea = (rules) => work => work.config.areas.map((area) => ({ area, rules: rules.filter((rule) => rule.area === area) })).filter(({ rules: own }) => own.length);
const seenKeys = (project, work) => new Set(rows(project.read(work.dir('vistas.txt'))).map(([key]) => key));

export function suspects(project, work, reviewers) {
  const seen = seenKeys(project, work);
  const changed = new Set(work.config.desde ? work.config.areas.flatMap((area) => [...project.read(work.dir('codigo', `${flat(area)}.txt`)).matchAll(/^(?:sumiu|mudou)\t(\S+)\t/gm)].map(([, slug]) => `${area}/${slug}`)) : []);
  // Numa atualização, só o que foi escrito agora ou cuja prova mudou; o resto já passou por revisão.
  const rules = allRules(project, work).filter(({ key, text, fresh }) => !seen.has(key) && (work.config.desde ? changed.has(key) || (fresh && isRisky(text)) : isRisky(text)));
  const parts = share(byArea(rules)(work).map(({ area, rules: own }) => ({ area, rules: own, size: own.length })), reviewers);
  for (const [index, { size, groups }] of parts.entries()) {
    project.write(work.dir(`revisao-${index + 1}.md`), `# Revisão ${index + 1}: ${plural(size, 'regra', 'regras')}\n\nSiga \`${WORK}/REVISAR.md\`.\n\n${groups.map(({ area, rules: own }) => `## ${area}\n\n${own.map(({ key }) => `- ${key}`).join('\n')}\n`).join('\n')}`);
  }
  return { total: rules.length, parts: parts.map(({ size }) => size) };
}

export function sample(project, work, { reviewers, perArea = 2, seed = 1 }) {
  let state = seed;
  const random = () => (state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const seen = seenKeys(project, work);
  const all = allRules(project, work).filter(({ key }) => !seen.has(key));
  const picked = byArea(all)(work).map(({ area, rules }) => {
    const pool = [...rules];
    const chosen = [];
    while (pool.length && chosen.length < perArea + (rules.length > 100 ? 2 : rules.length > 50 ? 1 : 0)) chosen.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    const proofs = work.proofs(area);
    return { area, size: chosen.length, lines: chosen.map(({ key, text, spec }) => `- \`${key}\`: ${text}${spec ? ` (${spec})` : ''}\n  provas: ${proofs.filter(([slug]) => `${area}/${slug}` === key).map(([, target]) => target).join(' ; ') || 'nenhuma'}`), keys: chosen.map(({ key }) => key) };
  });
  const parts = share(picked, reviewers);
  for (const [index, { groups }] of parts.entries()) project.write(work.dir(`amostra-${index + 1}.md`), `# Amostra ${index + 1}\n\nSiga \`${WORK}/CONFERIR.md\`.\n\n${groups.map(({ area, lines }) => `## ${area}\n\n${lines.join('\n')}\n`).join('\n')}`);
  project.write(work.dir('vistas.txt'), `${[...seen, ...picked.flatMap(({ keys }) => keys)].join('\n')}\n`);
  return { total: picked.reduce((sum, { size }) => sum + size, 0), parts: parts.map(({ size }) => size) };
}

// ───────────────────────────────────────────── montagem

/** Leva um texto de um arquivo para outro sem quebrar os links relativos dele. */
export function rebase(text, from, to, moved = new Map(), exists = () => true) {
  return text.replace(LINK, (whole, link, anchor = '') => {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), link)).replace(/\/$/, '');
    if (from === to && !moved.has(target)) return whole;
    const place = moved.get(target) ?? target;
    return exists(place) || moved.has(target) ? `](${path.posix.relative(path.posix.dirname(to), place)}${anchor})` : whole;
  });
}

/** Um link relativo, com o texto dele. Bloco e trecho de código casam antes, para ninguém tomar `acoes[nome](evento)` por link. */
const LINKED = /^ *(```|~~~)[\s\S]*?^ *\1|`[^`\n]+`|(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\((?![a-z][\w+.-]*:|[#/<])((?:[^()\s#]|\([^()\s]*\))+)((?:#[^)\s]*)?(?:\s+"[^"]*")?)\)/gim;

/** Leva um texto que saiu da área para o lugar novo. `find` diz onde está hoje o que o link procura; sem destino, fica só o texto dele. */
export function settleLinks(text, from, to, find) {
  return text.replace(LINKED, (whole, fence, image, label, link, rest) => {
    if (link === undefined) return whole;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), link)).replace(/\/$/, '');
    const place = find(target);
    if (!place) return label;
    return from === to && place === target ? whole : `${image}[${label}](${path.posix.relative(path.posix.dirname(to), place) || '.'}${rest})`;
  });
}
const withoutLinks = (text) => settleLinks(text, '', '', () => null);

/** Onde está hoje o que um link antigo procurava: área pelo nome, ou a que a contém; SPEC e demanda pelo id, inclusive o de antes da v5. */
function finder(project, exists, moved) {
  const specs = [];
  for (const { name } of project.list('docs/future').filter((item) => item.name.endsWith('.md'))) specs.push([formerId(project.read(`docs/future/${name}`)), `docs/future/${name}`]);
  for (const phase of ['active', 'archive', 'discard']) {
    for (const { name } of project.list(`docs/${phase}`).filter((item) => SPEC.test(item.name))) {
      const file = `docs/${phase}/${name}/main.md`;
      if (project.exists(file)) specs.push([name, file], [formerId(project.read(file)), file]);
    }
  }
  const known = specs.filter(([id]) => id);
  const decoded = (target) => {
    try {
      return decodeURI(target);
    } catch {
      return target;
    }
  };
  return (target) => {
    if (moved.has(target)) return moved.get(target);
    const there = exists(target) || exists(decoded(target));
    // Pasta de área pode sumir nesta montagem: quem responde por ela é o arquivo da área.
    let area = there && !/^docs\/features\/[^.]+$/.test(target) ? '' : /^docs\/features\/([^.]+?)(?:\/main)?(?:\.md)?$/.exec(target)?.[1];
    while (area && !exists(nativeFile(area))) area = area.slice(0, Math.max(area.lastIndexOf('/'), 0));
    if (area) return nativeFile(area);
    if (there) return target;

    const slug = /^docs\/future\/([\w-]+)\.md$/.exec(target)?.[1];
    if (slug) return known.find(([id, file]) => !file.startsWith('docs/future/') && bornFrom(id, slug))?.[1] ?? null;
    const [, id, inside = ''] = /(SPEC-\d{8}-\d{4}[\w-]*)(?:\/(.+))?/.exec(target) ?? [];
    if (!id) return null;
    // Pelo id inteiro ou, se só uma SPEC tem aquela data e hora, por elas.
    const near = unique(known.filter(([other]) => SPEC.exec(other)[0] === SPEC.exec(id)[0]).map(([, file]) => file));
    const file = known.find(([other]) => other === id)?.[1] ?? (near.length === 1 ? near[0] : null);
    const same = file?.endsWith('/main.md') && inside && `${path.posix.dirname(file)}/${inside}`;
    return same && exists(same) ? same : /^$|\.md$/.test(inside) ? file : null;
  };
}

/** Põe e tira as citações em linha própria, só das áreas da reescrita. Devolve os arquivos que mudam. */
export function citeRules(files, wanted, owns) {
  const changed = new Map();
  let added = 0;
  let dropped = 0;
  for (const [file, text] of files) {
    const lines = text.split('\n');
    const tests = wanted.get(file) ?? new Map();
    for (let index = lines.length - 1; index >= 0; index--) {
      const key = CITATION.exec(lines[index])?.[1];
      if (!key || !owns(key)) continue;
      const test = testBelow(lines, index, file);
      if (!test || tests.get(test)?.has(key)) continue;
      lines.splice(index, 1);
      dropped++;
    }
    const places = [];
    for (const [test, keys] of tests) {
      const at = findTest(lines, file, test);
      if (at < 0) continue;
      const top = aboveTest(lines, at, file);
      const present = new Set(lines.slice(top, at).map((line) => CITATION.exec(line)?.[1]).filter(Boolean));
      const missing = [...keys].filter((key) => !present.has(key));
      if (missing.length) places.push({ top, missing });
    }
    for (const { top, missing } of places.sort((a, b) => b.top - a.top)) {
      const indent = /^\s*/.exec(lines[top])[0];
      // Colado no fim do teste de cima, o comentário pareceria dele, e o formatador de algumas linguagens (gofmt) recusa.
      const glued = top > 0 && /[)\]}][;,]?\s*$/.test(lines[top - 1]);
      lines.splice(top, 0, ...(glued ? [''] : []), ...missing.map((key) => `${indent}${commentOf(file)} ${key}`));
      added += missing.length;
    }
    const result = lines.join('\n');
    if (result !== text) changed.set(file, result);
  }
  return { changed, added, dropped };
}

/** O contrato que a SPEC arquivada teria, se tivesse nascido na v5. O de uma SPEC da própria v5 não é tocado. */
export function withContract(text, lines) {
  const block = `## Contrato\n\n${CONTRACT_NOTE}\n\n${lines.join('\n')}`;
  const at = text.search(/^## Contrato\s*$/m);
  if (at < 0) return lines.length ? `${text.trimEnd()}\n\n${block}\n` : text;
  if (!text.slice(at).includes(CONTRACT_NOTE)) return text;
  const rest = text.slice(at + 3).search(/^## /m);
  const after = rest < 0 ? '' : text.slice(at + 3 + rest);
  return `${text.slice(0, at)}${lines.length ? `${block}\n` : ''}${after ? `${lines.length ? '\n' : ''}${after}` : ''}`.trimEnd().concat('\n');
}

export function assemble(root, { dry = false } = {}) {
  const project = openProject(root);
  const work = openWork(project);
  const { areas, arquivos } = work.config;
  const broken = areas.filter((area) => checkArea(project, work, area).errors.length);
  if (broken.length) throw new Error(`ainda há erro em ${plural(broken.length, 'área', 'áreas')}: ${broken.join(', ')}. Rode "conferir" antes de montar`);
  const writes = new Map();
  const removals = new Set();
  const text = (file) => writes.get(file) ?? project.read(file);
  const moved = new Map();
  for (const area of areas) for (const file of [arquivos[area], `docs/features/${area}/main.md`]) if (file !== nativeFile(area)) moved.set(file, nativeFile(area));
  for (const file of project.walk('docs/features').filter((item) => item.endsWith('/main.md') && project.exists(nativeFile(areaOf(item))))) moved.set(file, nativeFile(areaOf(file)));

  // O que a reescrita anterior já tinha levado para o arquivo.
  if (work.config.nativa) {
    const kept = project.filesAt(work.config.nativa, 'docs/archive', 'docs/guides/areas').filter((file) => MATERIAL.test(file) && !project.exists(file));
    for (const [file, body] of project.readAt(work.config.nativa, kept)) writes.set(file, body);
  }

  const parsed = new Map();
  const housed = { spec: 0, guia: 0, nada: 0 };
  for (const area of areas) {
    const files = work.files(area);
    for (const [name, file] of files) {
      writes.set(nativeFile(name), `${project.read(file).trimEnd()}\n`);
      parsed.set(name, parseArea(name, project.read(file)));
    }
    const names = new Set(files.map(([name]) => name));
    for (const { name } of project.list(`docs/features/${area}`)) {
      const file = `docs/features/${area}/${name}`;
      if (file.endsWith('.md') && !names.has(areaOf(file)) && !areas.includes(areaOf(file))) removals.add(file);
    }
    if (project.exists(`docs/features/${area}/main.md`)) removals.add(`docs/features/${area}/main.md`);
  }

  // Só agora, sabendo que arquivo fica e qual sai, dá para dizer se um link abre. O material de uma montagem anterior também passa por aqui.
  let links = 0;
  const find = finder(project, (file) => writes.has(file) || (project.exists(file) && !removals.has(file)), moved);
  for (const file of unique([...writes.keys(), ...project.walk('docs/guides/areas'), ...project.walk('docs/archive')]).filter((item) => MATERIAL.test(item))) {
    const next = settleLinks(text(file), file, file, find);
    if (next === text(file)) continue;
    writes.set(file, next);
    links++;
  }
  for (const area of areas) {
    const passages = new Map(work.passages(area).map((item) => [item.id, item]));
    const homes = new Map();
    for (const [id, , home] of work.homes(area)) {
      const spec = project.homeOf(home);
      const file = spec ? `${spec}/fechamento-${flat(area)}.md` : home === 'guia' ? `docs/guides/areas/${flat(area)}.md` : null;
      housed[spec ? 'spec' : home]++;
      if (file) homes.set(file, [...(homes.get(file) ?? []), passages.get(id)]);
    }
    for (const [file, items] of homes) {
      const here = path.posix.relative(path.posix.dirname(file), nativeFile(area));
      const intro = file.startsWith('docs/guides/')
        ? `# ${area}: material de referência\n\n> Análises e tabelas da área que não são regra. O que vale hoje está em [${area}](${here}).`
        : `# O que esta SPEC mudou em ${area}\n\n> Escrito no fechamento da SPEC. O que vale hoje está em [${area}](${here}).`;
      const body = items.map((item) => (item.text.startsWith('#') ? item.text : `## ${item.title} (continuação)\n\n${item.text}`)).map((item) => settleLinks(item, arquivos[area], file, find));
      const base = text(file).trimEnd() || intro;
      const present = withoutLinks(base);
      writes.set(file, `${[base, ...body.filter((item) => !present.includes(withoutLinks(item).trim()))].join('\n\n')}\n`);
    }
  }
  for (const file of unique([...writes.keys(), ...project.walk('docs/guides/areas')]).filter((item) => MATERIAL.test(item) && item.startsWith('docs/guides/'))) {
    const name = path.posix.basename(file, '.md').replaceAll('--', '/');
    const place = nativeFile(name);
    const link = path.posix.relative(path.posix.dirname(place), file);
    const { guides } = parseArea(name, text(place));
    if (!text(place) || guides.some((item) => item.includes(`(${link})`))) continue;
    const area = editArea(text(place));
    area.header([GUIDES], GUIDES, [...guides, `[${file}](${link})`].join(', '));
    writes.set(place, area.text());
  }

  const contracts = new Map();
  const everything = new Map([...project.walk('docs/features').filter((file) => isArea(file) && !removals.has(file)).map((file) => [areaOf(file), parseArea(areaOf(file), text(file))]), ...parsed]);
  for (const [name, { rules }] of everything) {
    for (const [slug, { text: rule, spec }] of rules) {
      const dir = project.specDir(spec);
      if (dir?.startsWith('docs/archive/')) contracts.set(dir, [...(contracts.get(dir) ?? []), `- [x] nova ${name}/${slug}: ${rule}`]);
    }
  }
  let contracted = 0;
  for (const dir of project.specs) {
    const file = `${dir}/main.md`;
    if (!project.exists(file)) continue;
    const next = withContract(text(file), contracts.get(dir) ?? []);
    if (contracts.has(dir)) contracted++;
    if (next !== text(file)) writes.set(file, next);
  }

  const wanted = new Map();
  for (const area of areas) {
    for (const [slug, target] of work.proofs(area)) {
      const file = target.slice(0, target.indexOf('::'));
      const test = named(file) ? target.split('::').at(-1) : target.slice(target.indexOf('::') + 2);
      if (!wanted.has(file)) wanted.set(file, new Map());
      wanted.get(file).set(test, (wanted.get(file).get(test) ?? new Set()).add(`${area}/${slug}`));
    }
  }
  const cited = project.git(['grep', '-lE', '^\\s*(//|#|--) [a-z0-9-]+(/[a-z0-9-]+)+\\s*$', '--', ':!docs']).stdout.split('\n').filter(Boolean);
  const citations = citeRules(new Map(unique([...wanted.keys(), ...cited]).map((file) => [file, project.read(file)])), wanted, (key) => areas.some((area) => key.startsWith(`${area}/`)));
  for (const [file, body] of citations.changed) writes.set(file, body);

  const names = unique([...moved.keys()].filter((file) => file.endsWith('/main.md')).map(areaOf));
  if (names.length) {
    const old = new RegExp(`features/(${names.map(escape).join('|')})/main\\.md`, 'g');
    for (const file of unique([...project.git(['grep', '-lE', `features/(${names.map(escape).join('|')})/main\\.md`]).stdout.split('\n').filter(Boolean), ...writes.keys()])) {
      if (removals.has(file)) continue;
      const next = text(file).replace(old, 'features/$1.md');
      if (next !== text(file)) {
        writes.set(file, next);
        links++;
      }
    }
  }

  if (!dry) {
    for (const file of removals) if (!writes.has(file)) fs.rmSync(project.at(file), { force: true });
    for (const [file, body] of writes) project.write(file, body);
    for (const area of areas) if (project.exists(`docs/features/${area}`) && !project.list(`docs/features/${area}`).length) fs.rmdirSync(project.at(`docs/features/${area}`));
  }
  const rules = [...parsed.values()].reduce((sum, item) => sum + item.rules.size, 0);
  return { areas: areas.length, files: parsed.size, rules, proven: new Set([...wanted.values()].flatMap((tests) => [...tests.values()].flatMap((keys) => [...keys]))).size, housed, contracted, added: citations.added, dropped: citations.dropped, tests: citations.changed.size, links, outside: [...writes.keys()].filter((file) => !file.startsWith('docs/')).length };
}

// ───────────────────────────────────────────── linha de comando

const NUMBERS = ['lotes', 'revisores', 'por-area', 'semente', 'minimo'];
function parseOptions(args) {
  const options = {};
  const words = [];
  for (let index = 0; index < args.length; index++) {
    if (!args[index].startsWith('--')) words.push(args[index]);
    else {
      const name = args[index].slice(2);
      if (['ver', 'todas'].includes(name)) options[name] = true;
      else if (NUMBERS.includes(name)) {
        options[name] = Number(args[++index]);
        if (!(options[name] > 0)) throw new Error(`--${name} pede um número maior que zero`);
      } else if (['de', 'desde', 'nativa', 'ramo'].includes(name)) options[name] = args[++index];
      else if (name === 'areas') options.areas = (args[++index] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
      else throw new Error(`opção desconhecida: --${name}`);
    }
  }
  return { options, words };
}

const COMMANDS = ['preparar', 'situacao', 'conferir', 'repetidas', 'suspeitas', 'amostra', 'montar'];
function main([command, ...rest]) {
  if (!COMMANDS.includes(command)) throw new Error(`comandos: ${COMMANDS.join(', ')}. As opções estão no começo de ${fileURLToPath(import.meta.url)}`);
  const { options, words } = parseOptions(rest);
  const isRoot = (word) => word === '.' || fs.existsSync(path.join(word, 'docs/.spec-system.json')) || fs.existsSync(path.join(word, '.git'));
  const root = path.resolve(words.length && isRoot(words[0]) ? words.shift() : '.');
  if (command === 'preparar') {
    const result = prepare(root, options);
    if (!result.areas.length) return ['nada a reescrever: toda área já está na forma da v5'];
    return [
      `${plural(result.areas.length, 'área', 'áreas')} em ${plural(result.lots, 'lote', 'lotes')}, em ${WORK}/ (fora do git)`,
      ...(result.ready.length ? [`já na forma da v5, ficam de fora: ${result.ready.join(', ')}`] : []),
      ...(result.gone ? [`${plural(result.gone, 'prova sumiu', 'provas sumiram')} do código: a lista de cada área está em ${WORK}/codigo/`] : []),
      '',
      `Agora: um subagente por lote, todos na mesma mensagem, com o pedido "Leia ${WORK}/lote-N.md e faça o que ele pede".`,
      'Depois: conferir, repetidas, suspeitas, amostra e montar, nesta ordem.',
    ];
  }
  const project = openProject(root);
  if (command === 'montar') {
    const result = assemble(root, { dry: options.ver });
    const lint = options.ver ? null : spawnSync(process.execPath, [project.at('scripts/specctl.mjs'), 'lint', '--fix'], { cwd: root, encoding: 'utf8' });
    if (lint?.status) process.exitCode = 1;
    return [
      `${options.ver ? 'montaria' : 'montado'}: ${plural(result.areas, 'área', 'áreas')} em ${plural(result.files, 'arquivo', 'arquivos')}, ${plural(result.rules, 'regra', 'regras')}, ${result.proven} com prova`,
      `  texto antigo: ${plural(result.housed.spec, 'trecho', 'trechos')} para a SPEC de origem, ${result.housed.guia} para docs/guides/areas, ${result.housed.nada} já ditos pelas regras`,
      `  ${plural(result.contracted, 'SPEC arquivada', 'SPECs arquivadas')} com o contrato que teriam na v5`,
      `  testes: ${plural(result.added, 'citação entrou', 'citações entraram')} e ${plural(result.dropped, 'saiu', 'saíram')}, em ${plural(result.tests, 'arquivo', 'arquivos')}`,
      `  links acertados em ${plural(result.links, 'arquivo', 'arquivos')}`,
      ...(lint ? ['', `${lint.stdout}${lint.stderr}`.trim(), '', `Fora de docs/ mudaram ${plural(result.outside, 'arquivo', 'arquivos')}, só em comentário e link: confira com git diff, rode a suíte e apague ${WORK}/`] : []),
    ];
  }
  const work = openWork(project);
  if (command === 'situacao' || (command === 'conferir' && !words.length)) {
    const checks = work.config.areas.map((area) => [area, checkArea(project, work, area)]);
    const bad = checks.filter(([, { errors }]) => errors.length);
    if (command === 'conferir' && bad.length) process.exitCode = 1;
    const sum = (field) => checks.reduce((total, [, check]) => total + check[field], 0);
    return [...bad.map(([area, { errors }]) => `${area}: ${/^falta /.test(errors[0]) ? 'ainda não escrita' : `${plural(errors.length, 'erro', 'erros')}, o primeiro: ${errors[0]}`}`), `${checks.length - bad.length} de ${plural(checks.length, 'área pronta', 'áreas prontas')} · ${sum('rules')} regras, ${sum('proven')} com prova`];
  }
  if (command === 'conferir') {
    return words.flatMap((area) => {
      if (!work.config.areas.includes(area)) throw new Error(`${area} não faz parte desta reescrita`);
      const { errors, warnings, rules, proven, passages } = checkArea(project, work, area);
      if (errors.length) process.exitCode = 1;
      return [...errors.map((item) => `erro: ${item}`), ...warnings.slice(0, 40).map((item) => `aviso: ${item}`), `${area}: ${plural(rules, 'regra', 'regras')}, ${proven} com prova, ${plural(passages, 'trecho', 'trechos')}${errors.length ? '' : ' · sem erros'}`];
    });
  }
  if (command === 'repetidas') {
    const pairs = repeatedRules(allRules(project, work), options.minimo);
    project.write(work.dir('pares.txt'), `${pairs.map(({ score, rule, other }) => `${score.toFixed(2)}\n  ${rule.key}: ${rule.text}\n  ${other.key}: ${other.text}`).join('\n')}\n`);
    return [`${plural(pairs.length, 'par parecido', 'pares parecidos')} entre áreas, em ${WORK}/pares.txt`, ...(pairs.length ? [`Um subagente resolve, com o pedido "Leia ${WORK}/REPETIDAS.md e faça o que ele pede".`] : [])];
  }
  if (command === 'suspeitas') {
    const { total, parts } = suspects(project, work, options.revisores ?? 4);
    return [`${plural(total, 'regra', 'regras')} para reler, em ${parts.map((size, index) => `revisao-${index + 1}.md (${size})`).join(', ') || 'nenhum arquivo'}`, 'Um subagente por arquivo, que não tenha escrito aquelas áreas.'];
  }
  {
    const { total, parts } = sample(project, work, { reviewers: options.revisores ?? 2, perArea: options['por-area'], seed: options.semente });
    return [`${plural(total, 'regra sorteada', 'regras sorteadas')}, em ${parts.map((size, index) => `amostra-${index + 1}.md (${size})`).join(', ')}`, 'Um subagente por arquivo, que não tenha participado da escrita nem da revisão.'];
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2)).join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
