# The Reconstructor

**Point it at any application or codebase, legacy or modern, in any language. It audits your machine, maps the code's structure, has a local LLM (via Ollama) read every file, and produces a universally readable architectural blueprint plus exhaustive system specifications. Any developer can then understand, rebuild, scale or modernize the project.**

Works with **Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, Windsurf, Cline/Roo, Aider, Jules, Amp, Zed**, and chat-only AIs.

```
codebase ─► 1 Environment ─► 2 Structure ──────► 3 LLM reading ────► 4 Logic audit ─► 5 Architecture ─► 6 Specs ───────► 7 Modernize ─► 8 Blueprint
            OS, SDKs vs       deps graph, cycles,  every file:        verify drafts,   style, layers,    API/OpenAPI,     7R per         arc42 + C4,
            requirements,     endpoints, models,   map → module →     flows, business  patterns, C4      data/ER, config, component,     checked for
            local LLMs        config, hotspots     system (Ollama)    rules, states    diagrams          behaviour, NFR   strangler fig  completeness
```

## What it does
| Step | How | Output (in `.recon/`) |
|---|---|---|
| **Detect the host** | OS, architecture, CPU, RAM, shell; probes ~40 SDKs/toolchains (Node, Python, Java/Maven/Gradle, .NET, Go, Rust, C/C++, PHP, Ruby, Swift, Dart/Flutter, COBOL, Fortran, Docker, kubectl, Terraform…) and compares them with what the project declares (`engines`, `.nvmrc`, `go.mod`, `global.json`, `pom.xml`, `.tool-versions`…) | `ENVIRONMENT.md` |
| **Find a local LLM** | Ollama models (with parameter sizes), OpenAI-compatible servers (LM Studio, llama.cpp, vLLM), API keys (presence only). Recommends a *quality* model and a *fast* model that fit your RAM | `ENVIRONMENT.md` |
| **Map the structure** | Resolved internal dependency graph for JS/TS (incl. tsconfig paths), Python, Go, Java/Kotlin/Scala, C#, Rust, PHP, Ruby, C/C++, Dart, COBOL copybooks; entry points; symbols; API endpoints (Express, Nest, Flask, FastAPI, Django, Spring, ASP.NET, Go, Rails, Laravel, Next.js, GraphQL); data models (SQL, Prisma, Django, SQLAlchemy, JPA, TypeORM, Mongoose, EF Core, ActiveRecord, COBOL records); env/config keys; design-pattern signals; complexity; git-churn hotspots; **dependency cycles**; module instability; unused files | `STRUCTURE.md`, `structure.json`, `modules.dot` |
| **Read every file with an LLM** | Map-reduce: per-file analysis (purpose, key elements with inner logic, data flow, business rules, error handling, concurrency, config, patterns, risks) → module synthesis → system synthesis. Content-hash cache (resumable and incremental), coverage tracking, **secret redaction**, **local-first privacy** | `llm/**`, `LOGIC.md` |
| **Audit the logic** | The AI verifies the LLM drafts against the code, deepens them (algorithms, state machines, edge cases, legacy specifics like COMP-3 or JCL), and traces key flows as sequence diagrams | `LOGIC.md`, `FLOWS.md` |
| **Recover the architecture** | Style and layers tested against the dependency graph, patterns confirmed in code, C4 context/container/component diagrams, reconstructed decisions | `blueprint/ARCHITECTURE_BLUEPRINT.md` |
| **Write exhaustive specs** | API + **OpenAPI** skeleton, data dictionary + **ER diagram**, configuration, behaviour (business rules, Given/When/Then from tests), non-functional requirements, integrations | `blueprint/SPEC_*.md`, `openapi.yaml` |
| **Plan modernization** | Assess each component (value × health × churn), pick one of the "7R" strategies per component (retain, rehost, replatform, refactor, rearchitect, rebuild, replace, retire), then plan the migration: strangler fig, anti-corruption layer, parallel run, characterization tests, data migration, scaling path | `blueprint/MODERNIZATION_PLAN.md` |
| **Check completeness** | `check` fails until every section is filled from evidence | exit code |

## Use it

**Option A: install into the project to analyse:**
```bash
npx github:Sarveshknocker/The-Reconstructor init path/to/project
```
Then tell your AI tool: *"Reconstruct this codebase with The Reconstructor and give me the full blueprint."* `init` adds instruction files for every AI tool without touching your existing text, and the kit never analyses itself. Use `update` to refresh and `remove` to uninstall; `.recon/` outputs are kept.

**Option B: open this repo** in your AI tool and give it the path of the codebase to reconstruct.

**Option C: Claude Code plugin**: `/plugin marketplace add Sarveshknocker/The-Reconstructor` then `/plugin install the-reconstructor@the-reconstructor`.

**One command (no AI needed)** for the whole automated pipeline:
```bash
node bin/reconstruct.mjs all path/to/project --provider ollama --model qwen2.5:14b
```
It runs the environment audit, structural map, LLM plan, LLM run, `LOGIC.md` and the blueprint skeleton. The AI assistant then verifies and completes the blueprint.

## LLM options & privacy
| Provider | When | Command |
|---|---|---|
| **Ollama** (default) | Local models; code never leaves the machine | `--provider ollama --model <from ENVIRONMENT.md>` |
| OpenAI-compatible (LM Studio, llama.cpp, vLLM) | Other local servers | `OPENAI_BASE_URL=http://127.0.0.1:1234/v1 … --provider openai --model <id>` |
| Anthropic API | Only with explicit permission | `--provider anthropic --allow-cloud` (`ANTHROPIC_API_KEY`) |
| **host** | No local model: your AI assistant reads the prompt packets and answers them | `--provider host` |

- Cloud providers and non-local URLs are **refused** unless you pass `--allow-cloud`.
- Private keys, cloud/API tokens, JWTs, password assignments and credentials in URLs are replaced with `[REDACTED]` before any prompt is built.

**Performance, measured on this kit's development machine** (Ollama 0.23, RTX 4060 laptop, `qwen2.5-coder:1.5b`, a real file prompt):

| Mode | Time per request |
|---|---|
| Grammar-constrained JSON (`format: "json"`) | **135.6 s** |
| JSON requested in the prompt (the default) | **8.3 s** |

So the default asks for JSON in the prompt and relies on a robust extractor plus one repair retry. It also uses one context size per run (no model reloads) and keeps the model loaded (`keep_alive`). A 12-file project analyses fully in about 3.5 minutes, and an unchanged rerun takes seconds from cache.

## CLI
```bash
node bin/reconstruct.mjs env    <project>                  # host OS, SDKs vs requirements, local LLMs
node bin/reconstruct.mjs map    <project> [--module-depth 2]
node bin/reconstruct.mjs llm    plan|run|status|assemble <project> [--provider …] [--model …] [--concurrency 1]
node bin/reconstruct.mjs render <project>                  # blueprint skeleton (never overwrites completed docs)
node bin/reconstruct.mjs check  <project>                  # exit 1 until the blueprint is complete
node bin/reconstruct.mjs all    <project> [--provider …] [--model …]
```

## What's inside
```
skills/
  reconstruct/         orchestrator: autonomous 8-phase workflow, evidence & privacy rules
  recon-environment/   host OS + SDK audit + local LLM discovery        (scripts/env.mjs)
  recon-structure/     structural mapper for 20+ languages              (scripts/map.mjs)
  recon-llm/           LLM coordinator: Ollama/OpenAI-compatible/Anthropic/host, map-reduce, cache, redaction (scripts/llm.mjs)
  recon-logic/         deep logic audit + legacy checklist (COBOL, VB6, stored procedures, Fortran/C)
  recon-architecture/  architecture recovery, C4, pattern catalogue (how to confirm each pattern)
  recon-spec/          exhaustive specification templates
  recon-modernize/     7R strategies, strangler fig, ACL, parallel run, legacy→modern mappings, scaling
  recon-blueprint/     renderer + completeness check                   (scripts/render.mjs)
agents/                recon-code-reader, -architecture-analyst, -spec-writer, -modernization-strategist
bin/reconstruct.mjs    installer + CLI (incl. one-call `all`)
tests/run.mjs          offline tests with a mock LLM server (Ollama/OpenAI/Anthropic wire formats) + optional live Ollama test
```

## Limitations
- **Small local models draft; they don't decide.** In testing, a 1.5B model read files well but mislabelled the architecture style. The kit requires the AI to verify every system-level claim against the code before it enters the blueprint. It also recommends the largest local model that fits your machine for the quality pass.
- **Static mapping is regex-based**, so it covers many languages without toolchains. It can miss reflection, DI wiring, string-built routes and build-system linking. Pattern signals are hypotheses to confirm.
- **Very large codebases take time with local models.** Use the fast model for a first pass, then the quality model on hotspots and core modules. Everything is cached and resumable.
- **It documents and plans; it doesn't change your code.** All outputs go to `.recon/`.

## Related kits
[The-protectors-](https://github.com/Sarveshknocker/The-protectors-) (security) · [The-Ai-Maker-](https://github.com/Sarveshknocker/The-Ai-Maker-) (AI features) · [The-Hardware-engineering](https://github.com/Sarveshknocker/The-Hardware-engineering) (firmware/hardware) · [Idea Enhancer](https://github.com/Sarveshknocker/-Idea-Enhancer-and-Value-Maximiser) · [3D-animated-web-developer](https://github.com/Sarveshknocker/3D-animated-web-developer).

## Develop
```bash
npm test                                            # offline (mock LLM server)
RECON_LIVE_MODEL=qwen2.5-coder:1.5b npm run test:live   # + real Ollama run
```
License: MIT.
