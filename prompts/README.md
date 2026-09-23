# Ready-to-paste prompts

Agentic tools read the kit automatically after `init` (or when this repo is open). Chat-only AIs: run `node bin/reconstruct.mjs all <project>` yourself and attach `.recon/STRUCTURE.md`, `.recon/LOGIC.md` and the relevant SKILL.md files.

### 1. Full reconstruction (autonomous)
```
Reconstruct this codebase with The Reconstructor: detect my environment and SDKs, use my local Ollama model to read
every file, audit the architecture and logic in detail, and give me the complete blueprint and specifications.
```

### 2. Understand fast (onboarding)
```
Using The Reconstructor, give me a quick but accurate architecture overview of this repo: structure map, C4 diagrams,
the 5 most important flows and the riskiest modules. Skip the exhaustive specs for now.
```

### 3. Rebuild spec
```
Using The Reconstructor, produce rebuild-grade specifications (API/OpenAPI, data dictionary, config, business rules,
behaviour from tests) so another team can re-implement this system without the source.
```

### 4. Modernization plan
```
Using The Reconstructor, reconstruct this legacy system and write a modernization plan: component assessment, 7R strategy
per component, target architecture, strangler-fig migration steps, data migration and a 90-day roadmap.
```

### 5. Privacy-strict
```
Reconstruct this codebase with The Reconstructor using only local models (Ollama). Do not use any cloud API.
```
