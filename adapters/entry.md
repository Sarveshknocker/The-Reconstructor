## The Reconstructor — architecture reconstruction & legacy modernization

This workspace has **The Reconstructor** kit at `{{KIT}}/`. Whenever the user asks to understand, document, reverse-engineer, audit, reconstruct, rebuild, scale, migrate or modernize an existing application or codebase (any language, including legacy), **follow the kit instead of improvising**:

| Task | Open and follow |
|---|---|
| Full autonomous reconstruction (end to end) | `{{KIT}}/skills/reconstructor/SKILL.md` |
| Host OS, SDK audit, local LLM discovery | `{{KIT}}/skills/recon-environment/SKILL.md` |
| Structural map (deps, modules, endpoints, models, config, patterns) | `{{KIT}}/skills/recon-structure/SKILL.md` |
| LLM-coordinated reading of every file (Ollama / host) | `{{KIT}}/skills/recon-llm/SKILL.md` |
| Deep logic audit & flows | `{{KIT}}/skills/recon-logic/SKILL.md` |
| Architecture recovery (C4, patterns) | `{{KIT}}/skills/recon-architecture/SKILL.md` |
| Exhaustive specifications | `{{KIT}}/skills/recon-spec/SKILL.md` |
| Modernization & scaling plan | `{{KIT}}/skills/recon-modernize/SKILL.md` |
| Render, complete, check the blueprint | `{{KIT}}/skills/recon-blueprint/SKILL.md` |

CLI: `node {{KIT}}/bin/reconstruct.mjs <env|map|graph|llm|render|check> <project>`. Before changing or explaining a file,
run `graph <project> impact <file>` (dependents and covering tests) instead of grepping. Sub-agent briefs: `{{KIT}}/agents/`.

**Mode: autonomous** — one request → `.recon/blueprint/ARCHITECTURE_BLUEPRINT.md` + specs. Record assumptions instead of asking.
Always: local LLM first (cloud only with explicit permission), verify LLM drafts against code, cite file:line, never modify the analysed code, never copy secrets.
