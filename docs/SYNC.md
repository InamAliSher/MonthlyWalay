# Cloud sync (optional, off by default)

Cloud sync is live and off by default. It covers the personal
household hisaab only; demo and operator data never sync. With sync
off, the app works fully offline with no account, exactly as before.

## How it works

- The local hisaab stays the working copy. Every change becomes an
  append-only operation (wala, day, money, money-void tombstone) in a
  local log with an offline outbox (`src/sync/sync.ts`). When online,
  operations push to a same-origin relay (`/api/sync`) and other
  devices pull by cursor.
- Operations are end-to-end encrypted on device (AES-GCM, key derived
  from the pairing code shown when sync is set up). The relay stores
  ciphertext only, plus a SHA-256 hash of a separately derived auth
  token. It cannot read names, WhatsApp numbers or amounts. It can
  see household and device timing, operation sizes and IP metadata.
- Baqi is never synced. Kul, diye, katauti and baqi are recalculated
  on every device from the records, so devices cannot disagree on
  arithmetic, only on records — and record conflicts are shown.
- Distinct walay, days and payments merge. The same day marked aaya
  on one device and nagha on another, a different quantity or rate,
  or the same money entry edited two ways: both versions are
  preserved, the bill is labelled provisional, and the household
  resolves it. Nothing is silently overwritten or dropped.
- Duplicate-looking payments (same wala, date and amount, different
  ids) are kept and warned about. They may be two real payments.
- Demo hisaab never syncs. Settings in demo shows no sync button: it
  says demo data never goes to the server and offers to start the
  personal hisaab, where sync lives. Failures name their cause
  (offline, relay missing, pairing-code mismatch, server, unreadable
  copy); nothing blames the internet generically.
- JSON backup export and import are unchanged and restore without
  the server. Turning sync off leaves a complete local copy, and
  deleting the server copy from Settings removes the household and
  its operations from the relay.
- Language, hide-amounts and onboarding stay per device.

## Privacy, in plain words

Roman Urdu: "Sync band hai to hisaab sirf is device par rehta hai.
Sync on karein to tabdeeli band lifafay (encrypted) mein doosri
device tak jati hai; server hisaab parh nahi sakta. Pairing code gum
ho jaye to server wali copy khul nahi sakti, is liye backup file bhi
rakhein. Demo hisaab kabhi sync nahi hota."

English: "With sync off, your hisaab stays only on this device. With
sync on, changes travel to your other devices encrypted; the server
cannot read your hisaab. If you lose the pairing code, the server
copy cannot be opened, so keep your backup file too. Demo hisaab
never syncs."

Urdu script strings live in `src/i18n.ts`; the wording has not had a
completed real-phone proofread, so it is not claimed final.

## Relay API

`POST /api/sync/v1/households` creates a household idempotently;
`POST /api/sync/v1/ops` (Bearer) accepts up to 100 operations,
insert-or-ignore; `GET /api/sync/v1/ops` (Bearer) pages by cursor;
`DELETE /api/sync/v1/household` (Bearer) deletes the household and
its operations. Ids and ciphertext are charset- and length-validated,
token hashes are compared in constant time, and every response is
`no-store`.

## Limits, stated plainly

- The pairing code is the key. Lose it and the server copy cannot be
  opened; the exported backup is the copy that always survives.
- Two-device real-phone proof (offline edits, reconnect, conflict
  resolution, pairing-code recovery) is still pending, so real-phone
  sync is not claimed proven. Unit and relay tests cover the merge,
  conflict and encryption rules.
- The relay runs on free-tier infrastructure sized for early
  households. If quota ever binds, sync pauses and the local hisaab
  keeps working.
