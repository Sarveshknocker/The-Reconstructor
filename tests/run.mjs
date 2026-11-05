// Tests for The Reconstructor. Offline: a local HTTP server emulates Ollama / OpenAI-compatible / Anthropic APIs.
// Pass --live to also run a real Ollama analysis (needs a running Ollama and RECON_LIVE_MODEL, e.g. qwen2.5-coder:1.5b).
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { satisfies, projectRequirements, recommendModels, probeLLMs, paramsB, detectGpu } from '../skills/recon-environment/scripts/env.mjs';
import { mapProject, tarjanSCC, moduleOf } from '../skills/recon-structure/scripts/map.mjs';
import { redact, chunkText, extractJson, plan, run, status, assemble, makeProvider, toJsonSchema, FILE_SCHEMA, filePrompt, dangerousIn } from '../skills/recon-llm/scripts/llm.mjs';
import { render, check, erDiagram, openapi, topoOrder } from '../skills/recon-blueprint/scripts/render.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(KIT, 'bin', 'reconstruct.mjs');
const node = (args, env = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'recon-'));
const write = (dir, files) => { for (const [rel, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), c); } return dir; };
// Fake credentials are assembled at runtime so the repository contains no secret-shaped literals (scanners stay clean).
const FAKE_KEY = ['AKIA', 'Z7Q3', 'X9PL', 'M2N4', 'B6V8'].join('');
const FAKE_PW = ['hunter', '2', 'hunter', '2'].join('');
const FAKE_PW2 = ['super', 'secret', '1'].join('');
const FAKE_DBPW = ['s3', 'cr3t', 'pw'].join('');

function fixture() {
  return write(tmp(), {
    'package.json': JSON.stringify({ name: 'legacy-shop', main: 'server.js', engines: { node: '>=99' }, dependencies: { express: '^4', prisma: '^5' } }),
    'server.js': "const express = require('express');\nconst orders = require('./src/orders/routes');\nconst app = express();\napp.use(express.json());\napp.use('/orders', orders);\napp.get('/health', (req, res) => res.send('ok'));\napp.listen(process.env.PORT || 3000);\n",
    'src/orders/routes.js': "const router = require('express').Router();\nconst svc = require('./service');\nrouter.get('/:id', async (req, res) => res.json(await svc.find(req.params.id)));\nrouter.post('/', async (req, res) => res.json(await svc.create(req.body)));\nmodule.exports = router;\n",
    'src/orders/service.js': "const repo = require('../billing/repo');\nconst DB_URL = process.env.DATABASE_URL;\nconst password = '" + FAKE_PW + "';\nconst awsKey = '" + FAKE_KEY + "';\nclass OrderService { static getInstance() { return this._i ??= new OrderService(); } }\nasync function find(id) { if (!id) throw new Error('id'); return repo.load(id); }\nasync function create(o) { for (const i of o.items) { if (i.qty < 1) throw new Error('qty'); } return repo.save(o); }\nmodule.exports = { find, create, OrderService };\n",
    'src/billing/repo.js': "const svc = require('../orders/service');\nclass OrderRepository { }\nfunction load(id) { return { id }; }\nfunction save(o) { return o; }\nmodule.exports = { load, save, OrderRepository };\n",
    'src/unused/old.js': "module.exports = function legacyThing() {};\n",
    'prisma/schema.prisma': 'model Customer {\n  id Int @id\n  email String\n}\nmodel Order {\n  id Int @id\n  customer_id Int\n  total Decimal\n}\n',
    'db/001_init.sql': 'CREATE TABLE invoices (\n  id INT PRIMARY KEY,\n  order_id INT NOT NULL,\n  amount DECIMAL(10,2),\n  PRIMARY KEY (id)\n);\n',
    'py/app/__init__.py': '',
    'py/app/models.py': "from sqlalchemy import Column, Integer, String\nfrom .base import Base\nclass User(Base):\n    __tablename__ = 'users'\n    id = Column(Integer, primary_key=True)\n    name = Column(String)\n",
    'py/app/base.py': 'Base = object\n',
    'py/app/web.py': "import os\nfrom flask import Flask\nfrom . import models\napp = Flask(__name__)\nSECRET = os.environ.get('FLASK_SECRET')\n@app.route('/users/<int:uid>', methods=['GET', 'DELETE'])\ndef user(uid):\n    return str(uid)\nif __name__ == '__main__':\n    app.run()\n",
    'java/src/main/java/com/acme/shop/api/OrderController.java': 'package com.acme.shop.api;\nimport com.acme.shop.domain.Order;\n@RestController\npublic class OrderController {\n  @GetMapping("/api/orders")\n  public List<Order> all() { return null; }\n}\n',
    'java/src/main/java/com/acme/shop/domain/Order.java': 'package com.acme.shop.domain;\n@Entity\npublic class Order {\n  private Long id;\n  private String status;\n}\n',
    'go.mod': 'module example.com/tool\n\ngo 1.22\n',
    'cmd/tool/main.go': 'package main\n\nimport (\n  "fmt"\n  "example.com/tool/internal/calc"\n)\n\nfunc main() { fmt.Println(calc.Add(1, 2)) }\n',
    'internal/calc/calc.go': 'package calc\n\nfunc Add(a, b int) int { return a + b }\n',
    'cobol/PAYROLL.cbl': '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. PAYROLL.\n       DATA DIVISION.\n       WORKING-STORAGE SECTION.\n       COPY EMPREC.\n       PROCEDURE DIVISION.\n       MAIN-PARA.\n           DISPLAY "RUN".\n           STOP RUN.\n',
    'cobol/EMPREC.cpy': '       01  EMPLOYEE-RECORD.\n           05  EMP-ID      PIC 9(6).\n           05  EMP-NAME    PIC X(30).\n           05  EMP-SALARY  PIC 9(7)V99 COMP-3.\n',
    'native/util.h': 'int clamp(int v, int lo, int hi);\n',
    'native/util.c': '#include "util.h"\nint clamp(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }\n',
    'native/main.c': '#include "util.h"\nint main(void) { return clamp(5, 0, 3); }\n',
    'test/orders.test.js': "const svc = require('../src/orders/service');\n",
    'node_modules/ignored/index.js': 'module.exports = 1;\n',
    '.env.example': 'DATABASE_URL=\n',
  });
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------------------------------------------------------------- environment
test('env: version ranges, project requirements, model recommendation, LLM probe', async () => {
  assert.ok(satisfies('20.11.1', '>=18'));
  assert.ok(!satisfies('16.20.0', '>=18'));
  assert.ok(satisfies('3.11.4', '>=3.10,<4'));
  assert.ok(!satisfies('3.9.1', '>=3.10,<4'));
  assert.ok(satisfies('18.19.0', '^18.2'));
  assert.ok(satisfies('3.11.9', '3.11'));
  assert.ok(!satisfies('3.12.0', '3.11'));
  assert.ok(satisfies('8.0.100', 'net8.0'));
  assert.ok(satisfies('1.2.3', 'lts/*'));
  const dir = fixture();
  const req = projectRequirements(dir);
  assert.deepEqual(req.find((r) => r.tool === 'node'), { tool: 'node', want: '>=99', source: 'package.json engines.node' });
  assert.equal(req.find((r) => r.tool === 'go').want, '1.22');
  assert.ok(req.some((r) => r.tool === 'cobc (GnuCOBOL)'));
  assert.equal(paramsB({ name: 'qwen2.5:14b' }), 14);
  assert.equal(paramsB({ name: 'x', params: '7.6B' }), 7.6);
  const models = [{ name: 'qwen2.5-coder:1.5b', params: '1.5B', sizeGb: 1 }, { name: 'qwen2.5:14b', params: '14.8B', sizeGb: 9 }, { name: 'llama3:70b', params: '70B', sizeGb: 40 }, { name: 'nomic-embed-text', params: '137M', sizeGb: 0.3 }];
  assert.deepEqual(recommendModels(models, 16), { quality: 'qwen2.5:14b', fast: 'qwen2.5-coder:1.5b' });
  // CPU-only: a 14B model would take many minutes per file, so the small model becomes the recommendation.
  assert.equal(recommendModels(models, 16, { gpu: { kind: 'none' } }).quality, 'qwen2.5-coder:1.5b');
  assert.equal(recommendModels(models, 16, { gpu: { kind: 'nvidia' } }).quality, 'qwen2.5:14b');
  assert.equal(recommendModels([{ name: 'llama3:8b', params: '8B' }], 16, { gpu: { kind: 'none' } }).quality, 'llama3:8b', 'no small model installed: keep what exists (and warn)');
  const fakeProbe = (answers) => async (cmd) => answers[cmd] ?? null;
  if (!(process.platform === 'darwin' && process.arch === 'arm64')) {
    assert.deepEqual(await detectGpu(fakeProbe({ 'nvidia-smi': { code: 0, out: 'NVIDIA GeForce RTX 3060, 12288\n' } })), { kind: 'nvidia', name: 'NVIDIA GeForce RTX 3060', vramGb: 12 });
    assert.equal((await detectGpu(fakeProbe({}))).kind, 'none');
    assert.equal((await detectGpu(fakeProbe({ 'nvidia-smi': { code: 1, out: "'nvidia-smi' is not recognized" } }))).kind, 'none');
  }
  const fx = async (url) => {
    if (url.endsWith('/api/version')) return Response.json({ version: '9.9.9' });
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'm:7b', size: 4.7e9, details: { parameter_size: '7B', family: 'x' } }] });
    throw new Error('refused');
  };
  const llm = await probeLLMs({ fetchImpl: fx, openaiUrls: [] });
  assert.equal(llm.ollama.running, true);
  assert.equal(llm.ollama.models[0].params, '7B');
});

test('env CLI writes ENVIRONMENT.md with host facts and requirement status', () => {
  const dir = fixture();
  const r = node([CLI, 'env', dir, '--no-llm-probe']);
  assert.equal(r.status, 0, r.stderr);
  const md = fs.readFileSync(path.join(dir, '.recon/ENVIRONMENT.md'), 'utf8');
  assert.match(md, /## Host/);
  assert.match(md, /\| node \| >=99 \| package\.json engines\.node \| [\d.]+ \| ⚠️ version mismatch \|/);
});

// ---------------------------------------------------------------- structure
test('map: multi-language resolution, cycles, endpoints, models, env keys, entry points, patterns', () => {
  const dir = fixture();
  const m = mapProject(dir);
  const f = (name) => m.files.find((x) => x.file === name);
  assert.ok(!m.files.some((x) => x.file.startsWith('node_modules')));
  for (const l of ['javascript', 'python', 'java', 'go', 'cobol', 'c']) assert.ok(m.languages[l], `language ${l}`);
  // resolution per language
  assert.deepEqual(f('server.js').imports, ['src/orders/routes.js']);
  assert.ok(f('py/app/web.py').imports.includes('py/app/models.py'));             // from . import models
  assert.ok(f('py/app/models.py').imports.includes('py/app/base.py'));             // from .base import Base
  assert.deepEqual(f('java/src/main/java/com/acme/shop/api/OrderController.java').imports, ['java/src/main/java/com/acme/shop/domain/Order.java']);
  assert.deepEqual(f('cmd/tool/main.go').imports, ['internal/calc/calc.go']);
  assert.deepEqual(f('cobol/PAYROLL.cbl').imports, ['cobol/EMPREC.cpy']);
  assert.deepEqual(f('native/main.c').imports, ['native/util.h']);
  // cycle orders ↔ billing
  assert.ok(m.cycles.files.some((c) => c.includes('src/orders/service.js') && c.includes('src/billing/repo.js')));
  assert.ok(m.cycles.modules.some((c) => c.includes('orders') && c.includes('billing')), JSON.stringify(m.cycles.modules));
  // endpoints
  const eps = m.endpoints.map((e) => `${e.method} ${e.path}`);
  for (const e of ['GET /health', 'GET /:id', 'POST /', 'GET,DELETE /users/<int:uid>', 'GET /api/orders']) assert.ok(eps.includes(e), `endpoint ${e} in ${eps}`);
  // models
  const models = Object.fromEntries(m.models.map((x) => [x.name, x]));
  assert.deepEqual(models.Order.fields.slice(0, 3), ['id', 'customer_id', 'total']);
  assert.deepEqual(models.invoices.fields, ['id', 'order_id', 'amount']);
  assert.deepEqual(models.User.fields, ['id', 'name']);
  assert.equal(m.models.find((x) => x.kind === 'jpa')?.name, 'Order');
  assert.deepEqual(models['EMPLOYEE-RECORD'].fields, ['EMP-ID', 'EMP-NAME', 'EMP-SALARY']);
  // env keys, entry points, patterns, orphans
  assert.deepEqual(m.env.map((e) => e.key), ['DATABASE_URL', 'FLASK_SECRET', 'PORT']);
  const entries = m.entryPoints.map((e) => `${e.file}|${e.kind}`);
  for (const e of ['server.js|package.json main', 'py/app/web.py|python __main__', 'cmd/tool/main.go|go main', 'native/main.c|C/C++ main', 'cobol/PAYROLL.cbl|COBOL main program']) assert.ok(entries.includes(e), `entry ${e}`);
  const pats = m.patterns.map((p) => p.pattern);
  for (const p of ['Singleton', 'Repository', 'MVC Controller', 'Decorator / Middleware']) assert.ok(pats.includes(p), `pattern ${p}`);
  assert.ok(m.orphans.includes('src/unused/old.js'));
  assert.ok(!m.orphans.includes('native/util.c'), 'C implementation units are linked by the build, not orphans');
  assert.ok(m.externalDependencies.npm.includes('express'));
});

test('map: endpoints and models from tests, fixtures and templates stay out of the API; pydantic is not sqlalchemy', () => {
  const dir = write(tmp(), {
    'src/server.js': "import express from 'express';\nconst app = express();\napp.get('/health', h);\napp.get('/health', h);\napp.post('/orders', h);\n",
    'tests/app.test.js': "app.post('/auth/login', h);\n",
    'tests/fixtures/app.js': "app.post('/auth/login', h);\n",
    'templates/python/api.py': "@app.get('/items')\ndef items(): pass\nclass Settings(BaseSettings):\n    db_url: str = 'x'\n",
    'examples/demo.py': "@app.post('/demo')\ndef demo(): pass\n",
    'app/config.py': "from pydantic import BaseModel\nclass Settings(BaseModel):\n    debug: bool = False\n    name: str\n",
    'app/models.py': "class User(Base):\n    __tablename__ = 'users'\n    id = Column(Integer, primary_key=True)\n",
  });
  const m = mapProject(dir);
  assert.deepEqual(m.endpoints.map((e) => `${e.method} ${e.path}`).sort(), ['GET /health', 'POST /orders'], 'duplicates removed, non-product files excluded');
  assert.deepEqual(m.nonProduct.endpoints.map((e) => e.file).sort(), ['examples/demo.py', 'templates/python/api.py', 'tests/app.test.js', 'tests/fixtures/app.js']);
  const kinds = Object.fromEntries(m.models.map((x) => [`${x.file}:${x.name}`, x.kind]));
  assert.equal(kinds['app/config.py:Settings'], 'pydantic');
  assert.equal(kinds['app/models.py:User'], 'sqlalchemy');
  assert.deepEqual(m.models.find((x) => x.kind === 'pydantic').fields, ['debug', 'name']);
  assert.ok(!m.models.some((x) => x.file.startsWith('templates/')), 'template models are not product models');
});

test('llm: the per-file prompt names dangerous APIs found by a deterministic pre-scan', () => {
  // The review's ml.py: the model described pickle, MD5 and yaml.load without calling them risky.
  const ml = 'import pickle, hashlib, requests, yaml\ndef load(blob): return pickle.loads(blob)\ndef h(p): return hashlib.md5(p.encode()).hexdigest()\ndef get(u): return requests.get(u, verify=False)\ndef cfg(s): return yaml.load(s)\n';
  assert.deepEqual(dangerousIn(ml), ['unsafe deserialisation', 'weak hash', 'TLS verification disabled']);
  assert.deepEqual(dangerousIn('cfg = yaml.load(s, Loader=yaml.SafeLoader)\nhashlib.sha256(x)'), []);
  const p = filePrompt({ file: 'ml.py', lang: 'python', chunks: 1, imports: [] }, ml);
  assert.match(p, /pre-scan of this code flagged: unsafe deserialisation; weak hash; TLS verification disabled/);
  assert.match(filePrompt({ file: 'a.py', lang: 'python', chunks: 1 }, 'x = 1\n'), /always name every dangerous API/);
  assert.doesNotMatch(filePrompt({ file: 'a.py', lang: 'python', chunks: 1 }, 'x = 1\n'), /pre-scan/);
});

test('llm: assemble refuses to run before anything was analysed; --timeout is validated and passed through', async () => {
  const dir = write(tmp(), { 'src/a.js': 'export const a = 1;\n' });
  let r = node([CLI, 'llm', 'assemble', dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /run `llm plan`/);
  assert.doesNotMatch(r.stdout + r.stderr, /undefined/);
  assert.throws(() => assemble(dir), /nothing to assemble/);
  assert.equal(node([CLI, 'map', dir]).status, 0);
  plan(dir);
  r = node([CLI, 'llm', 'assemble', dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /skeleton: 0\/1 units analysed/);
  r = node([CLI, 'llm', 'run', dir, '--provider', 'ollama', '--model', 'm', '--timeout', 'soon']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--timeout must be a number of seconds/);
  // A request slower than the timeout is reported as a failure for that unit, not a hang.
  const slow = async (_url, { signal }) => new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new Error('timed out'))));
  const keepAlive = setInterval(() => {}, 1000); // AbortSignal.timeout does not hold the event loop open; a real socket would
  try {
    const out = await run(dir, { provider: 'ollama', model: 'm', fetchImpl: slow, timeoutMs: 50, concurrency: 1 });
    assert.equal(out.stats.failed, 1);
  } finally { clearInterval(keepAlive); }
});

test('map: directory imports (require(".."), "../", ".") resolve to index files', () => {
  const dir = write(tmp(), {
    'index.js': "module.exports = require('./lib/core');\n", 'lib/core.js': 'exports.x = 1;\n', 'lib/index.js': 'exports.y = 1;\n',
    'test/app.js': "const app = require('..');\n", 'test/b.js': "const app = require('../');\n", 'lib/self.js': "const me = require('.');\n",
  });
  const imp = Object.fromEntries(mapProject(dir).files.map((f) => [f.file, f.imports]));
  assert.deepEqual(imp['test/app.js'], ['index.js']);
  assert.deepEqual(imp['test/b.js'], ['index.js']);
  assert.deepEqual(imp['lib/self.js'], ['lib/index.js']);
});

test('graph: central files, blast radius with covering tests, paths, hidden coupling and bus factor from git', () => {
  const dir = write(tmp(), {
    'src/db.js': 'export const q = 1;\n', 'src/users.js': "import { q } from './db.js';\n", 'src/orders.js': "import { q } from './db.js';\nimport './users.js';\n",
    'src/api.js': "import './orders.js';\nimport './users.js';\n", 'src/billing/invoice.js': 'export const i = 1;\n', 'src/billing/tax.js': 'export const t = 1;\n',
    'test/orders.test.js': "import '../src/orders.js';\n", 'examples/demo.js': "import '../src/db.js';\n",
  });
  const g = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 'Ana'); g('add', '-A'); g('commit', '-qm', 'init');
  // invoice.js and tax.js never import each other but always change together: hidden coupling.
  for (let i = 0; i < 4; i++) {
    fs.appendFileSync(path.join(dir, 'src/billing/invoice.js'), `// ${i}\n`); fs.appendFileSync(path.join(dir, 'src/billing/tax.js'), `// ${i}\n`);
    g('add', '-A'); g('-c', 'user.name=Ana', 'commit', '-qm', `billing ${i}`);
  }
  fs.appendFileSync(path.join(dir, 'src/api.js'), '// b\n'); g('add', '-A'); g('-c', 'user.name=Bo', 'commit', '-qm', 'api');
  assert.equal(node([CLI, 'map', dir]).status, 0);
  let r = node([CLI, 'graph', dir, 'core', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const core = JSON.parse(r.stdout);
  assert.equal(core[0].file, 'src/db.js', 'the file everything relies on ranks first');
  assert.ok(!core.some((c) => c.file.startsWith('test/') || c.file.startsWith('examples/')), 'tests and examples are not "core"');
  r = JSON.parse(node([CLI, 'graph', dir, 'impact', 'src/db.js', '--json']).stdout);
  assert.deepEqual(r.dependents.map((d) => d.file).sort(), ['examples/demo.js', 'src/api.js', 'src/orders.js', 'src/users.js', 'test/orders.test.js']);
  assert.deepEqual(r.tests.map((d) => d.file), ['test/orders.test.js']);
  assert.match(node([CLI, 'graph', dir, 'impact', 'src/billing/tax.js']).stdout, /no test reaches this file/);
  assert.deepEqual(JSON.parse(node([CLI, 'graph', dir, 'path', 'api.js', 'db.js', '--json']).stdout).path, ['src/api.js', 'src/orders.js', 'src/db.js']);
  const coupling = JSON.parse(node([CLI, 'graph', dir, 'coupling', '--json']).stdout);
  assert.deepEqual(coupling.map((p) => [p.a, p.b, p.hidden]), [['src/billing/invoice.js', 'src/billing/tax.js', true]]);
  const owners = JSON.parse(node([CLI, 'graph', dir, 'owners', '--anonymize', '--json']).stdout);
  assert.ok(owners.every((o) => /^author-\d+$/.test(o.mainAuthor)), '--anonymize hides names');
  r = node([CLI, 'graph', dir, 'all']);
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['GRAPH.md', 'graph.json', 'graph.html']) assert.ok(fs.existsSync(path.join(dir, '.recon', f)), `missing ${f}`);
  assert.equal(node([CLI, 'graph', dir, 'impact', 'nope.js']).status, 1);
  assert.equal(node([CLI, 'graph', write(tmp(), { 'a.js': '' }), 'core']).status, 1, 'graph before map explains what to run');
});

test('map: Tarjan SCC, module naming, CLI outputs', () => {
  assert.deepEqual(tarjanSCC(['a', 'b', 'c', 'd'], [['a', 'b'], ['b', 'c'], ['c', 'a'], ['c', 'd']]).map((c) => c.sort()), [['a', 'b', 'c']]);
  assert.deepEqual(tarjanSCC(['x'], [['x', 'x']]), [['x']]);
  assert.equal(moduleOf('src/app.c'), 'src');
  assert.equal(moduleOf('src/orders/service.js'), 'orders');
  assert.equal(moduleOf('src/main/java/com/acme/billing/Invoice.java'), 'billing');
  const dir = fixture();
  const r = node([CLI, 'map', dir]);
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['STRUCTURE.md', 'structure.json', 'modules.dot']) assert.ok(fs.existsSync(path.join(dir, '.recon', f)));
  assert.match(fs.readFileSync(path.join(dir, '.recon/STRUCTURE.md'), 'utf8'), /```mermaid\nflowchart LR/);
});

// ---------------------------------------------------------------- LLM coordinator
test('llm: redaction, chunking, JSON extraction, schema derivation', () => {
  const r = redact(`const k = '${FAKE_KEY}';\nconst password = "${FAKE_PW2}";\nconst url = "postgres://app:${FAKE_DBPW}@db:5432/x";`);
  assert.ok(!r.text.includes(FAKE_KEY) && !r.text.includes(FAKE_PW2) && !r.text.includes(FAKE_DBPW));
  assert.match(r.text, /password = "\[REDACTED\]"/);
  assert.match(r.text, /postgres:\/\/app:\[REDACTED\]@db/);
  assert.equal(r.redactions, 3);
  // Short, low-entropy literals in secret-named variables are redacted too (they leak with --allow-cloud).
  const weak = redact('export const JWT_SECRET = "secret";\nDB_PASSWORD: \'pw\'\nconst apiToken = `t0k`;\nconst tokenizer = "bert";');
  assert.match(weak.text, /JWT_SECRET = "\[REDACTED\]"/);
  assert.match(weak.text, /DB_PASSWORD: '\[REDACTED\]'/);
  assert.match(weak.text, /apiToken = `\[REDACTED\]`/);
  assert.match(weak.text, /tokenizer = "bert"/, 'a variable that merely contains "token" is not a secret');
  assert.equal(weak.redactions, 3);
  assert.equal(redact('password = "hunter2hunter2"').redactions, 1, 'one secret is counted once');
  const big = Array.from({ length: 900 }, (_, i) => (i % 30 === 0 ? `function f${i}() {` : `  x += ${i}; // padding padding padding`)).join('\n');
  const chunks = chunkText(big, 6000);
  assert.ok(chunks.length > 3 && chunks.every((c) => c.text.length <= 6000 * 1.3));
  assert.equal(chunks.map((c) => c.text).join('\n'), big, 'chunks reassemble to the original');
  assert.equal(chunks[1].start, chunks[0].end + 1);
  assert.deepEqual(extractJson('Sure!\n```json\n{"a": {"b": "}"}}\n```'), { a: { b: '}' } });
  assert.deepEqual(extractJson('prefix {"x": [1,2]} suffix'), { x: [1, 2] });
  assert.equal(extractJson('no json here'), null);
  const s = toJsonSchema(FILE_SCHEMA);
  assert.equal(s.properties.keyElements.items.properties.sideEffects.type, 'string');
  assert.ok(s.required.includes('businessRules'));
});

test('llm: cloud providers are refused without --allow-cloud; host mode needs no model', () => {
  assert.throws(() => makeProvider({ provider: 'anthropic', model: 'x' }), /allow-cloud/);
  const prev = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_BASE_URL = 'https://api.example.com/v1';
  assert.throws(() => makeProvider({ provider: 'openai', model: 'x' }), /allow-cloud/);
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1234/v1';
  assert.ok(makeProvider({ provider: 'openai', model: 'x' }).local);
  if (prev === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = prev;
  assert.equal(makeProvider({ provider: 'host' }).host, true);
  assert.throws(() => makeProvider({ provider: 'nope' }), /Unknown provider/);
});

// Mock LLM server: Ollama /api/chat, OpenAI /v1/chat/completions, Anthropic /v1/messages.
function startMockLLM({ badFirst = new Set() } = {}) {
  const seenPrompts = [];
  const counts = { ollama: 0, openai: 0, anthropic: 0 };
  const answered = new Map();
  const reply = (prompt) => {
    const file = /from the file `([^`]+)`/.exec(prompt)?.[1];
    if (file) {
      const n = (answered.get(file) ?? 0) + 1; answered.set(file, n);
      if (badFirst.has(file) && n === 1) return 'Sorry, here is prose instead of JSON.';
      return '```json\n' + JSON.stringify({ purpose: `Purpose of ${file}`, responsibilities: ['r1'], keyElements: [{ name: 'fn', kind: 'function', description: 'does x', inputs: 'a', outputs: 'b', sideEffects: 'none' }], dataFlow: 'in→out', stateAndSideEffects: [], businessRules: ['qty >= 1'], errorHandling: 'throws', concurrency: 'none', dependencies: { internal: [], external: [] }, configuration: [], patterns: [{ name: 'Repository', evidence: 'repo.js' }], risks: ['cycle'], modernizationNotes: [] }) + '\n```';
    }
    if (/Synthesize the module/.test(prompt)) return JSON.stringify({ purpose: 'Module purpose', responsibilities: ['m1'], publicInterface: ['api()'], internalStructure: 'flat', dataOwned: ['orders'], collaborators: ['billing'], keyFlows: [], patterns: [], businessRules: [], qualityConcerns: ['cycle'], modernizationNotes: ['split'] });
    return JSON.stringify({ systemPurpose: 'An order shop', architectureStyle: ['Layered', 'MVC'], layers: [{ name: 'API', modules: ['orders'], role: 'HTTP' }], keyFlows: [{ name: 'Create order', steps: ['POST /', 'validate', 'save'] }], crossCuttingConcerns: ['logging'], technologyStack: ['Node'], designPatterns: [{ name: 'Repository', where: 'billing' }], risks: ['orders↔billing cycle'], modernizationOptions: [{ option: 'Modular monolith', benefits: ['clear boundaries', 'testability'], costs: 'refactor' }] });
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const j = body ? JSON.parse(body) : {};
      const send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/chat') { counts.ollama++; const p = j.messages.at(-1).content; seenPrompts.push(p); return send({ message: { role: 'assistant', content: reply(p) }, _opts: j.options }); }
      if (req.url === '/v1/chat/completions') { counts.openai++; const p = j.messages.at(-1).content; seenPrompts.push(p); return send({ choices: [{ message: { content: reply(p) } }] }); }
      if (req.url === '/v1/messages') {
        counts.anthropic++;
        if (req.headers['x-api-key'] !== 'test-key' || req.headers['anthropic-version'] !== '2023-06-01') { res.writeHead(401); return res.end('bad auth'); }
        const p = j.messages.at(-1).content; seenPrompts.push(p); return send({ content: [{ type: 'text', text: reply(p) }] });
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, server, seenPrompts, counts })));
}

test('llm: map-reduce via Ollama API — retries bad JSON, redacts secrets, caches, completes modules & system', async () => {
  const dir = fixture();
  node([CLI, 'map', dir]);
  const mock = await startMockLLM({ badFirst: new Set(['src/orders/routes.js']) });
  process.env.OLLAMA_HOST = mock.url;
  try {
    const pl = plan(dir);
    assert.ok(pl.totals.redactions >= 2);
    const r1 = await run(dir, { provider: 'ollama', model: 'mock', concurrency: 3 });
    const st = status(dir);
    assert.equal(st.coveragePct, 100, JSON.stringify(st.missing));
    assert.equal(st.modules, st.modulesTotal);
    assert.equal(st.system, true);
    assert.equal(r1.stats.failed, 0);
    assert.ok(mock.seenPrompts.every((p) => !p.includes(FAKE_KEY) && !p.includes(FAKE_PW)), 'secrets must never reach the model');
    const calls = mock.counts.ollama;
    const r2 = await run(dir, { provider: 'ollama', model: 'mock' });
    assert.equal(r2.stats.cached, pl.totals.units);
    assert.equal(mock.counts.ollama, calls, 'fully cached rerun makes no model calls');
    assemble(dir);
    const md = fs.readFileSync(path.join(dir, '.recon/LOGIC.md'), 'utf8');
    assert.match(md, /\*\*Purpose:\*\* An order shop/);
    assert.match(md, /\*\*Architecture style:\*\* Layered; MVC/);                 // arrays normalised
    assert.match(md, /benefits: clear boundaries; testability/);
    assert.match(md, /### `src\/orders\/service\.js`/);
    assert.ok(!md.includes('[object Object]'));
  } finally { delete process.env.OLLAMA_HOST; mock.server.close(); }
});

test('llm: OpenAI-compatible and Anthropic providers speak their wire formats', async () => {
  const mock = await startMockLLM();
  try {
    process.env.OPENAI_BASE_URL = `${mock.url}/v1`;
    const o = makeProvider({ provider: 'openai', model: 'm' });
    assert.match(await o.chat('sys', 'Synthesize the module x'), /Module purpose/);
    process.env.ANTHROPIC_BASE_URL = mock.url;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const a = makeProvider({ provider: 'anthropic', allowCloud: true });
    assert.equal(a.model, 'claude-sonnet-5');
    assert.match(await a.chat('sys', 'Synthesize the module x'), /Module purpose/);
    assert.equal(mock.counts.openai, 1);
    assert.equal(mock.counts.anthropic, 1);
  } finally { delete process.env.OPENAI_BASE_URL; delete process.env.ANTHROPIC_BASE_URL; delete process.env.ANTHROPIC_API_KEY; mock.server.close(); }
});

test('llm: host mode writes packets; answered packets count toward coverage', async () => {
  const dir = fixture();
  node([CLI, 'map', dir]);
  plan(dir);
  const r = await run(dir, { provider: 'host' });
  const packets = fs.readdirSync(path.join(dir, '.recon/llm/packets'));
  assert.equal(r.stats.packets, packets.length);
  const pk = fs.readFileSync(path.join(dir, '.recon/llm/packets', packets[0]), 'utf8');
  const target = /Write the JSON answer to: `([^`]+)`/.exec(pk)[1];
  assert.ok(!pk.includes(FAKE_KEY));
  fs.mkdirSync(path.dirname(path.join(dir, target)), { recursive: true });
  const unit = /Analysis packet — (.+)/.exec(pk)[1].trim();
  fs.writeFileSync(path.join(dir, target), JSON.stringify({ unit, file: unit.split('#')[0], analysis: { purpose: 'answered by host' } }));
  const st = status(dir);
  assert.equal(st.analysed, 1);
  const again = await run(dir, { provider: 'host' });
  assert.equal(again.stats.cached, 1);
});

// ---------------------------------------------------------------- blueprint
test('render: arc42/C4 skeleton, ER relations, OpenAPI paths, build order, check gate, no overwrite', async () => {
  const dir = fixture();
  node([CLI, 'env', dir, '--no-llm-probe']);
  node([CLI, 'map', dir]);
  const r = render(dir);
  assert.equal(r.written.length, 7);
  const bp = fs.readFileSync(path.join(dir, '.recon/blueprint/ARCHITECTURE_BLUEPRINT.md'), 'utf8');
  for (const h of ['## 1. Introduction & goals', '## 3. Context & scope (C4 level 1)', '## 5. Building blocks (C4 levels 2–3)', '## 11. Risks & technical debt', '## 12. Glossary']) assert.ok(bp.includes(h), h);
  assert.match(bp, /Module cycles: .*orders.*billing|Module cycles: .*billing.*orders/);
  const s = JSON.parse(fs.readFileSync(path.join(dir, '.recon/structure.json'), 'utf8'));
  assert.match(erDiagram(s.models), /Customer \|\|--o\{ Order : "customer_id"/);
  const oa = openapi(s);
  assert.match(oa, /\/users\/\{uid\}:/);
  assert.match(oa, /\/api\/orders:/);
  assert.match(oa, /name: "uid"/);
  const order = topoOrder(s);
  assert.ok(order.indexOf('calc') < order.indexOf('tool') || !order.includes('tool'), `order ${order}`);
  const c1 = check(dir);
  assert.equal(c1.ok, false);
  assert.ok(c1.open.length > 10);
  // AI completes the documents
  for (const f of fs.readdirSync(path.join(dir, '.recon/blueprint'))) {
    const p = path.join(dir, '.recon/blueprint', f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/<!-- AI: [^>]*? -->/g, 'Verified content.').replace(/TODO[^"\n]*/g, 'Described'));
  }
  assert.equal(check(dir).ok, true);
  const r2 = render(dir);
  assert.equal(r2.kept.length, 7, 'completed documents are never overwritten');
  assert.ok(fs.existsSync(path.join(dir, '.recon/blueprint/ARCHITECTURE_BLUEPRINT.generated.md')));
  assert.equal(check(dir).ok, true, '*.generated.* files do not count as open work');
});

test('CLI all: one call runs env → map → plan → host packets → assemble → render', () => {
  const dir = fixture();
  const r = node([CLI, 'all', dir, '--provider', 'host'], { OLLAMA_HOST: 'http://127.0.0.1:9' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const f of ['ENVIRONMENT.md', 'STRUCTURE.md', 'llm/plan.json', 'LOGIC.md', 'blueprint/ARCHITECTURE_BLUEPRINT.md', 'blueprint/openapi.yaml']) assert.ok(fs.existsSync(path.join(dir, '.recon', f)), `missing ${f}`);
  assert.ok(fs.readdirSync(path.join(dir, '.recon/llm/packets')).length > 10);
  assert.equal(node([CLI, 'check', dir]).status, 1);
});

// ---------------------------------------------------------------- installer & skills
test('init → update → remove round-trip; installed kit includes bin and is ignored by the mapper', () => {
  const dir = write(tmp(), { 'AGENTS.md': '# Team\nKeep.\n', 'app.js': "require('./lib');\n", 'lib.js': 'module.exports = 1;\n' });
  let r = node([CLI, 'init', dir]);
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursor/rules/the-reconstructor.mdc', '.windsurf/rules/the-reconstructor.md', '.clinerules/the-reconstructor.md', '.claude/skills/reconstructor/SKILL.md', '.claude/agents/recon-code-reader.md', '.recon-kit/bin/reconstruct.mjs', '.recon-kit/skills/recon-llm/scripts/llm.mjs']) assert.ok(fs.existsSync(path.join(dir, f)), `missing ${f}`);
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /Keep\.[\s\S]*\.recon-kit\/skills\/reconstructor\/SKILL\.md/);
  const m = mapProject(dir);
  assert.deepEqual(m.files.map((f) => f.file).sort(), ['app.js', 'lib.js'], 'kit and AI-tool folders are not analysed');
  r = node([path.join(dir, '.recon-kit/bin/reconstruct.mjs'), 'map', dir]);
  assert.equal(r.status, 0, r.stderr);
  r = node([CLI, 'update', dir]);
  assert.equal((fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8').match(/reconstructor:start/g) ?? []).length, 1);
  r = node([CLI, 'remove', dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), '# Team\nKeep.\n');
  assert.ok(!fs.existsSync(path.join(dir, '.recon-kit')));
});

test('every skill has valid frontmatter, referenced files exist, orchestrator routes to all', () => {
  const skills = fs.readdirSync(path.join(KIT, 'skills'));
  for (const s of skills) {
    const md = fs.readFileSync(path.join(KIT, 'skills', s, 'SKILL.md'), 'utf8');
    const fm = md.match(/^---\nname: ([\w-]+)\ndescription: (.+)\n---/);
    assert.ok(fm, `${s}: bad frontmatter`);
    assert.equal(fm[1], s);
    for (const ref of md.matchAll(/`((?:references|templates|scripts)\/[\w./-]+\.\w+)`/g)) assert.ok(fs.existsSync(path.join(KIT, 'skills', s, ref[1])), `${s}: missing ${ref[1]}`);
  }
  const orch = fs.readFileSync(path.join(KIT, 'skills/reconstructor/SKILL.md'), 'utf8');
  for (const s of skills.filter((x) => x !== 'reconstructor')) assert.ok(orch.includes(s), `orchestrator does not route to ${s}`);
});

if (process.env.LIVE === '1' || process.argv.includes('--live')) {
  test('LIVE: real Ollama analysis of a small project', async () => {
    const model = process.env.RECON_LIVE_MODEL || 'qwen2.5-coder:1.5b';
    const dir = write(tmp(), { 'calc.js': "const tax = require('./tax');\nfunction total(items) { return items.reduce((s, i) => s + i.price * i.qty, 0) * (1 + tax.rate()); }\nmodule.exports = { total };\n", 'tax.js': 'exports.rate = () => 0.18;\n' });
    node([CLI, 'map', dir]);
    plan(dir);
    await run(dir, { provider: 'ollama', model });
    const st = status(dir);
    assert.equal(st.coveragePct, 100, JSON.stringify(st));
    assert.equal(st.system, true);
  });
}

let failed = 0;
for (const t of tests) {
  try { await t.fn(); console.log(`✔ ${t.name}`); }
  catch (e) { failed++; console.log(`✖ ${t.name}\n   ${String(e.message).split('\n').slice(0, 10).join('\n   ')}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
