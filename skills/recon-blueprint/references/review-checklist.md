# Blueprint review checklist

## Completeness
- [ ] `render.mjs check` passes (no open markers or TODOs)
- [ ] LLM coverage 100 % (`llm.mjs status`), or exceptions listed with reasons
- [ ] Every module in the component catalog with responsibility, interface, data owned
- [ ] Every endpoint / CLI command / message topic specified
- [ ] Every entity and field in the data dictionary
- [ ] Every config key specified (required/default/meaning/secret)
- [ ] 3–10 key flows as sequence diagrams, verified against code
- [ ] Business-rule catalogue with sources and tests

## Accuracy
- [ ] Architecture style and patterns confirmed by code, with evidence
- [ ] LLM drafts verified or corrected (small-model errors removed)
- [ ] Inferred rationale labelled as inferred
- [ ] Numbers (LOC, modules, endpoints) match `structure.json`

## Usability ("any developer can rebuild it")
- [ ] A newcomer can follow REBUILD_GUIDE to build, run and test on a clean machine (commands verified where possible)
- [ ] Glossary covers domain terms and abbreviations
- [ ] Diagrams render (Mermaid) and are readable (≤ ~30 nodes each; split otherwise)
- [ ] Documents cross-link; ARCHITECTURE_BLUEPRINT.md is the entry point

## Safety
- [ ] No secrets or personal data copied into documents
- [ ] Security-relevant findings flagged (and handed to The Protectors if needed)
