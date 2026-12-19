# Cloud sync (optional, off by default)

Status 19 Dec 2026: built and tested on branches `sync-optional` /
`sync-turnon`, **not deployed**. Sunday submission stays the
local-first PWA. Two gates before anyone can turn this on:

1. A dedicated Cloudflare token with D1 + Pages edit (the Pages-only
   token cannot create a D1 database), then the Pages Function deploy
   in "Relay deploy" below. Awaiting that token.
2. Inam's Urdu proofread of the new sync strings, then a two-device
   real-phone proof (offline edits, reconnect, conflict resolve,
   pairing-code recovery). Settings UI is wired on this branch:
   create/join by pairing code, sync now, pending count, last sync,
   conflict list with keep-this-one resolution, provisional banner,
   disable, and delete-server-copy.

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
- Demo hisaab never syncs; the client refuses in demo mode.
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
proofread before turn-on; do not claim it final until then.

## Relay deploy (turn-on, awaiting D1 token)

The relay is a Pages Function (`functions/api/sync/[[path]].ts`)
sharing one handler (`worker/relay.ts`) with the standalone Worker
variant (`worker/sync-worker.ts`). Same-origin `/api/sync/v1/...`
means no CORS and no extra hostname. Root `wrangler.toml` carries
the D1 binding (`DB` → `monthly-walay-sync`); its `database_id` is a
placeholder until the database exists. A plain `vite build` ignores
that file, so the static build cannot break on it.

**Direct Upload cannot turn this on.** The pages-upload helper ships
the static `dist/` only: it cannot include `functions/` or a D1
binding. Turn-on (and every deploy after it, until the helper is
upgraded) must be `wrangler pages deploy`. A later static-only Direct
Upload would replace the deployment and the relay would 404; the
client must treat that as "sync unavailable" and keep local hisaab
working, never as data loss.

Exact turn-on, once a dedicated token exists (account permissions:
D1 Edit + Pages Edit; add Workers Scripts Edit only for the
standalone variant). Token comes from the vault into the shell env,
never into the repo. Confirm the account and project first — a
deploy to the wrong project is the known failure mode here.

```bash
export CLOUDFLARE_API_TOKEN=...        # dedicated D1+Pages token, from vault
npx wrangler whoami                    # confirm the intended account
npx wrangler pages project list        # confirm monthly-walay is in it
npx wrangler d1 create monthly-walay-sync
# copy the printed database_id into wrangler.toml (replace REPLACE_AFTER_D1_CREATE)
npx wrangler d1 execute monthly-walay-sync --remote --file worker/schema.sql
npm run build
npx wrangler pages deploy dist --project-name monthly-walay
```

Wrangler is not a project dependency; `npx` fetches it (free). Local
check before the real deploy, after `database_id` is filled in:
`npx wrangler d1 execute monthly-walay-sync --local --file worker/schema.sql`,
then `npm run build && npx wrangler pages dev dist`.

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

Rollback: Pages dashboard → monthly-walay → Deployments → roll back
to the previous deployment (relay off, static site back). D1 data is
untouched by a rollback; households delete their own data through
the API, and `wrangler d1 delete monthly-walay-sync` happens only on
an explicit decision.

Relay proof so far: `tests/relay.test.ts` (13 tests) against a fake
D1 backed by real SQLite running the shipped `worker/schema.sql` —
auth isolation, idempotent push, pagination/`hasMore` at the 500
cap, delete, validation, both entry points. Not yet proven: a real
D1 database and Pages deploy (token gate above). Do not claim the
relay live until the smoke test passes on production.

## Cost

Workers Free (100k requests/day) + D1 Free (5M rows read/day, 100k
written/day, 5 GB) cover early households with wide margin. No paid
plan, no per-user vendor. If quota ever binds, sync pauses and local
hisaab keeps working; nothing is surprise-billed on the free plan.

## Proof

`tests/sync.test.ts` (6 tests): demo refusal at every entry point;
two devices editing offline and reconnecting in opposite orders
reaching identical records and baqi (Rs 440); same-day aaya/nagha
conflict preserved + provisional on both; push retry never duplicates
a payment; duplicate-looking payments kept + warned; relay sees
ciphertext only and a wrong pairing code cannot decrypt; merge
idempotent/order-free; money void tombstone.

Not yet proven: real Worker/D1 deploy (token gate above), real
Android/iOS reconnect, conflict-resolution UI, key-loss recovery
flow, revoked-device handling. Do not claim sync live until those pass.
