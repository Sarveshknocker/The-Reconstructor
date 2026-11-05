#!/usr/bin/env node
// The Reconstructor — blueprint renderer (zero dependencies, Node >= 18).
// Turns .recon/structure.json (+ environment.json, LLM module/system analyses) into a deterministic documentation skeleton:
//   blueprint/ARCHITECTURE_BLUEPRINT.md  (arc42 structure + C4 diagrams)      blueprint/COMPONENT_CATALOG.md
//   blueprint/SPEC_API.md + openapi.yaml                                      blueprint/SPEC_DATA.md (ER diagram)
//   blueprint/SPEC_CONFIG.md                                                  blueprint/REBUILD_GUIDE.md
// Facts come from the analysis; narrative sections carry <!-- AI: … --> markers the AI must replace after reading the code.
//   node render.mjs [root]            render (never overwrites a section the AI already filled — existing files are kept
//                                     unless --force; new facts go to *.generated.md for merging)
//   node render.mjs check [root]      exit 1 while any <!-- AI: --> marker or empty required section remains
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const AI = (what) => `<!-- AI: ${what} -->`;
const esc = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
const ident = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'X';
const txt = (v, d = '') => (v === undefined || v === null || v === '' ? d : Array.isArray(v) ? v.map((x) => txt(x)).filter(Boolean).join('; ') : typeof v === 'object' ? Object.values(v).map((x) => txt(x)).filter(Boolean).join('; ') : String(v));

export function loadInputs(root) {
  const r = path.join(root, '.recon');
  const structure = readJson(path.join(r, 'structure.json'));
  if (!structure) throw new Error(`Missing ${path.join(r, 'structure.json')} — run map.mjs first`);
  const modDir = path.join(r, 'llm', 'modules');
  const modules = fs.existsSync(modDir) ? Object.fromEntries(fs.readdirSync(modDir).map((f) => readJson(path.join(modDir, f))).filter(Boolean).map((m) => [m.module, m.analysis ?? {}])) : {};
  return { structure, env: readJson(path.join(r, 'environment.json')), modules, system: readJson(path.join(r, 'llm', 'system.json'))?.analysis ?? null };
}

// ---------------------------------------------------------------- diagrams
export function c4Context(s, system) {
  const ext = (s.importedExternals ?? []).slice(0, 8).map((e) => e.name);
  const hasApi = s.endpoints.length > 0;
  return ['flowchart LR',
    '  user(["Users / client systems"])',
    `  sys["${esc(s.name)}<br/>${esc(txt(system?.systemPurpose, 'system under reconstruction')).slice(0, 80)}"]`,
    ...(s.models.length ? ['  db[("Data store(s)")]'] : []),
    ...ext.map((e) => `  ext_${ident(e)}["${esc(e)}"]`),
    `  user -->|"${hasApi ? `${s.endpoints.length} API endpoints` : 'uses'}"| sys`,
    ...(s.models.length ? ['  sys -->|"reads/writes"| db'] : []),
    ...ext.map((e) => `  sys -.->|"library / service"| ext_${ident(e)}`)].join('\n');
}

export function c4Components(s, maxEdges = 50) {
  const mods = s.modules.slice(0, 30);
  const keep = new Set(mods.map((m) => m.module));
  const cyc = new Set((s.cycles?.modules ?? []).flat());
  return ['flowchart TB',
    ...mods.map((m) => `  ${ident('m_' + m.module)}["${esc(m.module)}<br/>${m.files} files · ${m.loc} LOC"]`),
    ...s.moduleEdges.filter((e) => keep.has(e.from) && keep.has(e.to)).slice(0, maxEdges).map((e) => `  ${ident('m_' + e.from)} -->|${e.weight}| ${ident('m_' + e.to)}`),
    ...[...cyc].filter((m) => keep.has(m)).map((m) => `  style ${ident('m_' + m)} stroke:#d33,stroke-width:3px`)].join('\n');
}

export function erDiagram(models) {
  if (!models.length) return '';
  // The same entity can be declared in several places (ORM class + schema file + migration): merge their fields.
  const byName = new Map();
  for (const m of models) {
    const prev = byName.get(m.name);
    byName.set(m.name, prev ? { ...prev, fields: [...new Set([...prev.fields, ...m.fields])] } : { ...m });
  }
  const ents = [...byName.values()].slice(0, 40);
  const names = new Set(ents.map((m) => m.name.toLowerCase()));
  const rels = [];
  for (const m of ents) for (const f of m.fields) {
    const ref = /^(\w+?)_?id$/i.exec(f)?.[1]?.toLowerCase();                 // customer_id / customerId → customer
    const target = ref && [...names].find((n) => n === ref || n === `${ref}s` || n.replace(/s$/, '') === ref);
    if (target && target !== m.name.toLowerCase()) rels.push(`  ${ident(ents.find((e) => e.name.toLowerCase() === target).name)} ||--o{ ${ident(m.name)} : "${esc(f)}"`);
  }
  return ['erDiagram', ...ents.map((m) => `  ${ident(m.name)} {\n${m.fields.slice(0, 20).map((f) => `    string ${ident(f)}`).join('\n') || '    string unknown'}\n  }`), ...rels].join('\n');
}

// ---------------------------------------------------------------- OpenAPI skeleton
export function openapi(s) {
  const paths = {};
  for (const e of s.endpoints.filter((x) => x.framework !== 'graphql')) {
    const p = String(e.path || '/').replace(/<(?:\w+:)?(\w+)>/g, '{$1}').replace(/:(\w+)/g, '{$1}').replace(/\/+/g, '/');
    const m = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(e.method) ? e.method.toLowerCase() : 'get';
    (paths[p] ??= {})[m] = { summary: `TODO describe (${e.framework}, ${e.file})`, parameters: [...p.matchAll(/\{(\w+)\}/g)].map((x) => ({ name: x[1], in: 'path', required: true, schema: { type: 'string' } })), responses: { 200: { description: 'TODO' } } };
  }
  const y = (v, ind = 0) => {
    const pad = '  '.repeat(ind);
    if (Array.isArray(v)) return v.length ? v.map((x) => `\n${pad}- ${y(x, ind + 1).trimStart()}`).join('') : ' []';
    if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `\n${pad}${/^[\w./{}-]+$/.test(k) ? k : JSON.stringify(k)}:${typeof x === 'object' && x !== null ? y(x, ind + 1) : ` ${typeof x === 'string' ? JSON.stringify(x) : x}`}`).join('');
    return ` ${JSON.stringify(v)}`;
  };
  return `openapi: 3.0.3${y({ info: { title: `${s.name} API (reconstructed)`, version: '0.0.0-reconstructed', description: 'Generated from static analysis — verify every path, parameter, request body and response against the code.' }, paths })}\n`;
}

// ---------------------------------------------------------------- documents
function architecture({ structure: s, env, modules, system }) {
  const langs = Object.entries(s.languages).map(([l, v]) => `${l} (${v.loc} LOC)`).join(', ');
  const deps = Object.entries(s.externalDependencies ?? {}).map(([eco, l]) => `**${eco}**: ${l.slice(0, 25).join(', ')}${l.length > 25 ? ', …' : ''}`).join('<br/>');
  return `# Architecture Blueprint — ${s.name}

_Reconstructed by The Reconstructor (arc42 structure, C4 diagrams). Facts are generated from static analysis${Object.keys(modules).length ? ' and LLM-assisted code reading' : ''}; sections marked ${AI('…')} must be written by reading the code. Last generated ${new Date().toISOString()}._

## 1. Introduction & goals
${system?.systemPurpose ? `**Purpose (LLM draft — verify):** ${txt(system.systemPurpose)}\n\n` : ''}${AI('What the system does, for whom, the top 3–5 functional capabilities and the top quality goals (e.g. correctness of billing, 99.9 % availability). Cite evidence (README, entry points, endpoints).')}

## 2. Constraints
- **Languages:** ${langs}
- **Toolchain requirements:** ${(env?.requirements ?? []).map((r) => `${r.tool} ${r.want}`).join(', ') || 'see REBUILD_GUIDE'}
- **External dependencies:** ${deps || '—'}

${AI('Technical, organisational and regulatory constraints (platform, deployment, legacy interfaces, compliance).')}

## 3. Context & scope (C4 level 1)
\`\`\`mermaid
${c4Context(s, system)}
\`\`\`
${AI('Name each external actor/system and the interface (protocol, data exchanged). Replace generic nodes with real ones.')}

## 4. Solution strategy
${system?.architectureStyle ? `**Architecture style (LLM draft — verify):** ${txt(system.architectureStyle)}\n\n` : ''}${AI('Key architectural decisions: style (layered, hexagonal, MVC, event-driven, batch…), technology choices, decomposition approach — each with the evidence that shows it.')}

## 5. Building blocks (C4 levels 2–3)
\`\`\`mermaid
${c4Components(s)}
\`\`\`
Red borders = modules in a dependency cycle. Full graph: \`.recon/modules.dot\`.

| Module | Files | LOC | Fan-in | Fan-out | Instability | Responsibility |
|---|---|---|---|---|---|---|
${s.modules.slice(0, 60).map((m) => `| \`${m.module}\` | ${m.files} | ${m.loc} | ${m.fanIn} | ${m.fanOut} | ${m.instability} | ${esc(txt(modules[m.module]?.purpose)) || AI('responsibility')} |`).join('\n')}

Details per component: [COMPONENT_CATALOG.md](COMPONENT_CATALOG.md).

## 6. Runtime view (key flows)
${(system?.keyFlows ?? []).length ? system.keyFlows.map((f) => `### ${txt(f.name)} (LLM draft — verify)\n${(Array.isArray(f.steps) ? f.steps : [f.steps]).map((x, i) => `${i + 1}. ${txt(x)}`).join('\n')}`).join('\n\n') + '\n\n' : ''}${AI('For the 3–7 most important flows (e.g. request handling, main batch job, login, checkout), write a Mermaid sequenceDiagram tracing the real call chain with file/function names.')}

Entry points: ${s.entryPoints.slice(0, 20).map((e) => `\`${e.file}\` (${e.kind})`).join(', ') || '—'}

## 7. Deployment view
Config/infra files: ${s.config.slice(0, 30).map((f) => `\`${f}\``).join(', ') || '—'}

${AI('Runtime topology: processes/containers, hosts, databases, queues, schedulers, network boundaries. Mermaid flowchart.')}

## 8. Cross-cutting concepts
Pattern signals (verify each): ${s.patterns.map((p) => `${p.pattern} (${p.files})`).join(', ') || '—'}
${system?.crossCuttingConcerns ? `\nLLM draft: ${txt(system.crossCuttingConcerns)}\n` : ''}
${AI('Document how the system handles: domain model, persistence, transactions, error handling, logging, security/authn/authz, configuration, validation, i18n, concurrency, caching — with file references.')}

## 9. Architecture decisions
${AI('Reconstructed decisions (why things are the way they are), inferred from code, history (git log) and docs. Mark inferred rationale as such.')}

## 10. Quality
- Tests: ${s.totals.tests} test files for ${s.totals.sourceFiles} source files
- Complexity hotspots: ${s.hotspots.slice(0, 5).map((h) => `\`${h.file}\``).join(', ') || '—'}

${AI('Quality attributes the design supports or lacks (performance, reliability, security, maintainability, testability) with evidence.')}

## 11. Risks & technical debt
- Module cycles: ${(s.cycles?.modules ?? []).map((c) => c.join(' ↔ ')).join('; ') || 'none'}
- File cycles: ${(s.cycles?.files ?? []).length}
- Possibly unused files: ${s.orphans.length}
${system?.risks ? `- LLM-reported: ${txt(system.risks)}\n` : ''}
${AI('Prioritised risk/debt list (impact × likelihood) with file references and suggested remedies.')}

## 12. Glossary
${AI('Domain and technical terms used in the code (abbreviations, entity names, status codes) with definitions.')}
`;
}

function catalog({ structure: s, modules }) {
  return `# Component catalog — ${s.name}

${s.modules.map((m) => {
    const a = modules[m.module] ?? {};
    const files = s.files.filter((f) => f.module === m.module);
    const deps = s.moduleEdges.filter((e) => e.from === m.module).map((e) => `\`${e.to}\` (${e.weight})`);
    const users = s.moduleEdges.filter((e) => e.to === m.module).map((e) => `\`${e.from}\` (${e.weight})`);
    return `## \`${m.module}\`
${txt(a.purpose) || AI('purpose of this component')}

- **Size:** ${m.files} files, ${m.loc} LOC, complexity ${m.complexity}, ${m.tests} test files · **Languages:** ${Object.keys(m.langs).join(', ')}
- **Depends on:** ${deps.join(', ') || '—'} · **Used by:** ${users.join(', ') || '—'}
- **Public interface:** ${txt(a.publicInterface) || AI('exported functions/classes/endpoints other components use')}
- **Data owned:** ${txt(a.dataOwned) || AI('entities/tables/files this component owns')}
- **Patterns:** ${txt(a.patterns?.map?.((p) => p.name ?? p)) || AI('confirmed design patterns')}
- **Concerns:** ${txt(a.qualityConcerns) || '—'}

| File | LOC | Complexity | Fan-in | Key symbols |
|---|---|---|---|---|
${files.slice(0, 40).map((f) => `| \`${f.file}\` | ${f.loc} | ${f.complexity} | ${f.fanIn} | ${f.symbols.slice(0, 6).map((x) => x.name).join(', ')} |`).join('\n')}
`;
  }).join('\n')}`;
}

function apiSpec({ structure: s }) {
  if (!s.endpoints.length) return `# API specification — ${s.name}\n\nNo HTTP/GraphQL endpoints were detected by static analysis.\n\n${AI('Confirm there is no network API (CLI, library, batch, message consumer?) and document the actual external interface instead: CLI arguments, library API, file formats, queues/topics, RPC.')}\n`;
  return `# API specification — ${s.name}

Skeleton OpenAPI: [openapi.yaml](openapi.yaml) (paths and path parameters only).

| Method | Path | Framework | Handler file | Auth | Request | Response | Errors |
|---|---|---|---|---|---|---|---|
${s.endpoints.map((e) => `| ${e.method} | \`${esc(e.path)}\` | ${e.framework} | \`${e.file}\` | ${AI('auth')} | ${AI('body/query')} | ${AI('shape')} | ${AI('codes')} |`).join('\n')}

${AI('For each endpoint read the handler: validation rules, authorization, side effects (DB writes, events, emails), idempotency, pagination, error codes. Then complete openapi.yaml request/response schemas.')}
`;
}

function dataSpec({ structure: s }) {
  const er = erDiagram(s.models);
  return `# Data specification — ${s.name}

${er ? `\`\`\`mermaid\n${er}\n\`\`\`\n_Relationships inferred from \`*_id\` field names — confirm against foreign keys/ORM relations._\n` : 'No data models detected by static analysis.\n'}
| Entity | Source | Fields | File |
|---|---|---|---|
${s.models.map((m) => `| ${m.name} | ${m.kind} | ${m.fields.join(', ')} | \`${m.file}\` |`).join('\n') || '| — | | | |'}

${AI('Data dictionary: for each entity/field give type, constraints, meaning, allowed values, owner module, and lifecycle (created/updated/deleted where). Document migrations/versioning, retention and PII fields.')}
`;
}

function configSpec({ structure: s }) {
  return `# Configuration specification — ${s.name}

| Key | Read in | Required? | Default | Meaning | Secret? |
|---|---|---|---|---|---|
${s.env.map((e) => `| \`${e.key}\` | ${e.files.slice(0, 3).map((f) => `\`${f}\``).join(', ')} | ${AI('?')} | ${AI('?')} | ${AI('meaning')} | ${/(SECRET|TOKEN|PASSWORD|PASS|KEY|CREDENTIAL|PRIVATE)/.test(e.key) ? 'likely' : AI('?')} |`).join('\n') || '| — | | | | | |'}

Configuration files: ${s.config.slice(0, 40).map((f) => `\`${f}\``).join(', ') || '—'}

${AI('Also document config files (keys, formats, precedence: env vs file vs defaults), feature flags and build-time settings.')}
`;
}

function rebuild({ structure: s, env }) {
  const req = env?.requirements ?? [];
  return `# Rebuild guide — ${s.name}

## 1. Toolchain
${req.length ? `| Tool | Required | Host has | Status |\n|---|---|---|---|\n${req.map((r) => `| ${r.tool} | ${r.want} (${r.source}) | ${r.installed ?? '—'} | ${r.status} |`).join('\n')}` : 'No toolchain requirements detected.'}
${env ? `\nHost audited: ${env.host.os} ${env.host.arch}, ${env.host.ramGb} GB RAM.` : '\nRun the environment audit (env.mjs) to compare with this host.'}

## 2. Dependencies
${Object.entries(s.externalDependencies ?? {}).map(([eco, l]) => `- **${eco}** (${l.length})`).join('\n') || '- none declared'}

## 3. Build, run, test
Entry points: ${s.entryPoints.map((e) => `\`${e.file}\` (${e.kind})`).join(', ') || '—'}

${AI('Exact, verified commands to install dependencies, configure (env vars from SPEC_CONFIG), build, run locally, run tests, and seed data. Note OS-specific differences. Run them if possible and record results.')}

## 4. Rebuild from scratch (clean-room)
${AI('Ordered plan to re-implement the system from this blueprint: foundation (data model, config), core domain modules (in dependency order, leaves first), interfaces (API/UI), integrations, cross-cutting concerns, with acceptance tests per step (derived from existing tests and specs).')}

Suggested build order (dependency leaves first): ${topoOrder(s).slice(0, 40).map((m) => `\`${m}\``).join(' → ') || '—'}
`;
}

/** Module order with dependencies first (Kahn); cycles appended at the end. */
export function topoOrder(s) {
  const mods = s.modules.map((m) => m.module);
  const deps = new Map(mods.map((m) => [m, new Set()]));
  for (const e of s.moduleEdges) if (deps.has(e.from) && deps.has(e.to)) deps.get(e.from).add(e.to);
  const out = [], done = new Set();
  let progress = true;
  while (progress) {
    progress = false;
    for (const m of mods) if (!done.has(m) && [...deps.get(m)].every((d) => done.has(d))) { out.push(m); done.add(m); progress = true; }
  }
  return [...out, ...mods.filter((m) => !done.has(m))];
}

export function render(root, { force = false } = {}) {
  const inputs = loadInputs(root);
  const dir = path.join(root, '.recon', 'blueprint');
  fs.mkdirSync(dir, { recursive: true });
  const docs = {
    'ARCHITECTURE_BLUEPRINT.md': architecture(inputs), 'COMPONENT_CATALOG.md': catalog(inputs), 'SPEC_API.md': apiSpec(inputs),
    'SPEC_DATA.md': dataSpec(inputs), 'SPEC_CONFIG.md': configSpec(inputs), 'REBUILD_GUIDE.md': rebuild(inputs), 'openapi.yaml': openapi(inputs.structure),
  };
  const written = [], kept = [];
  for (const [name, content] of Object.entries(docs)) {
    const f = path.join(dir, name);
    if (fs.existsSync(f) && !force) {                           // never clobber AI-completed documents
      const gen = name.replace(/(\.\w+)$/, '.generated$1');
      fs.writeFileSync(path.join(dir, gen), content); kept.push(name);
    } else { fs.writeFileSync(f, content); written.push(name); }
  }
  return { dir, written, kept };
}

export function check(root) {
  const dir = path.join(root, '.recon', 'blueprint');
  if (!fs.existsSync(dir)) return { ok: false, open: [{ file: '(blueprint)', marker: 'not rendered yet' }] };
  const open = [];
  for (const f of fs.readdirSync(dir).filter((x) => /\.(md|ya?ml)$/.test(x) && !/\.generated\./.test(x))) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of t.matchAll(/<!-- AI: ([^>]*?) -->/g)) open.push({ file: f, marker: m[1].slice(0, 90) });
    if (f === 'openapi.yaml') for (const m of t.matchAll(/TODO[^"\n]*/g)) open.push({ file: f, marker: m[0].slice(0, 60) });
  }
  return { ok: open.length === 0, open };
}

// Run as a CLI? Compare real paths: macOS temp dirs are symlinks (/var → /private/var), Windows has 8.3 short names.
const realPath = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]).toLowerCase() === realPath(fileURLToPath(import.meta.url)).toLowerCase()) {
  const args = process.argv.slice(2);
  const cmd = args[0] === 'check' ? 'check' : 'render';
  const rest = cmd === 'check' ? args.slice(1) : args;
  const root = path.resolve(rest.find((a) => !a.startsWith('--')) ?? process.cwd());
  try {
    if (cmd === 'check') {
      const c = check(root);
      const byFile = {};
      for (const o of c.open) byFile[o.file] = (byFile[o.file] ?? 0) + 1;
      console.log(c.ok ? '✔ blueprint complete — no open AI markers' : `✖ ${c.open.length} open items: ${Object.entries(byFile).map(([f, n]) => `${f} ${n}`).join(', ')}`);
      process.exit(c.ok ? 0 : 1);
    }
    const r = render(root, { force: rest.includes('--force') });
    console.log(`✔ rendered ${r.written.join(', ') || '(nothing new)'}${r.kept.length ? ` · kept existing ${r.kept.join(', ')} (fresh facts in *.generated.*)` : ''} → ${path.relative(process.cwd(), r.dir)}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
