---
name: recon-blueprint
description: Render, complete and verify the reconstruction deliverables — Architecture Blueprint (arc42 + C4 Mermaid diagrams), Component Catalog, API spec + OpenAPI skeleton, Data spec with ER diagram, Config spec, Rebuild Guide with dependency-ordered build plan — then fill every AI marker from verified evidence and pass the completeness check. Final phase of a reconstruction.
---

# Blueprint: render → complete → check

## 1. Render the fact skeleton
```bash
node <kit>/skills/recon-blueprint/scripts/render.mjs <project>
```
Writes `.recon/blueprint/`: `ARCHITECTURE_BLUEPRINT.md`, `COMPONENT_CATALOG.md`, `SPEC_API.md`, `openapi.yaml`, `SPEC_DATA.md`, `SPEC_CONFIG.md`, `REBUILD_GUIDE.md`. Facts (modules, metrics, diagrams, endpoints, entities, config keys, toolchain gaps, build order) come from the analysis. LLM drafts are included and labelled "verify". Re-rendering **never overwrites** existing documents: fresh facts go to `*.generated.*` for you to merge (use `--force` only on a fresh start).

## 2. Complete
Replace every `<!-- AI: … -->` marker with verified content (see `recon-architecture`, `recon-logic`, `recon-spec`, `recon-modernize`), and add `SPEC_BEHAVIOUR.md`, `SPEC_NFR.md`, `SPEC_INTEGRATIONS.md`, `MODERNIZATION_PLAN.md`, a glossary, and `FLOWS.md` sequence diagrams. Keep file:line citations.

## 3. Check
```bash
node <kit>/skills/recon-blueprint/scripts/render.mjs check <project>
```
Exit 1 while any marker or OpenAPI `TODO` remains. Also self-review with `references/review-checklist.md`.

## 4. Deliver
Point the user to `.recon/blueprint/ARCHITECTURE_BLUEPRINT.md` as the entry document; it links everything else.
