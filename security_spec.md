# WattWise Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every document under `/users/{userId}/meters`, `/users/{userId}/readings`, `/users/{userId}/alerts`, and `/users/{userId}/models` is readable and writable exclusively by the authenticated user whose `request.auth.uid == userId`.
2. **Closed Schemas**: No undeclared/shadow fields may be written on create or update (`keys().hasOnly(...)` on create, `diff(...).affectedKeys().hasOnly(...)` on update).
3. **Immutable Identifiers & Creation Timestamps**: `meterId`, `readingId` (on alerts), and `createdAt` cannot be modified after creation.
4. **Path ID Hardening**: All single-document path IDs (`userId`, `meterId`, `readingId`, `alertId`, `modelId`) must match `^[a-zA-Z0-9_-]+$` and be <= 128 characters.
5. **Bounded Numeric & String Values**: Every string has explicit `.size()` bounds; tariffs, kWh, voltages, and z-thresholds have finite domain bounds; `recommendedSteps` is bounded to <= 8 items with first-element type checking.
6. **Parent Reference Integrity**: Creating a reading, alert, or model requires the referenced `meterId` document to exist under `/users/{userId}/meters/{meterId}` (`exists(...)`).
7. **Alert Status Discipline**: Alert statuses must be in `['open', 'acknowledged', 'resolved']`.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Cross-user read on `/users/victimUid/meters/m1` -> DENIED.
2. Cross-user create on `/users/victimUid/readings/r1` -> DENIED.
3. Shadow field injection (`isAdmin: true`) on meter create -> DENIED.
4. Negative tariff (`tariffPerKwh: -5`) on meter update -> DENIED.
5. Oversized meter ID (200 chars) on meter create -> DENIED.
6. Invalid currency code (`currency: "BTC"`) -> DENIED.
7. Orphaned reading pointing to nonexistent `meterId` -> DENIED.
8. Invalid anomaly severity (`anomalySeverity: "critical_override"`) -> DENIED.
9. Oversized `userNote` (5,000 chars) on alert update -> DENIED.
10. Mutating `createdAt` or `meterId` on alert update -> DENIED.
11. Unbounded `recommendedSteps` array (20 items) -> DENIED.
12. Unauthenticated list query on `/users/u1/alerts` -> DENIED.
