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
