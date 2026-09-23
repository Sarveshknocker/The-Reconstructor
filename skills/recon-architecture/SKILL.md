---
name: recon-architecture
description: Architecture recovery — identify architecture style, layers and boundaries, components and their contracts, design patterns (confirmed by code, not keywords), cross-cutting concepts, deployment topology and reconstructed design decisions; express them with the C4 model and arc42 structure. Use when documenting how an existing system is designed.
---

# Architecture recovery

Inputs: STRUCTURE.md (dependency facts), LOGIC.md (verified behaviour), the code.

## 1. Style & layers
Test hypotheses against the dependency graph: **layered** (dependencies point one way: UI → service → data), **hexagonal/clean** (domain has no outward dependencies; adapters at edges), **MVC/MVVM**, **modular monolith** (modules with explicit interfaces, few cross-edges), **microservices** (separate deployables + network contracts), **event-driven** (producers/consumers, queues), **pipeline/batch** (job steps), **client-server**, **plugin/microkernel**, or **big ball of mud** (cycles everywhere, no boundaries). State the evidence (e.g. "domain module has fan-out 0 → consistent with hexagonal"). Layer violations and cycles are findings, not noise.

## 2. Components & contracts
For each module: responsibility (one sentence), public interface (what others call), data owned, dependencies, and whether the boundary is respected. Fill COMPONENT_CATALOG.md.

## 3. Patterns (`references/pattern-catalog.md`)
Confirm each pattern signal from STRUCTURE.md by reading the code: name, where (files), how it's implemented, whether it's used consistently, and consequences. Remove false positives.

## 4. C4 diagrams (Mermaid)
- **Context (L1)**: the system, users, external systems with protocols.
- **Container (L2)**: deployables/runtimes (web app, API, worker, DB, cache, queue) with technologies.
- **Component (L3)**: generated module graph refined into named components.
- **Code (L4)**: only for the core domain or tricky algorithms (class/sequence/state diagrams).

## 5. Decisions & rationale
Reconstruct key decisions (framework, persistence, integration style, threading model). Use git history (`git log --follow`, commit messages) and docs. Mark rationale as *inferred* unless documented.

## 6. Write it
Fill ARCHITECTURE_BLUEPRINT.md sections 1–12 (see `recon-blueprint`). Replace every `<!-- AI: -->` marker with verified content.
