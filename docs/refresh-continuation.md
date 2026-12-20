# Reviewed description refresh across bearer expiry

Stall 0.1.9 · 3f5dc8526261d9af2c2abdc8c9500d96f9c568e4 · sl-stall-resume-1
Recorded 2026-12-20T10:38:22Z.

**Decision.** Keep cross-consent publication closed. Business must attest that
consent A still authorizes this particular work and that the holder of a
separately authorized consent B may finish exactly that work. The receiver
also needs reliable withdrawal of either consent through commit. The installed
protocol supplies neither that link nor an affirmative lifetime for A beyond
its bearer. No issuer or runtime change ships here.

## What Stall can establish

- The Business credential verifier in `src/modules/agent-door/credentials.ts`
  authenticates one consent per bearer. The policy in `policy-store.ts` can
  name revoked consents. Absence from that list says nothing about a grant's
  natural end, scope reduction or permission to succeed another grant.
  Individual access revocation addresses one bearer by issuer, installation,
  origin, business, token ID and expiry.
- The completed refresh audit ties the native preparation UUID to A, the
  sponsor, agent, client, scopes, policy revision and review. A review mark
  records a person's disposition of that decision. It grants no new access.
  The trusted worker path in `operation.ts` requires the same consent and
  retained principal. MCP cannot supply an operation ID to override it.
- `src/stall/products.ts` compares the preparation consent exactly and
  reconstructs the description-only draft from current terms. It refuses
  refresh over any pending draft. `agent-publication.ts` checks the current
  decision and direct bearer. `access.ts` fences the executing consent.
  Substituting B would lose A's check. A matching agent, owner, price,
  description, request key or a caller's claim to know A proves no succession.

## Built evidence

The fixture publishes MUG-BLUE by native person approval, sets simulated
availability to 3 and leaves OTHER as a private personal draft. It signs
Business settings and policy locally and sends them to
`POST /api/rer/business-settings` and `POST /api/rer/agent-policy`. Standard
actions require review by the sponsor and external publication is autonomous.
Both Business sessions have exactly `catalog:publish catalog:refresh`.

For each tool use `POST /mcp` with JSON-RPC 2.0 method `tools/call` and
`params={name,arguments}`. Letters below identify fixture-generated UUIDs.

1. A calls `stall.catalog.inspect({sku:"MUG-BLUE"})` and then `stall.catalog.refresh({sku:"MUG-BLUE",revision:L,description:"Blue glazed stoneware mug",idempotency_key:K})`
   on published revision L. The returned revision R is the preparation ID.
   `stall.catalog.publish({sku:"MUG-BLUE",revision:R,idempotency_key:P})`
   returns `not_ready`. The review from `GET /agents/api/reviews` is open for R.
   Bearer-only `POST /agents/api/reviews/{id}/reviewed` returns 403.
2. The fixture signs A with `iat=exp-300` and about six seconds remaining.
   After the real expiry boundary the same publish request returns HTTP 401.
   The sponsor uses the native session to POST `{}` to the review endpoint.
   The fixture explicitly signs a new bearer with a distinct consent B.
3. B calls `stall.catalog.inspect({sku:"MUG-BLUE"})`. The reviewed draft
   still has R, the original published approval and `ready:false`.
   Repeating refresh against R with a new key returns `not_ready`.
   Publish R with a new key Q, discard the reply, restart the Worker on
   the same store and retry Q. It returns `not_ready` without a stock call.
   Adding `originalConsent` with a new key returns `invalid_arguments`.
4. A new external block yields `policy_blocked`. With A withdrawn, B still
   gets `not_ready`. With both withdrawn even Q returns 401. After signed
   Stop, a distinct credential gets 401 on `tools/list`.
5. Anonymous `GET /api/stall/catalogue` is identical before and after.
   `GET /shop/mug-blue` shows “Glazed stoneware” and hides the new text.
   Product rows match the pending snapshot byte for byte, including OTHER.
   One initial publication remains. No order, shipment, payment or mail.

The existing same-consent control publishes the new text at 2450 cents with
3 available and recovers both lost replies across restarts. Companion cases
exercise personal work, held edits, flagged review, bearer revocation, sponsor
change, policy changes and term drift. The new journey demonstrates a denied
retry across consents. It makes no claim of a successful cross-consent write.

## Proposed issuer and receiver contract

**Proposal only.** After explicit authorization, Business would issue a
separate ES256 JWS with type `stall-refresh-continuation+jwt`. Its v1 meaning
is that both grants are live for this operation, the original authority has
remained valid, and B may complete A's reviewed refresh once. Business must
verify both original records, identity, scopes, review and the explicit link
against trusted installation evidence. Refuse revoked, expired, narrowed,
ambiguous or unverifiable history. Never mint A again or extend either grant.
Deliver the assertion separately from the bearer on the exact publish call
(e.g. a dedicated request header). Keep secrets out of tool arguments and
audit. No such issuer operation or header is supported today.

The executable proposal in `tests/refresh-continuation.mjs` uses the door's
signature verifier and an exact closed payload. Compare against independently
retained preparation evidence and the authenticated new admission.

| Fields | Required binding |
| --- | --- |
| v, iss, aud, installation, business, action | 1, paired issuer, exact MCP URL, installation, Business and stall.catalog.publish |
| original, fresh, bearerId, executor | distinct A and B, B's jti, exact native sponsor ID/version, full agent ID/name/specialist, client and effective scopes |
| operation, base, sku, productHash | R, L, exact SKU and SHA-256 of the UTF-8 stored value_json bytes including original approval, terms and draft |
| review, reviewer, reviewedAt | exact reviewed decision for R, authorized human marker and time |
| policyRevision, seq, publishKey | unchanged reviewed policy revision, current signed sequence and one new publish idempotency key |
| originalUntil, freshUntil | issuer-attested grant end times in integer seconds, independent of bearer expiry |
| iat, exp | integer seconds, already issued, live for at most 300 seconds, bounded by B's bearer and both grant ends |

A future receiver must retain L, the exact prepared bytes or digest, sponsor
version and installation binding at preparation. Fail closed on legacy rows
missing evidence. The fixture captures those facts locally for the proposal.
It exercises one valid signature and rejects the access token alone, unknown
signer, missing, extra and substituted fields, time errors and changes to
either consent, identity, scope, review, policy, draft, terms or Stop.

Keep ordinary signed MCP classification, limits, required approvals, current
native authority, listing checks and Pier availability. Bind any held call to
the same evidence and refuse stale evidence. Review alone cannot satisfy a
public approval requirement. Recheck after Pier in the **same transaction**
as the guarded product update, audit and unique receipt. Fence both grant
ends, both revocations, bearer withdrawal, proof expiry, sponsor, agent,
pairing, Pause, Stop, policy revision/sequence, exact review and product bytes.
Business must deliver ordered durable withdrawals before they take effect,
including expiry or narrowing, with a freshness guarantee through commit.
If this cannot be guaranteed, deny. Retain both consent IDs and their distinct
roles. Replay only an identical authorized request against its committed
receipt. Refuse changed bindings and prevent a second effect even after a
lost reply. The test models the additional evidence predicate with snapshots.
It does not implement issuer delivery, concurrency control or receipt storage.

## Reproduce and reverse

Run `corepack pnpm@10.12.4 run build:app`, `corepack pnpm@10.12.4 run typecheck`,
`node --test --test-name-pattern='Delegated copy|Reviewed refresh|policy during the Pier read' tests/agent-sales.test.mjs`
and `git diff --check` under Node 22.20.0. Only local synthetic fixtures ran.

To undo this topic, revert its commit and rebuild against the retained store.
No migration, credential, setting or product correction is required. Leave
the review, pending revision and audit intact. A person can use existing
native approval after checking that exact revision. To reverse an already
published description, inspect the current listing, prepare only the prior
text on current terms and obtain normal approval. Preserve later edits and
other drafts. Never restore an old store over newer work.
