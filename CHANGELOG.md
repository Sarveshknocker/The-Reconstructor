# Changelog

## 0.2.0 — 2026-11-05
Accuracy fixes from an external review, plus the code graph.

### Fixed
- **Test fixtures and templates were reported as the product's API (C-1).** On a CLI with no API, all 20 "endpoints"
  came from tests and templates, and one was listed twice; they flowed into `openapi.yaml`. Endpoints and models in tests,
  fixtures, templates, examples, samples, mocks and demos now go to a separate `nonProduct` list. Duplicates are removed.
- **Pydantic `Settings` labelled as a SQLAlchemy model (C-2).** `Base` matched the start of `BaseSettings`/`BaseModel`.
  Models are now classified by exact base class, with a new `pydantic` kind.
- **Local LLM unusable on CPU laptops (C-3).** The 5-minute request timeout was hard-coded. New `--timeout <seconds>`
  (also `RECON_LLM_TIMEOUT`, passed through `all`). `env` detects the GPU (NVIDIA, AMD, Apple Silicon) and, without one,
  recommends a ≤ 3.5B model and says how to cope. The first finished unit prints an estimated total run time.
- **`llm assemble` before any run printed "undefined% coverage" (C-4).** Without a plan it now stops with what to run;
  with a plan but no answers it says plainly that LOGIC.md is a skeleton.
- **Dangerous APIs described but not flagged (C-5).** The per-file prompt has a dangerous-API checklist, and a
  deterministic pre-scan tells the model which ones are present (unsafe deserialisation, eval/exec, shell strings, weak
  hashes, disabled TLS verification, concatenated SQL). The prompt version changed, so old cache entries are re-run.
- **Short secrets not redacted (C-6).** `JWT_SECRET = "secret"` and any literal assigned to a `*_SECRET`, `*_KEY`,
  `*TOKEN` or `*PASSWORD` name are now redacted before prompts, however short.
- **`require('..')` and `require('../')` resolved to nothing**, so a package's `index.js` showed 0 dependents.

### Added
- **`graph` command (`recon-structure/scripts/graph.mjs`)**: query the code graph instead of grepping:
  - `core`: central files, ranked with PageRank
  - `impact`: what depends on a file, and which tests reach it
  - `deps`, `path`
  - `communities`: clusters of files compared with the folders they live in
  - `coupling`: files that change together in git; marked hidden when they don't import each other
  - `owners`: module ownership and bus factor
  - an offline interactive `graph.html`
  - Runs as part of `all`.

## 0.1.1 — 2026-11-05
Safety release, from an external review (P0 blockers).
- **The installer can no longer delete your files.** New shared `bin/kit-installer.mjs` (the same file in all of Sarvesh's kits). `--kit-dir` must be a new sub-folder of the project. A folder the kit did not create is never deleted. Only paths recorded in the manifest *and* produced by this kit are removed, so a tampered manifest cannot widen the delete. Existing files are never overwritten: `--force` backs them up to `<kit-dir>/backup/` and `remove` restores them. Covered by `tests/installer.mjs` (12 cases, run by `npm test`).
- **Kits no longer collide:** agents are prefixed `recon-` (`recon-code-reader`, …) and the orchestrator skill is renamed `reconstruct` → `reconstructor`. Updating an older install removes the old copies, but only when they are provably this kit's.

