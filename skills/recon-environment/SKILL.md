---
name: recon-environment
description: Detect the host operating system, CPU/RAM/shell, installed SDKs and toolchains (Node, Python, Java/Maven/Gradle, .NET, Go, Rust, C/C++, PHP, Ruby, Swift/Xcode, Dart/Flutter, COBOL, Fortran, Docker, Kubernetes, Terraform, Git…), compare them against the project's declared requirements, and discover local LLM runtimes (Ollama models, OpenAI-compatible servers, API keys). First phase of a reconstruction.
---

# Environment & SDK audit

```bash
node <kit>/skills/recon-environment/scripts/env.mjs <project> --out <project>/.recon
```
Probes ~40 tools in parallel (8 s timeout each, Windows/macOS/Linux), reads project requirement files (`package.json` engines/packageManager, `.nvmrc`, `.python-version`, `pyproject` requires-python, `go.mod`, `rust-toolchain`, `global.json`, `*.csproj` TargetFramework, `pom.xml`/Gradle Java version, `composer.json`, `.ruby-version`, `pubspec.yaml`, `.tool-versions`, `CMakeLists.txt`, Dockerfile/compose, COBOL sources) and reports **ok / missing / version-mismatch** per requirement.

LLM discovery: Ollama (`OLLAMA_HOST` or `127.0.0.1:11434`) version and models with sizes/parameters; OpenAI-compatible servers (`OPENAI_BASE_URL`, LM Studio `:1234`, llama.cpp `:8080`); presence (not values) of `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`. It recommends a **quality** model (largest that fits ~60 % of RAM, code models weighted up) and a **fast** first-pass model.

## What to do with the results
- Missing/mismatched toolchains: note them in REBUILD_GUIDE; they don't block analysis (static analysis needs only Node), but they matter for verifying build/run commands.
- If Ollama is installed but not running, start it (`ollama serve`) — do not download new models without the user's permission (models are multi-GB downloads).
- Record the OS-specific notes (path separators, shell, line endings) the rebuild guide must mention.
