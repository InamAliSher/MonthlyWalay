import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, MessageCircle, Plus } from "lucide-react";
import { archivedWala, isScheduled, rateAt, restoredWala, toggledClosedMonths } from "./domain/bill";
import { addDays, addMonths, dateLabel, monthLabel, monthOf, nowIso } from "./domain/dates";
import { mergeStates } from "./domain/merge";
import { formatQty, formatRs, parseQtyMilli, parseRateToPaisa, parseRsToPaisa } from "./domain/money";
import { buildOperatorSeed, confirmRoute, moveHouse, operatorTotals, routeHouses } from "./domain/operator";
import { emptyState, uid } from "./domain/seed";
import { billText, normalizeWhatsapp, whatsappUrl } from "./domain/share";
import { PRESETS, type AppState, type Lang, type MoneyKind, type Preset, type Wala } from "./domain/types";
import { validateState } from "./domain/validate";
import { PRESET_NAMES, t, unitLabelDisplay } from "./i18n";

const KEYS = { demo: "mw-operator-demo-v1", real: "mw-operator-real-v1" } as const;
type OpMode = keyof typeof KEYS;
const inputCls = "mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3";
const btn = "min-h-12 rounded-md px-3 py-2 font-bold break-words";

function load(mode: OpMode, today: string, lang: Lang): AppState {
  try {
    const raw = localStorage.getItem(KEYS[mode]);
    if (raw) {
      const v = validateState(JSON.parse(raw), today);
      if (v.ok) return { ...v.state, lang };
    }
  } catch {
    /* fresh below */
  }
  return mode === "demo" ? { ...buildOperatorSeed(today), lang } : { ...emptyState(lang), onboarded: true };
}

export function OperatorScreen({
  lang,
  today,
  hide,
  showToast
}: {
  lang: Lang;
  today: string;
  hide: boolean;
  showToast: (m: string) => void;
}) {
  const [mode, setMode] = useState<OpMode>("demo");
  const [state, setState] = useState<AppState>(() => load("demo", today, lang));
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(monthOf(today));
  const [showAdd, setShowAdd] = useState(false);
  const [payFor, setPayFor] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payKind, setPayKind] = useState<MoneyKind>("payment");
  const baseRef = useRef(state);
  const stateRef = useRef(state);
  stateRef.current = state;

  const persist = (next: AppState, m: OpMode) => {
    try {
      const raw = localStorage.getItem(KEYS[m]);
      let toWrite = next;
      if (raw && raw !== JSON.stringify(baseRef.current)) {
        const v = validateState(JSON.parse(raw), today);
        if (v.ok) toWrite = mergeStates(baseRef.current, next, v.state);
      }
      localStorage.setItem(KEYS[m], JSON.stringify(toWrite));
      baseRef.current = toWrite;
      if (toWrite !== next) setState(toWrite);
    } catch {
      showToast(t(lang, "storageFull"));
    }
  };
  useEffect(() => {
    const id = setTimeout(() => persist(stateRef.current, mode), 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, mode]);

  const update = (fn: (s: AppState) => AppState) =>
    setState((prev) => ({ ...fn(prev), lang, hideAmounts: hide, demoMode: mode === "demo", updatedAt: nowIso() }));

  const switchMode = (next: OpMode) => {
    persist(stateRef.current, mode);
    const loaded = load(next, today, lang);
    baseRef.current = loaded;
    setMode(next);
    setState(loaded);
    setPayFor(null);
  };

  const houses = routeHouses(state);
  const archived = state.walay.filter((w) => w.archivedAt);
  const totals = useMemo(() => operatorTotals(state, month, today), [state, month, today]);
  const entryFor = (id: string) => state.entries.find((e) => e.walaId === id && e.date === date);
  const routeToday = houses.filter((w) => w.rateType === "perUnit" && isScheduled(w, date) && date >= w.startDate);
  const doneToday = routeToday.filter((w) => entryFor(w.id)).length;

  const setEntry = (w: Wala, status: "aaya" | "nagha" | null, qtyMilli?: number) => {
    if (date > today) return showToast(t(lang, "futureBlocked"));
    update((s) => ({
      ...s,
      entries: [
        ...s.entries.filter((e) => !(e.walaId === w.id && e.date === date)),
        ...(status
          ? [
              status === "aaya"
                ? { walaId: w.id, date, status, qtyMilli: qtyMilli ?? w.defaultQtyMilli, ratePaisa: rateAt(w, date) }
                : { walaId: w.id, date, status }
            ]
          : [])
      ]
    }));
    showToast(t(lang, "saved"));
  };

  const addPayment = (w: Wala) => {
    const amount = parseRsToPaisa(payAmount);
    if (!amount) return showToast(t(lang, "errorAmount"));
    update((s) => ({
      ...s,
      money: [...s.money, { id: uid("op-pay"), walaId: w.id, date: today, appliesToMonth: month, kind: payKind, amountPaisa: amount }]
    }));
    setPayAmount("");
    setPayFor(null);
    showToast(t(lang, "saved"));
  };

  const shareHouse = async (w: Wala) => {
    const bill = totals.bills.get(w.id);
    if (!bill) return;
    const text = billText(w, bill, lang, hide, today);
    if (w.whatsapp) {
      window.open(whatsappUrl(text, w.whatsapp), "_blank", "noopener");
    } else {
      try {
        await navigator.clipboard.writeText(text);
        showToast(t(lang, "copied"));
      } catch {
        showToast(t(lang, "copyFail"));
      }
    }
    update((s) => ({
      ...s,
      walay: s.walay.map((x) => (x.id === w.id && !x.sentMonths.includes(month) ? { ...x, sentMonths: [...x.sentMonths, month] } : x))
    }));
  };

  const downloadBackup = () => {
    const blob = new Blob([JSON.stringify({ ...state, exportedAt: nowIso() })], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `monthly-walay-operator-${mode}-backup.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importBackup = async (file: File) => {
    try {
      const v = validateState(JSON.parse(await file.text()), today);
      if (!v.ok || v.state.demoMode !== (mode === "demo")) return showToast(t(lang, "importError"));
      baseRef.current = v.state;
      setState({ ...v.state, lang });
      showToast(t(lang, "saved"));
    } catch {
      showToast(t(lang, "importError"));
    }
  };

  return (
    <section aria-label={t(lang, "opTitle")}>
      <h2 className="text-lg font-extrabold text-register">{t(lang, "opTitle")}</h2>
      <p className="mt-1 text-sm">{t(lang, "opHint")}</p>
      <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label={t(lang, "opTitle")}>
        {(["demo", "real"] as OpMode[]).map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => switchMode(m)}
            className={`${btn} border ${mode === m ? "bg-register text-paper" : "border-register text-register"}`}
          >
            {t(lang, m === "demo" ? "opDemo" : "opReal")}
          </button>
        ))}
      </div>

      <div className="tabular mt-4 grid grid-cols-2 gap-2 text-sm">
        <p className="rounded-md border border-register/60 p-3">
          <span className="block text-xs text-ballpoint">
            {t(lang, "opCollect")} · {monthLabel(month, lang)}
          </span>
          <strong dir="ltr" className="text-lg">
            {formatRs(totals.diyePaisa, hide)}
          </strong>
        </p>
        <p className="rounded-md border border-margin/60 p-3">
          <span className="block text-xs text-ballpoint">{t(lang, "opBaqiTotal")}</span>
          <strong dir="ltr" className="text-lg text-margin">
            {formatRs(totals.positiveBaqiPaisa, hide)}
          </strong>
        </p>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <button
          aria-label={t(lang, "prevDay")}
          className="flex min-h-12 min-w-12 items-center justify-center rounded-md border border-register/70"
          onClick={() => setDate(addDays(date, -1))}
        >
          <ChevronLeft className="flip-rtl" aria-hidden />
        </button>
        <h3 className="min-w-0 flex-[1_1_8rem] text-center font-extrabold text-register">
          {t(lang, "opRoute")} · {dateLabel(date, lang)} · {doneToday}/{routeToday.length}
          {routeToday.length > 0 && doneToday === routeToday.length ? ` · ${t(lang, "opRouteDone")}` : ""}
        </h3>
        <button
          aria-label={t(lang, "nextDay")}
          disabled={date >= today}
          className="flex min-h-12 min-w-12 items-center justify-center rounded-md border border-register/70 disabled:opacity-40"
          onClick={() => setDate(addDays(date, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      <button
        className={`${btn} mt-2 w-full bg-register text-paper disabled:opacity-40`}
        disabled={date > today || routeToday.length === 0}
        onClick={() => {
          update((s) => confirmRoute(s, date));
          showToast(t(lang, "saved"));
        }}
      >
        <Check className="me-1 inline" size={16} aria-hidden /> {t(lang, "opSabConfirm")}
      </button>

      {houses.length === 0 && <p className="ghost mt-4 rounded-md p-4">{t(lang, "opEmpty")}</p>}
      <ol className="mt-3 space-y-3">
        {houses.map((w, i) => {
          const e = entryFor(w.id);
          const bill = totals.bills.get(w.id);
          const closed = (w.closedMonths ?? []).includes(month);
          return (
            <li key={w.id} className="rounded-md border border-register/60 bg-paper p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0">
                  <strong dir="auto">
                    {i + 1}. {w.name}
                  </strong>
                  {w.address && (
                    <span className="block text-sm text-ballpoint" dir="auto">
                      {w.address}
                    </span>
                  )}
                  <span className="block text-xs text-ballpoint">
                    {PRESET_NAMES[lang][w.preset]} · {formatQty(w.defaultQtyMilli)} {unitLabelDisplay(w.unitLabel, lang)} ·{" "}
                    <span dir="ltr">{formatRs(rateAt(w, date), hide)}</span>
                  </span>
                </p>
                <span className="flex gap-1">
                  <button
                    aria-label={`${w.name} — ${t(lang, "opMoveUp")}`}
                    disabled={i === 0}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-register/60 disabled:opacity-40"
                    onClick={() => update((s) => moveHouse(s, w.id, -1))}
                  >
                    <ArrowUp size={16} aria-hidden />
                  </button>
                  <button
                    aria-label={`${w.name} — ${t(lang, "opMoveDown")}`}
                    disabled={i === houses.length - 1}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-register/60 disabled:opacity-40"
                    onClick={() => update((s) => moveHouse(s, w.id, 1))}
                  >
                    <ArrowDown size={16} aria-hidden />
                  </button>
                </span>
              </div>

              {w.rateType === "fixed" ? (
                <p className="mt-2 text-sm text-ballpoint">{t(lang, "opFixedNote")}</p>
              ) : isScheduled(w, date) ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="tabular flex items-center gap-1" dir="ltr">
                    <button
                      aria-label={`${w.name} — ${t(lang, "qtyLess")}`}
                      className="min-h-11 min-w-11 rounded-md border border-register/60 font-bold"
                      onClick={() => setEntry(w, "aaya", Math.max(w.qtyStepMilli, (e?.qtyMilli ?? w.defaultQtyMilli) - w.qtyStepMilli))}
                    >
                      −
                    </button>
                    <strong className="min-w-14 text-center">
                      {formatQty(e?.qtyMilli ?? w.defaultQtyMilli)} {unitLabelDisplay(w.unitLabel, lang)}
                    </strong>
                    <button
                      aria-label={`${w.name} — ${t(lang, "qtyMore")}`}
                      className="min-h-11 min-w-11 rounded-md border border-register/60 font-bold"
                      onClick={() => setEntry(w, "aaya", (e?.qtyMilli ?? w.defaultQtyMilli) + w.qtyStepMilli)}
                    >
                      +
                    </button>
                  </span>
                  <button
                    aria-pressed={e?.status === "aaya"}
                    className={`${btn} flex-[1_1_6rem] ${e?.status === "aaya" ? "bg-register text-paper" : "border border-register text-register"}`}
                    onClick={() => setEntry(w, "aaya")}
                  >
                    {t(lang, "aaya")} ✓
                  </button>
                  <button
                    aria-pressed={e?.status === "nagha"}
                    className={`${btn} flex-[1_1_6rem] ${e?.status === "nagha" ? "bg-margin text-paper" : "border border-margin text-margin"}`}
                    onClick={() => setEntry(w, "nagha")}
                  >
                    {t(lang, "nagha")}
                  </button>
                  {e && (
                    <button className={`${btn} border border-ballpoint text-ballpoint`} onClick={() => setEntry(w, null)}>
                      {t(lang, "undo")}
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-sm text-ballpoint">{t(lang, "offSchedule")}</p>
              )}

              {bill && (
                <p className="tabular mt-2 flex flex-wrap gap-x-3 text-sm">
                  <span>
                    {t(lang, "kul")} <strong dir="ltr">{formatRs(bill.kulPaisa, hide)}</strong>
                  </span>
                  <span>
                    {t(lang, "diye")} <strong dir="ltr">{formatRs(bill.diyePaisa, hide)}</strong>
                  </span>
                  <span>
                    {t(lang, "baqi")}{" "}
                    <strong dir="ltr" className={bill.baqiPaisa > 0 ? "text-margin" : "text-register"}>
                      {formatRs(bill.baqiPaisa, hide)}
                    </strong>
                  </span>
                  {bill.khaliDays > 0 && (
                    <span>
                      {bill.khaliDays} {t(lang, "khali")}
                    </span>
                  )}
                  {closed && <span className="stamp text-margin">{t(lang, "mahinaBandShuda")}</span>}
                  {w.sentMonths.includes(month) && <span className="stamp text-register">{t(lang, "sent")}</span>}
                </p>
              )}

              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className={`${btn} flex-[1_1_6rem] border border-ballpoint text-ballpoint`}
                  onClick={() => setPayFor(payFor === w.id ? null : w.id)}
                >
                  {t(lang, "adaigi")}
                </button>
                <button className={`${btn} flex-[1_1_7rem] bg-register text-paper`} onClick={() => void shareHouse(w)}>
                  <MessageCircle className="me-1 inline" size={16} aria-hidden /> {t(lang, "bhejein")}
                </button>
                <button
                  className={`${btn} flex-[1_1_7rem] border border-margin text-margin disabled:opacity-40`}
                  disabled={month > monthOf(today)}
                  onClick={() =>
                    update((s) => ({
                      ...s,
                      walay: s.walay.map((x) => (x.id === w.id ? { ...x, closedMonths: toggledClosedMonths(x, month) } : x))
                    }))
                  }
                >
                  {t(lang, closed ? "mahinaKholein" : "mahinaBand")}
                </button>
                <button
                  className={`${btn} border border-faint text-faint`}
                  onClick={() => update((s) => ({ ...s, walay: s.walay.map((x) => (x.id === w.id ? archivedWala(x, today) : x)) }))}
                >
                  {t(lang, "archive")}
                </button>
              </div>
              {payFor === w.id && (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="min-w-0 flex-[1_1_8rem] text-sm font-semibold">
                    {t(lang, "amount")}
                    <input className={inputCls} inputMode="decimal" value={payAmount} onChange={(ev) => setPayAmount(ev.target.value)} />
                  </label>
                  <label className="min-w-0 flex-[1_1_8rem] text-sm font-semibold">
                    {t(lang, "opType")}
                    <select className={inputCls} value={payKind} onChange={(ev) => setPayKind(ev.target.value as MoneyKind)}>
                      <option value="payment">{t(lang, "adaigi")}</option>
                      <option value="advance">{t(lang, "advance")}</option>
                      <option value="deduction">{t(lang, "kamDiye")}</option>
                      <option value="bonus">{t(lang, "bonus")}</option>
                    </select>
                  </label>
                  <button className={`${btn} bg-register text-paper`} onClick={() => addPayment(w)}>
                    {t(lang, "save")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          aria-label={t(lang, "prevMonth")}
          className="flex min-h-12 min-w-12 items-center justify-center rounded-md border border-register/70"
          onClick={() => setMonth(addMonths(month, -1))}
        >
          <ChevronLeft className="flip-rtl" aria-hidden />
        </button>
        <strong className="text-register">{monthLabel(month, lang)}</strong>
        <button
          aria-label={t(lang, "nextMonth")}
          disabled={month >= monthOf(today)}
          className="flex min-h-12 min-w-12 items-center justify-center rounded-md border border-register/70 disabled:opacity-40"
          onClick={() => setMonth(addMonths(month, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      <button
        className={`${btn} mt-2 w-full border border-margin text-margin disabled:opacity-40`}
        disabled={month > monthOf(today) || houses.length === 0}
        onClick={() =>
          update((s) => ({
            ...s,
            walay: s.walay.map((w) =>
              w.archivedAt || (w.closedMonths ?? []).includes(month) ? w : { ...w, closedMonths: toggledClosedMonths(w, month) }
            )
          }))
        }
      >
        {t(lang, "opBandAll")}
      </button>

      <button className={`${btn} mt-4 w-full bg-register text-paper`} onClick={() => setShowAdd(!showAdd)} aria-expanded={showAdd}>
        <Plus className="me-1 inline" size={16} aria-hidden /> {t(lang, "opAddHouse")}
      </button>
      {showAdd && (
        <AddHouse
          lang={lang}
          today={today}
          sortOrder={Math.max(0, ...state.walay.map((w) => w.sortOrder)) + 1}
          onAdd={(w) => {
            update((s) => ({ ...s, walay: [...s.walay, w] }));
            setShowAdd(false);
            showToast(t(lang, "saved"));
          }}
          showToast={showToast}
        />
      )}

      {archived.length > 0 && (
        <div className="mt-4">
          <h3 className="font-bold text-ballpoint">{t(lang, "opArchivedHouses")}</h3>
          {archived.map((w) => (
            <p key={w.id} className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span dir="auto">{w.name}</span>
              <button
                className={`${btn} border border-register text-register`}
                onClick={() => update((s) => ({ ...s, walay: s.walay.map((x) => (x.id === w.id ? restoredWala(x, today) : x)) }))}
              >
                {t(lang, "restore")}
              </button>
            </p>
          ))}
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        <button className={`${btn} flex-[1_1_9rem] border border-register text-register`} onClick={downloadBackup}>
          {t(lang, "opBackup")}
        </button>
        <label className={`${btn} flex-[1_1_9rem] cursor-pointer border border-register text-center text-register focus-within:outline-3 focus-within:outline-ballpoint`}>
          {t(lang, "opImport")}
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(ev) => ev.target.files?.[0] && void importBackup(ev.target.files[0])}
          />
        </label>
      </div>
      <p className="mt-2 text-xs text-faint">{t(lang, "opSyncNote")}</p>
    </section>
  );
}

function AddHouse({
  lang,
  today,
  sortOrder,
  onAdd,
  showToast
}: {
  lang: Lang;
  today: string;
  sortOrder: number;
  onAdd: (w: Wala) => void;
  showToast: (m: string) => void;
}) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [preset, setPreset] = useState<Preset>("doodh");
  const [rate, setRate] = useState("220");
  const [qty, setQty] = useState("2");
  const [whatsapp, setWhatsapp] = useState("");
  const def = PRESETS.find((p) => p.id === preset)!;
  const submit = () => {
    const ratePaisa = parseRateToPaisa(rate);
    const qtyMilli = def.rateType === "fixed" ? 1000 : parseQtyMilli(qty);
    const wa = whatsapp.trim() ? normalizeWhatsapp(whatsapp) : undefined;
    if (!name.trim() || ratePaisa === null || !qtyMilli || (whatsapp.trim() && !wa)) return showToast(t(lang, "errorAmount"));
    onAdd({
      id: uid("op-ghar"),
      preset,
      name: name.trim().slice(0, 80),
      ...(address.trim() ? { address: address.trim().slice(0, 120) } : {}),
      rateType: def.rateType,
      unitLabel: def.unitLabel,
      rateHistory: [{ from: today, ratePaisa }],
      defaultQtyMilli: qtyMilli,
      qtyStepMilli: def.stepMilli,
      schedule: def.schedule,
      scheduleHistory: [],
      startDate: today,
      sentMonths: [],
      sortOrder,
      ...(wa ? { whatsapp: wa } : {})
    });
  };
  return (
    <form
      className="mt-2 rounded-md border border-register/60 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm font-semibold">
        {t(lang, "opHouseName")}
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "opAddress")}
        <input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "opType")}
        <select className={inputCls} value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {PRESET_NAMES[lang][p.id]} · {t(lang, p.rateType === "fixed" ? "opFixedMonthly" : "opDaily")}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold">
          {t(lang, "rate")}
          <input className={inputCls} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} required />
        </label>
        {def.rateType !== "fixed" && (
          <label className="text-sm font-semibold">
            {t(lang, "qty")} ({unitLabelDisplay(def.unitLabel, lang)})
            <input className={inputCls} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} required />
          </label>
        )}
      </div>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "whatsappNumber")}
        <input className={inputCls} inputMode="tel" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
      </label>
      <button className={`${btn} mt-3 w-full bg-register text-paper`} type="submit">
        {t(lang, "save")}
      </button>
    </form>
  );
}
