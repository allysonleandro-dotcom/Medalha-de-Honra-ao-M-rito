# Security Specification — Credenciamento Medalha Mérito Legislativo 2026

## 1. Data Invariants
1. All documents in `/agraciados`, `/indicantes`, `/logs`, and `/config` belong to the fixed `eventId == 'medalha-2026'` and must pass strict schema, type, and length validation.
2. Only authenticated users with verified emails (`request.auth != null && request.auth.token.email_verified == true`) can read or mutate check-in records.
3. Non-admin receptionists can ONLY update check-in status fields (`checkedIn`, `checkedInAt`, `posto`, `representativeName`, `notes`, `updatedAt`, `updatedBy`) on existing `agraciados` and `indicantes` documents, and can create/delete check-in `logs` entries where `createdBy == request.auth.uid`. They CANNOT overwrite honoree names, indicante names, or create/delete official honoree records.
4. Only verified administrators (`isAdmin()`, bootstrapped with `allyson.leandro@gmail.com` or listed in `/admins/{uid}`) can seed, reset, or delete official `agraciados` and `indicantes` records or manage `/admins`.
5. No user profile PII (emails, phone numbers, home addresses) is stored in public/shared event collections.

## 2. Dirty Dozen Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/agraciados/agr-001` (`request.auth == null`) -> DENY
2. Unverified email update (`request.auth.token.email_verified == false`) -> DENY
3. Spoofed admin email with `email_verified == false` -> DENY
4. Invalid path ID exceeding 128 chars or containing invalid symbols (`/agraciados/bad$id`) -> DENY
5. Shadow field injection (`isAdmin: true` or `extraField: 1`) on `agraciados` update -> DENY
6. Receptionist attempting to alter honoree `name` or `indicanteName` on update -> DENY
7. Oversized `notes` string (`notes.size() > 400`) -> DENY
8. Oversized `representativeName` string (`representativeName.size() > 160`) -> DENY
9. Non-admin attempting to create or delete a record in `/agraciados` -> DENY
10. Non-admin attempting to write to `/admins/{uid}` to escalate privileges -> DENY
11. Log creation with spoofed `createdBy != request.auth.uid` -> DENY
12. `updatedAt != request.time` timestamp tampering -> DENY
