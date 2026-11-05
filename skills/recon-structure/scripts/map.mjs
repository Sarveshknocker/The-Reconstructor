#!/usr/bin/env node
// The Reconstructor — structural mapper (zero dependencies, Node >= 18).
// Builds a resolved internal dependency graph and a structural inventory of a codebase:
// languages & LOC, modules, entry points, symbols, API endpoints, data models, environment/config keys,
// external dependencies, design-pattern signals, complexity, git churn hotspots, dependency cycles and orphans.
// Heuristic (regex-based) by design: it covers many languages without toolchains. The AI verifies findings by reading code.
// Usage: node map.mjs [projectRoot] [--out .recon] [--module-depth 2] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

export const IGNORE_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'bin', 'obj', 'target', '.next', '.nuxt', '.svelte-kit',
  '.output', '.turbo', '.cache', 'coverage', 'vendor', '.venv', 'venv', 'env', '__pycache__', '.mypy_cache', '.pytest_cache', '.gradle', '.idea', '.vs',
  '.vscode', 'Pods', 'DerivedData', '.dart_tool', '.recon', '.recon-kit', '.claude', '.cursor', '.windsurf', '.clinerules', '.terraform', 'bower_components',
  'packages', 'site-packages', '.expo', '.parcel-cache', 'storybook-static', 'public/build']);

export const LANGS = {
  javascript: /\.(m|c)?jsx?$/i, typescript: /\.(m|c)?tsx?$/i, python: /\.pyw?$/i, go: /\.go$/i, java: /\.java$/i, kotlin: /\.kts?$/i, csharp: /\.cs$/i,
  rust: /\.rs$/i, php: /\.php$/i, ruby: /\.rb$/i, c: /\.(c|h)$/i, cpp: /\.(cc|cpp|cxx|hpp|hh|hxx|ino)$/i, swift: /\.swift$/i, dart: /\.dart$/i,
  scala: /\.scala$/i, vb: /\.(vb|bas|cls|frm)$/i, cobol: /\.(cbl|cob|cpy)$/i, fortran: /\.(f|for|f90|f95)$/i, pascal: /\.(pas|dpr)$/i,
  perl: /\.(pl|pm)$/i, lua: /\.lua$/i, shell: /\.(sh|bash|ps1|bat|cmd)$/i, sql: /\.sql$/i, vue: /\.vue$/i, svelte: /\.svelte$/i,
  // schema languages: parsed for data models / API contracts
  prisma: /\.prisma$/i, graphql: /\.(graphql|gql)$/i, protobuf: /\.proto$/i,
};
const langOf = (f) => Object.entries(LANGS).find(([, re]) => re.test(f))?.[0] ?? null;
const TEST_RE = /(^|\/)(__tests__|tests?|spec|specs|test_\w+\.py$)|\.(test|spec)\.\w+$|_test\.(go|py|rb)$|Tests?\.(cs|java|kt)$/i;
// Files that describe code rather than being the product: their endpoints and models must not land in the API spec.
const NON_PRODUCT_RE = /(^|\/)(fixtures?|templates?|examples?|samples?|mocks?|__mocks__|demos?|testdata)\//i;
const isNonProduct = (f) => TEST_RE.test(f) || NON_PRODUCT_RE.test(f);
const GENERATED_RE = /(\.min\.(js|css)$|\.generated\.|\.g\.dart$|\.pb\.go$|_pb2\.py$|\.designer\.cs$|(^|\/)migrations?\/\d)/i;

function walk(root, dir = root, acc = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (e.isDirectory()) { if (!IGNORE_DIRS.has(e.name) && !IGNORE_DIRS.has(rel)) walk(root, full, acc); }
    else acc.push(rel);
    if (acc.length > 60000) break;
  }
  return acc;
}
const read = (root, rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return ''; } };
const uniq = (a) => [...new Set(a)];
const dedupe = (items, key) => [...new Map(items.map((x) => [key(x), x])).values()];

// ---------------------------------------------------------------- import extraction
const IMPORT_RES = {
  javascript: [/\bimport\s+(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/g, /\bexport\s+[\w*{}\s,$]*\s+from\s+['"]([^'"]+)['"]/g, /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g],
  // names: a parenthesised (possibly multi-line) list, or the rest of the line — never the following lines
  python: [/^\s*from\s+([.\w]+)\s+import\s+(\([^)]*\)|[\w*, \t]+)/gm, /^\s*import\s+([\w.]+(?:[ \t]*,[ \t]*[\w.]+)*)/gm],
  go: [/^\s*import\s+(?:\w+\s+)?"([^"]+)"/gm, /^\s*(?:\w+\s+)?"([^"]+)"\s*$/gm],
  java: [/^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;/gm], kotlin: [/^\s*import\s+([\w.]+)/gm], scala: [/^\s*import\s+([\w.]+)/gm],
  csharp: [/^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm],
  rust: [/^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm, /^\s*(?:pub\s+)?use\s+((?:crate|super|self)(?:::\w+)+)/gm],
  php: [/^\s*use\s+([\w\\]+)(?:\s+as\s+\w+)?\s*;/gm, /\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/g],
  ruby: [/^\s*require_relative\s+['"]([^'"]+)['"]/gm, /^\s*require\s+['"]([^'"]+)['"]/gm],
  c: [/^\s*#\s*include\s+"([^"]+)"/gm], cpp: [/^\s*#\s*include\s+"([^"]+)"/gm],
  swift: [/^\s*import\s+(\w+)/gm], dart: [/^\s*import\s+['"]([^'"]+)['"]/gm],
  cobol: [/^\s*COPY\s+([\w-]+)/gim, /\bCALL\s+['"]([\w-]+)['"]/gim],
  vb: [/^\s*Imports\s+([\w.]+)/gim],
};
IMPORT_RES.typescript = IMPORT_RES.javascript; IMPORT_RES.vue = IMPORT_RES.javascript; IMPORT_RES.svelte = IMPORT_RES.javascript;

function extractImports(lang, text) {
  const res = IMPORT_RES[lang];
  if (!res) return [];
  const out = [];
  if (lang === 'go') {
    const blocks = [...text.matchAll(/import\s*\(([\s\S]*?)\)/g)].map((m) => m[1]).join('\n');
    for (const m of blocks.matchAll(/"([^"]+)"/g)) out.push(m[1]);
    for (const m of text.matchAll(/^\s*import\s+(?:\w+\s+)?"([^"]+)"/gm)) out.push(m[1]);
    return uniq(out);
  }
  for (const re of res) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (lang === 'python' && re.source.startsWith('^\\s*from')) {
        out.push(m[1]);
        if (/^\.+$/.test(m[1])) for (const n of m[2].replace(/[()]/g, '').split(',')) out.push(m[1] + n.trim().split(/\s+as\s+/)[0]); // from . import a, b
      } else if (lang === 'python') out.push(...m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]));
      else out.push(m[1]);
    }
  }
  return uniq(out.filter(Boolean));
}

// ---------------------------------------------------------------- resolution
function buildResolver(root, files) {
  const set = new Set(files);
  const byBase = new Map();
  for (const f of files) { const b = path.posix.basename(f).toLowerCase(); (byBase.get(b) ?? byBase.set(b, []).get(b)).push(f); }
  // `require('..')` from test/ normalises to "." (and '../' to "./"): look for "index.js", not "./index.js".
  const tryExt = (p, exts) => {
    const base = p.replace(/\/+$/, '') || '.';
    for (const e of exts) { const c = (base + e).replace(/^\.\//, ''); if (set.has(c)) return c; }
    return null;
  };
  const JS_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs'];

  // tsconfig/jsconfig paths (e.g. "@/*": ["src/*"])
  const aliases = [];
  for (const cfg of ['tsconfig.json', 'jsconfig.json', 'tsconfig.base.json']) {
    try {
      const raw = read(root, cfg).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/,(\s*[}\]])/g, '$1');
      if (!raw.trim()) continue;
      const co = JSON.parse(raw).compilerOptions ?? {};
      const base = co.baseUrl ?? '.';
      for (const [k, v] of Object.entries(co.paths ?? {})) aliases.push([k.replace(/\*$/, ''), path.posix.join(base, String(v[0]).replace(/\*$/, ''))]);
      if (co.baseUrl) aliases.push(['', co.baseUrl]);
    } catch {}
  }
  const goMod = /^module\s+(\S+)/m.exec(read(root, 'go.mod'))?.[1];
  const pyRoots = ['', 'src/', 'app/', 'lib/'].filter((r) => r === '' || fs.existsSync(path.join(root, r)));

  // Java/Kotlin/Scala: fully-qualified name → file; C#: namespace → files
  const fq = new Map(), ns = new Map(), phpClass = new Map();
  for (const f of files) {
    const lang = langOf(f);
    if (['java', 'kotlin', 'scala'].includes(lang)) {
      const pkg = /^\s*package\s+([\w.]+)/m.exec(read(root, f))?.[1];
      const cls = path.posix.basename(f).replace(/\.\w+$/, '');
      if (pkg) fq.set(`${pkg}.${cls}`, f);
    } else if (lang === 'csharp') {
      for (const m of read(root, f).matchAll(/^\s*namespace\s+([\w.]+)/gm)) (ns.get(m[1]) ?? ns.set(m[1], []).get(m[1])).push(f);
    } else if (lang === 'php') {
      const t = read(root, f);
      const n = /^\s*namespace\s+([\w\\]+)\s*;/m.exec(t)?.[1];
      const c = /\b(?:class|interface|trait|enum)\s+(\w+)/.exec(t)?.[1];
      if (c) phpClass.set(n ? `${n}\\${c}` : c, f);
    }
  }

  return function resolve(from, spec, lang) {
    const dir = path.posix.dirname(from);
    switch (lang) {
      case 'javascript': case 'typescript': case 'vue': case 'svelte': {
        if (spec.startsWith('.')) return tryExt(path.posix.normalize(path.posix.join(dir, spec)), JS_EXT) ?? tryExt(path.posix.normalize(path.posix.join(dir, spec)).replace(/\.(m|c)?js$/, ''), JS_EXT);
        for (const [a, target] of aliases) if (a && spec.startsWith(a)) return tryExt(path.posix.normalize(path.posix.join(target, spec.slice(a.length))), JS_EXT);
        const bare = aliases.find(([a]) => a === '');
        if (bare) return tryExt(path.posix.normalize(path.posix.join(bare[1], spec)), JS_EXT);
        return null;
      }
      case 'python': {
        if (spec.startsWith('.')) {
          const up = spec.match(/^\.+/)[0].length;
          let base = dir;
          for (let i = 1; i < up; i++) base = path.posix.dirname(base);
          const rest = spec.slice(up).replace(/\./g, '/');
          const p = path.posix.normalize(path.posix.join(base, rest));
          return tryExt(p, ['.py', '/__init__.py']);
        }
        const p = spec.replace(/\./g, '/');
        for (const r of pyRoots) { const hit = tryExt(r + p, ['.py', '/__init__.py']); if (hit) return hit; }
        // "import pkg.mod.func" style — try parent
        const parent = p.split('/').slice(0, -1).join('/');
        for (const r of pyRoots) { const hit = parent && tryExt(r + parent, ['.py', '/__init__.py']); if (hit) return hit; }
        return null;
      }
      case 'go': {
        if (!goMod || !spec.startsWith(goMod)) return null;
        const d = spec.slice(goMod.length).replace(/^\//, '');
        const hit = files.find((f) => path.posix.dirname(f) === (d || '.') && f.endsWith('.go') && !f.endsWith('_test.go'));
        return hit ?? null;                                   // package → one representative file; module graph aggregates by dir
      }
      case 'java': case 'kotlin': case 'scala': return fq.get(spec) ?? null;
      case 'csharp': { const hits = ns.get(spec); return hits?.[0] ?? null; }
      case 'rust': {
        if (/^\w+$/.test(spec)) { // mod x;
          const base = path.posix.basename(from) === 'mod.rs' || path.posix.basename(from) === 'lib.rs' || path.posix.basename(from) === 'main.rs' ? dir : path.posix.join(dir, path.posix.basename(from, '.rs'));
          return tryExt(path.posix.join(base, spec), ['.rs', '/mod.rs']);
        }
        const parts = spec.split('::');
        let base = parts[0] === 'crate' ? (files.find((f) => /(^|\/)src\/(lib|main)\.rs$/.test(f))?.replace(/\/(lib|main)\.rs$/, '') ?? 'src') : parts[0] === 'super' ? path.posix.dirname(dir) : dir;
        for (let n = parts.length - 1; n >= 1; n--) { const hit = tryExt(path.posix.join(base, ...parts.slice(1, n + 1)), ['.rs', '/mod.rs']); if (hit) return hit; }
        return null;
      }
      case 'php': {
        if (spec.includes('/') || spec.endsWith('.php')) return tryExt(path.posix.normalize(path.posix.join(dir, spec.replace(/^\//, ''))), ['']) ?? null;
        return phpClass.get(spec.replace(/^\\/, '')) ?? null;
      }
      case 'ruby': {
        const p = path.posix.normalize(path.posix.join(dir, spec));
        return tryExt(p, ['.rb', '']) ?? tryExt(path.posix.join('lib', spec), ['.rb']) ?? null;
      }
      case 'c': case 'cpp': {
        const p = path.posix.normalize(path.posix.join(dir, spec));
        if (set.has(p)) return p;
        const cands = byBase.get(path.posix.basename(spec).toLowerCase()) ?? [];
        return cands.length === 1 ? cands[0] : cands.find((c) => c.endsWith(spec)) ?? null;
      }
      case 'dart': return spec.startsWith('package:') ? null : tryExt(path.posix.normalize(path.posix.join(dir, spec)), ['']);
      case 'cobol': {
        const cands = [...(byBase.get(`${spec.toLowerCase()}.cpy`) ?? []), ...(byBase.get(`${spec.toLowerCase()}.cbl`) ?? []), ...(byBase.get(`${spec.toLowerCase()}.cob`) ?? [])];
        return cands[0] ?? null;
      }
      default: return null;
    }
  };
}

// ---------------------------------------------------------------- symbols
const SYMBOL_RES = {
  javascript: [['class', /\bclass\s+([A-Z]\w*)/g], ['function', /\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g], ['function', /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/g], ['interface', /\binterface\s+([A-Z]\w*)/g], ['type', /\btype\s+([A-Z]\w*)\s*=/g], ['enum', /\benum\s+([A-Z]\w*)/g]],
  python: [['class', /^\s*class\s+(\w+)/gm], ['function', /^\s*(?:async\s+)?def\s+(\w+)/gm]],
  go: [['type', /^\s*type\s+(\w+)\s+(?:struct|interface)/gm], ['function', /^\s*func\s+(?:\([^)]*\)\s*)?(\w+)\s*\(/gm]],
  java: [['class', /\b(?:class|record)\s+(\w+)/g], ['interface', /\binterface\s+(\w+)/g], ['enum', /\benum\s+(\w+)/g], ['method', /^\s*(?:public|protected|private)\s+(?:static\s+)?(?:final\s+)?[\w<>[\],\s]+\s+(\w+)\s*\([^;]*\)\s*(?:throws [\w., ]+)?\s*\{/gm]],
  kotlin: [['class', /\b(?:class|object)\s+(\w+)/g], ['interface', /\binterface\s+(\w+)/g], ['function', /\bfun\s+(?:<[^>]+>\s*)?(?:\w+\.)?(\w+)\s*\(/g]],
  csharp: [['class', /\b(?:class|record|struct)\s+(\w+)/g], ['interface', /\binterface\s+(\w+)/g], ['enum', /\benum\s+(\w+)/g], ['method', /^\s*(?:public|protected|private|internal)\s+(?:static\s+|async\s+|virtual\s+|override\s+)*[\w<>[\],?\s]+\s+(\w+)\s*\([^;]*\)\s*(?:=>|\{|$)/gm]],
  rust: [['type', /\b(?:struct|enum|trait)\s+(\w+)/g], ['function', /\bfn\s+(\w+)/g]],
  php: [['class', /\b(?:class|trait)\s+(\w+)/g], ['interface', /\binterface\s+(\w+)/g], ['function', /\bfunction\s+(\w+)\s*\(/g]],
  ruby: [['class', /^\s*(?:class|module)\s+([A-Z][\w:]*)/gm], ['function', /^\s*def\s+(?:self\.)?(\w+[?!]?)/gm]],
  c: [['function', /^[\w\s*]+?\b(\w+)\s*\([^;{]*\)\s*\{/gm], ['type', /\btypedef\s+(?:struct|enum|union)\s*\w*\s*\{[^}]*\}\s*(\w+)/g]],
  swift: [['class', /\b(?:class|struct|actor|enum)\s+(\w+)/g], ['interface', /\bprotocol\s+(\w+)/g], ['function', /\bfunc\s+(\w+)/g]],
  dart: [['class', /\bclass\s+(\w+)/g], ['function', /^\s*[\w<>?]+\s+(\w+)\s*\([^;]*\)\s*(?:async\s*)?\{/gm]],
  cobol: [['program', /PROGRAM-ID\.\s*([\w-]+)/gi], ['paragraph', /^ {7}([A-Z0-9][\w-]*)\.\s*$/gm]],
  vb: [['class', /^\s*(?:Public\s+|Private\s+)?(?:Class|Module)\s+(\w+)/gim], ['function', /^\s*(?:Public\s+|Private\s+)?(?:Sub|Function)\s+(\w+)/gim]],
};
SYMBOL_RES.typescript = SYMBOL_RES.javascript; SYMBOL_RES.cpp = [['class', /\b(?:class|struct)\s+(\w+)\s*(?::[^{]*)?\{/g], ...SYMBOL_RES.c]; SYMBOL_RES.scala = SYMBOL_RES.kotlin;
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'else', 'main_loop']);

function extractSymbols(lang, text) {
  const out = [];
  for (const [kind, re] of SYMBOL_RES[lang] ?? []) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) if (!KEYWORDS.has(m[1])) out.push({ kind, name: m[1] });
  }
  const seen = new Set();
  return out.filter((s) => !seen.has(s.kind + s.name) && seen.add(s.kind + s.name)).slice(0, 200);
}

// ---------------------------------------------------------------- endpoints, models, env keys, patterns
const ENDPOINT_RES = [
  ['express/koa/fastify/hono', /\b(?:app|router|server|fastify|api|route[r]?)\.(get|post|put|patch|delete|all|options)\(\s*['"`]([^'"`]+)['"`]/g],
  ['nestjs', /@(Get|Post|Put|Patch|Delete|All)\(\s*['"`]?([^'"`)]*)['"`]?\s*\)/g],
  ['flask', /@\w+\.route\(\s*['"]([^'"]+)['"](?:[^)]*methods\s*=\s*\[([^\]]+)\])?/g],
  ['fastapi', /@\w+\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g],
  ['django', /\b(?:path|re_path|url)\(\s*r?['"]([^'"]*)['"]\s*,\s*([\w.]+)/g],
  ['spring', /@(Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:value\s*=\s*|path\s*=\s*)?["{]?\s*"?([^")},]*)"?/g],
  ['aspnet', /\[(Http(?:Get|Post|Put|Patch|Delete))(?:\(\s*"([^"]*)"\s*\))?\]/g],
  ['aspnet-minimal', /\bapp\.Map(Get|Post|Put|Patch|Delete)\(\s*"([^"]+)"/g],
  ['go-http', /\b(?:\w+)\.(GET|POST|PUT|PATCH|DELETE|HandleFunc|Handle|Get|Post|Put|Delete)\(\s*"([^"]+)"/g],
  ['rails', /^\s*(get|post|put|patch|delete|resources?)\s+['":]([\w/:]+)/gm],
  ['laravel', /Route::(get|post|put|patch|delete|resource|apiResource)\(\s*['"]([^'"]+)['"]/g],
  ['nextjs-app-route', /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(/g],
  ['graphql', /\b(type\s+(?:Query|Mutation|Subscription))\s*\{([^}]*)\}/g],
];
function extractEndpoints(file, text) {
  const out = [];
  for (const [fw, re] of ENDPOINT_RES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      let method = m[1], p = m[2] ?? '';
      if (fw === 'flask') { method = (m[2] ?? 'GET').replace(/['"\s]/g, ''); p = m[1]; }
      if (fw === 'django') { method = 'ANY'; p = '/' + m[1]; }
      if (fw === 'aspnet') { method = m[1].replace('Http', '').toUpperCase(); p = m[2] ?? '(controller route)'; }
      if (fw === 'nextjs-app-route') p = '/' + file.replace(/^(src\/)?app\//, '').replace(/\/route\.(t|j)sx?$/, '');
      if (fw === 'graphql') { method = m[1].split(/\s+/)[1].toUpperCase(); p = m[2].split('\n').map((l) => l.trim().split(/[(:]/)[0]).filter(Boolean).join(', '); }
      if (fw === 'spring' && method === 'Request') method = 'ANY';
      out.push({ framework: fw, method: String(method).toUpperCase(), path: p || '/', file });
    }
  }
  return out.slice(0, 200);
}

const MODEL_RES = [
  ['sql-table', /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([\w.]+)[`"\]]?\s*\(([\s\S]*?)\)\s*;/gi],
  ['prisma', /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm],
  ['django', /class\s+(\w+)\((?:[\w.]*\.)?Model\):([\s\S]*?)(?=\nclass\s|\n\S|$)/g],
  // Classified by base class. `Base\b` so that pydantic's BaseModel/BaseSettings are not read as SQLAlchemy tables.
  ['sqlalchemy', /class\s+(\w+)\((?:Base|db\.Model|DeclarativeBase|SQLModel)\b[^)]*\):([\s\S]*?)(?=\nclass\s|\n\S|$)/g],
  ['pydantic', /class\s+(\w+)\((?:pydantic\.)?(?:BaseModel|BaseSettings)\b[^)]*\):([\s\S]*?)(?=\nclass\s|\n\S|$)/g],
  ['jpa', /@Entity[\s\S]{0,200}?class\s+(\w+)[^{]*\{([\s\S]*?)\n\}/g],
  ['typeorm', /@Entity\([^)]*\)\s*(?:export\s+)?class\s+(\w+)[^{]*\{([\s\S]*?)\n\}/g],
  ['mongoose', /(?:const|let)\s+(\w+)Schema\s*=\s*new\s+(?:mongoose\.)?Schema\(\s*\{([\s\S]*?)\}\s*[,)]/g],
  ['ef-core', /DbSet<(\w+)>\s+(\w+)/g],
  ['activerecord', /class\s+(\w+)\s*<\s*(?:ApplicationRecord|ActiveRecord::Base)([\s\S]*?)\nend/g],
  ['cobol-record', /^\s*01\s+([\w-]+)\.([\s\S]*?)(?=^\s*01\s|^\s*PROCEDURE|$(?![\s\S]))/gim],
];
function extractModels(file, text) {
  const out = [];
  for (const [kind, re] of MODEL_RES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const body = m[2] ?? '';
      let fields = [];
      if (kind === 'sql-table') fields = body.split(/,(?![^()]*\))/).map((l) => l.trim().split(/\s+/)[0]?.replace(/[`"[\]]/g, '')).filter((f) => f && !/^(PRIMARY|FOREIGN|UNIQUE|CONSTRAINT|KEY|INDEX|CHECK)$/i.test(f));
      else if (kind === 'prisma') fields = body.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((f) => f && !f.startsWith('@') && !f.startsWith('//'));
      else if (kind === 'pydantic') fields = [...body.matchAll(/^\s+(\w+)\s*:\s*[^=\n]+/gm)].map((x) => x[1]).filter((f) => f !== 'model_config');
      else if (kind === 'django' || kind === 'sqlalchemy') fields = [...body.matchAll(/^\s+(\w+)\s*(?::\s*[\w[\], ]+)?\s*=\s*(?:models\.|Column|db\.Column|mapped_column|Field|relationship)/gm)].map((x) => x[1]);
      else if (kind === 'jpa' || kind === 'typeorm') fields = [...body.matchAll(/(?:private|public|protected)?\s*(?:[\w<>[\]]+\s+)?(\w+)\s*[:;=]/g)].map((x) => x[1]).filter((f) => !/^(return|this|new|class)$/.test(f)).slice(0, 40);
      else if (kind === 'mongoose') fields = [...body.matchAll(/^\s*(\w+)\s*:/gm)].map((x) => x[1]);
      else if (kind === 'ef-core') fields = [m[2]];
      else if (kind === 'activerecord') fields = [...body.matchAll(/^\s*(has_many|belongs_to|has_one|has_and_belongs_to_many)\s+:(\w+)/gm)].map((x) => `${x[1]}:${x[2]}`);
      else if (kind === 'cobol-record') fields = [...body.matchAll(/^\s*\d{2}\s+([\w-]+)/gm)].map((x) => x[1]).filter((f) => f !== 'FILLER');
      out.push({ kind, name: m[1], fields: uniq(fields).slice(0, 60), file });
    }
  }
  return out;
}

const ENV_RES = [/process\.env\.([A-Z][A-Z0-9_]+)/g, /process\.env\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]/g, /import\.meta\.env\.([A-Z][A-Z0-9_]+)/g,
  /os\.(?:environ(?:\.get)?\(?\[?\s*|getenv\(\s*)['"]([A-Z][A-Z0-9_]+)['"]/g, /\bgetenv\(\s*"([A-Z][A-Z0-9_]+)"/g, /System\.getenv\(\s*"([A-Z][A-Z0-9_]+)"/g,
  /Environment\.GetEnvironmentVariable\(\s*"([A-Z][A-Z0-9_]+)"/g, /ENV\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]/g, /env\(\s*['"]([A-Z][A-Z0-9_]+)['"]/g,
  /std::env::var\(\s*"([A-Z][A-Z0-9_]+)"/g, /os\.Getenv\(\s*"([A-Z][A-Z0-9_]+)"/g, /\$\{([A-Z][A-Z0-9_]+)(?::-[^}]*)?\}/g];
function extractEnv(text) { const out = []; for (const re of ENV_RES) { re.lastIndex = 0; for (const m of text.matchAll(re)) out.push(m[1]); } return uniq(out); }

export const PATTERNS = [
  ['Singleton', /\bgetInstance\s*\(|static\s+(?:readonly\s+)?(?:_?instance|INSTANCE)\b|__new__\s*\(\s*cls|\bsync\.Once\b|\bobject\s+\w+\s*\{|Lazy<\w+>/],
  ['Factory', /\bclass\s+\w*Factory\b|\b(?:create|make|build)[A-Z]\w*\s*\(|\bnew\w+Factory\b|@Bean\b/],
  ['Builder', /\bclass\s+\w*Builder\b|\.builder\(\)|\bwith[A-Z]\w*\([^)]*\)\s*\.\s*with[A-Z]/],
  ['Observer / Events', /\bEventEmitter\b|\.(?:on|once|emit|subscribe|addEventListener|addListener)\(|\bObservable\b|\bINotifyPropertyChanged\b|\bsignal\(|@EventListener/],
  ['Repository', /\bclass\s+\w*Repository\b|\binterface\s+\w*Repository\b|extends\s+(?:Jpa|Crud|Mongo)Repository/],
  ['Adapter / Gateway', /\bclass\s+\w*(?:Adapter|Gateway|Client)\b/],
  ['Strategy', /\bclass\s+\w*Strategy\b|\binterface\s+\w*Strategy\b/],
  ['Decorator / Middleware', /\bclass\s+\w*(?:Decorator|Middleware|Interceptor|Filter)\b|\bapp\.use\(|\bnext\(\)|@wraps\(|IMiddleware|HandlerInterceptor/],
  ['Dependency Injection', /@Injectable\b|@Autowired\b|@Inject\b|\bAdd(?:Scoped|Singleton|Transient)\b|\bContainer\.(?:bind|register)|\bprovide:\s*\w+|Depends\(/],
  ['Command / Handler (CQRS)', /\bclass\s+\w*(?:Command|Query)Handler\b|\bIRequestHandler\b|\bhandle\s*\(\s*\w+(?:Command|Query)\b/],
  ['State machine', /\bstate\s*=\s*[A-Z_]+\.\w+|\benum\s+\w*State\b|\bswitch\s*\(\s*(?:this\.)?state\b|createMachine\(|\bStateMachine\b/],
  ['MVC Controller', /\bclass\s+\w*Controller\b|@(?:Rest)?Controller\b|\bextends\s+(?:Base)?Controller\b/],
  ['Service layer', /\bclass\s+\w*Service\b|@Service\b/],
  ['Message queue / Pub-Sub', /\bkafka|\brabbit|amqp|\bSQS\b|\bSNS\b|pubsub|\bnats\b|\bbull(mq)?\b|\bcelery\b|\bredis\.(?:publish|subscribe)/i],
  ['Caching', /\bcache\.(?:get|set)|@Cacheable|\bmemoize|lru_cache|\bRedisCache|IMemoryCache/],
  ['ORM Active Record / Data Mapper', /extends\s+Model\b|models\.Model|ApplicationRecord|DbContext|@Entity|Base\s*=\s*declarative_base/],
  ['Plugin / Registry', /\bregister(?:Plugin|Handler|Provider)?\s*\(|\bregistry\b|\bentry_points\b/],
  ['Retry / Circuit breaker', /\bretry\b|backoff|CircuitBreaker|Polly|resilience4j|tenacity/i],
];
function detectPatterns(text) { return PATTERNS.filter(([, re]) => re.test(text)).map(([n]) => n); }

const DECISION_RE = /\b(if|else if|elif|for|foreach|while|case|catch|except|when|unless|until)\b|&&|\|\||\?\s*[^:?]+\s*:/g;
function complexity(text) { let n = 1; for (const _ of text.matchAll(DECISION_RE)) n++; return n; }

// ---------------------------------------------------------------- dependencies & entry points
function externalDeps(root, files) {
  const deps = {};
  const pkg = (() => { try { return JSON.parse(read(root, 'package.json')); } catch { return null; } })();
  if (pkg) deps.npm = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) });
  const req = read(root, 'requirements.txt');
  if (req) deps.pip = req.split('\n').map((l) => l.trim().split(/[=<>~![;\s]/)[0]).filter((l) => l && !l.startsWith('#') && !l.startsWith('-'));
  const pyproject = read(root, 'pyproject.toml');
  const pyDeps = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(pyproject)?.[1];
  if (pyDeps) deps.pip = uniq([...(deps.pip ?? []), ...[...pyDeps.matchAll(/["']([A-Za-z0-9_.-]+)/g)].map((m) => m[1])]);
  const gomod = read(root, 'go.mod');
  if (gomod) deps.go = [...gomod.matchAll(/^\s*([\w.-]+\.[\w.\/-]+)\s+v[\d.]+/gm)].map((m) => m[1]);
  const pom = read(root, 'pom.xml');
  if (pom) deps.maven = [...pom.matchAll(/<artifactId>([^<]+)<\/artifactId>/g)].map((m) => m[1]).slice(1);
  const gradle = files.filter((f) => /build\.gradle(\.kts)?$/.test(f)).map((f) => read(root, f)).join('\n');
  if (gradle) deps.gradle = uniq([...gradle.matchAll(/(?:implementation|api|compile|runtimeOnly|testImplementation)\s*\(?\s*["']([^"':]+:[^"':]+)/g)].map((m) => m[1]));
  const cs = files.filter((f) => /\.(cs|fs|vb)proj$/.test(f)).map((f) => read(root, f)).join('\n');
  if (cs) deps.nuget = uniq([...cs.matchAll(/PackageReference\s+Include="([^"]+)"/g)].map((m) => m[1]));
  const cargo = read(root, 'Cargo.toml');
  const cargoDeps = /\[dependencies\]([\s\S]*?)(\n\[|$)/.exec(cargo)?.[1];
  if (cargoDeps) deps.cargo = [...cargoDeps.matchAll(/^\s*([\w-]+)\s*=/gm)].map((m) => m[1]);
  const composer = (() => { try { return JSON.parse(read(root, 'composer.json')); } catch { return null; } })();
  if (composer) deps.composer = Object.keys({ ...(composer.require ?? {}), ...(composer['require-dev'] ?? {}) });
  const gemfile = read(root, 'Gemfile');
  if (gemfile) deps.gem = [...gemfile.matchAll(/^\s*gem\s+['"]([^'"]+)/gm)].map((m) => m[1]);
  const pub = read(root, 'pubspec.yaml');
  if (pub) deps.pub = [...(/dependencies:\s*\n((?:\s{2,}.*\n?)*)/.exec(pub)?.[1] ?? '').matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
  return deps;
}

function entryPoints(root, files, texts) {
  const out = [];
  const pkg = (() => { try { return JSON.parse(read(root, 'package.json')); } catch { return null; } })();
  if (pkg?.main) out.push({ file: pkg.main.replace(/^\.\//, ''), kind: 'package.json main' });
  for (const [n, p] of Object.entries(typeof pkg?.bin === 'string' ? { [pkg.name]: pkg.bin } : pkg?.bin ?? {})) out.push({ file: String(p).replace(/^\.\//, ''), kind: `cli: ${n}` });
  for (const [n, s] of Object.entries(pkg?.scripts ?? {})) if (/^(start|dev|serve)$/.test(n)) out.push({ file: `npm run ${n}`, kind: `script: ${s}` });
  for (const [f, t] of texts) {
    const lang = langOf(f);
    if (lang === 'python' && /if\s+__name__\s*==\s*['"]__main__['"]/.test(t)) out.push({ file: f, kind: 'python __main__' });
    if (lang === 'go' && /^package\s+main\b/m.test(t) && /\bfunc\s+main\s*\(/.test(t)) out.push({ file: f, kind: 'go main' });
    if (['java', 'kotlin'].includes(lang) && /public\s+static\s+void\s+main\s*\(|fun\s+main\s*\(|@SpringBootApplication/.test(t)) out.push({ file: f, kind: 'jvm main' });
    if (lang === 'csharp' && (/static\s+(?:async\s+)?\w+\s+Main\s*\(/.test(t) || /(^|\/)Program\.cs$/.test(f))) out.push({ file: f, kind: '.NET entry' });
    if (lang === 'rust' && /(^|\/)src\/main\.rs$/.test(f)) out.push({ file: f, kind: 'rust main' });
    if (['c', 'cpp'].includes(lang) && /\bint\s+main\s*\(/.test(t)) out.push({ file: f, kind: 'C/C++ main' });
    if (['c', 'cpp'].includes(lang) && /\bvoid\s+app_main\s*\(/.test(t)) out.push({ file: f, kind: 'ESP-IDF app_main' });
    if (['c', 'cpp'].includes(lang) && /\bvoid\s+setup\s*\(\s*\)/.test(t) && /\bvoid\s+loop\s*\(\s*\)/.test(t)) out.push({ file: f, kind: 'Arduino sketch' });
    if (lang === 'cobol' && /PROCEDURE\s+DIVISION/i.test(t) && !/\bLINKAGE\s+SECTION/i.test(t)) out.push({ file: f, kind: 'COBOL main program' });
    if (/(^|\/)(manage\.py|wsgi\.py|asgi\.py|app\.py|server\.(js|ts)|index\.(js|ts)|main\.(js|ts|py|dart))$/.test(f)) out.push({ file: f, kind: 'conventional entry' });
    if (/(^|\/)(app|src\/app)\/(.*\/)?(page|layout|route)\.(t|j)sx?$/.test(f)) out.push({ file: f, kind: 'next.js route' });
  }
  const docker = read(root, 'Dockerfile');
  const cmd = /^\s*(?:CMD|ENTRYPOINT)\s+(.+)$/m.exec(docker)?.[1];
  if (cmd) out.push({ file: 'Dockerfile', kind: `container: ${cmd.trim().slice(0, 80)}` });
  const seen = new Set();
  return out.filter((e) => !seen.has(e.file + e.kind) && seen.add(e.file + e.kind)).slice(0, 150);
}

function gitChurn(root, limit = 1500) {
  const r = spawnSync('git', ['-C', root, 'log', `-n${limit}`, '--no-merges', '--name-only', '--pretty=format:'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const churn = {};
  for (const l of r.stdout.split('\n')) if (l.trim()) churn[l.trim()] = (churn[l.trim()] ?? 0) + 1;
  return churn;
}

// ---------------------------------------------------------------- graph algorithms
export function tarjanSCC(nodes, edges) {
  let index = 0; const stack = [], on = new Set(), idx = new Map(), low = new Map(), out = [];
  const adj = new Map(nodes.map((n) => [n, []]));
  for (const [a, b] of edges) if (adj.has(a) && adj.has(b)) adj.get(a).push(b);
  const strong = (v) => {                               // iterative to survive deep graphs
    const work = [[v, 0]];
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    while (work.length) {
      const [n, i] = work[work.length - 1];
      const nb = adj.get(n);
      if (i < nb.length) {
        work[work.length - 1][1]++;
        const w = nb[i];
        if (!idx.has(w)) { idx.set(w, index); low.set(w, index); index++; stack.push(w); on.add(w); work.push([w, 0]); }
        else if (on.has(w)) low.set(n, Math.min(low.get(n), idx.get(w)));
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(n))); }
        if (low.get(n) === idx.get(n)) { const comp = []; let w; do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== n); if (comp.length > 1 || adj.get(n).includes(n)) out.push(comp); }
      }
    }
  };
  for (const n of nodes) if (!idx.has(n)) strong(n);
  return out;
}

export function moduleOf(file, depth = 2) {
  const parts = file.split('/');
  const skip = ['src', 'lib', 'app', 'main', 'java', 'kotlin', 'scala', 'python', 'pkg', 'internal', 'cmd', 'source', 'Sources'];
  const meaningful = [];
  for (let i = 0; i < parts.length - 1; i++) { if (meaningful.length === 0 && skip.includes(parts[i])) continue; meaningful.push(parts[i]); }
  if (/(^|\/)src\/main\/(java|kotlin|scala)\//.test(file)) {       // com/acme/billing/... → billing
    const p = file.split(/src\/main\/(?:java|kotlin|scala)\//)[1].split('/').slice(0, -1);
    return p.slice(Math.min(2, Math.max(0, p.length - 1)), Math.min(2, Math.max(0, p.length - 1)) + 1).join('/') || '(root)';
  }
  // Files directly inside a conventional source dir (src/app.c) belong to that dir, not to "(root)".
  return meaningful.slice(0, depth).join('/') || (parts.length > 1 ? parts[0] : '(root)');
}

// ---------------------------------------------------------------- main analysis
export function mapProject(root, { moduleDepth = 2, maxFileBytes = 1_000_000 } = {}) {
  const all = walk(root);
  const sources = all.filter((f) => langOf(f) && !GENERATED_RE.test(f));
  const texts = new Map();
  for (const f of sources) { try { const st = fs.statSync(path.join(root, f)); if (st.size <= maxFileBytes) texts.set(f, fs.readFileSync(path.join(root, f), 'utf8')); } catch {} }
  const resolve = buildResolver(root, sources);
  const churn = gitChurn(root);

  const fileInfo = [];
  const edges = [];
  const external = new Map();
  const endpoints = [], models = [], exampleEndpoints = [], exampleModels = [], env = new Map(), patternFiles = new Map();
  for (const [f, t] of texts) {
    const lang = langOf(f);
    const lines = t.split('\n');
    const loc = lines.filter((l) => l.trim() && !/^\s*(\/\/|#(?!include|!)|\*|\/\*|--|;|')/.test(l)).length;
    const imports = extractImports(lang, t);
    const internal = [];
    for (const spec of imports) {
      const hit = resolve(f, spec, lang);
      if (hit && hit !== f) { internal.push(hit); edges.push([f, hit]); }
      else if (!hit && !spec.startsWith('.')) { const pkgName = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split(/[/.\\:]/)[0]; external.set(pkgName, (external.get(pkgName) ?? 0) + 1); }
    }
    const product = !isNonProduct(f);
    for (const e of extractEndpoints(f, t)) (product ? endpoints : exampleEndpoints).push(e);
    for (const m of extractModels(f, t)) (product ? models : exampleModels).push(m);
    for (const k of extractEnv(t)) (env.get(k) ?? env.set(k, []).get(k)).push(f);
    const pats = detectPatterns(t);
    for (const p of pats) (patternFiles.get(p) ?? patternFiles.set(p, []).get(p)).push(f);
    fileInfo.push({ file: f, lang, loc, complexity: complexity(t), imports: uniq(internal), symbols: extractSymbols(lang, t), patterns: pats, test: TEST_RE.test(f), churn: churn?.[f] ?? null, module: moduleOf(f, moduleDepth) });
  }

  // fan-in / fan-out
  const fanIn = new Map();
  for (const [, b] of edges) fanIn.set(b, (fanIn.get(b) ?? 0) + 1);
  for (const fi of fileInfo) { fi.fanIn = fanIn.get(fi.file) ?? 0; fi.fanOut = fi.imports.length; }

  const entries = entryPoints(root, [...texts.keys()], texts);
  const entrySet = new Set(entries.map((e) => e.file));
  // C/C++/COBOL/Fortran implementation units are linked by the build system, not imported — exclude them from orphan detection.
  const linkedByBuild = (fi) => (['c', 'cpp'].includes(fi.lang) && !/\.(h|hh|hpp|hxx)$/i.test(fi.file)) || ['cobol', 'fortran', 'vb', 'pascal'].includes(fi.lang);
  const orphans = fileInfo.filter((fi) => fi.fanIn === 0 && !fi.test && !entrySet.has(fi.file) && !linkedByBuild(fi) && !['sql', 'shell'].includes(fi.lang) && !/(^|\/)(index|main|app|__init__|setup|conftest|manage|Program|Startup)\.\w+$|\.(config|d)\.\w+$|^[^/]+\.config\.\w+$/.test(fi.file)).map((fi) => fi.file);

  const fileCycles = tarjanSCC(fileInfo.map((f) => f.file), edges);
  // module graph
  const modEdges = new Map();
  const modOf = new Map(fileInfo.map((f) => [f.file, f.module]));
  for (const [a, b] of edges) { const ma = modOf.get(a), mb = modOf.get(b); if (ma && mb && ma !== mb) modEdges.set(`${ma}→${mb}`, (modEdges.get(`${ma}→${mb}`) ?? 0) + 1); }
  const modules = {};
  for (const fi of fileInfo) {
    const m = (modules[fi.module] ??= { module: fi.module, files: 0, loc: 0, complexity: 0, langs: {}, symbols: 0, tests: 0, fanIn: 0, fanOut: 0 });
    m.files++; m.loc += fi.loc; m.complexity += fi.complexity; m.langs[fi.lang] = (m.langs[fi.lang] ?? 0) + 1; m.symbols += fi.symbols.length; if (fi.test) m.tests++;
  }
  for (const [k, n] of modEdges) { const [a, b] = k.split('→'); modules[a].fanOut += n; modules[b].fanIn += n; }
  const moduleCycles = tarjanSCC(Object.keys(modules), [...modEdges.keys()].map((k) => k.split('→')));
  for (const m of Object.values(modules)) m.instability = m.fanIn + m.fanOut ? Math.round((m.fanOut / (m.fanIn + m.fanOut)) * 100) / 100 : 0;  // Martin's I = Ce/(Ca+Ce)

  const hotspots = fileInfo.filter((f) => !f.test).map((f) => ({ file: f.file, loc: f.loc, complexity: f.complexity, fanIn: f.fanIn, churn: f.churn ?? 0, score: Math.round(f.complexity * (1 + f.fanIn) * (1 + (f.churn ?? 0)) / 10) }))
    .sort((a, b) => b.score - a.score).slice(0, 25);

  const langs = {};
  for (const f of fileInfo) { const l = (langs[f.lang] ??= { files: 0, loc: 0 }); l.files++; l.loc += f.loc; }
  const nonSource = all.filter((f) => !langOf(f));
  const config = nonSource.filter((f) => /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|compose\.ya?ml|\.env\.example|.*\.(ya?ml|toml|ini|cfg|conf|properties|json|xml|tf|gradle|csproj|sln|config))$/i.test(f) && !/package-lock|yarn\.lock|pnpm-lock/.test(f)).slice(0, 200);
  const docs = all.filter((f) => /\.(md|rst|adoc|txt)$/i.test(f) && !/node_modules/.test(f)).slice(0, 100);

  return {
    generatedAt: new Date().toISOString(), root, name: path.basename(root),
    totals: { files: all.length, sourceFiles: fileInfo.length, loc: fileInfo.reduce((s, f) => s + f.loc, 0), tests: fileInfo.filter((f) => f.test).length, internalEdges: edges.length, gitHistory: !!churn },
    languages: Object.fromEntries(Object.entries(langs).sort((a, b) => b[1].loc - a[1].loc)),
    modules: Object.values(modules).sort((a, b) => b.loc - a.loc),
    moduleEdges: [...modEdges].map(([k, n]) => { const [from, to] = k.split('→'); return { from, to, weight: n }; }).sort((a, b) => b.weight - a.weight),
    entryPoints: entries, endpoints: dedupe(endpoints, (e) => `${e.method} ${e.path} ${e.file}`), models: dedupe(models, (m) => `${m.kind} ${m.name} ${m.file}`),
    // Found only in tests, fixtures, templates or examples: listed separately, never part of the API spec.
    nonProduct: { endpoints: dedupe(exampleEndpoints, (e) => `${e.method} ${e.path} ${e.file}`), models: dedupe(exampleModels, (m) => `${m.kind} ${m.name} ${m.file}`) },
    env: [...env].map(([key, files]) => ({ key, files: uniq(files).slice(0, 10) })).sort((a, b) => a.key.localeCompare(b.key)),
    externalDependencies: externalDeps(root, all), importedExternals: [...external].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([name, uses]) => ({ name, uses })),
    patterns: [...patternFiles].map(([pattern, files]) => ({ pattern, files: files.length, examples: files.slice(0, 6) })).sort((a, b) => b.files - a.files),
    cycles: { files: fileCycles.slice(0, 50), modules: moduleCycles },
    orphans: orphans.slice(0, 100), hotspots, config, docs,
    files: fileInfo,
  };
}

// ---------------------------------------------------------------- outputs
const mid = (s) => 'm_' + s.replace(/[^A-Za-z0-9_]/g, '_');
export function mermaidModules(map, maxEdges = 60) {
  const mods = map.modules.slice(0, 40).map((m) => m.module);
  const keep = new Set(mods);
  const edges = map.moduleEdges.filter((e) => keep.has(e.from) && keep.has(e.to)).slice(0, maxEdges);
  const cyc = new Set(map.cycles.modules.flat());
  return ['flowchart LR', ...mods.map((m) => `  ${mid(m)}["${m.replace(/"/g, "'")}<br/>${map.modules.find((x) => x.module === m).loc} LOC"]`),
    ...edges.map((e) => `  ${mid(e.from)} -->|${e.weight}| ${mid(e.to)}`),
    ...[...cyc].filter((m) => keep.has(m)).map((m) => `  style ${mid(m)} stroke:#d33,stroke-width:3px`)].join('\n');
}

export function toDot(map) {
  return `digraph modules {\n  rankdir=LR; node [shape=box, fontname="Helvetica"];\n${map.modules.map((m) => `  "${m.module}" [label="${m.module}\\n${m.loc} LOC"];`).join('\n')}\n${map.moduleEdges.map((e) => `  "${e.from}" -> "${e.to}" [label="${e.weight}"];`).join('\n')}\n}\n`;
}

export function toMarkdown(map) {
  const t = map.totals;
  return `# Structural map — ${map.name}

_Generated ${map.generatedAt} by The Reconstructor (heuristic static analysis — verify by reading code)._

**${t.sourceFiles} source files · ${t.loc.toLocaleString('en-US')} LOC · ${t.tests} test files · ${t.internalEdges} internal dependencies · git history: ${t.gitHistory ? 'yes' : 'no'}**

## Languages
| Language | Files | LOC |
|---|---|---|
${Object.entries(map.languages).map(([l, v]) => `| ${l} | ${v.files} | ${v.loc.toLocaleString('en-US')} |`).join('\n')}

## Modules
| Module | Files | LOC | Complexity | Tests | Fan-in | Fan-out | Instability |
|---|---|---|---|---|---|---|---|
${map.modules.slice(0, 60).map((m) => `| \`${m.module}\` | ${m.files} | ${m.loc} | ${m.complexity} | ${m.tests} | ${m.fanIn} | ${m.fanOut} | ${m.instability} |`).join('\n')}

### Module dependency graph
\`\`\`mermaid
${mermaidModules(map)}
\`\`\`
(Full graph: \`modules.dot\` — render with Graphviz. Red borders = modules in a dependency cycle.)

## Entry points
${map.entryPoints.map((e) => `- \`${e.file}\` — ${e.kind}`).join('\n') || '- none detected'}

## API endpoints (${map.endpoints.length})
${map.endpoints.length ? `| Method | Path | Framework | File |\n|---|---|---|---|\n${map.endpoints.slice(0, 150).map((e) => `| ${e.method} | \`${e.path}\` | ${e.framework} | \`${e.file}\` |`).join('\n')}` : 'None detected.'}

${map.nonProduct.endpoints.length ? `_Not included above: ${map.nonProduct.endpoints.length} endpoint(s) found only in tests, fixtures, templates or examples (${uniq(map.nonProduct.endpoints.map((e) => e.file)).slice(0, 5).map((f) => `\`${f}\``).join(', ')}${uniq(map.nonProduct.endpoints.map((e) => e.file)).length > 5 ? ', …' : ''})._\n` : ''}
## Data models (${map.models.length})
${map.models.length ? `| Entity | Kind | Fields | File |\n|---|---|---|---|\n${map.models.slice(0, 100).map((m) => `| ${m.name} | ${m.kind} | ${m.fields.slice(0, 12).join(', ')}${m.fields.length > 12 ? ', …' : ''} | \`${m.file}\` |`).join('\n')}` : 'None detected.'}

## Configuration keys read by the code (${map.env.length})
${map.env.map((e) => `- \`${e.key}\` — ${e.files.slice(0, 3).map((f) => `\`${f}\``).join(', ')}${e.files.length > 3 ? ' …' : ''}`).join('\n') || '- none detected'}

## Design-pattern signals
| Pattern | Files | Examples |
|---|---|---|
${map.patterns.map((p) => `| ${p.pattern} | ${p.files} | ${p.examples.slice(0, 3).map((f) => `\`${f}\``).join(', ')} |`).join('\n') || '| — | — | — |'}
_Signals are keyword heuristics; confirm each pattern by reading the code before documenting it._

## Dependency cycles
- Module cycles: ${map.cycles.modules.map((c) => c.join(' ↔ ')).join('; ') || 'none'}
- File cycles (${map.cycles.files.length}): ${map.cycles.files.slice(0, 10).map((c) => c.map((f) => `\`${f}\``).join(' → ')).join('; ') || 'none'}

## Hotspots (complexity × fan-in × churn)
| File | LOC | Complexity | Fan-in | Churn | Score |
|---|---|---|---|---|---|
${map.hotspots.slice(0, 20).map((h) => `| \`${h.file}\` | ${h.loc} | ${h.complexity} | ${h.fanIn} | ${h.churn} | ${h.score} |`).join('\n')}

## Possibly unused files (no internal importers, not entry points/tests) — ${map.orphans.length}
${map.orphans.slice(0, 40).map((f) => `- \`${f}\``).join('\n') || '- none'}

## External dependencies (declared)
${Object.entries(map.externalDependencies).map(([eco, list]) => `- **${eco}** (${list.length}): ${list.slice(0, 40).join(', ')}${list.length > 40 ? ', …' : ''}`).join('\n') || '- none declared'}

## Configuration & infrastructure files
${map.config.slice(0, 60).map((f) => `\`${f}\``).join(' · ') || '—'}
`;
}

// Run as a CLI? Compare real paths: macOS temp dirs are symlinks (/var → /private/var), Windows has 8.3 short names.
const realPath = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]).toLowerCase() === realPath(fileURLToPath(import.meta.url)).toLowerCase()) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const root = path.resolve(args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? process.cwd());
  const map = mapProject(root, { moduleDepth: Number(opt('--module-depth', 2)) });
  if (args.includes('--json')) { console.log(JSON.stringify(map, null, 2)); process.exit(0); }
  const out = path.resolve(root, opt('--out', '.recon'));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'structure.json'), JSON.stringify(map, null, 2));
  fs.writeFileSync(path.join(out, 'STRUCTURE.md'), toMarkdown(map));
  fs.writeFileSync(path.join(out, 'modules.dot'), toDot(map));
  const t = map.totals;
  console.log(`✔ ${t.sourceFiles} files · ${t.loc} LOC · ${map.modules.length} modules · ${t.internalEdges} deps · ${map.endpoints.length} endpoints · ${map.models.length} models · ${map.env.length} env keys · ${map.cycles.modules.length} module cycles`);
  console.log(`→ ${path.relative(process.cwd(), path.join(out, 'STRUCTURE.md'))}, structure.json, modules.dot`);
}
