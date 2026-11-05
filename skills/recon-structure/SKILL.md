---
name: recon-structure
description: Deterministic structural map of a codebase — languages & LOC, modules, resolved internal dependency graph (JS/TS incl. tsconfig paths, Python, Go, Java/Kotlin/Scala, C#, Rust, PHP, Ruby, C/C++, Dart, COBOL copybooks), entry points, symbols, API endpoints (Express/Nest/Flask/FastAPI/Django/Spring/ASP.NET/Go/Rails/Laravel/Next.js/GraphQL), data models (SQL, Prisma, Django, SQLAlchemy, JPA, TypeORM, Mongoose, EF Core, ActiveRecord, COBOL records), config/env keys, external dependencies, design-pattern signals, complexity, git churn hotspots, dependency cycles (Tarjan SCC), module instability and possibly-unused files.
---

# Structural map

```bash
node <kit>/skills/recon-structure/scripts/map.mjs <project> --out <project>/.recon [--module-depth 2]
```
Outputs `.recon/STRUCTURE.md` (human summary), `structure.json` (complete, per file: language, LOC, complexity, internal imports, fan-in/out, symbols, patterns, churn, module) and `modules.dot` (Graphviz).

## How to use it
- **Module depth**: default groups by the first 2 meaningful directories. Re-run with `--module-depth 1` for a coarse view or `3` for large monorepos; pick the level that matches how the team thinks about the system.
- **Hotspots** (complexity × fan-in × churn) are where to read first and where modernization risk concentrates.
- **Cycles** break layering: list them in the blueprint risks with the files involved.
- **Instability** (Martin's I = fan-out / (fan-in + fan-out)): stable foundations (I≈0) vs volatile leaves (I≈1). Foundations should be the most abstract and best tested.
- **Heuristics, not truth.** Regex extraction can miss dynamic imports, reflection, DI wiring, string-built routes, generated code and build-system linking. Treat pattern signals as hypotheses. Where the map is incomplete (e.g. framework conventions), add the missing facts to the blueprint manually and note the source.
- Excluded automatically: dependency folders, build output, generated files (`*.min.js`, `*.pb.go`, `*_pb2.py`, `*.designer.cs`, numbered migrations), the kit itself and AI-tool config folders.
- **Product vs. examples:** endpoints and models found only in tests, fixtures, templates, examples, samples, mocks or demos
  are kept out of the API and data-model lists (and out of the OpenAPI/ER output). They are counted separately under
  `nonProduct` in `structure.json`. Pydantic `BaseModel`/`BaseSettings` classes are reported as `pydantic`, not SQLAlchemy.

## Query the graph instead of grepping
```bash
node <kit>/bin/reconstruct.mjs graph <project> all                  # → .recon/GRAPH.md, graph.json, offline graph.html
node <kit>/bin/reconstruct.mjs graph <project> core                 # most central files (PageRank on the import graph)
node <kit>/bin/reconstruct.mjs graph <project> impact <file>        # everything that depends on it + the tests that reach it
node <kit>/bin/reconstruct.mjs graph <project> deps <file>          # what it depends on, transitively
node <kit>/bin/reconstruct.mjs graph <project> path <from> <to>     # shortest import path
node <kit>/bin/reconstruct.mjs graph <project> communities          # clusters of files vs. the folders they live in
node <kit>/bin/reconstruct.mjs graph <project> coupling             # files that keep changing together in git (HIDDEN = no import between them)
node <kit>/bin/reconstruct.mjs graph <project> owners [--anonymize] # who knows each module; bus factor
```
Needs `map` first; `coupling` and `owners` need git history. Add `--json` to any query.
- **Before changing a file, run `impact`.** If no test reaches it, write a characterization test first.
- **Read in `core` order.** The top files are what the rest of the system relies on.
- **Hidden coupling** (co-change without an import) points at duplicated logic, shared formats or implicit contracts.
  Record each one in the blueprint risks.
- **Bus factor 1** modules are a modernization risk: document them first, while their author is around.
- Edges are tagged: `import` comes from source code, `co-change` is inferred from git history. Tests, examples and docs
  are left out of rankings unless `--include-examples` is given.
