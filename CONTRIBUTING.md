# Contributing

Monthly Walay is a Banao Express entry (Ledger Express, solo, 17–20 Dec
2026). During the event window, please open an issue before sending code,
so nothing lands that the build history cannot explain.

The house rules, whenever you contribute:

- Roman Urdu first, Urdu script second, English third. Every string
  lives in `src/i18n.ts`; a missing Urdu string is a bug, not a fallback.
- Money is integer paisa, quantity is integer milliunits, dates are
  civil dates. Khali days never charge quietly.
- Never claim a market rate, a first, or an only. Competitors exist and
  the README says what is actually different.
- No new backend, analytics, accounts or third-party scripts without a
  privacy discussion first. Hisaab is local-first; optional encrypted
  sync (off by default, personal hisaab only) is the one shipped relay.
- Run the gate before asking for a merge:

```bash
npm ci
npm run check   # lint, tests, build
```

Needs Node >= 22.12.0. No environment variables, no secrets, no setup
beyond that.
