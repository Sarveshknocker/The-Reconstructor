#!/usr/bin/env node
// The Reconstructor installer — works for any AI coding tool.
//
//   node bin/reconstruct.mjs init   [targetDir] [--tools all|claude,cursor,...] [--kit-dir .recon-kit]
//   node bin/reconstruct.mjs update [targetDir]   (re-copies kit, refreshes instruction blocks)
//   node bin/reconstruct.mjs remove [targetDir]   (removes kit + instruction blocks; leaves .recon/ outputs)
//   node bin/reconstruct.mjs env|map|llm|render|check ... (proxies to the kit scripts)
//
// Or without cloning:  npx github:Sarveshknocker/The-Reconstructor init
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const KIT_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START = '<!-- reconstructor:start -->';
const END = '<!-- reconstructor:end -->';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : def; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));

// Each AI tool's instruction file. `wrap` adds tool-specific frontmatter; `block` = append marker block into a shared file.
const TOOLS = {
  agents: { file: 'AGENTS.md', block: true, note: 'Codex, Jules, Amp, Aider, Zed, OpenCode, Factory, Devin & other AGENTS.md readers' },
  claude: { file: 'CLAUDE.md', block: true, note: 'Claude Code (+ skills & agents copied into .claude/)' },
  gemini: { file: 'GEMINI.md', block: true, note: 'Gemini CLI' },
  copilot: { file: '.github/copilot-instructions.md', block: true, note: 'GitHub Copilot' },
  cursor: {
    file: '.cursor/rules/the-reconstructor.mdc', block: false, note: 'Cursor',
    wrap: (b) => `---\ndescription: The Reconstructor kit — use to understand, document, reverse-engineer, rebuild or modernize an existing codebase\nglobs:\nalwaysApply: false\n---\n\n${b}`,
  },
  windsurf: {
    file: '.windsurf/rules/the-reconstructor.md', block: false, note: 'Windsurf',
    wrap: (b) => `---\ntrigger: model_decision\ndescription: The Reconstructor kit — use to understand, document, reverse-engineer, rebuild or modernize an existing codebase\n---\n\n${b}`,
  },
  cline: { file: '.clinerules/the-reconstructor.md', block: false, note: 'Cline / Roo Code' },
};
const KIT_PARTS = ['bin', 'skills', 'agents', 'adapters', 'package.json', 'README.md', 'LICENSE'];

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    e.isDirectory() ? copyDir(s, d) : fs.copyFileSync(s, d);
  }
}
const copyAny = (s, d) => {
  if (!fs.existsSync(s)) return;
  fs.statSync(s).isDirectory() ? copyDir(s, d) : (fs.mkdirSync(path.dirname(d), { recursive: true }), fs.copyFileSync(s, d));
};

function upsertBlock(file, body) {
  const block = `${START}\n${body.trim()}\n${END}\n`;
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const re = new RegExp(`${START}[\\s\\S]*?${END}\\n?`);
  const next = re.test(prev) ? prev.replace(re, block) : (prev ? prev.replace(/\s*$/, '\n\n') : '') + block;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
}
function removeBlock(file) {
  if (!fs.existsSync(file)) return false;
  const prev = fs.readFileSync(file, 'utf8');
  const next = prev.replace(new RegExp(`\\n*${START}[\\s\\S]*?${END}\\n?`), '\n');
  if (next === prev) return false;
  next.trim() ? fs.writeFileSync(file, next.replace(/\n+$/, '\n')) : fs.rmSync(file);
  return true;
}

function resolveTools(spec) {
  if (!spec || spec === 'all') return Object.keys(TOOLS);
  const list = spec.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = list.filter((t) => !TOOLS[t]);
  if (bad.length) { console.error(`Unknown tool(s): ${bad.join(', ')}. Valid: ${Object.keys(TOOLS).join(', ')}`); process.exit(2); }
  return list;
}

function readManifest(target) {
  try { return JSON.parse(fs.readFileSync(path.join(target, flag('--kit-dir', '.recon-kit'), 'manifest.json'), 'utf8')); } catch { return null; }
}

function install(target, { tools, kitDir }) {
  if (path.resolve(target) === KIT_SRC) { console.error('Refusing to install the kit into itself. Pass a target project directory.'); process.exit(2); }
  const kitAbs = path.join(target, kitDir);
  const kitRel = kitDir.split(path.sep).join('/');
  fs.rmSync(kitAbs, { recursive: true, force: true });
  for (const p of KIT_PARTS) copyAny(path.join(KIT_SRC, p), path.join(kitAbs, p));
  const version = JSON.parse(fs.readFileSync(path.join(KIT_SRC, 'package.json'), 'utf8')).version;

  const entry = fs.readFileSync(path.join(KIT_SRC, 'adapters', 'entry.md'), 'utf8').replaceAll('{{KIT}}', kitRel);
  const written = [];
  for (const t of tools) {
    const def = TOOLS[t];
    const file = path.join(target, def.file);
    if (def.block) upsertBlock(file, entry);
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, (def.wrap ? def.wrap(entry) : entry)); }
    written.push(`${def.file}  (${def.note})`);
  }
  if (tools.includes('claude')) {
    // Native Claude Code discovery: skills auto-trigger from their descriptions, agents become sub-agents.
    for (const s of fs.readdirSync(path.join(KIT_SRC, 'skills'))) {
      const dst = path.join(target, '.claude', 'skills', s);
      fs.rmSync(dst, { recursive: true, force: true });
      copyDir(path.join(KIT_SRC, 'skills', s), dst);
    }
    for (const a of fs.readdirSync(path.join(KIT_SRC, 'agents'))) copyAny(path.join(KIT_SRC, 'agents', a), path.join(target, '.claude', 'agents', a));
    written.push('.claude/skills/*, .claude/agents/*  (Claude Code native)');
  }
  fs.writeFileSync(path.join(kitAbs, 'manifest.json'), JSON.stringify({ version, kitDir: kitRel, tools, installedAt: new Date().toISOString() }, null, 2));

  console.log(`\n✔ The Reconstructor ${version} installed into ${target}`);
  console.log(`  Kit: ${kitRel}/`);
  for (const w of written) console.log(`  + ${w}`);
  console.log(`\nNext: open the project in your AI tool and say, e.g.\n  "Reconstruct this codebase with The Reconstructor and give me the full blueprint"\n`);
}

function remove(target) {
  const m = readManifest(target);
  const kitDir = m?.kitDir ?? '.recon-kit';
  const tools = m?.tools ?? Object.keys(TOOLS);
  for (const t of tools) {
    const file = path.join(target, TOOLS[t].file);
    if (TOOLS[t].block) removeBlock(file) && console.log(`  - block removed from ${TOOLS[t].file}`);
    else if (fs.existsSync(file)) { fs.rmSync(file); console.log(`  - ${TOOLS[t].file}`); }
  }
  if (tools.includes('claude')) {
    for (const s of fs.readdirSync(path.join(KIT_SRC, 'skills'))) fs.rmSync(path.join(target, '.claude', 'skills', s), { recursive: true, force: true });
    for (const a of fs.readdirSync(path.join(KIT_SRC, 'agents'))) fs.rmSync(path.join(target, '.claude', 'agents', a), { force: true });
  }
  fs.rmSync(path.join(target, kitDir), { recursive: true, force: true });
  console.log(`✔ Removed The Reconstructor from ${target} (kept .recon/ outputs).`);
}

/** env/map default their output to <project>/.recon when --out is not given. */
function withOut(args) {
  if (args.includes('--out')) return args;
  const proj = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  return proj ? [...args, '--out', path.join(path.resolve(proj), '.recon')] : args;
}

function runScript(rel, args) {
  const r = spawnSync(process.execPath, [path.join(KIT_SRC, rel), ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const target = path.resolve(positional[0] ?? process.cwd());
switch (cmd) {
  case 'init':
    install(target, { tools: resolveTools(flag('--tools', 'all')), kitDir: flag('--kit-dir', '.recon-kit') });
    break;
  case 'update': {
    const m = readManifest(target);
    if (!m) { console.error('Kit not installed here — run init first.'); process.exit(1); }
    install(target, { tools: m.tools, kitDir: m.kitDir });
    break;
  }
  case 'remove':
    remove(target);
    break;
  case 'env': runScript('skills/recon-environment/scripts/env.mjs', withOut(rest)); break;
  case 'map': runScript('skills/recon-structure/scripts/map.mjs', withOut(rest)); break;
  case 'llm': runScript('skills/recon-llm/scripts/llm.mjs', rest); break;
  case 'render': runScript('skills/recon-blueprint/scripts/render.mjs', rest); break;
  case 'check': runScript('skills/recon-blueprint/scripts/render.mjs', ['check', ...rest]); break;
  case 'all': {
    // One call: env → map → llm plan → llm run (provider/model or host packets) → assemble → render.
    const project = path.resolve(positional[0] ?? process.cwd());
    const provider = flag('--provider', null);
    const model = flag('--model', null);
    const steps = [
      ['environment audit', 'skills/recon-environment/scripts/env.mjs', [project, '--out', path.join(project, '.recon')]],
      ['structural map', 'skills/recon-structure/scripts/map.mjs', [project, '--out', path.join(project, '.recon'), ...(flag('--module-depth') ? ['--module-depth', flag('--module-depth')] : [])]],
      ['LLM plan', 'skills/recon-llm/scripts/llm.mjs', ['plan', project]],
    ];
    if (provider) steps.push(['LLM run', 'skills/recon-llm/scripts/llm.mjs', ['run', project, '--provider', provider, ...(model ? ['--model', model] : []), ...(rest.includes('--allow-cloud') ? ['--allow-cloud'] : []), '--concurrency', flag('--concurrency', '1')]]);
    steps.push(['assemble LOGIC.md', 'skills/recon-llm/scripts/llm.mjs', ['assemble', project]], ['render blueprint', 'skills/recon-blueprint/scripts/render.mjs', [project]]);
    for (const [label, rel, args] of steps) {
      console.log(`\n▶ ${label}`);
      const r = spawnSync(process.execPath, [path.join(KIT_SRC, rel), ...args], { stdio: 'inherit' });
      if (r.status !== 0 && label !== 'LLM run') { console.error(`✖ ${label} failed`); process.exit(r.status ?? 1); }
    }
    console.log(`\n✔ Pipeline done. ${provider ? '' : 'No --provider given: run `llm run --provider ollama --model <recommended>` (see .recon/ENVIRONMENT.md) or `--provider host`. '}Next: the AI completes .recon/blueprint/* (see skills/reconstruct/SKILL.md), then \`check\`.`);
    break;
  }
  default:
    console.log(`The Reconstructor — architecture reconstruction & legacy modernization for any codebase

Commands:
  init     [dir] [--tools all|${Object.keys(TOOLS).join(',')}] [--kit-dir .recon-kit]
  update   [dir]               refresh kit + instruction files
  remove   [dir]               uninstall (keeps .recon/ outputs)
  all      <project> [--provider ollama|openai|anthropic|host] [--model m] [--allow-cloud] [--module-depth 2]
                               env → map → LLM plan/run → LOGIC.md → blueprint skeleton, in one call
  env      <project>           host OS, SDKs vs project requirements, local LLMs → .recon/ENVIRONMENT.md
  map      <project>           structural map, dependency graph, endpoints, models, config → .recon/STRUCTURE.md
  llm      plan|run|status|assemble <project> [--provider …] [--model …]   LLM-coordinated reading → .recon/LOGIC.md
  render   <project>           blueprint skeleton (arc42, C4, specs, OpenAPI, ER) → .recon/blueprint/
  check    <project>           fail while any blueprint section is still incomplete`);
}
