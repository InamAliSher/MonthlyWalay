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
  month, including a mid-month start or archive. The app says so on
  screen; katauti is how you adjust. A whole month inside an
  archive-and-restore gap charges nothing.
- Rate changes apply from the date you pick. Earlier days keep the old
  rate, and the bill shows the split.
- There is no pause button. Archive plus "Wapas layein" is the break.

## Wala ki copy se milao (farq)

- You write the wala's full amount due, not just this month's kul:
  pichla baqi included, advance or adaigi already deducted. That
  amount is compared with your baqi (pichla + kul, minus katauti and
  diye), and the app tests exact explanations only:
  nagha/khali days counted, advance/adaigi/katauti not deducted in
  their amount, pichla
  counted again or a pichla credit forgotten, the whole month at the old
  or new rate, bonus left out.
- If no exact subset explains the farq, the leftover is named as
  unexplained. The app never forces a story onto the numbers.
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
- Backup export is one JSON file. It contains names, WhatsApp numbers
  and amounts, so treat it like the copy it replaces. Import validates
  the whole shape before replacing anything, shows what will change, and
  keeps a pre-import safety copy you can download.
- An off-schedule nagha arriving through a hand-edited backup import is
  inert: it never charges and does not count in the bill.
- Cross-tab edits merge record by record; a second tab does not silently
  roll back the first.
- Clearing browser data deletes the hisaab. The exported backup is the
  only copy. There is no account, no sync and no recovery desk.

## Limits by design

- One browser, one hisaab. A shared phone means a shared hisaab;
  hide-amounts is a curtain, not a PIN.
- Calendar months only. Rates are whatever you agreed; the app never
  claims a market rate.
- At most 100 walay. Amounts up to Rs 10 lakh per entry.
- Offline and install are designed in and headless-proven; real-phone
  and iOS proof is still pending, so the README says "designed to", not
  "proven on".
