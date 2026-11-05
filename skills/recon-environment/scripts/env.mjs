#!/usr/bin/env node
// The Reconstructor — host environment & SDK audit (zero dependencies, Node >= 18).
// Detects OS/CPU/RAM/shell, probes installed SDKs/toolchains (version + path), local LLM runtimes (Ollama & OpenAI-compatible
// servers), and compares against what the target project requires (.nvmrc, engines, .python-version, go.mod, rust-toolchain,
// global.json, .tool-versions, pom/gradle Java version, Dockerfile base images…).
// Usage: node env.mjs [projectRoot] [--out .recon] [--json] [--no-llm-probe]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

// name, command, args, version regex, category
export const TOOLS = [
  ['node', 'node', ['--version'], /v?(\d+\.\d+\.\d+)/, 'JavaScript'], ['npm', 'npm', ['--version'], /(\d+\.\d+\.\d+)/, 'JavaScript'],
  ['pnpm', 'pnpm', ['--version'], /(\d+\.\d+\.\d+)/, 'JavaScript'], ['yarn', 'yarn', ['--version'], /(\d+\.\d+\.\d+)/, 'JavaScript'],
  ['bun', 'bun', ['--version'], /(\d+\.\d+\.\d+)/, 'JavaScript'], ['deno', 'deno', ['--version'], /deno (\d+\.\d+\.\d+)/, 'JavaScript'],
  ['python', process.platform === 'win32' ? 'py' : 'python3', process.platform === 'win32' ? ['-3', '--version'] : ['--version'], /Python (\d+\.\d+\.\d+)/, 'Python'],
  ['pip', process.platform === 'win32' ? 'py' : 'python3', process.platform === 'win32' ? ['-3', '-m', 'pip', '--version'] : ['-m', 'pip', '--version'], /pip (\d+\.\d+(\.\d+)?)/, 'Python'],
  ['uv', 'uv', ['--version'], /uv (\d+\.\d+\.\d+)/, 'Python'], ['poetry', 'poetry', ['--version'], /(\d+\.\d+\.\d+)/, 'Python'],
  ['java', 'java', ['-version'], /version "?(\d+(\.\d+)*)/, 'JVM'], ['javac', 'javac', ['-version'], /javac (\d+(\.\d+)*)/, 'JVM'],
  ['maven', 'mvn', ['-v'], /Apache Maven (\d+\.\d+\.\d+)/, 'JVM'], ['gradle', 'gradle', ['--version'], /Gradle (\d+\.\d+(\.\d+)?)/, 'JVM'],
  ['kotlin', 'kotlinc', ['-version'], /kotlinc-jvm (\d+\.\d+\.\d+)/, 'JVM'],
  ['dotnet', 'dotnet', ['--version'], /(\d+\.\d+\.\d+)/, '.NET'],
  ['go', 'go', ['version'], /go(\d+\.\d+(\.\d+)?)/, 'Go'],
  ['rustc', 'rustc', ['--version'], /rustc (\d+\.\d+\.\d+)/, 'Rust'], ['cargo', 'cargo', ['--version'], /cargo (\d+\.\d+\.\d+)/, 'Rust'],
  ['gcc', 'gcc', ['--version'], /(\d+\.\d+\.\d+)/, 'C/C++'], ['clang', 'clang', ['--version'], /version (\d+\.\d+\.\d+)/, 'C/C++'],
  ['cmake', 'cmake', ['--version'], /cmake version (\d+\.\d+\.\d+)/, 'C/C++'], ['make', 'make', ['--version'], /Make (\d+\.\d+(\.\d+)?)/, 'C/C++'],
  ['msbuild', 'msbuild', ['-version'], /(\d+\.\d+\.\d+)/, '.NET'],
  ['php', 'php', ['--version'], /PHP (\d+\.\d+\.\d+)/, 'PHP'], ['composer', 'composer', ['--version'], /Composer (?:version )?(\d+\.\d+\.\d+)/, 'PHP'],
  ['ruby', 'ruby', ['--version'], /ruby (\d+\.\d+\.\d+)/, 'Ruby'], ['bundler', 'bundle', ['--version'], /(\d+\.\d+\.\d+)/, 'Ruby'],
  ['swift', 'swift', ['--version'], /Swift version (\d+\.\d+(\.\d+)?)/, 'Apple'], ['xcodebuild', 'xcodebuild', ['-version'], /Xcode (\d+\.\d+(\.\d+)?)/, 'Apple'],
  ['dart', 'dart', ['--version'], /Dart SDK version: (\d+\.\d+\.\d+)/, 'Dart/Flutter'], ['flutter', 'flutter', ['--version'], /Flutter (\d+\.\d+\.\d+)/, 'Dart/Flutter'],
  ['perl', 'perl', ['--version'], /v(\d+\.\d+\.\d+)/, 'Other'], ['R', 'Rscript', ['--version'], /version (\d+\.\d+\.\d+)/, 'Other'],
  ['cobc (GnuCOBOL)', 'cobc', ['--version'], /(\d+\.\d+(\.\d+)?)/, 'Legacy'], ['gfortran', 'gfortran', ['--version'], /(\d+\.\d+\.\d+)/, 'Legacy'],
  ['docker', 'docker', ['--version'], /version (\d+\.\d+\.\d+)/, 'Containers'], ['podman', 'podman', ['--version'], /version (\d+\.\d+\.\d+)/, 'Containers'],
  ['kubectl', 'kubectl', ['version', '--client'], /v(\d+\.\d+\.\d+)/, 'Containers'], ['terraform', 'terraform', ['version'], /v(\d+\.\d+\.\d+)/, 'Infra'],
  ['git', 'git', ['--version'], /(\d+\.\d+\.\d+)/, 'VCS'],
  ['ollama', 'ollama', ['--version'], /(\d+\.\d+\.\d+)/, 'Local LLM'],
];

function probe(cmd, args, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let out = '', done = false;
    let child;
    try {
      child = spawn(cmd, args, { shell: process.platform === 'win32', windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });
    } catch { return resolve(null); }
    const finish = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    const t = setTimeout(() => { try { child.kill(); } catch {} finish(null); }, timeoutMs);
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });           // java/javac print versions on stderr
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code === 0 || out.trim() ? { code, out } : null));
  });
}

export async function detectTools(tools = TOOLS) {
  const results = await Promise.all(tools.map(async ([name, cmd, args, re, category]) => {
    const r = await probe(cmd, args);
    const m = r && re.exec(r.out);
    const notFound = !r || /not recognized|not found|No such file|command not found|is not installed/i.test(r.out) && !m;
    return { name, category, installed: !!m && !notFound, version: m ? m[1] : null };
  }));
  return results;
}

// ---------- local LLM runtimes ----------
export async function probeLLMs({ ollamaUrl = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434', openaiUrls = [process.env.OPENAI_BASE_URL, 'http://127.0.0.1:1234/v1', 'http://127.0.0.1:8080/v1'].filter(Boolean), fetchImpl = globalThis.fetch } = {}) {
  const base = ollamaUrl.startsWith('http') ? ollamaUrl : `http://${ollamaUrl}`;
  const out = { ollama: { url: base, running: false, version: null, models: [] }, openaiCompatible: [], anthropicKey: !!process.env.ANTHROPIC_API_KEY, openaiKey: !!process.env.OPENAI_API_KEY };
  try {
    const v = await fetchImpl(`${base}/api/version`, { signal: AbortSignal.timeout(2500) });
    if (v.ok) {
      out.ollama.running = true;
      out.ollama.version = (await v.json()).version ?? null;
      const t = await fetchImpl(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) });
      if (t.ok) out.ollama.models = ((await t.json()).models ?? []).map((m) => ({ name: m.name, sizeGb: m.size ? Math.round((m.size / 1e9) * 10) / 10 : null, family: m.details?.family ?? null, params: m.details?.parameter_size ?? null, quant: m.details?.quantization_level ?? null }));
    }
  } catch {}
  for (const u of openaiUrls) {
    try {
      const r = await fetchImpl(`${u.replace(/\/$/, '')}/models`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) out.openaiCompatible.push({ url: u, models: ((await r.json()).data ?? []).map((m) => m.id).slice(0, 20) });
    } catch {}
  }
  return out;
}

/** Parameter count in billions from Ollama metadata ("14.8B", "1.5B") or the tag ("qwen2.5:14b"), else from file size. */
export function paramsB(m) {
  const p = Number(/([\d.]+)\s*B/i.exec(String(m.params ?? ''))?.[1]);
  if (p) return p;
  const tag = Number(/[:-](\d+(?:\.\d+)?)b\b/i.exec(m.name)?.[1]);
  if (tag) return tag;
  return m.sizeGb ? m.sizeGb * 1.7 : 1;                      // ~4-bit quantisation ≈ 0.6 GB per billion params
}
const isCoder = (m) => /coder|code|starcoder|codestral|devstral|codegemma|codellama/i.test(m.name);

/**
 * quality: largest model that fits in ~60 % of RAM (a code-specialised model counts as +50 % size — it reads code better
 *          per parameter, but a 14B general model still beats a 1.5B coder for architecture reasoning).
 * fast:    smallest capable model (≥ 1B), preferring code-specialised — for first passes on very large codebases.
 */
// ---------- GPU ----------
// Without a GPU, a 7-8B model needs minutes per file on a laptop CPU (an external review saw 8+ minutes per small file),
// so the recommendation drops to small models and says how to cope.
export async function detectGpu(probeFn = probe) {
  if (process.platform === 'darwin' && process.arch === 'arm64') return { kind: 'apple', name: 'Apple Silicon GPU (Metal, unified memory)' };
  const nv = await probeFn('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  const nvLine = nv?.code === 0 ? nv.out.trim().split('\n')[0] : '';
  if (nvLine && !/not found|not recognized|failed/i.test(nvLine)) {
    const [name, mib] = nvLine.split(',').map((s) => s.trim());
    return { kind: 'nvidia', name, vramGb: Number(mib) ? Math.round(Number(mib) / 1024) : null };
  }
  const amd = await probeFn('rocm-smi', ['--showproductname']);
  if (amd?.code === 0 && /GPU|Card/i.test(amd.out)) return { kind: 'amd', name: amd.out.match(/Card series:\s*(.+)/)?.[1]?.trim() ?? 'AMD GPU (ROCm)' };
  return { kind: 'none', name: null };
}
export const CPU_ONLY_MAX_PARAMS_B = 3.5;

export function recommendModels(models, ramGb, { gpu } = {}) {
  if (!models.length) return { quality: null, fast: null };
  const sizeGb = (m) => m.sizeGb ?? paramsB(m) * 0.6;
  const fits = models.filter((m) => !ramGb || sizeGb(m) <= ramGb * 0.6);
  let pool = (fits.length ? fits : models).filter((m) => !/embed|bge|minilm|nomic/i.test(m.name));
  if (gpu?.kind === 'none') {
    const small = pool.filter((m) => paramsB(m) && paramsB(m) <= CPU_ONLY_MAX_PARAMS_B);
    if (small.length) pool = small;
  }
  if (!pool.length) return { quality: null, fast: null };
  const quality = [...pool].sort((a, b) => paramsB(b) * (isCoder(b) ? 1.5 : 1) - paramsB(a) * (isCoder(a) ? 1.5 : 1))[0].name;
  const fast = [...pool].filter((m) => paramsB(m) >= 1).sort((a, b) => (isCoder(b) - isCoder(a)) || paramsB(a) - paramsB(b))[0]?.name ?? quality;
  return { quality, fast };
}
export const recommendModel = (models, ramGb, opts) => recommendModels(models, ramGb, opts).quality;

// ---------- project requirements ----------
const read = (root, p) => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch { return null; } };

export function projectRequirements(root) {
  const req = [];
  const add = (tool, want, source) => want && req.push({ tool, want: String(want).trim(), source });
  const pkg = (() => { try { return JSON.parse(read(root, 'package.json')); } catch { return null; } })();
  if (pkg) {
    add('node', pkg.engines?.node, 'package.json engines.node');
    if (pkg.packageManager) { const [pm, v] = pkg.packageManager.split('@'); add(pm, v?.split('+')[0], 'package.json packageManager'); }
    else if (!req.some((r) => r.tool === 'node')) add('node', '*', 'package.json present');
  }
  add('node', read(root, '.nvmrc')?.trim(), '.nvmrc');
  add('node', read(root, '.node-version')?.trim(), '.node-version');
  add('python', read(root, '.python-version')?.trim(), '.python-version');
  const pyproject = read(root, 'pyproject.toml');
  add('python', /requires-python\s*=\s*["']([^"']+)["']/.exec(pyproject ?? '')?.[1], 'pyproject.toml requires-python');
  if (!req.some((r) => r.tool === 'python') && (pyproject || read(root, 'requirements.txt') || read(root, 'setup.py'))) add('python', '*', 'Python project files');
  add('go', /^go (\d+\.\d+(\.\d+)?)/m.exec(read(root, 'go.mod') ?? '')?.[1], 'go.mod');
  const rt = read(root, 'rust-toolchain.toml') ?? read(root, 'rust-toolchain');
  add('rustc', /channel\s*=\s*"([^"]+)"/.exec(rt ?? '')?.[1] ?? rt?.trim().split('\n')[0], 'rust-toolchain');
  if (!req.some((r) => r.tool === 'rustc') && read(root, 'Cargo.toml')) add('rustc', '*', 'Cargo.toml');
  add('dotnet', (() => { try { return JSON.parse(read(root, 'global.json')).sdk?.version; } catch { return null; } })(), 'global.json');
  const csproj = fs.existsSync(root) ? fs.readdirSync(root).filter((f) => /\.(csproj|fsproj|vbproj|sln)$/.test(f)) : [];
  if (csproj.length && !req.some((r) => r.tool === 'dotnet')) {
    const tf = /<TargetFramework>(net\d+\.\d+|netcoreapp[\d.]+|net4\d+)</.exec(csproj.map((f) => read(root, f)).join(''))?.[1];
    add('dotnet', tf ?? '*', csproj[0]);
  }
  const pom = read(root, 'pom.xml');
  add('java', /<(?:maven\.compiler\.(?:source|release)|java\.version)>(\d+(\.\d+)?)</.exec(pom ?? '')?.[1], 'pom.xml');
  if (pom) add('maven', '*', 'pom.xml');
  const gradle = read(root, 'build.gradle') ?? read(root, 'build.gradle.kts');
  add('java', /(?:languageVersion\.set\(JavaLanguageVersion\.of\(|sourceCompatibility\s*=\s*(?:JavaVersion\.VERSION_)?['"]?)(\d+)/.exec(gradle ?? '')?.[1], 'build.gradle');
  if (gradle && !fs.existsSync(path.join(root, 'gradlew'))) add('gradle', '*', 'build.gradle (no wrapper)');
  add('php', /"php"\s*:\s*"([^"]+)"/.exec(read(root, 'composer.json') ?? '')?.[1], 'composer.json');
  add('ruby', read(root, '.ruby-version')?.trim(), '.ruby-version');
  add('dart', /sdk:\s*['"]?([^'"\n]+)/.exec(read(root, 'pubspec.yaml') ?? '')?.[1], 'pubspec.yaml');
  const tv = read(root, '.tool-versions');
  for (const line of (tv ?? '').split('\n')) { const [tool, v] = line.trim().split(/\s+/); if (tool && v && !tool.startsWith('#')) add(tool === 'nodejs' ? 'node' : tool, v, '.tool-versions'); }
  if (read(root, 'CMakeLists.txt')) add('cmake', /cmake_minimum_required\s*\(\s*VERSION\s+([\d.]+)/i.exec(read(root, 'CMakeLists.txt'))?.[1] ?? '*', 'CMakeLists.txt');
  if (fs.existsSync(path.join(root, 'Dockerfile')) || fs.existsSync(path.join(root, 'docker-compose.yml')) || fs.existsSync(path.join(root, 'compose.yaml'))) add('docker', '*', 'Dockerfile/compose');
  // Legacy sources usually live in sub-folders: scan the root and one level down.
  const shallow = (() => {
    if (!fs.existsSync(root)) return [];
    const out = [];
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (e.isFile()) out.push(e.name);
      else if (e.isDirectory() && !/^(node_modules|\.git|\.recon|vendor|dist|build)$/.test(e.name)) { try { out.push(...fs.readdirSync(path.join(root, e.name))); } catch {} }
    }
    return out;
  })();
  if (shallow.some((f) => /\.(cbl|cob|cpy)$/i.test(f))) add('cobc (GnuCOBOL)', '*', 'COBOL sources');
  if (shallow.some((f) => /\.(f|for|f90|f95)$/i.test(f))) add('gfortran', '*', 'Fortran sources');
  // de-duplicate: keep the most specific requirement per tool
  const best = new Map();
  for (const r of req) { const prev = best.get(r.tool); if (!prev || prev.want === '*') best.set(r.tool, r); }
  return [...best.values()];
}

/** Very small semver-range check: supports "*", "20", "20.1", ">=18", ">=3.10,<4", "^18.2", "~3.11", "lts/*", "net8.0", "stable". */
export function satisfies(version, want) {
  if (!version) return false;
  if (!want || want === '*' || /^(lts\/\*|stable|latest|node)$/i.test(want)) return true;
  const v = version.split('.').map(Number);
  const cmp = (a, b) => { for (let i = 0; i < 3; i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; } return 0; };
  const parts = want.replace(/^net(coreapp)?/i, '').split(/\s*,\s*|\s+(?=[<>=^~])/).filter(Boolean);
  return parts.every((p) => {
    const m = /^(>=|<=|>|<|=|\^|~)?\s*v?(\d+(?:\.\d+){0,2})/.exec(p.trim());
    if (!m) return true;                                           // unknown syntax: don't claim a mismatch
    const op = m[1] ?? '', t = m[2].split('.').map(Number), n = m[2].split('.').length;
    switch (op) {
      case '>=': return cmp(v, t) >= 0;
      case '>': return cmp(v, t) > 0;
      case '<=': return cmp(v, t) <= 0;
      case '<': return cmp(v, t) < 0;
      case '^': return v[0] === t[0] && cmp(v, t) >= 0;
      case '~': return v[0] === t[0] && (v[1] ?? 0) === (t[1] ?? 0) && cmp(v, t) >= 0;
      default: return t.slice(0, n).every((x, i) => v[i] === x);   // "20" matches 20.x, "3.11" matches 3.11.x
    }
  });
}

export async function audit(root, { llmProbe = true, fetchImpl, tools, gpuProbe } = {}) {
  const [installed, llm, gpu] = await Promise.all([detectTools(tools), llmProbe ? probeLLMs({ fetchImpl }) : Promise.resolve(null), detectGpu(gpuProbe)]);
  const ramGb = Math.round(os.totalmem() / 1e9);
  const requirements = projectRequirements(root).map((r) => {
    const t = installed.find((x) => x.name === r.tool || (r.tool === 'rustc' && x.name === 'rustc'));
    const status = !t ? 'unknown-tool' : !t.installed ? 'missing' : satisfies(t.version, r.want) ? 'ok' : 'version-mismatch';
    return { ...r, installed: t?.version ?? null, status };
  });
  const host = {
    platform: process.platform, os: `${os.type()} ${os.release()}`, osVersion: typeof os.version === 'function' ? os.version() : null, arch: process.arch,
    cpu: os.cpus()[0]?.model?.trim() ?? null, cores: os.cpus().length, ramGb, shell: process.env.SHELL || process.env.ComSpec || null,
    wsl: process.platform === 'linux' && /microsoft/i.test(os.release()), container: fs.existsSync('/.dockerenv'), nodeRuntime: process.version, gpu,
  };
  const picks = llm?.ollama.running ? recommendModels(llm.ollama.models, ramGb, { gpu }) : { quality: llm?.openaiCompatible[0]?.models[0] ?? null, fast: null };
  const rec = llm ? { provider: llm.ollama.running && llm.ollama.models.length ? 'ollama' : llm.openaiCompatible.length ? 'openai-compatible' : 'host', model: picks.quality, fastModel: picks.fast } : null;
  if (rec && rec.provider !== 'host' && gpu.kind === 'none') {
    const small = rec.model && paramsB({ name: rec.model, params: llm.ollama.models.find((m) => m.name === rec.model)?.params }) <= CPU_ONLY_MAX_PARAMS_B;
    rec.note = `No GPU detected: local models run on the CPU and can take minutes per file.${small ? '' : ` No model of ${CPU_ONLY_MAX_PARAMS_B}B parameters or less is installed: pull one (e.g. \`ollama pull qwen2.5-coder:1.5b\`).`} Raise the per-request timeout (\`llm run --timeout 1200\`) or use \`--provider host\` to let the calling AI assistant read the code instead.`;
  }
  return { generatedAt: new Date().toISOString(), root, host, tools: installed, requirements, llm, llmRecommendation: rec };
}

export function toMarkdown(a) {
  const inst = a.tools.filter((t) => t.installed);
  const byCat = {};
  for (const t of inst) (byCat[t.category] ??= []).push(`${t.name} ${t.version}`);
  const icon = { ok: '✅', missing: '❌ missing', 'version-mismatch': '⚠️ version mismatch', 'unknown-tool': 'ℹ️ not probed' };
  return `# Environment & SDK audit

_Generated ${a.generatedAt} by The Reconstructor._

## Host
| Item | Value |
|---|---|
| OS | ${a.host.os} (${a.host.platform}${a.host.wsl ? ', WSL' : ''}${a.host.container ? ', container' : ''}) ${a.host.osVersion ?? ''} |
| Architecture | ${a.host.arch} |
| CPU | ${a.host.cpu} (${a.host.cores} logical cores) |
| RAM | ${a.host.ramGb} GB |
| GPU | ${a.host.gpu?.kind === 'none' || !a.host.gpu ? 'none detected (local LLMs run on the CPU)' : `${a.host.gpu.name}${a.host.gpu.vramGb ? ` (${a.host.gpu.vramGb} GB VRAM)` : ''}`} |
| Shell | ${a.host.shell ?? '—'} |

## Installed SDKs & tools
${Object.entries(byCat).map(([c, l]) => `- **${c}**: ${l.join(', ')}`).join('\n') || '- none detected'}

Not found: ${a.tools.filter((t) => !t.installed).map((t) => t.name).join(', ') || '—'}

## Project requirements vs host
${a.requirements.length ? `| Tool | Required | Source | Installed | Status |\n|---|---|---|---|---|\n${a.requirements.map((r) => `| ${r.tool} | ${r.want} | ${r.source} | ${r.installed ?? '—'} | ${icon[r.status]} |`).join('\n')}` : 'No toolchain requirements detected in the project root.'}

## Local / remote LLM runtimes
${a.llm ? `- Ollama (${a.llm.ollama.url}): ${a.llm.ollama.running ? `running v${a.llm.ollama.version}, ${a.llm.ollama.models.length} model(s): ${a.llm.ollama.models.map((m) => `${m.name}${m.params ? ` (${m.params})` : ''}`).join(', ') || '—'}` : 'not running (start with `ollama serve`)'}
- OpenAI-compatible servers: ${a.llm.openaiCompatible.map((s) => `${s.url} [${s.models.join(', ')}]`).join('; ') || 'none found (LM Studio :1234, llama.cpp :8080, or OPENAI_BASE_URL)'}
- API keys present: ANTHROPIC_API_KEY ${a.llm.anthropicKey ? 'yes' : 'no'}, OPENAI_API_KEY ${a.llm.openaiKey ? 'yes' : 'no'}
- **Recommended**: provider \`${a.llmRecommendation.provider}\`${a.llmRecommendation.model ? `, quality model \`${a.llmRecommendation.model}\`` : ''}${a.llmRecommendation.fastModel && a.llmRecommendation.fastModel !== a.llmRecommendation.model ? `, fast first-pass model \`${a.llmRecommendation.fastModel}\`` : ''}${a.llmRecommendation.provider === 'host' ? ' (no local model available — the calling AI assistant performs the analysis itself)' : ''}${a.llmRecommendation.note ? `\n- ⚠️ ${a.llmRecommendation.note}` : ''}` : 'LLM probe skipped.'}
`;
}

// Run as a CLI? Compare real paths: macOS temp dirs are symlinks (/var → /private/var), Windows has 8.3 short names.
const realPath = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]).toLowerCase() === realPath(fileURLToPath(import.meta.url)).toLowerCase()) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const root = path.resolve(args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? process.cwd());
  const a = await audit(root, { llmProbe: !args.includes('--no-llm-probe') });
  if (args.includes('--json')) { console.log(JSON.stringify(a, null, 2)); process.exit(0); }
  const out = path.resolve(root, opt('--out', '.recon'));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'environment.json'), JSON.stringify(a, null, 2));
  fs.writeFileSync(path.join(out, 'ENVIRONMENT.md'), toMarkdown(a));
  console.log(`✔ ${a.host.os} ${a.host.arch} · ${a.host.cores} cores · ${a.host.ramGb} GB · ${a.tools.filter((t) => t.installed).length}/${a.tools.length} tools found`);
  for (const r of a.requirements.filter((x) => x.status !== 'ok')) console.log(`  ${r.status.padEnd(16)} ${r.tool} (needs ${r.want}, has ${r.installed ?? 'none'}) — ${r.source}`);
  if (a.llmRecommendation) console.log(`  LLM: ${a.llmRecommendation.provider}${a.llmRecommendation.model ? ` · quality ${a.llmRecommendation.model}` : ''}${a.llmRecommendation.fastModel ? ` · fast ${a.llmRecommendation.fastModel}` : ''}`);
  if (a.llmRecommendation?.note) console.log(`  ⚠ ${a.llmRecommendation.note}`);
  console.log(`→ ${path.relative(process.cwd(), path.join(out, 'ENVIRONMENT.md'))}`);
}
