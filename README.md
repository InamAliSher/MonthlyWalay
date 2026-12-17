# Monthly Walay

**Mahinay ka hisaab, sirf tabdeeli likhein.**

Monthly Walay is a small web app for the household walay who come every day or every month — doodh, paani, akhbar, roti, kaam wali, school van, cable. Their usual routine sits on the screen as a ghost row. A normal day closes with one confirm. You only write the change: a nagha, a different quantity, a new rate, an advance, a partial payment, a bonus, a katauti.

At month end the baqi builds itself, with the working shown, ready to send on WhatsApp as text or a card image. Blank days are shown as khali and never charged quietly.

- Roman Urdu first, Urdu script with RTL, English third
- No signup, no account, no server — hisaab stays in your browser
- Works offline after the first load, installs like an app
- JSON backup export and import
- Built solo by Ledger Express during Banao Express, 17–20 December 2026

Live: https://monthly-walay.pages.dev

## Run it

```bash
npm install
npm run dev
npm run check   # lint, tests, build
```

Stack: React, TypeScript, Vite, Tailwind CSS, vite-plugin-pwa. Money is integer paisa, quantity is integer milliunits, dates are civil dates. Tests use Vitest and fast-check.

## Deploy log

| Date (PKT) | Commit | Link                            | Note                  |
| ---------- | ------ | ------------------------------- | --------------------- |
| 17 Dec 2026 | 71ae8dd | https://monthly-walay.pages.dev | Gate 1 live, deployment 42610660 |
| 17 Dec 2026 | 6e01250 | https://monthly-walay.pages.dev | Gate 1 full MUST, deployment dc0f1cac |
