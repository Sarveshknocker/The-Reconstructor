# Modernization playbook

## Strategy selection
| Situation | Strategy |
|---|---|
| High value, healthy, stable | **Retain**: document, add tests, keep |
| Works, but platform/hosting is the problem | **Rehost** (lift & shift, containers) or **Replatform** (managed DB, newer runtime) |
| High value, poor internal quality, changes often | **Refactor** incrementally behind tests |
| Structure blocks goals (scaling, team autonomy) | **Rearchitect**: modularise, extract services along bounded contexts |
| Small, well-understood, poor tech | **Rebuild** from the blueprint with characterization tests as the oracle |
| Commodity capability (auth, billing, CMS, search) | **Replace** with SaaS/COTS/open source |
| Unused / duplicate | **Retire** (verify with usage data) |

## Incremental patterns
- **Strangler fig**: put a façade/proxy in front; move one route/capability at a time to the new system; retire legacy pieces as traffic moves.
- **Branch by abstraction**: introduce an interface inside the codebase; implement new version behind it; switch via flag.
- **Anti-corruption layer**: translate between legacy data models/protocols and the new domain model so legacy concepts don't leak.
- **Parallel run**: run old and new side by side on real inputs; compare outputs (especially money, dates, rounding) before switching.
- **Event interception / CDC**: capture legacy DB changes (Debezium etc.) to feed new services during transition.

## Common legacy → modern mappings
| Legacy | Modern options | Watch-outs |
|---|---|---|
| COBOL batch + VSAM/DB2 | Java/Kotlin/C#/Python services + relational DB; batch frameworks (Spring Batch) or event streams | COMP-3/decimal precision, EBCDIC, fixed-width records, JCL scheduling semantics |
| CICS online transactions | REST/gRPC services | Transaction boundaries, screen-flow logic in BMS maps |
| VB6 / WinForms / classic ASP | Web front-end (React/Angular/Blazor) + API | Business logic embedded in forms; late binding; COM dependencies |
| Monolithic PHP/Perl CGI | Modular framework (Laravel/Symfony) or services | Global state, mixed HTML/SQL |
| Stored-procedure-heavy apps | Domain services + ORM, or keep SPs behind an API | Hidden business rules in triggers |
| On-prem servers | Containers + orchestrator / PaaS / serverless | State on local disk, host-specific cron |
| Hand-rolled auth | OIDC provider | Password hash migration, session semantics |
| Python 2 / Java 8 / .NET Framework | Current LTS runtimes | Behavioural differences (unicode, dates) |

## Characterization tests (golden master)
1. Capture real inputs (requests, files, DB snapshots) and outputs from the current system.
2. Replay against the modernized code; diff outputs field by field with tolerances only where justified.
3. Keep them in CI until the legacy system is retired.

## Scaling checklist
State externalised (sessions, caches, files) · stateless app tier · idempotent handlers · queues for slow work · connection pooling · DB indexes/read replicas/partitioning · CDN for static assets · autoscaling with health checks · observability (RED/USE metrics, tracing) · load tests with realistic data.
