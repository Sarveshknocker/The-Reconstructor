# The Reconstructor

## If the user asks to understand, document, rebuild or modernize a codebase
This repository **is** the kit. Open and follow `skills/reconstructor/SKILL.md` (the orchestrator). It routes to `recon-environment`, `recon-structure`, `recon-llm`, `recon-logic`, `recon-architecture`, `recon-spec`, `recon-modernize` and `recon-blueprint`. Run tools with Node ≥ 18 from this folder: `node bin/reconstruct.mjs <all|env|map|llm|render|check> <target-project>`. Outputs go to `<target-project>/.recon/`. Work autonomously; record assumptions. Local LLMs first; cloud only with the user's explicit permission. Never modify the analysed code; never copy secrets.

Sub-agent briefs (if supported): `agents/`.

## If the user wants to change the kit itself
- Skills: `skills/<name>/SKILL.md`, frontmatter `name` (= folder) + `description`; bundled files in `references/`, `templates/`, `scripts/`. The orchestrator must route to every sub-skill (tested).
- Scripts: zero-dependency Node ≥ 18 ESM, cross-platform. Network code is exercised against the mock LLM server in `tests/run.mjs`; keep secret redaction and the `--allow-cloud` gate covered by tests.
- New language support in `map.mjs`: add import regex + resolver + a fixture assertion.
- Performance changes to the Ollama provider must be measured (see the notes in `llm.mjs`).
- Run `npm test` (and `npm run test:live` with a local model when touching `llm.mjs`) before committing.
