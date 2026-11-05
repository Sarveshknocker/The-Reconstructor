#!/usr/bin/env node
// The Reconstructor — query the code graph instead of grepping (zero dependencies, Node >= 18).
// Reads .recon/structure.json (from map.mjs) and, for history questions, the project's git log.
//
//   node graph.mjs <project> all                       → .recon/GRAPH.md + .recon/graph.html (+ graph.json)
//   node graph.mjs <project> core [--top 20]           most central files (PageRank on the import graph)
//   node graph.mjs <project> impact <file> [--depth 9] everything that depends on <file>, and the tests that cover it
//   node graph.mjs <project> deps <file>               what <file> depends on (transitively)
//   node graph.mjs <project> path <from> <to>          shortest import path between two files
//   node graph.mjs <project> communities               clusters of files that belong together vs. their folders
//   node graph.mjs <project> coupling [--min 3]        files that change together in git (hidden coupling)
//   node graph.mjs <project> owners [--anonymize]      who knows each module; bus factor
//   node graph.mjs <project> html                      interactive, offline .recon/graph.html
//
// Edges are tagged: "import" = extracted from source; "co-change" = inferred from git history.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

export function loadGraph(map) {
  const files = map.files ?? [];
  const nodes = files.map((f) => f.file);
  const known = new Set(nodes);
  const edges = [];
  for (const f of files) for (const t of f.imports ?? []) if (known.has(t) && t !== f.file) edges.push([f.file, t]);
  const out = new Map(nodes.map((n) => [n, []])); const inn = new Map(nodes.map((n) => [n, []]));
  for (const [a, b] of edges) { out.get(a).push(b); inn.get(b).push(a); }
  return { nodes, edges, out, inn, info: new Map(files.map((f) => [f.file, f])) };
}

/** PageRank (damping 0.85); dangling nodes spread their rank evenly. Higher = more of the system relies on it. */
export function pagerank(g, { d = 0.85, iterations = 60 } = {}) {
  const n = g.nodes.length; if (!n) return new Map();
  let rank = new Map(g.nodes.map((v) => [v, 1 / n]));
  for (let it = 0; it < iterations; it++) {
    let dangling = 0; for (const v of g.nodes) if (!g.out.get(v).length) dangling += rank.get(v);
    const next = new Map(g.nodes.map((v) => [v, (1 - d) / n + (d * dangling) / n]));
    for (const v of g.nodes) { const outs = g.out.get(v); for (const w of outs) next.set(w, next.get(w) + (d * rank.get(v)) / outs.length); }
    rank = next;
  }
  return rank;
}

export function reach(g, start, dir = 'in', maxDepth = 9) {
  const adj = dir === 'in' ? g.inn : g.out;
  const seen = new Map([[start, 0]]); const queue = [start];
  while (queue.length) { const v = queue.shift(); const dist = seen.get(v); if (dist >= maxDepth) continue; for (const w of adj.get(v) ?? []) if (!seen.has(w)) { seen.set(w, dist + 1); queue.push(w); } }
  seen.delete(start);
  return [...seen].map(([file, depth]) => ({ file, depth })).sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file));
}

export function shortestPath(g, from, to) {
  const prev = new Map([[from, null]]); const queue = [from];
  while (queue.length) { const v = queue.shift(); if (v === to) break; for (const w of g.out.get(v) ?? []) if (!prev.has(w)) { prev.set(w, v); queue.push(w); } }
  if (!prev.has(to)) return null;
  const p = []; for (let v = to; v !== null; v = prev.get(v)) p.unshift(v);
  return p;
}

/** Deterministic label propagation on the undirected import graph; compares clusters with folder modules. */
export function communities(g, { iterations = 20 } = {}) {
  const nb = new Map(g.nodes.map((v) => [v, [...g.out.get(v), ...g.inn.get(v)]]));
  const label = new Map(g.nodes.map((v) => [v, v]));
  const order = [...g.nodes].sort();
  for (let it = 0; it < iterations; it++) {
    let changed = false;
    for (const v of order) {
      const counts = new Map(); for (const w of nb.get(v)) counts.set(label.get(w), (counts.get(label.get(w)) ?? 0) + 1);
      if (!counts.size) continue;
      const max = Math.max(...counts.values());
      const best = [...counts].filter(([, c]) => c === max).map(([l]) => l).sort()[0];
      if (best !== label.get(v) && (counts.get(label.get(v)) ?? 0) < max) { label.set(v, best); changed = true; }
    }
    if (!changed) break;
  }
  const groups = new Map(); for (const [v, l] of label) { if (!groups.has(l)) groups.set(l, []); groups.get(l).push(v); }
  const list = [...groups.values()].filter((m) => m.length >= 2).sort((a, b) => b.length - a.length).map((members, i) => {
    const mods = new Map(); for (const f of members) { const m = g.info.get(f)?.module ?? '.'; mods.set(m, (mods.get(m) ?? 0) + 1); }
    const [dominant, count] = [...mods].sort((a, b) => b[1] - a[1])[0];
    return { id: i + 1, size: members.length, dominantModule: dominant, purity: Math.round((count / members.length) * 100) / 100, modules: Object.fromEntries(mods), members: members.sort(),
      misplaced: members.filter((f) => (g.info.get(f)?.module ?? '.') !== dominant).sort() };
  });
  return list;
}

function git(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

/** Parses `git log --name-only` into commits [{ author, files }]. Bulk commits (> maxFiles) are skipped: they are noise. */
export function readHistory(root, { limit = 3000, maxFiles = 30 } = {}) {
  const raw = git(root, ['log', `-n${limit}`, '--no-merges', '--name-only', '--format=%x00%an']);
  if (raw === null) return null;
  return raw.split('\u0000').slice(1).map((block) => { const [author, ...rest] = block.split('\n'); return { author: author.trim(), files: rest.map((s) => s.trim()).filter(Boolean) }; })
    .filter((c) => c.files.length && c.files.length <= maxFiles);
}

/** Example, demo, sample, docs, fixture and test folders are not the product: kept out of rankings by default. */
export const NON_PRODUCT = /(^|\/)(examples?|samples?|demos?|docs?|fixtures?|benchmarks?|tests?|__tests__|spec)\//i;

/**
 * Logical (change) coupling: pairs of product files that keep changing in the same commits. Tests changing with the
 * code they test is expected, so tests and examples are left out unless includeAll is set.
 */
export function coupling(commits, g, { minShared = 3, minDegree = 0.5, top = 30, includeAll = false } = {}) {
  const known = new Set(g.nodes.filter((f) => includeAll || (!g.info.get(f)?.test && !NON_PRODUCT.test(f)))); const revs = new Map(); const pairs = new Map();
  for (const c of commits) {
    const fs_ = [...new Set(c.files.filter((f) => known.has(f)))].sort();
    for (const f of fs_) revs.set(f, (revs.get(f) ?? 0) + 1);
    for (let i = 0; i < fs_.length; i++) for (let j = i + 1; j < fs_.length; j++) { const k = `${fs_[i]}\u0000${fs_[j]}`; pairs.set(k, (pairs.get(k) ?? 0) + 1); }
  }
  const linked = (a, b) => g.out.get(a)?.includes(b) || g.out.get(b)?.includes(a);
  return [...pairs].map(([k, shared]) => { const [a, b] = k.split('\u0000'); const degree = shared / Math.min(revs.get(a), revs.get(b)); return { a, b, shared, degree: Math.round(degree * 100) / 100, hidden: !linked(a, b), crossModule: g.info.get(a)?.module !== g.info.get(b)?.module }; })
    .filter((p) => p.shared >= minShared && p.degree >= minDegree)
    .sort((x, y) => Number(y.hidden) - Number(x.hidden) || y.degree - x.degree || y.shared - x.shared).slice(0, top);
}

/** Knowledge distribution per module: main author share and bus factor (fewest people covering > 50% of changes). */
export function owners(commits, g, { anonymize = false } = {}) {
  const modOf = (f) => g.info.get(f)?.module;
  const per = new Map(); const alias = new Map();
  const name = (a) => (anonymize ? (alias.get(a) ?? (alias.set(a, `author-${alias.size + 1}`), alias.get(a))) : a);
  for (const c of commits) for (const m of new Set(c.files.map(modOf).filter(Boolean))) { if (!per.has(m)) per.set(m, new Map()); per.get(m).set(name(c.author), (per.get(m).get(name(c.author)) ?? 0) + 1); }
  return [...per].map(([module, authors]) => {
    const sorted = [...authors].sort((a, b) => b[1] - a[1]); const total = sorted.reduce((s, [, n]) => s + n, 0);
    let acc = 0; let bus = 0; for (const [, n] of sorted) { acc += n; bus++; if (acc > total / 2) break; }
    return { module, changes: total, authors: sorted.length, busFactor: bus, mainAuthor: sorted[0][0], mainShare: Math.round((sorted[0][1] / total) * 100) / 100 };
  }).sort((a, b) => a.busFactor - b.busFactor || b.changes - a.changes);
}

export function analyse(root, map, { anonymize = false, includeExamples = false } = {}) {
  const g = loadGraph(map);
  const pr = pagerank(g);
  const tests = new Set(map.files.filter((f) => f.test).map((f) => f.file));
  const core = [...pr].filter(([f]) => !tests.has(f) && (includeExamples || !NON_PRODUCT.test(f))).sort((a, b) => b[1] - a[1]).slice(0, 25)
    .map(([file, r]) => ({ file, rank: Math.round(r * 10000) / 10000, dependents: reach(g, file, 'in').length, tested: reach(g, file, 'in').some((x) => tests.has(x.file)) }));
  const comms = communities(g);
  const commits = readHistory(root);
  return { g, pr, core, communities: comms, coupling: commits ? coupling(commits, g) : null, owners: commits ? owners(commits, g, { anonymize }) : null, history: commits ? commits.length : 0 };
}

export function graphMarkdown(a, map) {
  const drift = a.communities.filter((c) => c.size >= 3 && c.misplaced.length).slice(0, 15);
  return `# Code graph insights: ${map.name}

_Generated ${new Date().toISOString().slice(0, 10)} from structure.json (${map.files.length} files, ${a.g.edges.length} import edges)${a.history ? ` and ${a.history} commits` : ' (no git history)'}. Open \`graph.html\` to explore it._

## Core files (PageRank over imports)
The files most of the system relies on (examples, docs, fixtures and tests excluded). Read them first; change them with the most care.

| # | File | Rank | Dependents (transitive) | Covered by a test? |
|---|---|---|---|---|
${a.core.slice(0, 20).map((c, i) => `| ${i + 1} | \`${c.file}\` | ${c.rank} | ${c.dependents} | ${c.tested ? 'yes' : '**no**'} |`).join('\n')}

## Clusters vs. folders (architecture drift)
Label propagation groups files that import each other. Where a cluster spans folders, the folder structure no longer
matches how the code is actually wired.

${drift.length ? `| Cluster | Files | Mostly in | Purity | Files outside that module |\n|---|---|---|---|---|\n${drift.map((c) => `| ${c.id} | ${c.size} | \`${c.dominantModule}\` | ${Math.round(c.purity * 100)}% | ${c.misplaced.slice(0, 6).map((f) => `\`${f}\``).join(', ')}${c.misplaced.length > 6 ? ` +${c.misplaced.length - 6}` : ''} |`).join('\n')}` : 'No drift: clusters match the folder modules.'}

## Change coupling (inferred from git)
Files that keep changing together. **Hidden** pairs have no import between them: a shared assumption, duplicated logic or
a contract that is not visible in the code.

${a.coupling === null ? 'No git history available.' : a.coupling.length ? `| Files | Changed together | Coupling | Hidden | Across modules |\n|---|---|---|---|---|\n${a.coupling.slice(0, 20).map((p) => `| \`${p.a}\` ↔ \`${p.b}\` | ${p.shared}× | ${Math.round(p.degree * 100)}% | ${p.hidden ? '**yes**' : 'no'} | ${p.crossModule ? 'yes' : 'no'} |`).join('\n')}` : 'No strongly coupled pairs (≥ 3 shared commits, ≥ 50%).'}

## Knowledge distribution (bus factor)
Bus factor = the fewest people who made more than half of a module's changes. 1 means one person holds that knowledge.

${a.owners === null ? 'No git history available.' : `| Module | Changes | Authors | Bus factor | Main author | Main share |\n|---|---|---|---|---|---|\n${a.owners.slice(0, 25).map((o) => `| \`${o.module}\` | ${o.changes} | ${o.authors} | ${o.busFactor === 1 ? '**1**' : o.busFactor} | ${o.mainAuthor} | ${Math.round(o.mainShare * 100)}% |`).join('\n')}`}
`;
}

export function graphHtml(a, map) {
  const tests = new Set(map.files.filter((f) => f.test).map((f) => f.file));
  const cyc = new Set((map.cycles?.files ?? []).flat());
  const coreSet = new Set(a.core.slice(0, 10).map((c) => c.file));
  const nodes = a.g.nodes.map((f) => { const i = a.g.info.get(f); return { id: f, m: i.module, loc: i.loc, cx: i.complexity, fi: a.g.inn.get(f).length, fo: a.g.out.get(f).length, ch: i.churn ?? 0, r: Math.round(a.pr.get(f) * 10000) / 10000, t: tests.has(f) ? 1 : 0, c: cyc.has(f) ? 1 : 0, k: coreSet.has(f) ? 1 : 0 }; });
  const edges = a.g.edges.map(([s, t]) => [s, t]);
  const co = (a.coupling ?? []).filter((p) => p.hidden).map((p) => [p.a, p.b, p.shared]);
  const data = JSON.stringify({ name: map.name, nodes, edges, co }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Code graph: ${map.name.replace(/[<&]/g, '')}</title>
<style>
:root{--bg:#f7f7f5;--fg:#1d1d1b;--muted:#6b6b66;--panel:#fff;--line:#d9d9d4;--edge:rgba(40,40,40,.12);--cyc:#d1453b;--co:#7a4fd6;--hi:#e08a00}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--fg:#ecebe6;--muted:#a3a29b;--panel:#1e1e1c;--line:#34342f;--edge:rgba(230,230,220,.12)}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--fg);display:grid;grid-template-columns:1fr 320px;height:100vh}
canvas{width:100%;height:100vh;display:block;cursor:grab}aside{border-left:1px solid var(--line);background:var(--panel);padding:16px;overflow:auto}
h1{font-size:16px;margin:0 0 8px}input{width:100%;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
label{display:block;margin:6px 0;color:var(--muted)}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;margin:12px 0}dt{color:var(--muted)}dd{margin:0;word-break:break-all}
ul{padding-left:18px;margin:6px 0}li{cursor:pointer}li:hover{text-decoration:underline}.legend span{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;vertical-align:middle}
@media (max-width:700px){body{grid-template-columns:1fr;grid-template-rows:60vh auto}canvas{height:60vh}aside{border-left:0;border-top:1px solid var(--line)}}
</style></head><body>
<canvas id="c" aria-label="Interactive dependency graph"></canvas>
<aside><h1 id="title"></h1><input id="q" placeholder="Search files…" aria-label="Search files">
<label><input type="checkbox" id="tests"> show tests</label><label><input type="checkbox" id="cochg" checked> show hidden co-change (git)</label>
<p class="legend"><span style="background:var(--cyc)"></span>in a dependency cycle · <span style="background:var(--co)"></span>hidden co-change · ring = core file</p>
<div id="info"><p>Drag to pan, scroll to zoom, click a file for details. Size = lines of code; colour = module.</p></div></aside>
<script>
const D=${data};
const cv=document.getElementById('c'),ctx=cv.getContext('2d'),info=document.getElementById('info');document.getElementById('title').textContent=D.name;
const css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const mods=[...new Set(D.nodes.map(n=>n.m))];const hue=m=>Math.round(mods.indexOf(m)*137.508)%360;
const byId=new Map(D.nodes.map((n,i)=>[n.id,n]));let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
D.nodes.forEach(n=>{const a=hue(n.m)/57.3;n.x=Math.cos(a)*300+rnd()*80;n.y=Math.sin(a)*300+rnd()*80;n.vx=0;n.vy=0;n.s=3+Math.sqrt(n.loc||1)/3});
const E=D.edges.map(([s,t])=>[byId.get(s),byId.get(t)]).filter(e=>e[0]&&e[1]);const C=D.co.map(([s,t,w])=>[byId.get(s),byId.get(t),w]).filter(e=>e[0]&&e[1]);
let showTests=false,showCo=true,sel=null,q='',tx=0,ty=0,sc=1,alpha=1;
function vis(n){return showTests||!n.t}
function step(){const N=D.nodes.filter(vis);for(let i=0;i<N.length;i++)for(let j=i+1;j<N.length;j++){const a=N[i],b=N[j];let dx=a.x-b.x,dy=a.y-b.y,d2=dx*dx+dy*dy+.01;if(d2>90000)continue;const f=900/d2;a.vx+=dx*f;a.vy+=dy*f;b.vx-=dx*f;b.vy-=dy*f}
for(const[a,b]of E){if(!vis(a)||!vis(b))continue;const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||1,f=(d-70)*.004;a.vx+=dx/d*f*d;a.vy+=dy/d*f*d;b.vx-=dx/d*f*d;b.vy-=dy/d*f*d}
for(const n of N){n.vx-=n.x*.002;n.vy-=n.y*.002;n.x+=n.vx*alpha*.1;n.y+=n.vy*alpha*.1;n.vx*=.6;n.vy*=.6}alpha=Math.max(.02,alpha*.985)}
function draw(){const w=cv.clientWidth,h=cv.clientHeight,r=devicePixelRatio||1;if(cv.width!==w*r){cv.width=w*r;cv.height=h*r}ctx.setTransform(r*sc,0,0,r*sc,r*(w/2+tx),r*(h/2+ty));ctx.clearRect(-1e5,-1e5,2e5,2e5);
const nb=sel?new Set([sel.id,...E.filter(e=>e[0]===sel||e[1]===sel).flatMap(e=>[e[0].id,e[1].id])]):null;
ctx.lineWidth=1/sc;for(const[a,b]of E){if(!vis(a)||!vis(b))continue;ctx.strokeStyle=a.c&&b.c?css('--cyc'):nb&&(nb.has(a.id)&&nb.has(b.id))?css('--hi'):css('--edge');ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()}
if(showCo){ctx.setLineDash([4/sc,4/sc]);ctx.strokeStyle=css('--co');for(const[a,b]of C){if(!vis(a)||!vis(b))continue;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()}ctx.setLineDash([])}
for(const n of D.nodes){if(!vis(n))continue;const dim=(q&&!n.id.toLowerCase().includes(q))||(nb&&!nb.has(n.id));ctx.globalAlpha=dim?.15:1;ctx.fillStyle='hsl('+hue(n.m)+' 55% 52%)';ctx.beginPath();ctx.arc(n.x,n.y,n.s,0,7);ctx.fill();if(n.k){ctx.strokeStyle=css('--fg');ctx.lineWidth=2/sc;ctx.stroke()}if(n.c){ctx.strokeStyle=css('--cyc');ctx.lineWidth=1.5/sc;ctx.stroke()}
if(n===sel||(q&&!dim&&q.length>2)){ctx.fillStyle=css('--fg');ctx.font=(12/sc)+'px system-ui';ctx.fillText(n.id.split('/').pop(),n.x+n.s+3,n.y+4)}}ctx.globalAlpha=1}
function show(n){sel=n;if(!n){info.innerHTML='';return}const deps=E.filter(e=>e[0]===n).map(e=>e[1].id),users=E.filter(e=>e[1]===n).map(e=>e[0].id);
const li=a=>a.map(x=>'<li data-id="'+x.replace(/"/g,'&quot;')+'">'+x.replace(/</g,'&lt;')+'</li>').join('');
info.innerHTML='<dl><dt>File</dt><dd>'+n.id.replace(/</g,'&lt;')+'</dd><dt>Module</dt><dd>'+n.m+'</dd><dt>Lines</dt><dd>'+n.loc+'</dd><dt>Complexity</dt><dd>'+n.cx+'</dd><dt>Rank</dt><dd>'+n.r+'</dd><dt>Churn</dt><dd>'+n.ch+'</dd><dt>In cycle</dt><dd>'+(n.c?'yes':'no')+'</dd></dl><b>Imported by ('+users.length+')</b><ul>'+li(users)+'</ul><b>Imports ('+deps.length+')</b><ul>'+li(deps)+'</ul>';
info.querySelectorAll('li').forEach(el=>el.onclick=()=>show(byId.get(el.dataset.id)))}
let drag=null;cv.onmousedown=e=>{drag={x:e.clientX,y:e.clientY,tx,ty,moved:false}};onmousemove=e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>3)drag.moved=true;tx=drag.tx+dx;ty=drag.ty+dy};
onmouseup=e=>{if(drag&&!drag.moved){const b=cv.getBoundingClientRect(),x=(e.clientX-b.left-b.width/2-tx)/sc,y=(e.clientY-b.top-b.height/2-ty)/sc;let best=null,bd=1e9;for(const n of D.nodes){if(!vis(n))continue;const d=Math.hypot(n.x-x,n.y-y);if(d<bd&&d<n.s+6){bd=d;best=n}}show(best)}drag=null};
cv.onwheel=e=>{e.preventDefault();sc=Math.min(6,Math.max(.15,sc*(e.deltaY<0?1.1:.9)))};
document.getElementById('q').oninput=e=>{q=e.target.value.toLowerCase()};document.getElementById('tests').onchange=e=>{showTests=e.target.checked;alpha=1};document.getElementById('cochg').onchange=e=>{showCo=e.target.checked};
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;if(reduce)for(let i=0;i<300;i++)step();
(function loop(){if(!reduce&&alpha>.03)step();draw();requestAnimationFrame(loop)})();
</script></body></html>`;
}

function loadMap(project) {
  const f = path.join(project, '.recon', 'structure.json');
  if (!fs.existsSync(f)) throw new Error(`${f} not found: run map.mjs first (node bin/reconstruct.mjs map <project>)`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
const resolveFile = (g, f) => { if (g.info.has(f)) return f; const hits = g.nodes.filter((n) => n.endsWith(f.replace(/\\/g, '/'))); if (hits.length === 1) return hits[0]; throw new Error(hits.length ? `ambiguous: ${hits.slice(0, 5).join(', ')}` : `not in the graph: ${f}`); };

// Run as a CLI? Compare real paths: macOS temp dirs are symlinks (/var → /private/var), Windows has 8.3 short names.
const realPath = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]).toLowerCase() === realPath(fileURLToPath(import.meta.url)).toLowerCase()) {
  const args = process.argv.slice(2);
  const flag = (n, d) => { const i = args.indexOf(`--${n}`); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
  const has = (n) => { const i = args.indexOf(`--${n}`); if (i < 0) return false; args.splice(i, 1); return true; };
  const json = has('json'); const anonymize = has('anonymize'); const includeExamples = has('include-examples'); const top = Number(flag('top', 20)); const depth = Number(flag('depth', 9)); const min = Number(flag('min', 3));
  const [project = '.', cmd = 'all', x, y] = args;
  try {
    const root = path.resolve(project); const map = loadMap(root); const out = path.join(root, '.recon');
    const print = (v, text) => console.log(json ? JSON.stringify(v, null, 2) : text());
    const g = loadGraph(map);
    if (cmd === 'core') { const pr = pagerank(g); const r = [...pr].filter(([f]) => includeExamples || (!NON_PRODUCT.test(f) && !g.info.get(f)?.test)).sort((a, b) => b[1] - a[1]).slice(0, top).map(([file, rank]) => ({ file, rank: Math.round(rank * 10000) / 10000, dependents: reach(g, file, 'in').length })); print(r, () => r.map((c, i) => `${String(i + 1).padStart(2)}. ${c.file}  rank ${c.rank} · ${c.dependents} dependents`).join('\n')); }
    else if (cmd === 'impact' && x) { const f = resolveFile(g, x); const r = reach(g, f, 'in', depth); const tests = r.filter((d) => g.info.get(d.file)?.test); print({ file: f, dependents: r, tests }, () => `${r.length} file(s) depend on ${f} (${tests.length} test file(s) cover it)\n${r.map((d) => `  ${'  '.repeat(d.depth - 1)}${d.file}${g.info.get(d.file)?.test ? '  [test]' : ''}`).join('\n')}${tests.length ? '' : '\n  ⚠ no test reaches this file: add a characterization test before changing it'}`); }
    else if (cmd === 'deps' && x) { const f = resolveFile(g, x); const r = reach(g, f, 'out', depth); print({ file: f, dependencies: r }, () => `${f} depends on ${r.length} file(s)\n${r.map((d) => `  ${'  '.repeat(d.depth - 1)}${d.file}`).join('\n')}`); }
    else if (cmd === 'path' && x && y) { const a = resolveFile(g, x); const b = resolveFile(g, y); const p = shortestPath(g, a, b); print({ from: a, to: b, path: p }, () => (p ? p.join('\n  → ') : `no import path from ${a} to ${b}${shortestPath(g, b, a) ? ' (there is one in the other direction)' : ''}`)); }
    else if (cmd === 'communities') { const r = communities(g); print(r, () => r.slice(0, 20).map((c) => `cluster ${c.id}: ${c.size} files, mostly ${c.dominantModule} (${Math.round(c.purity * 100)}%)${c.misplaced.length ? `; outside it: ${c.misplaced.slice(0, 5).join(', ')}` : ''}`).join('\n')); }
    else if (cmd === 'coupling') { const h = readHistory(root); if (!h) throw new Error('no git history'); const r = coupling(h, g, { minShared: min }); print(r, () => r.map((p) => `${p.hidden ? 'HIDDEN ' : '       '}${Math.round(p.degree * 100)}% (${p.shared}×)  ${p.a} ↔ ${p.b}`).join('\n') || 'no strongly coupled pairs'); }
    else if (cmd === 'owners') { const h = readHistory(root); if (!h) throw new Error('no git history'); const r = owners(h, g, { anonymize }); print(r, () => r.map((o) => `${o.module.padEnd(30)} bus factor ${o.busFactor} · ${o.authors} author(s) · main ${o.mainAuthor} ${Math.round(o.mainShare * 100)}%`).join('\n')); }
    else if (cmd === 'html' || cmd === 'all') {
      const a = analyse(root, map, { anonymize, includeExamples });
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'graph.html'), graphHtml(a, map));
      if (cmd === 'all') {
        fs.writeFileSync(path.join(out, 'GRAPH.md'), graphMarkdown(a, map));
        fs.writeFileSync(path.join(out, 'graph.json'), JSON.stringify({ core: a.core, communities: a.communities, coupling: a.coupling, owners: a.owners }, null, 2));
      }
      print({ core: a.core.length, communities: a.communities.length, coupling: a.coupling?.length ?? null, owners: a.owners?.length ?? null }, () => `✔ ${cmd === 'all' ? 'GRAPH.md, graph.json and ' : ''}graph.html in ${out}\n  core files: ${a.core.slice(0, 5).map((c) => c.file).join(', ')}${a.coupling ? `\n  hidden couplings: ${a.coupling.filter((p) => p.hidden).length}` : ''}${a.owners ? `\n  modules with bus factor 1: ${a.owners.filter((o) => o.busFactor === 1).length}/${a.owners.length}` : ''}`);
    } else { console.error('usage: graph.mjs <project> all|core|impact <file>|deps <file>|path <a> <b>|communities|coupling|owners|html [--json]'); process.exit(2); }
  } catch (e) { console.error(`✖ ${e.message}`); process.exit(1); }
}
