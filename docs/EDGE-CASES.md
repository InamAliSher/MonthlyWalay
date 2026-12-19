# Edge cases, in plain words

The rules a judge or a careful user may want to check. The README keeps
only the limits that affect daily use; the rest lives here.

## Money

- Money is integer paisa, quantity is integer milliunits, dates are civil
  dates (`YYYY-MM-DD`). No floating-point money anywhere.
- A confirmed day charges `roundHalfUp(qty × rate)`. Assumed (routine) and
  khali days charge nothing, ever, until a person confirms them.
- Kul = charges + bonus for the month. Diye = advances and payments
  allocated to that month, whatever the cash date. Katauti is its own
  line. Pichla baqi is computed from earlier months, never typed.
  Baqi = pichla + kul − katauti − diye. A negative baqi shows as
  "zyada diye" credit; it is never clamped or hidden.
- Fixed monthly walay (cable, van, kaam wali) charge the full agreed
  period, including a mid-period start or archive. The app says so on
  screen; katauti is how you adjust. A whole period inside an
  archive-and-restore gap charges nothing. Explicit pause days reduce
  the fixed charge pro-rata, and a pause covering every active day
  charges nothing.
- The billing period can start on any date from 1 to 28, one setting for
  the household hisaab and one for the operator route. Period keys stay
  `YYYY-MM` for the month the period starts in. Entries bucket by the
  period containing their date, money follows the period picked, and
  pichla baqi walks period by period. Changing the start date moves
  earlier boundaries too; the app warns and asks for a backup first.
- Rate changes apply from the date you pick. Earlier days keep the old
  rate, and the bill shows the split.
- Pause marks days as paused, separate from nagha and khali. The bill
  reconciles as aaya + nagha + khali + pause + today pending = routine
  days (plus off-routine recorded days), and daily
  walay charge nothing for paused days. Resume starts charging again
  from the resume day and never rewrites confirmed days. Archive remains
  the way to retire a wala; pause is for a break with a return.

## Wala ki copy se milao (farq)

- You write the wala's full amount due, not just this month's kul:
  pichla baqi included, advance or adaigi already deducted. That
  amount is compared with your baqi (pichla + kul, minus katauti and
  diye), and the app tests exact explanations only:
  nagha/khali/pause days counted, advance/adaigi/katauti not deducted in
  their amount, pichla
  counted again or a pichla credit forgotten, the whole month at the old
  or new rate, bonus left out.
- If two different explanations match the farq exactly, the app reports
  the tie and names neither as the wajah. Picking one would be a guess
  dressed as arithmetic.
- If no exact subset explains the farq, the leftover is named as
  unexplained. The app never forces a story onto the numbers.
- Khali protection covers daily walay. Fixed monthly walay charge the
  full agreed period unless explicit pause days reduce it, so a
  khali-looking gap there is settled with katauti, and the bill says so.
- The farq WhatsApp text is prepared in the share sheet; the WhatsApp button opens WhatsApp with it ready. Nothing sends itself.

## Mahina band

- Band stamps a month closed; reopening clears the stamp. It is a stamp,
  not a lock: a sudhar entry after band still moves the next month's
  pichla, with a note in the share sheet. No snapshot is kept. That is a
  deliberate lite version, stated as such.

## Data

- Demo and real hisaab live under separate browser storage keys. Starting
  your own hisaab never copies demo entries over, and never deletes the
  demo.
- The demo seed is fictional and date-aware. Opened on the 1st or 2nd of
  a month, its deliberate blank days sit in the previous month.
- Backup export is one JSON file. A plain backup contains names,
  WhatsApp numbers and amounts, so treat it like the copy it replaces.
  A password-protected backup encrypts that file with AES-GCM from the
  password; forget the password and it will not open. Import validates
  the whole shape before replacing anything, shows what will change, and
  keeps a pre-import safety copy you can download. Settings shows the
  last backup time and warns after a week. Household and operator
  backups are separate files.
- An off-schedule nagha arriving through a hand-edited backup import is
  inert: it never charges and does not count in the bill.
- Cross-tab edits merge record by record; a second tab does not silently
  roll back the first.
- Clearing browser data deletes the local copy, PIN included. There is
  no recovery desk. With household sync on, the pairing code is the key
  on another phone; losing it and every device means the encrypted
  synced copy cannot be opened. The backup path always works: open the
  app on the new phone or fresh browser, then import in Settings, and
  import the operator backup in the Operator tab (operator never
  syncs).

## Limits by design

- One browser, one hisaab. The optional PIN locks the app screen on a
  shared phone, on open, by hand, and after two minutes hidden. It does
  not split the hisaab per person, does not encrypt a plain backup, and
  does not protect data from someone with the browser profile itself.
  Wrong PIN tries slow down. The recovery code shown once at setup opens
  the app and removes the PIN; lose both and the way back is clearing
  site data and importing a backup.
- One month-start date per hisaab, not per wala. Rates are whatever you
  agreed; the app never claims a market rate.
- At most 100 walay. Amounts up to Rs 10 lakh per entry.
- Offline and install are designed in and headless-proven; real-phone
  and iOS proof is still pending, so the README says "designed to", not
  "proven on".

## Planned pause, payment method, bottles (20 Dec 2026)

- Planned pause is future dates only (today or later, 92 days max) and
  refuses any range that already has a recorded day for that wala, so a
  confirmed day can never be un-charged by planning. Ghar band applies
  the same rule per wala and reports applied/skipped counts. Cancelling
  a future pause never rewrites past pause days. Import accepts a
  bounded future pause (end date required, within 366 days) and refuses
  open-ended or far-future pauses.
- Payment method (cash/JazzCash/Easypaisa/bank/Raast/other) is a label
  on the money record. It is validated on import, synced like any other
  field, shown on the bill and receipt, and never enters a total.
  Editing a money entry keeps its id, date and month; only kind, amount
  and method change in the operator form, and the household form edits
  in place too. An exact duplicate (same wala/date/amount/kind/month)
  warns once and saves on the second tap: two real payments stay
  possible, a double-tap does not silently double.
- Empty paani bottles at home are a count (0-1000), never rupees and
  never a deposit ledger. The count validates, merges across tabs and
  syncs, and cannot move kul/baqi.
- Sync is personal hisaab only. In demo, Settings shows no sync
  control: it states demo data never goes to the server and offers the
  personal hisaab. Every sync failure names its kind (offline, relay
  missing, pairing mismatch, bad code, server, unreadable copy); the
  old generic "check the internet" message is gone.
