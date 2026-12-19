# Cloud sync (optional, off by default)

Status 19 Dec 2026: **live**. Merged to `main`, deployed as a Pages
Function on the same origin (`/api/sync/v1/...`) backed by D1
`monthly-walay-sync` (schema applied 19 Dec 2026). Off by default;
personal household hisaab only; demo and operator never sync. Production
smoke proof (throwaway household create/push/pull/delete) is recorded
in "Relay deploy" below.

Still owed before claiming it proven on real phones: Inam's Urdu
proofread of the sync strings and a two-device real-phone proof
(offline edits, reconnect, conflict resolve, pairing-code recovery).
Headless and unit proof is green; real-phone proof is zero.

## How it works

- Local hisaab stays the working copy. The app works fully offline,
  with no account, exactly as today. Sync is opt-in per household.
- Every change becomes an append-only operation (wala, day, money,
  money-void tombstone) in a local log + offline outbox
  (`src/sync/sync.ts`). When online, ops push to a Cloudflare Pages
  Function + D1 relay (`worker/relay.ts`, same-origin `/api/sync`)
  and other devices pull by cursor.
- Ops are end-to-end encrypted on device (AES-GCM, key derived from a
  32-byte pairing code shown once as QR/code). The relay stores
  ciphertext only, plus SHA-256 of a separately derived auth token.
  It cannot read names, WhatsApp numbers or amounts. It does see
  household/device timing, op sizes and IP metadata.
- Baqi is never synced. Kul, diye, katauti and baqi are recalculated
  on every device from the records, so devices cannot disagree on
  arithmetic, only on records — and record conflicts are shown.
- Distinct walay, days and payments union. Same day aaya vs nagha,
  different quantity/rate, or same money id edited two ways: both
  versions are preserved, the bill is labelled provisional, and the
  household resolves it. Nothing is silently overwritten or dropped.
- Duplicate-looking payments (same wala/date/amount, different ids)
  are kept and warned about. They may be two real payments.
- Demo hisaab never syncs; the client refuses in demo mode with a
  typed `demo` error. Settings in demo shows no sync button: it says
  demo data never goes to the server and offers "Personal hisaab
  shuru karein", which switches to the personal hisaab where sync
  lives. Failures are typed (`offline`, `relayMissing`,
  `pairingMismatch`, `badCode`, `server`, `invalidData`, `demo`) and
  the UI names the cause; nothing blames the internet generically.
- JSON backup export/import is unchanged and restores without the
  server. Turning sync off leaves a complete local copy.
- Language, hide-amounts and onboarding stay per-device.

## Privacy copy (for Settings / Seedhi baat, once wired)

Roman: "Sync band hai to hisaab sirf is device par rehta hai. Sync
on karein to tabdeeli band lifafay (encrypted) mein doosri device tak
jati hai; server hisaab parh nahi sakta. Pairing code gum ho jaye to
server wali copy khul nahi sakti, is liye backup file bhi rakhein.
Demo hisaab kabhi sync nahi hota."

English: "With sync off, your hisaab stays only on this device. With
sync on, changes travel to your other devices encrypted; the server
cannot read your hisaab. If you lose the pairing code, the server
copy cannot be opened, so keep your backup file too. Demo hisaab
never syncs."

Urdu: written in `src/i18n.ts` (`syncHint`), awaiting Inam's
proofread; do not claim it final until then.

## Relay deploy (live since 19 Dec 2026)

The relay is a Pages Function (`functions/api/sync/[[path]].ts`)
sharing one handler (`worker/relay.ts`) with the standalone Worker
variant (`worker/sync-worker.ts`). Same-origin `/api/sync/v1/...`
means no CORS and no extra hostname. Root `wrangler.toml` carries
the D1 binding (`DB` -> `monthly-walay-sync`,
`06a36313-7c9c-4341-a917-18d585c4d2b6`); the database was created and
`worker/schema.sql` applied on 19 Dec 2026 with a temporary D1-only
token, revoked after turn-on. A plain `vite build` ignores
`wrangler.toml`, so the static build cannot break on it.

Deploy route (no Workers/D1 token needed): Wrangler builds the
Functions bundle locally, and the deployment is created through the
Pages Direct Upload API with the dedicated Pages-Edit token (vault
connector `custom.cloudflare-monthly-walay`, surrogate only):

```bash
npm run build
# local bundle; reads the D1 binding from wrangler.toml into the
# bundle metadata (Pages reads the D1 id from `id`)
npx wrangler pages functions build --outfile /tmp/_worker.bundle \
  --output-routes-path /tmp/_routes.json \
  --output-config-path /tmp/functions-filepath-routing-config.json
```

`wrangler pages functions build --outfile` does not read
`wrangler.toml`, so its bundle metadata carries no bindings. Two
extra steps, both with the Pages token, before creating the
deployment (proven 19 Dec 2026, deployment `0093a173`):

1. PATCH the project: `deployment_configs.production.d1_databases`
   = `{"DB": {"id": "06a36313-7c9c-4341-a917-18d585c4d2b6"}}`.
2. Inject `compatibility_date` and
   `bindings: [{"type": "d1", "name": "DB", "id": "..."}]` into the
   bundle's `metadata` part, the shape `wrangler pages deploy` sends.

Then create the production deployment exactly like the static helper
(upload-token -> assets/upload -> upsert-hashes -> deployments POST)
with three extra multipart file fields: `_worker.bundle`,
`_routes.json`, and `functions-filepath-routing-config.json`.
Confirm project `monthly-walay` and branch `main` through the API
before uploading, as the helper does.

**Helper upgraded 20 Dec 2026:** the deploy helper now refuses a
static-only deploy. Build the bundle into one directory, then:

```bash
mkdir -p /tmp/mw-fn
npx wrangler pages functions build --outfile /tmp/mw-fn/_worker.bundle \
  --output-routes-path /tmp/mw-fn/_routes.json \
  --output-config-path /tmp/mw-fn/functions-filepath-routing-config.json
python3 ~/workspace/custom-connectors/custom.cloudflare-monthly-walay/bin/pages-upload.py \
  check-functions /tmp/mw-fn
python3 ~/workspace/custom-connectors/custom.cloudflare-monthly-walay/bin/pages-upload.py \
  deploy dist --functions-dir /tmp/mw-fn
```

The helper validates the `/api/sync/*` route, injects the D1 binding
and compatibility date into the bundle metadata, PATCHes the project
binding, and sends the three extra multipart fields. `--static-only`
remains as an explicit emergency escape; it drops the Function, the
relay 404s, the client names that cause, and local hisaab keeps
working.

Smoke test against production with a throwaway household, then
delete it. Expect 201, `cache-control: no-store`, the dummy op back
with `hasMore: false`, then a clean delete:

```bash
HH=$(openssl rand -base64 16 | tr '+/' '-_' | tr -d '=')
TOK=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
API=https://monthly-walay.pages.dev/api/sync/v1
curl -si -X POST $API/households -H 'content-type: application/json' \
  -d "{\"householdId\":\"$HH\",\"authToken\":\"$TOK\"}"
curl -s -X POST $API/ops -H "authorization: Bearer $TOK" -H 'content-type: application/json' \
  -d "{\"householdId\":\"$HH\",\"ops\":[{\"id\":\"smoke:1:0:1:abcd\",\"ciphertext\":\"$(printf 'x%.0s' {1..64})\"}]}"
curl -s "$API/ops?householdId=$HH&after=0" -H "authorization: Bearer $TOK"
curl -s -X DELETE $API/household -H "authorization: Bearer $TOK" -H 'content-type: application/json' \
  -d "{\"householdId\":\"$HH\"}"
```

API contract: `POST /v1/households` idempotent create (201 new, 200
same token, 409 different token); `POST /v1/ops` Bearer, max 100 ops,
insert-or-ignore; `GET /v1/ops?householdId=&after=` Bearer, page max
500, returns `{ ops, cursor, hasMore }`; `DELETE /v1/household`
Bearer, deletes ops + household (a repeat delete is 401: already
gone). Ids/ciphertext are charset- and length-validated; token
hashes are compared in constant time; every response is `no-store`.

Rollback: Pages dashboard -> monthly-walay -> Deployments -> roll back
to the previous deployment (relay off, static site back). D1 data is
untouched by a rollback; households delete their own data through
the API, and deleting the D1 database happens only on an explicit
decision.

Relay proof: `tests/relay.test.ts` (13 tests) against a fake D1
backed by real SQLite running the shipped `worker/schema.sql` —
auth isolation, idempotent push, pagination/`hasMore` at the 500
cap, delete, validation, both entry points — plus the production
smoke above on the real D1 (recorded in `docs/DEPLOY-LOG.md`).

## Cost

Workers Free (100k requests/day) + D1 Free (5M rows read/day, 100k
written/day, 5 GB) cover early households with wide margin. No paid
plan, no per-user vendor. If quota ever binds, sync pauses and local
hisaab keeps working; nothing is surprise-billed on the free plan.

## Proof

`tests/sync.test.ts` (10 tests) plus error-kind tests in `tests/topnotch.test.ts`: demo refusal at every entry point;
two devices editing offline and reconnecting in opposite orders
reaching identical records and baqi (Rs 440); same-day aaya/nagha
conflict preserved + provisional on both; push retry never duplicates
a payment; duplicate-looking payments kept + warned; relay sees
ciphertext only and a wrong pairing code cannot decrypt; merge
idempotent/order-free; money void tombstone.

Not yet proven: real Android/iOS reconnect, conflict resolution on a
real phone, key-loss recovery flow on a real phone, revoked-device
handling. The relay is live; do not claim real-phone sync proven
until those pass.
