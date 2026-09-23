# Specification templates

## Business rule catalogue (SPEC_BEHAVIOUR.md)
| ID | Rule (plain language) | Formula / condition | Source | Tests | Notes |
|---|---|---|---|---|---|
| BR-001 | Orders over 500 get free shipping | `total >= 500 → shipping = 0` | `src/orders/pricing.py:88` | `test_pricing.py::test_free_shipping` | Currency = INR; inclusive threshold |

## Use case
**UC-01 <name>**: Actor · Trigger · Preconditions · Main flow (numbered, with components) · Alternative/error flows · Postconditions · Business rules used · Endpoints/screens.

## Scenario (from tests)
```gherkin
Scenario: Sensor disconnect puts the controller in safe mode
  Given the system is running with the pump on
  When the sensor reads above the valid range for 3 samples
  Then the pump is switched off and the state is SAFE
```

## Data dictionary
| Entity | Field | Type | Null | Default | Constraints | Meaning | PII | Source |
|---|---|---|---|---|---|---|---|---|

## Endpoint
**POST /api/orders**: Auth: bearer (role `customer`) · Request: `{ items: [{ sku: string, qty: int ≥ 1 }], couponCode?: string }` · Responses: 201 `{ id, total, status: "PENDING" }`, 400 validation errors, 409 out of stock · Side effects: inserts `orders`, `order_items`; publishes `order.created` · Idempotency: `Idempotency-Key` header honoured? · Source: `src/api/orders.ts:42`

## Integration contract
| System | Direction | Protocol | Endpoint/topic | Auth | Payload | Error handling | Timeout/retry | Source |
|---|---|---|---|---|---|---|---|---|

## Non-functional (observed)
| Attribute | Observation | Evidence | Risk |
|---|---|---|---|
| Scalability | In-memory session store → single instance only | `app/session.js` | Blocks horizontal scaling |
