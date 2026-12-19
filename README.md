# Monthly Walay

**Mahinay ka hisaab, sirf tabdeeli likhein.**

Monthly Walay is a small web app for the household walay who come every day or every month: doodh, paani, akhbar, roti, kaam wali, school van, cable. Their usual routine sits on the screen as a ghost row. A normal day closes with one confirm. You only write the change: a nagha, a different quantity, a new rate, an advance, a partial payment, a bonus, a katauti.

At month end the baqi builds itself, with the working shown, ready to send on WhatsApp as text or a card image. WhatsApp opens with the text ready; the app never sends anything itself. Blank days are shown as khali and never charged quietly.

If the wala's copy shows a different kul, open Mahina, then "Hisaab bhejein" on that wala, then "Wala ki copy se milao" in the share sheet: write their kul and the app looks for the farq wajah (nagha/khali days counted, advance/adaigi/katauti not deducted, pichla counted again or a pichla credit forgotten, whole month at the old/new rate, bonus left out) and names any residual it cannot explain instead of forcing a story. Mahina can be band (closed) with a stamp and reopened; sudhar edits after band move the next month's pichla, note only, no snapshot. Mahina also carries the operator nazara: baqi walay first, largest at the top, with a copyable baqi list. That glance is shipped; a full operator system is not built, and the operator payer (doodh/paani/van/cable, about Rs 300/month) is still only a hypothesis, not validated. Households are free.

- Roman Urdu first, Urdu script with RTL, English third
- No signup, no account, no backend. Hisaab stays in your browser
- Designed to work offline after the first load and install where the browser supports it; real-phone and iOS proof pending
- JSON backup export and import
- Built solo by Ledger Express during Banao Express, starting 17 December 2026

Planned on paper before kickoff, including screens, copy drafts and demo data design. Code and commit history start Thu 17 Dec after 10:00 PM PKT, built during the 72 hours with AI assistance. Urdu proofread by me on a real phone is scheduled before submission; final wording will follow that check.

Honest limits: one browser, one hisaab; a shared phone means a shared hisaab, and hide-amounts is not a PIN, calendar months only, no sync yet. Clearing browser data deletes local data; export is the backup. Rates are user-entered; the app never claims a market rate. Fixed walay charge the full agreed month on a mid-month start or archive, with katauti for adjustments, and the app says so on screen. There is no separate pause: Archive plus Wapas layein is the break, and a whole month in that gap charges nothing. The demo seed blanks sit in the previous month when opened on the 1st or 2nd. An off-schedule nagha arriving through a hand-edited backup import is inert: it never charges and does not count in the bill.

Live: https://monthly-walay.pages.dev (opens on a labelled fictional demo; "Apna hisaab shuru karein" starts a clean household, demo entries do not copy over)

Repo: https://github.com/InamAliSher/MonthlyWalay · YouTube: https://www.youtube.com/@MonthlyWalay · Day 1 vlog (Short): https://youtube.com/shorts/F7oU4Gp0eiM (demo video pending record after freeze)

## Run it

Needs Node >=22.12.0.

```bash
npm ci
npm run dev
npm run check   # lint, tests, build
npm run preview # serve the built dist locally
```

Deploy is Cloudflare Pages Direct Upload of a fresh `dist/` (which must contain `sw.js`); confirm project `monthly-walay`, branch `main` and the footer commit before and after every deploy.

Stack: React, TypeScript, Vite, Tailwind CSS, vite-plugin-pwa. Money is integer paisa, quantity is integer milliunits, dates are civil dates. Tests use Vitest and fast-check.

## Deploy log

| Date (PKT)  | Commit                 | Link                               | Note                                                                                                                                                         |
| ----------- | ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 17 Dec 2026 | 71ae8dd                | https://monthly-walay.pages.dev    | Gate 1 live, deployment 42610660                                                                                                                             |
| 17 Dec 2026 | 6e01250                | https://monthly-walay.pages.dev    | Gate 1 full MUST, deployment dc0f1cac                                                                                                                        |
| 17 Dec 2026 | `71dd79b` to `733c20b` | `65368ad1`, `75f47e5d`, `d34d19af` | Overnight audit fixes, desktop two-column                                                                                                                    |
| 17 Dec 2026 | `82ae709`              | `c708cd80`                         | Knip clean, gated tools run                                                                                                                                  |
| 17 Dec 2026 | `edf5990`              | `863fa7f6`                         | CSP headers live via multipart _headers                                                                                                                      |
| 17 Dec 2026 | `151fafd`              | `1ed2f53f`                         | X1 tokens in @theme, sloplint 128 to 1                                                                                                                       |
| 17 Dec 2026 | `dcc1e99`              | `5b24ea29`                         | Contrast and radio roving                                                                                                                                    |
| 17 Dec 2026 | `26929d1` to `09a85f9` | `ad719b5c`                         | Copy, design and code audit fixes                                                                                                                            |
| 17 Dec 2026 | `fff7d64`              | `dbbe08f4`                         | Journey audit fixes, tests 25/25, Lighthouse perf 93, CLS 0                                                                                                  |
| 17 Dec 2026 | `75664db`              | `6fa24fae`                         | Demo reseed guard, pichla index, font preload, Lighthouse perf 94, CLS 0                                                                                     |
| 17 Dec 2026 | `31c1059`              | `ed05f9b4`                         | Overnight manual/Gate2 audit fixes, tests 29/29                                                                                                              |
| 17 Dec 2026 | `d5092f2`              | `55c03017`                         | Audit rerun fix: robots.txt + sitemap, harness proofs pass                                                                                                   |
| 17 Dec 2026 | `3df8389`              | `b29d8112`                         | DECIDE copy: fixed full-month line, pause archive note, limits                                                                                               |
| 17 Dec 2026 | `35b82fe`              | `c9f10660`                         | Independent audit fixes, tests 30/30                                                                                                                         |
| 17 Dec 2026 | `ec150ee`              | `2c46a1b3`                         | Audit remainders: cross-tab merge, salvage, quota/share guards, tests 32/32                                                                                  |
| 17 Dec 2026 | `e3ba699`              | `1a304bbd`                         | Security audit fixes M1-M6, tests 32/32, 404/CSP/meta/print                                                                                                  |
| 17 Dec 2026 | `51393e5`              | `f54734e5`                         | Strict style-src hash, print summary, unknown-hash view, honest copy, tests 32/32                                                                            |
| 18 Dec 2026 | `81453cc` to `32c5d48` | `07c7aa12` to `fd885cdb`           | Gate2 tools, sloplint rerun, manual-pass 9 fixes, tests 38/38                                                                                                |
| 18 Dec 2026 | `e3b6aaf`              | `03b7765a`                         | Audit fuzz: import future guard, share localization, a11y focus/undo, tests 52/52                                                                            |
| 18 Dec 2026 | `037df2d`              | `113cd3b5`                         | Remainders: form aria, calendar roving, import caps, share grammar, tests 59/59                                                                              |
| 18 Dec 2026 | `e2f5417`              | `f8d86a7c`                         | Final rerun fixes: knip export, skip-link shift, 404 CSP style, tests 59/59                                                                                  |
| 18 Dec 2026 | `fe243e8`              | `0b2a36b8`                         | Wala ki copy se milao: farq wajah (nagha/khali/advance/old rate), rate tay card, jawab loop, tests 64/64                                                     |
| 18 Dec 2026 | `c7a50e9`              | `27743266`                         | Mahina band + sudhar lite: closedMonths stamp/reopen, tests 65/65                                                                                            |
| 18 Dec 2026 | `00d6a53`              | `cf4b33a2`                         | Website seedhi baat: Settings farq/FAQ/privacy/install, SEO JSON-LD/OG/HSTS, tests 65/65                                                                     |
| 18 Dec 2026 | `f21e5eb`              | `330c8d06`                         | Operator nazara: sorted baqi list + copy list in Mahina, tests 66/66                                                                                         |
| 18 Dec 2026 | `899acf7`              | `31346fe9`                         | Share card khali denominator matches WhatsApp text, tests 66/66                                                                                              |
| 18 Dec 2026 | `89e8c03`              | `5fcfb084`                         | Band future/pre-start guard, money month cap, adaigi milao wajah, merge band+sent, tests 68/68                                                               |
| 19 Dec 2026 | `4ab8d31`              | `0851407b`                         | Sat fixes: milao adaigi/pichla-credit/fixed candidates, cable archive gap, future cash cap, 100 wala cap, Urdu digits, sheet back, SW deep link, tests 79/79 |
