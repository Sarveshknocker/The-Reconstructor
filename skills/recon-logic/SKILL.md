---
name: recon-logic
description: Deep logic audit — verify and deepen LLM-drafted analyses by reading the code; document inner logic, algorithms, state machines, business rules, data transformations, error handling, concurrency, transactions and side effects down to the smallest detail; trace end-to-end flows as sequence diagrams. Use after the LLM pass or whenever exact behaviour must be documented.
---

# Deep logic audit

The LLM pass gives breadth; this phase gives **accuracy and depth**. Work module by module, hotspots and foundations first (STRUCTURE.md).

## 1. Verify
For each module section of `.recon/LOGIC.md`: open the files, check every claim (purpose, key elements, rules, risks). Fix wrong statements in place, and mark verified sections `✔ verified`. Typical small-model errors: wrong architecture style labels, invented patterns, generic "modernization" advice, missed edge cases. Record corrections in `.recon/ASSUMPTIONS.md` when something stays uncertain.

## 2. Deepen (`references/logic-checklist.md`)
For every non-trivial function/procedure document: inputs/outputs with types and units, preconditions, the algorithm step by step, branches and edge cases, side effects (DB/IO/network/global state), error paths, and invariants. Pay special attention to:
- **Business rules**: calculations, thresholds, rounding, currency, dates/time zones, status transitions, validation, authorization decisions.
- **State machines**: states, events, transitions, guards (draw as Mermaid `stateDiagram-v2`).
- **Data transformations**: mapping between layers (DTO ↔ entity ↔ DB), encoding, serialization.
- **Concurrency & transactions**: locks, isolation, retries, idempotency, ordering, background jobs.
- **Legacy specifics**: COBOL COPYBOOK layouts & PIC clauses, packed decimals (COMP-3), fixed-width files, JCL job steps, stored procedures, triggers, global mutable state, GOTO-driven flow.

## 3. Trace key flows → `.recon/FLOWS.md`
For the 3–10 most important flows (from entry points, endpoints, scheduled jobs, message consumers): a Mermaid `sequenceDiagram` with real module/function names, data passed, and failure branches. Verify each by following calls in the code.

## 4. Tests as specification
Read the test suite: each test is an executable statement of intended behaviour. Extract them into behaviour specs (Given/When/Then) for `SPEC_BEHAVIOUR.md` and note untested critical logic.
