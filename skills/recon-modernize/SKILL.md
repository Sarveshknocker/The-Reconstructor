---
name: recon-modernize
description: Legacy modernization and scaling plan from a reconstructed system — assess each component, choose a strategy per component (retain, rehost, replatform, refactor, rearchitect, rebuild, replace, retire), plan incremental migration (strangler fig, branch by abstraction, anti-corruption layer, parallel run), target architecture and stack, data migration, testing safety nets, scaling path, risks and roadmap. Use when the user wants to modernize, migrate, re-platform, scale or rebuild an existing system.
---

# Modernization & scaling plan

Use `references/modernization-playbook.md`. Output `.recon/blueprint/MODERNIZATION_PLAN.md`.

1. **Drivers & goals**: why modernize (cost, talent scarcity, security, scalability, speed of change, end-of-life platform)? Turn them into measurable targets.
2. **Component assessment**: per module score business value, technical health (complexity, cycles, tests, hotspots, outdated deps), change frequency (churn) and risk. This gives a 2×2 (value × health) that drives the strategy.
3. **Strategy per component** (7R+): Retain · Rehost · Replatform · Refactor · Rearchitect · Rebuild · Replace (SaaS/COTS) · Retire (orphans, dead features).
4. **Target architecture**: the simplest architecture that meets the goals (often a well-structured modular monolith before microservices). Target stack chosen for team skills, ecosystem, longevity; mapping table legacy concept → target concept.
5. **Migration approach**: incremental by default: **strangler fig** (route traffic slice by slice), **branch by abstraction**, **anti-corruption layer** around legacy models, **parallel run / shadow comparison** for critical calculations, **change data capture** for data sync. Big-bang only for small, well-tested systems.
6. **Safety nets first**: characterization (golden-master) tests on current behaviour, contract tests for interfaces, data reconciliation checks, observability baseline, feature flags, rollback plan.
7. **Data migration**: schema mapping, transformations (e.g. COBOL COMP-3 → DECIMAL, fixed-width → relational), validation, cut-over plan, reversibility.
8. **Scaling path**: remove single-instance constraints (in-memory state, local files, cron on one box), stateless services, caching, async/queues, DB read replicas/partitioning, horizontal autoscaling. Measure before optimising.
9. **Roadmap**: phases with deliverables, exit criteria and risk mitigations; the first 2–4 weeks concrete.
10. **AI assistance** (optional): code translation with LLMs only behind characterization tests, human review and diff-based verification.
