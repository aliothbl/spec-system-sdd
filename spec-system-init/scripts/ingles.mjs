/**
 * Lê a v4.2 em inglês: projeto com "lang": "en", que escrevia títulos, campos e marcadores em inglês.
 * O migrar.mjs só conhece os marcadores em português; aqui eles são trocados antes da leitura, e o texto do projeto fica como está.
 */

/** Títulos de seção que a v4.2 escrevia. Depois dele pode vir um complemento, como em "Scope (IN/OUT)". */
const TITLES = {
  Goal: 'Objetivo',
  Scope: 'Escopo',
  Invariants: 'Invariantes',
  Implementation: 'Implementação',
  'Data model': 'Modelo de dados',
  Risks: 'Riscos',
  'Success signals': 'Sinais de sucesso',
  'Acceptance criteria': 'Critério de aceite',
  'Discard rationale': 'Justificativa de descarte',
  'Specs for this feature': 'Specs desta feature',
  'Current state': 'Estado atual',
  'State delta': 'Delta de estado',
  'Active architectural decisions': 'Decisões arquiteturais ativas',
  'Alternatives considered and rejected': 'Alternativas consideradas e rejeitadas',
  'Cross-cutting flows': 'Fluxos transversais',
  'Key user answers': 'Respostas-chave',
  'Failed attempts': 'Tentativas que falharam',
  'Where I stopped': 'Onde parei',
  // CLAUDE.md e AGENTS.md
  'docs/ structure': 'Estrutura docs/',
  'Skills and when to trigger them': 'Skills e quando disparar',
  'Reference map': 'Mapa de referências',
  'No hooks?': 'Sem hooks?',
};

/** Campos do cabeçalho de SPEC e de área, antes da primeira seção. */
const HEADER = {
  Size: 'Porte',
  Created: 'Criada',
  Activated: 'Ativada',
  Completed: 'Concluída',
  'Paused at': 'Pausada em',
  'Resumed at': 'Reativada em',
  'Reopened at': 'Reaberta em',
  'Final commit': 'Commit final',
  Program: 'Programa',
  Origin: 'Origem',
  Summary: 'Resumo',
  'Main files': 'Arquivos principais',
};
const SNAPSHOT = {
  'Last updated': 'Última atualização',
  'Where I am': 'Onde tô',
  'Next step': 'Próximo passo',
  'Last decision': 'Última decisão',
  'Current blocker': 'Bloqueio atual',
  'On resume, read': 'Se retomar, ler',
};
const SCOPE = { IN: 'DENTRO', OUT: 'FORA' };

/** O que só um documento em inglês do kit tem. Sem nada disto, o texto volta igual: palavra em inglês num projeto em português não é marcador. */
const ENGLISH = [
  /^\*\*(?:Size|Final commit|Main files|Where I am|Last updated):\*\*/m,
  /^## (?:Acceptance criteria|Specs for this feature|Active architectural decisions|Cross-cutting flows|Skills and when to trigger them)\b/m,
  /^- (?:[\w.-]+:)?SPEC-\d{8}-\d{4}[\w-]*\s*\|\s*depends on:/m,
  /^- [a-z0-9/-]+ .*\(forbidden aliases:/m,
  /^# Program: /m,
  /\[accepted-incomplete\b/,
  /^<!-- project:start -->$/m,
];

const TITLE = new RegExp(`^(#{2,3}) (${Object.keys(TITLES).sort((a, b) => b.length - a.length).map((title) => title.replace(/[?/]/g, '\\$&')).join('|')})(?=$|:| \\(| —)`);

function translateField(line, labels) {
  const [, label] = /^\*\*([A-Za-z, ]+):\*\*/.exec(line) ?? [];
  return label && Object.hasOwn(labels, label) ? `**${labels[label]}:**${line.slice(label.length + 5)}` : line;
}

/** Decisão, armadilha ou alternativa: a situação, quem citou e quando foi rejeitada. */
const translateNote = (line) => line
  .replace(/^(- DEC-\S+ )\[active\]/, '$1[ativa]')
  // "[active, narrowed]": a ressalva vai para o texto, senão viraria parte do nome.
  .replace(/^(- DEC-\S+ )\[active, ([^\]]+)\](.*?) (—|–) /, '$1[ativa]$3 $4 ($2) ')
  .replace(/^(- DEC-\S+ )\[obsolete\b/, '$1[obsoleta')
  .replace(/^(- DEC-\S+ )\[superseded by\b/, '$1[substituída por')
  .replace(/^(- DEC-\S+ )\[superseded\b/, '$1[substituída')
  .replace(/( (?:—|–) )rejected(?: (?:at|on|in)(?= \d{4}-\d{2}-\d{2}))/, '$1rejeitada em')
  .replace(/( (?:—|–) )rejected before bootstrap\b/, '$1rejeitada antes do bootstrap')
  .replace(/\(cited by:([^()]*)\)/g, '(citado por:$1)');

/** O documento com os marcadores do kit em português. O que não é marcador, e o que está em bloco de código, não muda. */
export function toPortuguese(text) {
  if (!ENGLISH.some((sign) => sign.test(text))) return text;
  let section = null;
  let fenced = false;
  return text.split('\n').map((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) return line;
    if (/^#{2,3} /.test(line)) {
      if (line.startsWith('## ')) section = line.slice(3);
      return line.replace(TITLE, (_, marks, title) => `${marks} ${TITLES[title]}`);
    }
    if (/^# Program: /.test(line)) return line.replace('Program', 'Programa');
    if (line.startsWith('**')) return translateField(line, section === null ? HEADER : /^SNAPSHOT\b/.test(section) ? SNAPSHOT : /^Scope\b/.test(section) ? SCOPE : {});
    if (/^(?:[-*] )?[_(]*(?:none|nothing)(?: yet| so far| recorded)?[.)_]*$/i.test(line)) return `${/^[-*] /.exec(line)?.[0] ?? ''}nenhum`;
    if (/^- (?:[\w.-]+:)?SPEC-\d{8}-\d{4}[\w-]*\s*\|\s*depends on:/.test(line)) return line.replace('depends on:', 'depende de:');
    if (line.startsWith('|')) return line.replace(/\|\s*\(no feature\)\s*\|/, '| (sem feature) |');
    // O que o "specctl entrypoints" escrevia em volta do texto do projeto.
    if (/^<!-- project:(?:start|end) -->$/.test(line)) return line.replace('project:start', 'projeto:início').replace('project:end', 'projeto:fim');
    if (/^> Hard placement rule: this imperative block\b/.test(line)) return '> Regra dura de posicionamento';
    if (/^GENERATED by `specctl entrypoints`/.test(line)) return 'GERADO por `specctl entrypoints`';
    if (!/^\s*[-*] /.test(line)) return line;
    return translateNote(line)
      .replace(/^(- [a-z0-9/-]+ .*)\(forbidden aliases:/, '$1(aliases proibidos:')
      .replace(/\[accepted-incomplete\b/, '[aceito-incompleto');
  }).join('\n');
}

/** Skills e agente que a v4.2 instalava, com a impressão digital de cada arquivo: só sai o que o projeto não alterou. */
export const PIPELINE_EN = {
  'skills/sdd-create-prd/SKILL.md': 'c06be4243170',
  'skills/sdd-create-prd/assets/prd-template.md': '28e8afae6d32',
  'skills/sdd-create-tasks/SKILL.md': '572a9754ea5b',
  'skills/sdd-create-tasks/assets/task-template.md': '69a51bd118df',
  'skills/sdd-create-tasks/assets/tasks-template.md': 'd75672ba741b',
  'skills/sdd-create-techspec/SKILL.md': '7c307db6048e',
  'skills/sdd-create-techspec/assets/techspec-template.md': '5d1265a87b51',
  'skills/sdd-fix-bugs/SKILL.md': 'cd506648fcf0',
  'skills/sdd-fix-bugs/assets/bugfix-report-template.md': '146eed13bbb9',
  'skills/sdd-review-feature/SKILL.md': '37d3e4d49e46',
  'skills/sdd-review-feature/assets/review-report-template.md': '7dbe9a7a9bb1',
  'skills/sdd-review-feature/references/code-quality-checklist.md': '8e69ac3f14f0',
  'skills/sdd-review-task/SKILL.md': '54c637e864f6',
  'skills/sdd-review-task/assets/review-artifact-template.md': '4790592250c9',
  'skills/sdd-review-task/references/code-standards.md': 'd7e953957ba6',
  'skills/sdd-run-qa/SKILL.md': '388c6d43edcf',
  'skills/sdd-run-qa/assets/bugs-template.md': 'de2d5464a1d2',
  'skills/sdd-run-qa/assets/qa-report-template.md': 'ca0dc02b5132',
  'skills/sdd-run-qa/references/playwright-tools.md': '6e3275b5e6d3',
  'skills/sdd-run-task/SKILL.md': 'a52a436a361f',
  'agents/sdd-task-reviewer.md': '4222ed4632bd',
};

/** O workflow que a v4.2 instalava. */
export const GATE_EN = 'c39fb04b8da5';
