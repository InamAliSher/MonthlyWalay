# Monthly Walay

**Mahinay ka hisaab, sirf tabdeeli likhein.**

The doodh wala, paani wala, akhbar wala and kaam wali come on routine.
Monthly Walay keeps that routine on screen as a routine row, so a normal
day closes with one confirm. You only write the change: a nagha, a
different quantity, a new rate, an advance, a partial payment, a bonus,
a katauti. At month end the baqi builds itself, working shown, ready to
send on WhatsApp.

**[Try the live demo](https://monthly-walay.pages.dev)**: it opens on a
labelled fictional hisaab. No signup, no account, nothing to install to try it.
[About Monthly Walay](https://monthly-walay.pages.dev/about): منتھلی والے,
how the farq milana works, privacy and FAQ.

![Monthly Walay demo: Aaj ka hisaab, routine walay aur Demo label](https://monthly-walay.pages.dev/og.png)

## Try it

1. Open the [live demo](https://monthly-walay.pages.dev). You are on
   **Aaj**, with the day's routine rows waiting.
2. Tap **Sab routine se aaye** for a normal day, or tap **Nagha** on
   one row instead. Only that change is written.
3. Open **Mahina**. Kul, diye, katauti, pichla baqi and baqi, with the
   working under each wala.
4. Tap **Hisaab bhejein** on a wala. The share sheet shows the full
   text and card first; the WhatsApp button then opens WhatsApp with
   the text ready. The app never sends anything itself.
5. At the top of that sheet, use **Wala ki copy se milao** and write a
   different full amount due. That is the farq check below.

"Apna hisaab shuru karein" starts a clean household. Demo entries do not
copy over, and the demo stays where it was.

## Download the app

- **Android:** [monthly-walay-1.0.0.apk](https://monthly-walay.pages.dev/downloads/monthly-walay-1.0.0.apk)
  (920 KB, Android 7+). It is the same Monthly Walay as the website, in
  app form: same hisaab as that phone's Chrome browser (hisaab kept in another browser will not appear; bring it by backup), and it updates itself when the
  website updates. It is not on the Play Store yet, so Android asks once
  for permission to install from your browser. Only download it from
  [the Monthly Walay page](https://monthly-walay.pages.dev/about#download).
  SHA-256: `db5d5b5a7320cdc53c45c0b695948bdad5a83fd35ffc3b2b990a8cb2d4ef17d1`
- **iPhone:** open the [app](https://monthly-walay.pages.dev) in Safari,
  tap Share, then Add to Home Screen. Caveat: this route is not yet
  proven on a real iPhone, and the hisaab stays in Safari, so keep
  downloading backups.
- **Any browser:** the [live demo](https://monthly-walay.pages.dev) is
  the full app. Nothing to install, no account.

Honest status: the APK is signed and its certificate matches the
website's assetlinks, so it should open full-screen with no URL bar.
Real-phone install proof is still pending for the APK, and real-iPhone
proof is still pending for the Safari route. Until those land, this
section says "should", not "proven".

## Wala ki copy se milao

Month end is where the argument starts: the wala's copy shows one
amount, your hisaab shows another. Write the full amount the wala is
asking for, not just this month's kul: pichla baqi included, advance
or adaigi already deducted. That is the number compared with your
baqi, and the app looks for the wajah. Did they count the nagha or khali days? Forget to deduct an
advance, adaigi or katauti? Count pichla baqi twice, or forget a pichla
credit? Charge the whole month at the old rate, or the new one? Leave
the bonus out?

Only exact explanations are claimed. If part of the farq matches nothing,
that leftover is named as unexplained instead of forcing a story onto
it. A polite farq message is prepared in the share sheet for WhatsApp;
sending stays in your hands.

## How the hisaab works

- **Routine rows.** Assumed days never charge until you confirm them.
  Blank days show as khali and are never billed quietly. Every bill
  reconciles: aaya + nagha + khali = scheduled days.
- **Money in integer paisa**, quantity in integer milliunits, civil
  dates. Advances and payments belong to the month you pick, whatever
  the cash date. Pichla baqi is computed, never typed. A negative baqi
  shows as "zyada diye" credit, never hidden.
- **Rate changes split the bill** from the date you pick. Earlier days
  keep the old rate.
- **Fixed monthly walay** (cable, van, kaam wali) charge the full agreed
  month, and the app says so on screen. Katauti is the adjustment.
- **Mahina band** stamps a month closed and reopens it. It is a stamp,
  not a lock: a sudhar entry after band still moves the next month's
  pichla, with a note. No snapshot is kept.
- **Operator system** (Operator tab, separate data from the household
  hisaab): route houses with addresses and route order, daily route
  confirm/nagha with quantity steppers, payments/advance/katauti/bonus,
  per-house kul/diye/baqi, month band per house or all, WhatsApp/copy
  bill per house, archive/restore, demo route seed and its own backup
  export/import. Same money engine as the household side.
  There is no cloud sync yet; the operator backup is the copy that
  moves between phones.
  Operator pricing (about Rs 300/month) is an unvalidated hypothesis.
  This build is free, with no payment built in.

## Zubaan, privacy, offline

- Roman Urdu first, Urdu script with RTL second, English third. Every
  string lives in one table; a missing Urdu string is treated as a bug.
- No signup, no account, no backend, no analytics. The hisaab stays in
  your browser. Demo and real data are kept apart.
- Designed to work offline after the first load and install where the
  browser supports it. Real-phone and iOS proof is still pending, so
  that sentence says "designed to", not "proven".
- Din/Raat rang: light, dark, or phone jaisa (system). The choice is
  a device preference only, never part of the hisaab or backup.
- JSON backup export and import. The backup contains names, WhatsApp
  numbers and amounts, so keep it like the paper copy. Import validates
  everything before replacing anything.

## Honest limits

- One browser, one hisaab. A shared phone means a shared hisaab, and
  hide-amounts is a curtain, not a PIN.
- Clearing browser data deletes the hisaab. The exported backup is the
  only copy; there is no sync and no recovery desk.
- Calendar months only. Rates are whatever you agreed with your wala;
  the app never claims a market rate.
- There is no pause button. Archive plus "Wapas layein" is the break,
  and a whole month in that gap charges nothing.
- Similar apps already do exception marking, rate changes and WhatsApp
  bills. Monthly Walay does not claim to be first or only. The bet is
  Roman Urdu first, the farq check, and khali days never charged
  quietly.

More detail, including the exact money rules: [docs/EDGE-CASES.md](docs/EDGE-CASES.md).

## Words we use

| Word        | Matlab                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------- |
| wala        | the person who comes daily or monthly: doodh wala, akhbar wala                              |
| nagha       | a day the wala did not come                                                                 |
| khali       | a scheduled day nobody recorded yet; never charged                                          |
| kul         | the month's total before katauti and payments                                               |
| diye        | advances and payments for that month                                                        |
| katauti     | a deduction you agreed, shown as its own line                                               |
| adaigi      | a payment                                                                                   |
| pichla baqi | last month's leftover balance, carried forward                                              |
| baqi        | what is still owed: pichla baqi + kul, minus katauti and diye; negative shows as zyada diye |
| farq        | the wala's full amount due (pichla included, advance deducted) minus your baqi              |

## Run it

Needs Node >= 22.12.0. No environment variables, no secrets.

```bash
git clone https://github.com/InamAliSher/MonthlyWalay.git
cd MonthlyWalay
npm ci
npm run dev     # local dev server
npm run check   # lint, tests, build
npm run preview # serve the built dist locally
```

## How it is built

React, TypeScript, Vite and Tailwind CSS, as an installable PWA
(vite-plugin-pwa). The money logic is separated from the screen and
tested on its own:

`src/domain/` holds bill, milao (farq search), validate (import),
merge (cross-tab), share and seed; `src/i18n.ts` holds every string.

96 tests (Vitest, with fast-check property tests on the money rules)
run in `npm run check` and in CI on every push. One honest weakness:
`src/App.tsx` is a single large file. That was a 72-hour choice to keep
the screens in one place while the domain logic stayed separate and
tested; splitting it is post-event work, not a freeze-week refactor.

Deploy is Cloudflare Pages Direct Upload of a fresh `dist/`. Every
production deploy, with its commit, is in [docs/DEPLOY-LOG.md](docs/DEPLOY-LOG.md).
Live is not always HEAD: the site serves the last deployed commit,
which the app footer and the deploy log name, while GitHub `main` can
be ahead of it between deploys. Judge the live site by the footer
commit, and the code by HEAD.

## Banao Express note

Built by Inam, team Ledger Express (solo), during Banao Express. The
idea, screens and copy were planned on paper before kickoff. Code and
commit history start Thu 17 Dec 2026 after 10:00 PM PKT, built during
the 72 hours with AI assistance, and the history is left honest: no
squash, no backdating.

- Live: https://monthly-walay.pages.dev
- YouTube: https://www.youtube.com/@MonthlyWalay
- Day 1 build vlog (Short): https://youtube.com/shorts/F7oU4Gp0eiM
- Day 2 build vlog (Short): https://youtube.com/shorts/G34ZqpRUE04

Urdu wording has not had a completed real-phone proofread, so it is
not claimed final. Demo video follows the Sunday freeze.

## Licence, security, contributing

Source is visible for Banao Express judging. No licence is granted yet;
that decision is Inam's and will be stated here when made, not assumed.
Privacy and reporting: [SECURITY.md](SECURITY.md). House rules:
[CONTRIBUTING.md](CONTRIBUTING.md).
