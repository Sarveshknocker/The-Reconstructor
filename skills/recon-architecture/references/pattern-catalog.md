# Pattern catalog: how to confirm each pattern in code

| Pattern | Confirm by | False-positive traps |
|---|---|---|
| **Layered architecture** | Import direction consistent (presentation → application → domain → infrastructure); no upward imports | Folders named "services" that call controllers |
| **Hexagonal / ports & adapters** | Domain defines interfaces (ports); infrastructure implements them; wiring at composition root | Interfaces with a single implementation used only for mocking |
| **MVC / MVVM** | Controllers receive input, delegate to models/services, select views; views contain no business logic | "Fat controllers" with SQL inside are MVC in name only |
| **Repository** | Collection-like interface over persistence; domain uses it without SQL | DAOs that expose raw queries |
| **Unit of Work** | Transaction boundary object that tracks changes and commits once (EF DbContext, SQLAlchemy Session) | |
| **Active Record vs Data Mapper** | Entities save themselves (Rails/Django models) vs separate mappers (Hibernate/Doctrine) | |
| **Service layer** | Application services orchestrate use cases; thin controllers | Anemic services that just forward calls |
| **Dependency Injection** | Container registration + constructor injection; composition root | `new` everywhere with a DI library unused |
| **Factory / Builder** | Creation logic encapsulated; clients don't `new` concrete types | Functions merely named create* |
| **Strategy** | Interchangeable implementations selected at runtime behind one interface | |
| **Observer / events / pub-sub** | Subscribers registered; publishers unaware of consumers; message broker topics | UI click handlers are not architectural events |
| **Middleware / pipeline / chain of responsibility** | Ordered handlers each calling next | |
| **Decorator / proxy** | Wrappers adding behaviour with the same interface (caching, logging, retries) | Language decorators used only for routing |
| **Adapter / gateway / anti-corruption layer** | Translation layer to an external system/API/legacy model | |
| **CQRS** | Separate read and write models/handlers | Merely separate GET/POST routes |
| **Event sourcing** | State rebuilt from an append-only event store | Audit logs |
| **Saga / process manager** | Long-running multi-step transactions with compensation | |
| **State machine** | Explicit states, transitions, guards | Boolean flags scattered around |
| **Singleton / global state** | Single shared instance or module-level mutable state | Stateless module functions |
| **Circuit breaker / retry / bulkhead** | Resilience library or custom logic around remote calls | |
| **Caching** | Read-through/write-through caches, invalidation strategy | |
| **Plugin / microkernel** | Core + dynamically discovered extensions | |

Document each confirmed pattern as: **name → files → how → consistency → consequences (pros/cons for modernization)**.
