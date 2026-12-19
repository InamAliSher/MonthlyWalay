# Cloud sync (optional, off by default)

Status 19 Dec 2026: built and tested on branch `sync-optional`, **not
deployed and not wired into the live app**. Sunday submission stays the
local-first PWA. Two gates before anyone can turn this on:

1. A dedicated Cloudflare token with Workers + D1 edit (the Pages-only
   token cannot create either), then `worker/wrangler.toml` deploy.
2. Settings UI wiring after the UI fix leg merges, with the privacy
   copy below in all three languages and Inam's Urdu proofread.

## How it works

- Local hisaab stays the working copy. The app works fully offline,
  with no account, exactly as today. Sync is opt-in per household.
- Every change becomes an append-only operation (wala, day, money,
  money-void tombstone) in a local log + offline outbox
  (`src/sync/sync.ts`). When online, ops push to a Cloudflare Worker +
  D1 relay (`worker/sync-worker.ts`) and other devices pull by cursor.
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

Urdu: to be written and proofread with the rest of the Urdu strings;
do not ship machine Urdu for a privacy promise.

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
