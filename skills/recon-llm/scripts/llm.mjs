#!/usr/bin/env node
// The Reconstructor — LLM coordinator (zero dependencies, Node >= 18).
// Map-reduce code understanding: file chunks → file analyses → module syntheses → system synthesis, with a strict JSON
// schema, content-hash caching (resumable, incremental), secret redaction and a local-first privacy policy.
//
// Providers:
//   ollama      local (default) — OLLAMA_HOST or http://127.0.0.1:11434
//   openai      any OpenAI-compatible server (LM Studio, llama.cpp, vLLM, OpenAI) — OPENAI_BASE_URL, OPENAI_API_KEY
//   anthropic   Anthropic Messages API — ANTHROPIC_API_KEY (ANTHROPIC_BASE_URL to override)
//   host        no API call: writes prompt packets for the calling AI assistant to answer (it writes the JSON results back)
// Cloud providers (openai with a non-local URL, anthropic) send code off the machine and require --allow-cloud.
//
//   node llm.mjs plan     [root]                                   build work units from .recon/structure.json
//   node llm.mjs run      [root] --provider ollama --model qwen2.5-coder:7b [--concurrency 2] [--limit 50] [--allow-cloud]
//                         [--timeout 1200]   per-request seconds (default 300, or RECON_LLM_TIMEOUT); raise it on CPU-only machines
//   node llm.mjs status   [root]                                   coverage report
//   node llm.mjs assemble [root]                                   write .recon/LOGIC.md from all results
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

export const PROMPT_VERSION = 'v2'; // v2: dangerous-API checklist + pre-scan (invalidates v1 cache entries)
const MAX_CHUNK_CHARS = 12000;

// ---------------------------------------------------------------- redaction
const SECRET_RES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b(sk|rk)_live_[A-Za-z0-9]{16,}\b/g, /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/g, /\bAIza[0-9A-Za-z_-]{35}\b/g, /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /(\b(?:password|passwd|pwd|secret|api[_-]?key|token|client[_-]?secret|private[_-]?key)\b["']?\s*[:=]\s*)(["'`])[^"'`\s]{6,}\2/gi,
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}@/gi,
];
// JWT_SECRET = "secret", DB_PASSWORD: 'x', apiToken = `...`: any literal, however short or low-entropy.
const NAMED_SECRET = /(\b\w*(?:secret|password|passwd|token|api_?key|private_?key|_key)\b["']?\s*[:=]\s*)(["'`])[^"'`\n]+\2/gi;
SECRET_RES.push(NAMED_SECRET);
export function redact(text) {
  let n = 0;
  let out = text;
  for (const re of SECRET_RES) {
    out = out.replace(re, (...m) => {
      if (re === NAMED_SECRET && m[0].endsWith(`[REDACTED]${m[2]}`)) return m[0]; // already handled by a stricter rule
      n++;
      if (re.source.startsWith('(\\b(?:password') || re === NAMED_SECRET) return `${m[1]}${m[2]}[REDACTED]${m[2]}`;
      if (re.source.startsWith('(\\b[a-z]')) return `${m[1]}[REDACTED]@`;
      return '[REDACTED]';
    });
  }
  return { text: out, redactions: n };
}

// ---------------------------------------------------------------- chunking
/** Split a file into chunks ≤ maxChars, preferring boundaries at blank lines / top-level declarations. */
export function chunkText(text, maxChars = MAX_CHUNK_CHARS) {
  if (text.length <= maxChars) return [{ start: 1, end: text.split('\n').length, text }];
  const lines = text.split('\n');
  const chunks = [];
  let cur = [], curLen = 0, start = 1;
  const boundary = (l) => !l.trim() || /^(export\s+|public\s+|private\s+|protected\s+|def\s|class\s|func\s|fn\s|function\s|async\s+def|interface\s|struct\s|impl\s|module\s|namespace\s|[A-Z0-9-]+\s+(SECTION|DIVISION)\.)/.test(l);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (curLen + l.length + 1 > maxChars && cur.length && (boundary(l) || curLen > maxChars * 1.2)) {
      chunks.push({ start, end: start + cur.length - 1, text: cur.join('\n') });
      start += cur.length; cur = []; curLen = 0;
    }
    cur.push(l); curLen += l.length + 1;
  }
  if (cur.length) chunks.push({ start, end: start + cur.length - 1, text: cur.join('\n') });
  return chunks;
}

// ---------------------------------------------------------------- prompts
export const FILE_SCHEMA = {
  purpose: 'one or two sentences: what this code is for in the system',
  responsibilities: ['each distinct responsibility'],
  keyElements: [{ name: 'function/class/method/paragraph', kind: 'function|class|method|type|constant|procedure', description: 'what it does, including the inner logic/algorithm', inputs: 'parameters / inputs', outputs: 'return value / outputs', sideEffects: 'I/O, DB, network, global state, files' }],
  dataFlow: 'how data enters, is transformed and leaves this unit',
  stateAndSideEffects: ['state held or mutated; external effects'],
  businessRules: ['domain rules, validations, calculations, thresholds encoded here'],
  errorHandling: 'how errors are detected, propagated, logged or swallowed',
  concurrency: 'threads, async, locks, transactions, or "none"',
  dependencies: { internal: ['internal modules/files used and why'], external: ['libraries/services used and why'] },
  configuration: ['config keys / env vars / constants that change behaviour'],
  patterns: [{ name: 'design pattern or architectural idiom', evidence: 'where/how it appears' }],
  risks: ['bugs, security issues, fragile logic, dead code, tech debt'],
  modernizationNotes: ['what to keep, replace or redesign when modernising'],
};
/** JSON Schema derived from an example-shaped object (strings, string arrays, object arrays, nested objects). */
export function toJsonSchema(example) {
  if (Array.isArray(example)) return { type: 'array', items: toJsonSchema(example[0] ?? '') };
  if (example && typeof example === 'object') {
    const properties = Object.fromEntries(Object.entries(example).map(([k, v]) => [k, toJsonSchema(v)]));
    return { type: 'object', properties, required: Object.keys(properties) };
  }
  return { type: 'string' };
}
export const FILE_JSON_SCHEMA = toJsonSchema(FILE_SCHEMA);

/** Context window sized to the prompt (≈3 chars/token for code) + output budget, rounded up to a power of two. */
export function contextFor(promptChars, maxTokens) {
  const need = Math.ceil(promptChars / 3) + maxTokens + 512;
  let n = 4096;
  while (n < need && n < 32768) n *= 2;
  return n;
}

const SYSTEM_PROMPT = 'You are a principal software architect performing a meticulous structural audit of a codebase for reconstruction and modernization. Describe ONLY what the code actually does; never invent behaviour. If something is unclear, say "unclear". Respond with a single JSON object and nothing else.';

// Deterministic pre-scan: small local models describe pickle/MD5/yaml.load without calling them risky unless told.
export const DANGEROUS_APIS = [
  ['unsafe deserialisation', /\b(pickle\.loads?|cPickle\.loads?|marshal\.loads|yaml\.load\s*\((?![^)]*SafeLoader)|unserialize\s*\(|ObjectInputStream|BinaryFormatter|Marshal\.load)/],
  ['dynamic code execution', /\b(eval|exec)\s*\(|new Function\s*\(|\bloadstring\s*\(/],
  ['shell command built from strings', /\b(os\.system|subprocess\.\w+\([^)]*shell\s*=\s*True|child_process\.exec\b|\bexec\s*\(\s*[`'"][^`'"]*\$\{|Runtime\.getRuntime\(\)\.exec)/],
  ['weak hash', /\b(md5|sha1)\b\s*\(|hashlib\.(md5|sha1)\b|createHash\(\s*['"](md5|sha1)['"]/i],
  ['TLS verification disabled', /verify\s*=\s*False|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED/],
  ['SQL built by string concatenation', /\b(SELECT|INSERT|UPDATE|DELETE)\b[^;\n]{0,80}['"`]\s*(\+|%|\$\{|\.format\()/i],
];
export const dangerousIn = (code) => DANGEROUS_APIS.filter(([, re]) => re.test(code)).map(([name]) => name);

export function filePrompt(unit, code) {
  const flagged = dangerousIn(code);
  return `Analyse this source ${unit.chunks > 1 ? `chunk (${unit.chunk}/${unit.chunks}, lines ${unit.start}-${unit.end}) ` : ''}from the file \`${unit.file}\` (${unit.lang}${unit.module ? `, module \`${unit.module}\`` : ''}).
Known internal imports: ${unit.imports?.length ? unit.imports.join(', ') : 'none'}.
In "risks", always name every dangerous API you see (unsafe deserialisation, eval/exec, shell commands built from strings, MD5/SHA1 for passwords or integrity, disabled TLS verification, SQL built by concatenation) with the line it is on.${flagged.length ? `\nA static pre-scan of this code flagged: ${flagged.join('; ')}. Confirm each in "risks" with its line, or say why it is safe here.` : ''}

Return JSON with exactly these keys (values are descriptions of what to put there):
${JSON.stringify(FILE_SCHEMA, null, 2)}

\`\`\`${unit.lang}
${code}
\`\`\``;
}

export function modulePrompt(module, fileResults) {
  const brief = fileResults.map((r) => ({ file: r.file, purpose: r.analysis.purpose, responsibilities: r.analysis.responsibilities, keyElements: (r.analysis.keyElements ?? []).map((k) => `${k.kind ?? ''} ${k.name}: ${String(k.description ?? '').slice(0, 160)}`), patterns: (r.analysis.patterns ?? []).map((p) => p.name ?? p), businessRules: r.analysis.businessRules, risks: r.analysis.risks }));
  return `These are per-file analyses of the module \`${module}\`. Synthesize the module.
Return JSON with keys: {"purpose": string, "responsibilities": [string], "publicInterface": [string], "internalStructure": string, "dataOwned": [string], "collaborators": [string], "keyFlows": [{"name": string, "steps": [string]}], "patterns": [{"name": string, "evidence": string}], "businessRules": [string], "qualityConcerns": [string], "modernizationNotes": [string]}

${JSON.stringify(brief, null, 1).slice(0, 60000)}`;
}

export function systemPrompt(structureSummary, moduleResults) {
  const brief = moduleResults.map((m) => ({ module: m.module, purpose: m.analysis.purpose, responsibilities: m.analysis.responsibilities, collaborators: m.analysis.collaborators, patterns: (m.analysis.patterns ?? []).map((p) => p.name ?? p), concerns: m.analysis.qualityConcerns }));
  return `Synthesize the whole system from its structure and module analyses.
Return JSON with keys: {"systemPurpose": string, "architectureStyle": string, "layers": [{"name": string, "modules": [string], "role": string}], "keyFlows": [{"name": string, "steps": [string]}], "crossCuttingConcerns": [string], "technologyStack": [string], "designPatterns": [{"name": string, "where": string}], "risks": [string], "modernizationOptions": [{"option": string, "benefits": string, "costs": string}]}

STRUCTURE:
${JSON.stringify(structureSummary, null, 1).slice(0, 20000)}

MODULES:
${JSON.stringify(brief, null, 1).slice(0, 50000)}`;
}

// ---------------------------------------------------------------- JSON handling
export function extractJson(text) {
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < candidate.length; i++) {
    const c = candidate[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(candidate.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

// ---------------------------------------------------------------- providers
const isLocalUrl = (u) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[\w-]+\.local\b|host\.docker\.internal)/i.test(u);

export function makeProvider({ provider = 'ollama', model, allowCloud = false, fetchImpl = globalThis.fetch, timeoutMs = 300000, numCtx = 8192, ollamaFormat = process.env.RECON_OLLAMA_FORMAT ?? 'none' } = {}) {
  const post = async (url, body, headers = {}) => {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`${provider} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  };
  if (provider === 'ollama') {
    const base = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
    const url = base.startsWith('http') ? base : `http://${base}`;
    if (!isLocalUrl(url) && !allowCloud) throw new Error(`OLLAMA_HOST ${url} is not local — pass --allow-cloud to send code there`);
    let schemaSupported = true;
    return { name: 'ollama', model, local: isLocalUrl(url), async chat(system, user, { schema, maxTokens = 2048 } = {}) {
      // Performance notes (measured on Ollama 0.23, RTX 4060, qwen2.5-coder:1.5b, real file prompt):
      //   no format (JSON requested in the prompt): 8.3 s  · format "json": 135.6 s · JSON-schema format: slower still.
      // Grammar-constrained sampling dominates runtime, so the default asks for JSON in the prompt and relies on
      // extractJson() + one repair retry. Opt in with RECON_OLLAMA_FORMAT=json|schema for weak models that drift.
      // One num_ctx per run avoids model reloads; keep_alive keeps the model resident; num_predict caps runaway output.
      const body = (format) => ({ model, stream: false, ...(format ? { format } : {}), keep_alive: '30m', options: { temperature: 0.1, num_predict: maxTokens, num_ctx: numCtx }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
      if (ollamaFormat === 'schema' && schema && schemaSupported) {
        try { return (await post(`${url}/api/chat`, body(schema))).message?.content ?? ''; }
        catch (e) { if (!/HTTP 400/.test(e.message)) throw e; schemaSupported = false; }   // older Ollama: fall back
      }
      return (await post(`${url}/api/chat`, body(ollamaFormat === 'json' || ollamaFormat === 'schema' ? 'json' : undefined))).message?.content ?? '';
    } };
  }
  if (provider === 'openai') {
    const base = (process.env.OPENAI_BASE_URL || 'http://127.0.0.1:1234/v1').replace(/\/$/, '');
    if (!isLocalUrl(base) && !allowCloud) throw new Error(`${base} is a cloud endpoint — pass --allow-cloud to send code off this machine`);
    const headers = process.env.OPENAI_API_KEY ? { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } : {};
    return { name: 'openai', model, local: isLocalUrl(base), async chat(system, user, { maxTokens = 2048 } = {}) {
      const j = await post(`${base}/chat/completions`, { model, temperature: 0.1, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, headers);
      return j.choices?.[0]?.message?.content ?? '';
    } };
  }
  if (provider === 'anthropic') {
    const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
    if (!isLocalUrl(base) && !allowCloud) throw new Error('anthropic is a cloud provider — pass --allow-cloud to send code off this machine');
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
    return { name: 'anthropic', model: model || 'claude-sonnet-5', local: false, async chat(system, user, { maxTokens = 4096 } = {}) {
      const j = await post(`${base}/v1/messages`, { model: model || 'claude-sonnet-5', max_tokens: maxTokens, temperature: 0.1, system, messages: [{ role: 'user', content: user }] },
        { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' });
      return (j.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    } };
  }
  if (provider === 'host') return { name: 'host', model: 'host-assistant', local: true, host: true };
  throw new Error(`Unknown provider ${provider} (ollama | openai | anthropic | host)`);
}

async function askJson(p, user, opts = {}) {
  let raw = await p.chat(SYSTEM_PROMPT, user, opts);
  let json = extractJson(raw);
  if (!json) { raw = await p.chat(SYSTEM_PROMPT, `${user}\n\nYour previous answer was not valid JSON. Reply with ONE valid JSON object only.`, opts); json = extractJson(raw); }
  return { json, raw };
}

// ---------------------------------------------------------------- paths & cache
const P = (root) => {
  const dir = path.join(root, '.recon', 'llm');
  return { dir, plan: path.join(dir, 'plan.json'), files: path.join(dir, 'files'), modules: path.join(dir, 'modules'), system: path.join(dir, 'system.json'), packets: path.join(dir, 'packets'), cache: path.join(dir, 'cache'), structure: path.join(root, '.recon', 'structure.json') };
};
const safe = (s) => s.replace(/[^A-Za-z0-9._-]+/g, '__').slice(0, 180);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 2)); };

// ---------------------------------------------------------------- plan
export function plan(root, { includeTests = true, maxChunkChars = MAX_CHUNK_CHARS } = {}) {
  const p = P(root);
  const structure = readJson(p.structure);
  if (!structure) throw new Error(`Missing ${p.structure} — run the structural mapper (map.mjs) first`);
  const units = [];
  let redactions = 0;
  for (const f of structure.files) {
    if (!includeTests && f.test) continue;
    let text;
    try { text = fs.readFileSync(path.join(root, f.file), 'utf8'); } catch { continue; }
    const chunks = chunkText(text, maxChunkChars);
    chunks.forEach((c, i) => {
      const r = redact(c.text);
      redactions += r.redactions;
      units.push({ id: `${f.file}#${i + 1}`, file: f.file, lang: f.lang, module: f.module, imports: f.imports, chunk: i + 1, chunks: chunks.length, start: c.start, end: c.end, hash: sha(r.text), chars: r.text.length });
    });
  }
  // Order: highest fan-in (foundational) files first within each module, largest modules first.
  const weight = new Map(structure.files.map((f) => [f.file, f.fanIn ?? 0]));
  units.sort((a, b) => a.module.localeCompare(b.module) || (weight.get(b.file) ?? 0) - (weight.get(a.file) ?? 0) || a.file.localeCompare(b.file) || a.chunk - b.chunk);
  const out = { generatedAt: new Date().toISOString(), promptVersion: PROMPT_VERSION, units, totals: { files: new Set(units.map((u) => u.file)).size, units: units.length, chars: units.reduce((s, u) => s + u.chars, 0), redactions } };
  writeJson(p.plan, out);
  return out;
}

function unitCode(root, u) {
  const text = fs.readFileSync(path.join(root, u.file), 'utf8');
  const lines = text.split('\n').slice(u.start - 1, u.end).join('\n');
  return redact(lines).text;
}

function mergeChunkAnalyses(list) {
  if (list.length === 1) return list[0];
  const merged = {};
  for (const a of list) for (const [k, v] of Object.entries(a ?? {})) {
    if (Array.isArray(v)) merged[k] = [...(merged[k] ?? []), ...v];
    else if (v && typeof v === 'object') { merged[k] ??= {}; for (const [kk, vv] of Object.entries(v)) merged[k][kk] = Array.isArray(vv) ? [...(merged[k][kk] ?? []), ...vv] : vv; }
    else if (typeof v === 'string') merged[k] = merged[k] ? `${merged[k]} ${v}` : v;
  }
  return merged;
}

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.max(1, n) }, async () => { while (i < items.length) { const idx = i++; await fn(items[idx], idx); } });
  await Promise.all(workers);
}

// ---------------------------------------------------------------- run
export async function run(root, opts = {}) {
  // timeoutMs: per request. CPU-only laptops can need well over the 5-minute default for one unit (--timeout / RECON_LLM_TIMEOUT).
  const { provider = 'ollama', model, concurrency = 2, limit = Infinity, allowCloud = false, fetchImpl, log = () => {}, timeoutMs = 300000 } = opts;
  const p = P(root);
  const planData = readJson(p.plan) ?? plan(root);
  // One context size for the whole run (largest chunk + prompt template + output budget) — avoids model reloads.
  const maxChars = Math.max(0, ...planData.units.map((u) => u.chars));
  const numCtx = Math.max(8192, contextFor(maxChars + 4000, 4096));
  const prov = makeProvider({ provider, model, allowCloud, fetchImpl, numCtx, timeoutMs });
  if (!prov.host && !model && provider !== 'anthropic') throw new Error('--model is required (see ENVIRONMENT.md for the recommended local model)');
  const stats = { analysed: 0, cached: 0, failed: 0, packets: 0 };

  // 1. file units
  const todo = planData.units.slice(0, limit === Infinity ? undefined : limit);
  const results = new Map();
  if (prov.host) {
    for (const u of todo) {
      const target = path.join(p.files, `${safe(u.id)}.json`);
      if (fs.existsSync(target)) { stats.cached++; continue; }
      fs.mkdirSync(p.packets, { recursive: true });
      fs.writeFileSync(path.join(p.packets, `${safe(u.id)}.md`), `# Analysis packet — ${u.id}\n\nWrite the JSON answer to: \`${path.relative(root, target).split(path.sep).join('/')}\` as {"unit": ${JSON.stringify(u.id)}, "file": ${JSON.stringify(u.file)}, "analysis": <JSON object>}\n\n## System\n${SYSTEM_PROMPT}\n\n## Task\n${filePrompt(u, unitCode(root, u))}\n`);
      stats.packets++;
    }
    log(`host mode: ${stats.packets} packets written to ${path.relative(root, p.packets)} (${stats.cached} already answered)`);
    return { stats, host: true };
  }
  const started = Date.now(); let estimated = false;
  await pool(todo, concurrency, async (u) => {
    const target = path.join(p.files, `${safe(u.id)}.json`);
    const cacheKey = sha(`${prov.name}|${prov.model}|${PROMPT_VERSION}|${u.hash}`);
    const cacheFile = path.join(p.cache, `${cacheKey}.json`);
    const cached = readJson(cacheFile);
    if (cached) { writeJson(target, { ...cached, unit: u.id, file: u.file, module: u.module }); results.set(u.id, cached); stats.cached++; return; }
    try {
      const { json, raw } = await askJson(prov, filePrompt(u, unitCode(root, u)), { schema: FILE_JSON_SCHEMA, maxTokens: 2048 });
      const rec = { unit: u.id, file: u.file, module: u.module, chunk: u.chunk, chunks: u.chunks, provider: prov.name, model: prov.model, promptVersion: PROMPT_VERSION, analysedAt: new Date().toISOString(), analysis: json, error: json ? null : 'invalid JSON from model', raw: json ? undefined : raw.slice(0, 4000) };
      writeJson(target, rec);
      if (json) { writeJson(cacheFile, rec); stats.analysed++; } else stats.failed++;
      results.set(u.id, rec);
      log(`${json ? '✔' : '✖'} ${u.id}`);
      if (!estimated) {
        // After the first real answer, tell the user how long the whole run will take at this speed.
        estimated = true;
        const perUnit = Date.now() - started;
        const left = todo.length - stats.cached - 1;
        if (left > 0) log(`  ≈ ${Math.round((perUnit * left) / Math.max(1, concurrency) / 60000)} min left for ${left} units at this speed (${Math.round(perUnit / 1000)} s per unit). Slow? Use a smaller model or --provider host.`);
      }
    } catch (e) { stats.failed++; log(`✖ ${u.id}: ${e.message}`); writeJson(target, { unit: u.id, file: u.file, module: u.module, error: e.message }); }
  });

  // 2. module synthesis (only when every unit of the module has an analysis)
  const all = loadFileResults(root);
  const byModule = new Map();
  for (const r of all) (byModule.get(r.module) ?? byModule.set(r.module, []).get(r.module)).push(r);
  const moduleDone = [];
  for (const [module, list] of byModule) {
    const expected = planData.units.filter((u) => u.module === module).length;
    const ok = list.filter((r) => r.analysis);
    if (ok.length < expected) continue;
    const target = path.join(p.modules, `${safe(module)}.json`);
    const key = sha(`${prov.name}|${prov.model}|${PROMPT_VERSION}|module|${ok.map((r) => sha(JSON.stringify(r.analysis))).join(',')}`);
    const prev = readJson(target);
    if (prev?.key === key) { moduleDone.push(prev); continue; }
    try {
      const { json } = await askJson(prov, modulePrompt(module, byFile(ok)), { maxTokens: 3072 });
      const rec = { module, key, provider: prov.name, model: prov.model, analysis: json ?? {}, error: json ? null : 'invalid JSON' };
      writeJson(target, rec); moduleDone.push(rec); log(`${json ? '✔' : '✖'} module ${module}`);
    } catch (e) { log(`✖ module ${module}: ${e.message}`); }
  }

  // 3. system synthesis (when all modules are done)
  if (moduleDone.length && moduleDone.length === byModuleCount(planData)) {
    const structure = readJson(p.structure);
    const summary = { name: structure.name, totals: structure.totals, languages: structure.languages, modules: structure.modules.map((m) => ({ module: m.module, loc: m.loc, fanIn: m.fanIn, fanOut: m.fanOut })), moduleEdges: structure.moduleEdges.slice(0, 80), entryPoints: structure.entryPoints, endpoints: structure.endpoints.length, models: structure.models.map((m) => m.name), patterns: structure.patterns.map((x) => x.pattern) };
    const key = sha(`${prov.name}|${prov.model}|${PROMPT_VERSION}|system|${moduleDone.map((m) => m.key).sort().join(',')}|${sha(JSON.stringify(summary))}`);
    if (readJson(p.system)?.key === key) return { stats };                 // unchanged inputs: reuse the synthesis
    try {
      const { json } = await askJson(prov, systemPrompt(summary, moduleDone), { maxTokens: 4096 });
      writeJson(p.system, { key, provider: prov.name, model: prov.model, analysis: json ?? {}, error: json ? null : 'invalid JSON' });
      log(`${json ? '✔' : '✖'} system synthesis`);
    } catch (e) { log(`✖ system: ${e.message}`); }
  }
  return { stats };
}

const byModuleCount = (planData) => new Set(planData.units.map((u) => u.module)).size;
function byFile(results) {
  const m = new Map();
  for (const r of results) (m.get(r.file) ?? m.set(r.file, []).get(r.file)).push(r);
  return [...m].map(([file, rs]) => ({ file, analysis: mergeChunkAnalyses(rs.sort((a, b) => (a.chunk ?? 1) - (b.chunk ?? 1)).map((r) => r.analysis)) }));
}
export function loadFileResults(root) {
  const d = P(root).files;
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(d, f))).filter(Boolean);
}

// ---------------------------------------------------------------- status & assemble
export function status(root) {
  const p = P(root);
  const planData = readJson(p.plan);
  if (!planData) return { planned: 0 };
  const res = loadFileResults(root);
  const ok = new Set(res.filter((r) => r.analysis).map((r) => r.unit));
  const failed = res.filter((r) => !r.analysis).map((r) => r.unit);
  const files = new Set(planData.units.map((u) => u.file));
  const filesDone = [...files].filter((f) => planData.units.filter((u) => u.file === f).every((u) => ok.has(u.id)));
  const modules = fs.existsSync(p.modules) ? fs.readdirSync(p.modules).length : 0;
  return { planned: planData.units.length, analysed: ok.size, failed, filesTotal: files.size, filesDone: filesDone.length, coveragePct: Math.round((ok.size / Math.max(1, planData.units.length)) * 1000) / 10, modules, modulesTotal: byModuleCount(planData), system: fs.existsSync(p.system), missing: planData.units.filter((u) => !ok.has(u.id)).map((u) => u.id) };
}

/** Models sometimes return arrays/objects where a string was requested — normalise for display. */
export const txt = (v, d = '—') => (v === undefined || v === null || v === '' ? d : Array.isArray(v) ? v.map((x) => txt(x, '')).filter(Boolean).join('; ') : typeof v === 'object' ? Object.values(v).map((x) => txt(x, '')).filter(Boolean).join('; ') : String(v));
const list = (a) => (Array.isArray(a) && a.length
  ? a.map((x) => `- ${typeof x === 'string' ? x : x?.name ? `**${txt(x.name)}**${x.evidence || x.where ? ` — ${txt(x.evidence ?? x.where)}` : ''}` : txt(x)}`).join('\n')
  : typeof a === 'string' && a ? `- ${a}` : '- —');
export function assemble(root) {
  const p = P(root);
  const st = status(root);
  // No plan: nothing to report (this used to print "undefined% coverage"). A plan with no answers yet still yields a
  // skeleton that lists every unit still to analyse, which the `all` pipeline relies on.
  if (!st.planned) throw new Error('nothing to assemble: run `llm plan` and then `llm run` first');
  const results = byFile(loadFileResults(root).filter((r) => r.analysis));
  const modules = fs.existsSync(p.modules) ? fs.readdirSync(p.modules).map((f) => readJson(path.join(p.modules, f))).filter(Boolean) : [];
  const sys = readJson(p.system);
  const fileByModule = new Map();
  const structure = readJson(p.structure);
  const modOf = new Map((structure?.files ?? []).map((f) => [f.file, f.module]));
  for (const r of results) { const m = modOf.get(r.file) ?? '(root)'; (fileByModule.get(m) ?? fileByModule.set(m, []).get(m)).push(r); }
  const s = sys?.analysis ?? {};
  const md = `# Logic & behaviour audit

_Generated ${new Date().toISOString()} by The Reconstructor from LLM analyses (${st.analysed}/${st.planned} units, ${st.coveragePct}% coverage; ${st.modules}/${st.modulesTotal} modules; system synthesis: ${st.system ? 'yes' : 'no'}). Every statement should be spot-checked against the code before it is relied on._

## System
${s.systemPurpose ? `**Purpose:** ${txt(s.systemPurpose)}\n\n**Architecture style:** ${txt(s.architectureStyle)}\n\n### Layers\n${(s.layers ?? []).map((l) => `- **${l.name}** (${(l.modules ?? []).join(', ')}): ${txt(l.role)}`).join('\n') || '- —'}\n\n### Key flows\n${(s.keyFlows ?? []).map((f) => `**${f.name}**\n${(f.steps ?? []).map((x, i) => `${i + 1}. ${x}`).join('\n')}`).join('\n\n') || '—'}\n\n### Cross-cutting concerns\n${list(s.crossCuttingConcerns)}\n\n### Design patterns\n${list(s.designPatterns)}\n\n### Risks\n${list(s.risks)}\n\n### Modernization options\n${(s.modernizationOptions ?? []).map((o) => `- **${o.option}** — benefits: ${txt(o.benefits)}; costs: ${txt(o.costs)}`).join('\n') || '- —'}` : 'System synthesis not yet available (all modules must be analysed first).'}

${[...fileByModule].sort((a, b) => a[0].localeCompare(b[0])).map(([m, files]) => {
    const mod = modules.find((x) => x.module === m)?.analysis ?? {};
    return `## Module \`${m}\`
${mod.purpose ? `**Purpose:** ${txt(mod.purpose)}\n\n**Responsibilities**\n${list(mod.responsibilities)}\n\n**Public interface**\n${list(mod.publicInterface)}\n\n**Internal structure:** ${txt(mod.internalStructure)}\n\n**Data owned**\n${list(mod.dataOwned)}\n\n**Collaborators**\n${list(mod.collaborators)}\n\n**Business rules**\n${list(mod.businessRules)}\n\n**Quality concerns**\n${list(mod.qualityConcerns)}\n\n**Modernization notes**\n${list(mod.modernizationNotes)}\n` : '_Module synthesis pending._\n'}
${files.sort((a, b) => a.file.localeCompare(b.file)).map(({ file, analysis: a }) => `### \`${file}\`
${txt(a.purpose, '')}

| Element | Kind | Logic | Inputs → Outputs | Side effects |
|---|---|---|---|---|
${(a.keyElements ?? []).map((k) => `| \`${k.name}\` | ${k.kind ?? ''} | ${String(k.description ?? '').replace(/\|/g, '/').replace(/\n/g, ' ')} | ${String(k.inputs ?? '').replace(/\|/g, '/')} → ${String(k.outputs ?? '').replace(/\|/g, '/')} | ${String(k.sideEffects ?? '').replace(/\|/g, '/')} |`).join('\n') || '| — | | | | |'}

- **Data flow:** ${txt(a.dataFlow)}
- **Business rules:** ${txt(a.businessRules)}
- **Error handling:** ${txt(a.errorHandling)} · **Concurrency:** ${txt(a.concurrency)}
- **Config:** ${txt(a.configuration)}
- **Patterns:** ${(a.patterns ?? []).map((x) => x.name ?? x).join(', ') || '—'}
- **Risks:** ${txt(a.risks)}
`).join('\n')}`;
  }).join('\n')}
${st.missing?.length ? `\n## Not yet analysed (${st.missing.length})\n${st.missing.slice(0, 200).map((u) => `- ${u}`).join('\n')}\n` : ''}`;
  fs.mkdirSync(path.join(root, '.recon'), { recursive: true });
  fs.writeFileSync(path.join(root, '.recon', 'LOGIC.md'), md);
  return st;
}

// ---------------------------------------------------------------- CLI
// Run as a CLI? Compare real paths: macOS temp dirs are symlinks (/var → /private/var), Windows has 8.3 short names.
const realPath = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]).toLowerCase() === realPath(fileURLToPath(import.meta.url)).toLowerCase()) {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  const opt = (n, d) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : d; };
  const root = path.resolve(rest.find((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--')) ?? process.cwd());
  try {
    if (cmd === 'plan') {
      const pl = plan(root, { includeTests: !rest.includes('--no-tests') });
      console.log(`✔ ${pl.totals.units} units from ${pl.totals.files} files (${Math.round(pl.totals.chars / 4000)}k tokens approx.), ${pl.totals.redactions} secrets redacted → .recon/llm/plan.json`);
    } else if (cmd === 'run') {
      const timeoutS = Number(opt('--timeout', process.env.RECON_LLM_TIMEOUT ?? 300));
      if (!Number.isFinite(timeoutS) || timeoutS <= 0) throw new Error('--timeout must be a number of seconds > 0');
      const r = await run(root, { provider: opt('--provider', 'ollama'), model: opt('--model', process.env.RECON_MODEL), concurrency: Number(opt('--concurrency', 2)), limit: rest.includes('--limit') ? Number(opt('--limit')) : Infinity, allowCloud: rest.includes('--allow-cloud'), timeoutMs: timeoutS * 1000, log: (m) => console.log(m) });
      console.log(JSON.stringify(r.stats));
      const st = assemble(root);
      console.log(`coverage ${st.coveragePct}% (${st.analysed}/${st.planned}) · modules ${st.modules}/${st.modulesTotal} · system ${st.system ? 'yes' : 'no'} → .recon/LOGIC.md`);
    } else if (cmd === 'status') {
      const st = status(root);
      console.log(JSON.stringify({ ...st, missing: st.missing?.slice(0, 20) }, null, 2));
    } else if (cmd === 'assemble') {
      const st = assemble(root);
      console.log(st.analysed
        ? `✔ .recon/LOGIC.md (${st.coveragePct}% coverage, ${st.analysed}/${st.planned} units)`
        : `! .recon/LOGIC.md is a skeleton: 0/${st.planned} units analysed. Run \`llm run\` (or answer the host packets), then assemble again.`);
    } else {
      console.log('Usage: node llm.mjs <plan|run|status|assemble> [root] [--provider ollama|openai|anthropic|host] [--model name] [--concurrency 2] [--limit N] [--timeout seconds] [--allow-cloud] [--no-tests]');
    }
  } catch (e) { console.error(e.message); process.exit(1); }
}
