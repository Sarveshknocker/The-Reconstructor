---
name: recon-llm
description: Coordinate a local LLM (Ollama or any OpenAI-compatible server), the Anthropic API, or the calling AI itself ("host" mode) to read every file of a codebase with map-reduce — per-file analyses (purpose, key elements with inner logic, data flow, business rules, error handling, concurrency, config, patterns, risks) → module syntheses → system synthesis — with caching, resumability, coverage tracking, secret redaction and a local-first privacy policy.
---

# LLM-coordinated code reading

## 1. Plan
```bash
node <kit>/skills/recon-llm/scripts/llm.mjs plan <project> [--no-tests]
```
Chunks every source file (≤ 12k chars, split at declaration boundaries), redacts secrets, orders units foundation-first (high fan-in) per module → `.recon/llm/plan.json`.

## 2. Run
```bash
# local (default, private): model from ENVIRONMENT.md
node <kit>/skills/recon-llm/scripts/llm.mjs run <project> --provider ollama --model qwen2.5:14b --concurrency 1
# OpenAI-compatible local server (LM Studio / llama.cpp / vLLM)
OPENAI_BASE_URL=http://127.0.0.1:1234/v1 node … run <project> --provider openai --model <id>
# cloud — ONLY with the user's explicit permission
node … run <project> --provider anthropic --allow-cloud            # ANTHROPIC_API_KEY
# no model available: the calling AI answers prompt packets
node … run <project> --provider host
```
- **Resumable & incremental**: results are cached by content hash + provider + model + prompt version. Re-running retries only failed/new/changed units, then completes module and system syntheses.
- **Coverage**: `llm.mjs status <project>`; `.recon/LOGIC.md` lists anything not yet analysed. Target 100 %.
- **Performance** (measured): the default asks for JSON in the prompt instead of grammar-constrained decoding, which was ~16× slower on Ollama 0.23; one context size per run (no model reloads); `keep_alive` keeps the model resident. For drifting weak models set `RECON_OLLAMA_FORMAT=json` (or `schema`).
- `--concurrency` > 1 only helps if the server runs parallel requests (`OLLAMA_NUM_PARALLEL`) and VRAM allows.

## 3. Host mode (you are the LLM)
Packets land in `.recon/llm/packets/<unit>.md`, each stating the exact output path. For each: read the packet (it contains the redacted code and the JSON schema), read surrounding code if needed, and write `{"unit": …, "file": …, "analysis": {…}}` to that path. Then `llm.mjs run --provider host` again (it skips answered units) and `llm.mjs assemble`. With sub-agents, give each a batch of packets and the brief `<kit>/agents/recon-code-reader.md`.

## 4. Assemble
`llm.mjs assemble <project>` → `.recon/LOGIC.md` (system → modules → files with key-element tables). Proceed to `recon-logic` to verify it.

## Privacy rules
- Default providers are local. `anthropic` and non-local `openai`/`OLLAMA_HOST` URLs are refused without `--allow-cloud`. Ask the user before using it and mention what will be sent.
- Secrets (private keys, cloud/API tokens, JWTs, password assignments, credentials in URLs) are replaced with `[REDACTED]` before prompts are built.
