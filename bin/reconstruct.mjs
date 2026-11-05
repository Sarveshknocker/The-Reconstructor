#!/usr/bin/env node
// The Reconstructor installer — works for any AI coding tool.
//
//   node bin/reconstruct.mjs init   [targetDir] [--tools all|claude,cursor,...] [--kit-dir .recon-kit] [--force]
//   node bin/reconstruct.mjs update [targetDir]   (re-copies kit, refreshes instruction blocks)
//   node bin/reconstruct.mjs remove [targetDir]   (removes only what the kit installed; leaves .recon/ outputs)
//   node bin/reconstruct.mjs env|map|llm|render|check ... (proxies to the kit scripts)
//
// Or without cloning:  npx github:Sarveshknocker/The-Reconstructor init
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { installerCommand } from './kit-installer.mjs';

const KIT_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = {
  id: 'the-reconstructor',
  name: 'The Reconstructor',
  marker: 'reconstructor',
  kitDir: '.recon-kit',
  agentPrefix: 'recon',
  parts: ['bin', 'skills', 'agents', 'adapters', 'package.json', 'README.md', 'LICENSE'],
  ruleFile: 'the-reconstructor',
  description: 'The Reconstructor kit — use to understand, document, reverse-engineer, rebuild or modernize an existing codebase',
  next: 'Next: open the project in your AI tool and say, e.g.\n  "Reconstruct this codebase with The Reconstructor and give me the full blueprint"',
  kept: '.recon/ outputs',
  legacyPaths: {
    '.claude/agents/architecture-analyst.md': '.claude/agents/recon-architecture-analyst.md',
    '.claude/agents/code-reader.md': '.claude/agents/recon-code-reader.md',
    '.claude/agents/modernization-strategist.md': '.claude/agents/recon-modernization-strategist.md',
    '.claude/agents/spec-writer.md': '.claude/agents/recon-spec-writer.md',
    '.claude/skills/reconstruct': '.claude/skills/reconstructor',
  },
  kitSrc: KIT_SRC,
};

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : def; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));

if (installerCommand(KIT, cmd, rest)) process.exit(0);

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

switch (cmd) {
  case 'env': runScript('skills/recon-environment/scripts/env.mjs', withOut(rest)); break;
  case 'map': runScript('skills/recon-structure/scripts/map.mjs', withOut(rest)); break;
  case 'graph': runScript('skills/recon-structure/scripts/graph.mjs', rest); break;
  case 'llm': runScript('skills/recon-llm/scripts/llm.mjs', rest); break;
  case 'render': runScript('skills/recon-blueprint/scripts/render.mjs', rest); break;
  case 'check': runScript('skills/recon-blueprint/scripts/render.mjs', ['check', ...rest]); break;
  case 'all': {
    // One call: env → map → graph → llm plan → llm run (provider/model or host packets) → assemble → render.
    const project = path.resolve(positional[0] ?? process.cwd());
    const provider = flag('--provider', null);
    const model = flag('--model', null);
    const steps = [
      ['environment audit', 'skills/recon-environment/scripts/env.mjs', [project, '--out', path.join(project, '.recon')]],
      ['structural map', 'skills/recon-structure/scripts/map.mjs', [project, '--out', path.join(project, '.recon'), ...(flag('--module-depth') ? ['--module-depth', flag('--module-depth')] : [])]],
      ['code graph', 'skills/recon-structure/scripts/graph.mjs', [project, 'all']],
      ['LLM plan', 'skills/recon-llm/scripts/llm.mjs', ['plan', project]],
    ];
    if (provider) steps.push(['LLM run', 'skills/recon-llm/scripts/llm.mjs', ['run', project, '--provider', provider, ...(model ? ['--model', model] : []), ...(rest.includes('--allow-cloud') ? ['--allow-cloud'] : []), ...(flag('--timeout') ? ['--timeout', flag('--timeout')] : []), '--concurrency', flag('--concurrency', '1')]]);
    steps.push(['assemble LOGIC.md', 'skills/recon-llm/scripts/llm.mjs', ['assemble', project]], ['render blueprint', 'skills/recon-blueprint/scripts/render.mjs', [project]]);
    for (const [label, rel, args] of steps) {
      console.log(`\n▶ ${label}`);
      const r = spawnSync(process.execPath, [path.join(KIT_SRC, rel), ...args], { stdio: 'inherit' });
      if (r.status !== 0 && label !== 'LLM run') { console.error(`✖ ${label} failed`); process.exit(r.status ?? 1); }
    }
    console.log(`\n✔ Pipeline done. ${provider ? '' : 'No --provider given: run `llm run --provider ollama --model <recommended>` (see .recon/ENVIRONMENT.md) or `--provider host`. '}Next: the AI completes .recon/blueprint/* (see skills/reconstructor/SKILL.md), then \`check\`.`);
    break;
  }
  default:
    console.log(`The Reconstructor — architecture reconstruction & legacy modernization for any codebase

Commands:
  init     [dir] [--tools all|agents,claude,gemini,copilot,cursor,windsurf,cline] [--kit-dir .recon-kit] [--force]
  update   [dir]               refresh kit + instruction files
  remove   [dir]               uninstall: only what the kit installed, restores backups (keeps .recon/ outputs)
  all      <project> [--provider ollama|openai|anthropic|host] [--model m] [--timeout s] [--allow-cloud] [--module-depth 2]
                               env → map → graph → LLM plan/run → LOGIC.md → blueprint skeleton, in one call
  env      <project>           host OS, SDKs vs project requirements, local LLMs → .recon/ENVIRONMENT.md
  map      <project>           structural map, dependency graph, endpoints, models, config → .recon/STRUCTURE.md
  graph    <project> [all|core|impact <file>|deps <file>|path <a> <b>|communities|coupling|owners|html] [--json]
                               query the code graph: central files, blast radius + covering tests, hidden
                               coupling from git, bus factor → .recon/GRAPH.md + offline graph.html
  llm      plan|run|status|assemble <project> [--provider …] [--model …] [--timeout s]   LLM-coordinated reading → .recon/LOGIC.md
  render   <project>           blueprint skeleton (arc42, C4, specs, OpenAPI, ER) → .recon/blueprint/
  check    <project>           fail while any blueprint section is still incomplete

The installer never overwrites files it did not create; --force backs them up first and remove restores them.`);
}
