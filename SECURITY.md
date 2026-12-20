# Security and privacy, seedhi baat

Monthly Walay has no account and no analytics. With sync off, your
hisaab stays in your browser's local storage on your own phone or
computer and nothing is sent anywhere: the WhatsApp button only opens
WhatsApp with the text ready, and sending stays in your hands.

Optional cloud sync (off by default, personal household hisaab only;
demo and operator data never sync) sends changes end-to-end encrypted
to a same-origin relay (`/api/sync`, Cloudflare Pages Function + D1).
The relay stores ciphertext only, plus a SHA-256 hash of a separately
derived auth token. It cannot read names, WhatsApp numbers or
amounts. It can see household and device timing, op sizes and IP
metadata. The pairing code is the key: lose it and the server copy
cannot be opened, so keep a backup file as well. Deleting the server
copy from Settings removes the household and its ops from the relay.
Detail: `docs/SYNC.md`.

What that means in practice:

- Anyone with your unlocked phone and browser can open the hisaab.
  Settings can set a PIN lock for a shared phone, with a recovery
  code shown once when the PIN is set. The PIN locks the app screen
  only; it does not encrypt the stored hisaab, and anyone who knows
  the PIN sees the whole hisaab. Hide-amounts is a curtain for a
  quick glance, not a lock.
- The JSON backup contains names, WhatsApp numbers and amounts. Keep
  it where you would keep the paper copy. A password-protected
  backup is also available and does not open without the password.
- Clearing browser data deletes the copy in that browser, PIN
  included. With sync off there is no server copy and no recovery.
  Export a backup before changing phones.
- Imported backups are validated before anything is replaced, and a
  pre-import safety copy is kept for download.

Found a security problem? Please do not post anyone's hisaab data in a
public issue. Open a GitHub issue on this repo describing the problem
without personal data, and it will be picked up from there. There is
no support desk and no company behind this yet; it is a Banao Express
entry by Ledger Express, so replies may be slow during the event
window.
