# Logic documentation checklist (per function / procedure / handler)

| Item | Questions |
|---|---|
| Signature | Name, file:line, parameters (type, unit, allowed range, nullability), return type |
| Purpose | Why it exists — which business capability or technical concern |
| Preconditions | What must be true before calling (auth, initialised state, valid input) |
| Algorithm | Step-by-step logic in plain language; formulas; loops and their bounds |
| Branches | Every if/switch/guard: condition → outcome; default/else paths |
| Edge cases | Empty/null input, zero, negative, overflow, max sizes, duplicates, time zones, leap years, rounding, encoding |
| Side effects | DB reads/writes (tables), files, network calls, messages/events, caches, global/static state, logging |
| Errors | What can fail, how it is detected, returned/thrown/logged/swallowed, retries, compensation |
| Concurrency | Called from multiple threads/requests? Shared state? Locks/transactions/isolation? Idempotent? |
| Performance | Complexity, N+1 queries, large allocations, blocking I/O on hot paths |
| Security | Input validation, authorization checks, injection sinks, secrets handling |
| Invariants | Conditions that always hold before/after |
| Callers / callees | Who calls it (fan-in) and what it calls — confirms the dependency graph |
| Tests | Which tests cover it; what's untested |

## Legacy-specific
- **COBOL**: PROGRAM-ID, DIVISIONs, COPYBOOK record layouts with PIC clauses → field types/lengths/decimals; COMP-3 packed decimals; REDEFINES; PERFORM paragraphs flow; CALL linkage; file FD definitions; SQL/CICS embedded statements; JCL steps and datasets.
- **VB6 / classic ASP**: form events, global modules, ADO recordsets, late binding, On Error Resume Next.
- **Stored procedures / triggers**: business logic inside the database — include them as modules.
- **Fortran / C**: global COMMON blocks / globals, pointer arithmetic, manual memory management, platform-specific #ifdefs.
- **Configuration-driven behaviour**: rules in XML/INI/DB tables are part of the logic.
