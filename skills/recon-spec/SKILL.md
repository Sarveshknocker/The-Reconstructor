---
name: recon-spec
description: Produce exhaustive system specifications from an existing codebase — interfaces/API (OpenAPI), data model & data dictionary (ER diagrams), configuration & environment, behavioural specification (use cases, business rules, state machines, Given/When/Then from tests), non-functional characteristics, integration contracts, and build/run/deploy procedures — detailed enough to rebuild the system. Use after architecture recovery.
---

# Exhaustive specifications

Start from the rendered skeletons in `.recon/blueprint/` (`recon-blueprint` renders them) and complete every section using `references/spec-templates.md`.

| Document | Must contain |
|---|---|
| `SPEC_API.md` + `openapi.yaml` | Every endpoint/operation: method, path, auth, parameters, request/response schemas with types & examples, status/error codes, side effects, idempotency, rate limits. Non-HTTP interfaces: CLI args, library API, file formats, queues/topics, RPC, UI screens |
| `SPEC_DATA.md` | ER diagram; data dictionary (entity, field, type, constraints, meaning, allowed values, PII?), relationships & cardinality, indexes, migrations/versioning, retention, ownership per module |
| `SPEC_CONFIG.md` | Every env var / config key: where read, required, default, meaning, secret?, precedence; feature flags; build-time settings |
| `SPEC_BEHAVIOUR.md` | Use cases / user journeys, business rules catalogue (ID, rule, source file:line, tests), state machines, scheduled jobs, event/message flows, Given/When/Then scenarios extracted from tests |
| `SPEC_NFR.md` | Observed performance characteristics, scalability limits, availability/recovery behaviour, security model (authn/authz, data protection), logging/monitoring, compliance-relevant behaviour; mark "observed in code" vs "measured" |
| `SPEC_INTEGRATIONS.md` | External systems: protocol, endpoints, auth, payloads, error handling, SLAs, ownership |

Rules: every item traceable to code (file:line) or labelled as assumption; consistent terminology (glossary); no secret values.
