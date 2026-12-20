import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, MessageCircle, Pause, Phone, Play, Plus, Trash2 } from "lucide-react";
import {
  archivedWala,
  bulkPlannedPause,
  cancelPauseFrom,
  plannedPauseWala,
  isPausedOn,
  isScheduled,
  openPause,
  pausedWala,
  rateAt,
  restoredWala,
  resumedWala,
  toggledClosedMonths
} from "./domain/bill";
import { addDays, addMonths, billingStartDayOf, dateLabel, nowIso, periodLabel, periodOf } from "./domain/dates";
import { mergeStates } from "./domain/merge";
import { formatQty, formatRs, parseQtyMilli, parseRateToPaisa, parseRsToPaisa, parseSignedRsToPaisa } from "./domain/money";
import {
  buildOperatorSeed,
  cashCollectedOn,
  changeHouseRate,
  confirmRoute,
  deleteMoney,
  editHouse,
  markSent,
  moveHouse,
  operatorCsv,
  OPERATOR_CAPS,
  operatorShareBlock,
  operatorTotals,
  routeHouses,
  routeLoad
} from "./domain/operator";
import { emptyState, reseedIfStaleDemo, uid } from "./domain/seed";
import { billText, moneyLine, normalizeWhatsapp, receiptText, whatsappUrl } from "./domain/share";
import { PRESETS, type AppState, type Lang, type MoneyKind, type PaymentMethod, type Preset, type Wala } from "./domain/types";
import { salvageState, validateState } from "./domain/validate";
import { decryptBackupText, encryptBackupText, isEncryptedBackupText } from "./domain/backupCrypto";
import { PRESET_NAMES, t, unitLabelDisplay } from "./i18n";

const KEYS = { demo: "mw-operator-demo-v1", real: "mw-operator-real-v1" } as const;
const PREF_KEY = "mw-operator-pref-v1";
const MAX_IMPORT_BYTES = 12_000_000;
const LAST_BACKUP_KEY = "mw-last-backup-v1";
type OpMode = keyof typeof KEYS;
const inputCls = "mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3";
const btn = "min-h-12 rounded-md px-3 py-2 font-bold break-words";

interface LoadResult {
  state: AppState;
  base: AppState;
  corruptRaw: string | null;
  corrupt: { kept: number; dropped: number } | null;
}

function readModePref(): OpMode {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}") as { mode?: string };
    return p.mode === "real" ? "real" : "demo";
  } catch {
    return "demo";
  }
}

/**
 * Stored load never passes `today`: a clock moved backwards must
 * not make the operator's own route unreadable. Corrupt data is
 * preserved under a side key and salvaged per record, mirroring
 * the household load; the main key is not overwritten until the
 * operator actually edits (see persist's untouched check).
 */
function load(mode: OpMode, today: string, lang: Lang): LoadResult {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEYS[mode]);
  } catch {
    raw = null;
  }
  if (raw) {
    try {
      const v = validateState(JSON.parse(raw));
      if (v.ok) {
        // Same stale-demo guard as the household side: a pristine
        // demo route reseeds, an edited one is never destroyed.
        const loaded = mode === "demo" ? reseedIfStaleDemo(v.state, today, buildOperatorSeed) : v.state;
        return { state: { ...loaded, lang }, base: { ...v.state, lang }, corruptRaw: null, corrupt: null };
      }
    } catch {
      /* corrupt below */
    }
    try {
      localStorage.setItem(`mw-operator-${mode}-corrupt`, raw);
    } catch {
      /* copy may not fit; salvage below still runs from memory */
    }
    let salvaged = null;
    try {
      salvaged = salvageState(JSON.parse(raw));
    } catch {
      salvaged = null;
    }
    if (salvaged && salvaged.keptWalay + salvaged.keptEntries + salvaged.keptMoney > 0) {
      return {
        state: { ...salvaged.state, lang },
        base: { ...salvaged.state, lang },
        corruptRaw: raw,
        corrupt: { kept: salvaged.keptWalay + salvaged.keptEntries + salvaged.keptMoney, dropped: salvaged.dropped }
      };
    }
    const fresh = mode === "demo" ? { ...buildOperatorSeed(today), lang } : { ...emptyState(lang), onboarded: true };
    return { state: fresh, base: fresh, corruptRaw: raw, corrupt: { kept: 0, dropped: salvaged?.dropped ?? 0 } };
  }
  const fresh = mode === "demo" ? { ...buildOperatorSeed(today), lang } : { ...emptyState(lang), onboarded: true };
  return { state: fresh, base: fresh, corruptRaw: null, corrupt: null };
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
  const [initial] = useState(() => {
    const m = readModePref();
    return { mode: m, load: load(m, today, lang) };
  });
  const [mode, setMode] = useState<OpMode>(initial.mode);
  const [state, setState] = useState<AppState>(initial.load.state);
  const [corrupt, setCorrupt] = useState(initial.load.corrupt);
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(() => periodOf(today, billingStartDayOf(initial.load.state)));
  const [showAdd, setShowAdd] = useState(false);
  const [payFor, setPayFor] = useState<string | null>(null);
  const [editFor, setEditFor] = useState<string | null>(null);
  const [awaitingSent, setAwaitingSent] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ summary: string; next: AppState } | null>(null);
  const [pendingBillingDay, setPendingBillingDay] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payKind, setPayKind] = useState<MoneyKind>("payment");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const [editMoneyId, setEditMoneyId] = useState<string | null>(null);
  const [dupWarned, setDupWarned] = useState<string | null>(null);
  const [pauseFrom, setPauseFrom] = useState(addDays(today, 1));
  const [pauseTo, setPauseTo] = useState(addDays(today, 7));
  const [passphrase, setPassphrase] = useState("");
  const [search, setSearch] = useState("");
  const [lastBackup, setLastBackup] = useState<string | null>(() => {
    try {
      return (JSON.parse(localStorage.getItem(LAST_BACKUP_KEY) ?? "{}") as { operator?: string }).operator ?? null;
    } catch {
      return null;
    }
  });
  const markBackup = () => {
    const now = nowIso();
    setLastBackup(now);
    try {
      const parsed = JSON.parse(localStorage.getItem(LAST_BACKUP_KEY) ?? "{}") as Record<string, string>;
      localStorage.setItem(LAST_BACKUP_KEY, JSON.stringify({ ...parsed, operator: now }));
    } catch {
      /* device preference only */
    }
  };
  const baseRef = useRef(initial.load.base);
  const corruptRawRef = useRef<string | null>(initial.load.corruptRaw);
  const replaceRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  /**
   * Save with cross-tab three-way merge, unless this save is an
   * import replace. Untouched state (just loaded, incl. a salvaged
   * or fresh state over a corrupt key) is never written back, so
   * opening the tab cannot overwrite corrupt data. Stored data
   * this build cannot read (and did not already preserve) is kept
   * and the save refused rather than rolled back.
   */
  const persist = (next: AppState, m: OpMode): boolean => {
    try {
      let toWrite = next;
      if (!replaceRef.current) {
        if (JSON.stringify(next) === JSON.stringify(baseRef.current)) return true;
        const raw = localStorage.getItem(KEYS[m]);
        if (raw && raw !== JSON.stringify(baseRef.current)) {
          let stored: AppState | null = null;
          try {
            const v = validateState(JSON.parse(raw));
            if (v.ok) stored = v.state;
          } catch {
            stored = null;
          }
          if (stored) toWrite = mergeStates(baseRef.current, next, stored);
          else if (raw !== corruptRawRef.current) {
            try {
              localStorage.setItem(`mw-operator-${m}-corrupt`, raw);
            } catch {
              /* refusal below still protects the main key */
            }
            showToast(t(lang, "storageFull"));
            return false;
          }
        }
      }
      localStorage.setItem(KEYS[m], JSON.stringify(toWrite));
      corruptRawRef.current = null;
      baseRef.current = toWrite;
      replaceRef.current = false;
      if (toWrite !== next) setState(toWrite);
      return true;
    } catch {
      showToast(t(lang, "storageFull"));
      return false;
    }
  };
  const persistRef = useRef(persist);
  persistRef.current = persist;
  useEffect(() => {
    const id = setTimeout(() => persistRef.current(stateRef.current, modeRef.current), 250);
    return () => clearTimeout(id);
  }, [state, mode]);
  // Flush on unmount (tab switch inside the 250ms debounce) and
  // when the page hides, so the last tap is never lost.
  useEffect(() => {
    const flush = () => persistRef.current(stateRef.current, modeRef.current);
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const update = (fn: (s: AppState) => AppState) =>
    setState((prev) => ({ ...fn(prev), lang, hideAmounts: hide, demoMode: mode === "demo", updatedAt: nowIso() }));

  const switchMode = (next: OpMode) => {
    if (next === mode) return;
    if (!persist(stateRef.current, mode)) return;
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ mode: next }));
    } catch {
      /* pref is best-effort; the route data itself saved above */
    }
    const loaded = load(next, today, lang);
    baseRef.current = loaded.base;
    corruptRawRef.current = loaded.corruptRaw;
    replaceRef.current = false;
    setCorrupt(loaded.corrupt);
    setMode(next);
    setState(loaded.state);
    setMonth(periodOf(today, billingStartDayOf(loaded.state)));
    setPayFor(null);
    setEditFor(null);
    setAwaitingSent(null);
    setPendingImport(null);
  };

  const houses = routeHouses(state);
  const query = search.trim().toLowerCase();
  const visibleHouses = query ? houses.filter((w) => `${w.name} ${w.address ?? ""}`.toLowerCase().includes(query)) : houses;
  const loadRows = routeLoad(state, date);
  const cashToday = cashCollectedOn(state, today);
  const archived = state.walay.filter((w) => w.archivedAt);
  const totals = useMemo(() => operatorTotals(state, month, today), [state, month, today]);
  const entryFor = (id: string) => state.entries.find((e) => e.walaId === id && e.date === date);
  const routeToday = houses.filter((w) => w.rateType === "perUnit" && isScheduled(w, date) && date >= w.startDate);
  const doneToday = routeToday.filter((w) => entryFor(w.id)).length;

  const setEntry = (w: Wala, status: "aaya" | "nagha" | null, qtyMilli?: number) => {
    if (date > today) return showToast(t(lang, "futureBlocked"));
    if (status && isPausedOn(w, date)) return showToast(t(lang, "pausedDayBlocked"));
    const qty = Math.min(OPERATOR_CAPS.qtyMilli, Math.max(1, qtyMilli ?? w.defaultQtyMilli));
    if (status && !entryFor(w.id) && state.entries.length >= OPERATOR_CAPS.entries) return showToast(t(lang, "storageFull"));
    update((s) => ({
      ...s,
      entries: [
        ...s.entries.filter((e) => !(e.walaId === w.id && e.date === date)),
        ...(status
          ? [status === "aaya" ? { walaId: w.id, date, status, qtyMilli: qty, ratePaisa: rateAt(w, date) } : { walaId: w.id, date, status }]
          : [])
      ]
    }));
    showToast(t(lang, "saved"));
  };

  const addPayment = (w: Wala) => {
    const amount = parseRsToPaisa(payAmount);
    if (!amount) return showToast(t(lang, "errorAmount"));
    if (!editMoneyId && state.money.length >= OPERATOR_CAPS.money) return showToast(t(lang, "storageFull"));
    const existing = editMoneyId ? state.money.find((m) => m.id === editMoneyId) : undefined;
    const dupKey = `${w.id}|${existing?.date ?? today}|${amount}|${payKind}|${existing?.appliesToMonth ?? month}`;
    const duplicate = state.money.some(
      (m) =>
        m.id !== editMoneyId &&
        m.walaId === w.id &&
        m.date === (existing?.date ?? today) &&
        m.amountPaisa === amount &&
        m.kind === payKind &&
        m.appliesToMonth === (existing?.appliesToMonth ?? month)
    );
    if (duplicate && dupWarned !== dupKey) {
      setDupWarned(dupKey);
      return showToast(t(lang, "duplicateMoney"));
    }
    update((s) => ({
      ...s,
      money: existing
        ? s.money.map((m) => (m.id === existing.id ? { ...m, kind: payKind, amountPaisa: amount, method: payMethod } : m))
        : [
            ...s.money,
            { id: uid("op-pay"), walaId: w.id, date: today, appliesToMonth: month, kind: payKind, amountPaisa: amount, method: payMethod }
          ]
    }));
    setPayAmount("");
    setEditMoneyId(null);
    setDupWarned(null);
    setPayFor(null);
    showToast(t(lang, "saved"));
  };

  // Sent is marked only after a successful open/copy AND the
  // operator confirming "bhej diya", like the household share: a
  // blocked popup or failed copy must never stamp the month sent.
  const shareHouse = async (w: Wala) => {
    const bill = totals.bills.get(w.id);
    if (!bill) return;
    const block = operatorShareBlock(w, month, today, billingStartDayOf(state));
    if (block) return showToast(t(lang, block === "future" ? "shareFuture" : "shareBeforeStart"));
    const text = billText(w, bill, lang, hide, today, state.money);
    if (w.whatsapp) {
      if (!window.open(whatsappUrl(text, w.whatsapp), "_blank", "noopener")) return showToast(t(lang, "copyFail"));
    } else {
      try {
        await navigator.clipboard.writeText(text);
        showToast(t(lang, "copied"));
      } catch {
        return showToast(t(lang, "copyFail"));
      }
    }
    setAwaitingSent(w.id);
  };

  const downloadBackupText = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    markBackup();
  };
  const downloadBackup = () =>
    downloadBackupText(
      `monthly-walay-operator-${mode}-backup.json`,
      JSON.stringify({ ...state, backupKind: "operator", exportedAt: nowIso() })
    );
  const shareBackup = async () => {
    const text = JSON.stringify({ ...state, backupKind: "operator", exportedAt: nowIso() });
    const file = new File([text], `monthly-walay-operator-${mode}-backup.json`, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "Monthly Walay operator backup" });
        markBackup();
        showToast(t(lang, "backupShared"));
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    downloadBackupText(file.name, text);
  };
  const downloadProtectedBackup = async () => {
    if (passphrase.length < 8) return showToast(t(lang, "passphraseHint"));
    try {
      downloadBackupText(
        `monthly-walay-operator-${mode}-protected-backup.json`,
        await encryptBackupText(JSON.stringify({ ...state, backupKind: "operator", exportedAt: nowIso() }), passphrase)
      );
      showToast(t(lang, "exportDone"));
    } catch {
      showToast(t(lang, "protectedImportError"));
    }
  };
  const importBackup = async (file: File) => {
    try {
      if (file.size > MAX_IMPORT_BYTES) return showToast(t(lang, "importError"));
      const fileText = await file.text();
      let plainText = fileText;
      if (isEncryptedBackupText(fileText)) {
        try {
          plainText = await decryptBackupText(fileText, passphrase);
        } catch {
          return showToast(t(lang, "protectedImportError"));
        }
      }
      const v = validateState(JSON.parse(plainText.replace(/^\uFEFF/, "")), today);
      if (!v.ok || v.state.demoMode !== (mode === "demo")) return showToast(t(lang, "importError"));
      if (v.backupKind && v.backupKind !== "operator") return showToast(t(lang, "importKindMismatch"));
      const names = v.state.walay
        .slice(0, 8)
        .map((w) => w.name)
        .join(", ");
      setPendingImport({
        summary:
          `${t(lang, "importConfirm")}\n${v.state.walay.length} / ${v.state.entries.length} / ${v.state.money.length} ${t(lang, "importSummary")}` +
          (names ? `\n${names}${v.state.walay.length > 8 ? "…" : ""}` : "") +
          (v.backupKind ? "" : `\n${t(lang, "importKindUnknown")}`) +
          `\n${t(lang, "importPreserveNote")}`,
        next: { ...v.state, lang, hideAmounts: hide }
      });
    } catch {
      showToast(t(lang, "importError"));
    }
  };
  const confirmImport = () => {
    if (!pendingImport) return;
    const next = pendingImport.next;
    setPendingImport(null);
    // Preserve the current route first, then REPLACE: replaceRef
    // stops persist merging the old stored route back in.
    const preserved = JSON.stringify({ ...stateRef.current, backupKind: "operator", exportedAt: nowIso() });
    try {
      localStorage.setItem(`mw-operator-${mode}-preimport`, preserved);
    } catch {
      /* download below is the preserve copy */
    }
    const url = URL.createObjectURL(new Blob([preserved], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `monthly-walay-operator-before-import-${today}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    replaceRef.current = true;
    setMonth(periodOf(today, billingStartDayOf(next)));
    setState(next);
    if (persist(next, mode)) showToast(t(lang, "saved"));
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

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 mw-card p-4">
        <span className="text-sm font-semibold">
          {t(lang, "billingStart")}
          <span className="block text-xs font-normal text-ballpoint">{t(lang, "billingStartHint")}</span>
        </span>
        <select
          aria-label={t(lang, "billingStart")}
          value={billingStartDayOf(state)}
          className="min-h-12 rounded-md border border-register/70 bg-paper px-3 font-bold"
          onChange={(e) => {
            const day = Number(e.target.value);
            const apply = () => {
              update((st) => {
                const { billingStartDay: _old, ...rest } = st;
                return day > 1 ? { ...rest, billingStartDay: day } : rest;
              });
              setMonth(periodOf(today, day));
              showToast(t(lang, "saved"));
            };
            if (state.walay.length || state.entries.length || state.money.length) setPendingBillingDay(day);
            else apply();
          }}
        >
          {Array.from({ length: 28 }, (_, i) => i + 1).map((day) => (
            <option key={day} value={day}>
              {day}
            </option>
          ))}
        </select>
      </div>
      {pendingBillingDay !== null && (
        <div role="alertdialog" aria-label={t(lang, "confirmAction")} className="mt-3 rounded-md border-2 border-margin p-3 text-sm">
          <p className="whitespace-pre-line font-semibold">{t(lang, "billingStartWarn")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className={`${btn} bg-register text-paper`}
              onClick={() => {
                const day = pendingBillingDay;
                setPendingBillingDay(null);
                update((st) => {
                  const { billingStartDay: _old, ...rest } = st;
                  return day > 1 ? { ...rest, billingStartDay: day } : rest;
                });
                setMonth(periodOf(today, day));
                showToast(t(lang, "saved"));
              }}
            >
              {t(lang, "confirmAction")}
            </button>
            <button autoFocus className={`${btn} border border-register`} onClick={() => setPendingBillingDay(null)}>
              {t(lang, "cancel")}
            </button>
          </div>
        </div>
      )}
      {corrupt && (
        <div role="alert" className="mt-3 rounded-md border-2 border-margin p-3 text-sm">
          <p className="font-bold text-margin">{t(lang, "corruptSalvage")}</p>
          <p className="tabular mt-1">
            {corrupt.kept} {t(lang, "keptRecords")} · {corrupt.dropped} {t(lang, "droppedRecords")}
          </p>
          <button
            className={`${btn} mt-2 border border-margin text-margin`}
            onClick={() => {
              const rawCopy = corruptRawRef.current;
              if (!rawCopy) return;
              const url = URL.createObjectURL(new Blob([rawCopy], { type: "application/json" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = `monthly-walay-operator-kharab-copy-${today}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            {t(lang, "downloadCorrupt")}
          </button>
        </div>
      )}
      {hide && (
        <p role="alert" className="mt-3 rounded-md border border-margin/50 p-3 text-sm font-bold text-margin">
          {t(lang, "hideAmountsWarn")}
        </p>
      )}
      {pendingImport && (
        <div role="alertdialog" aria-label={t(lang, "confirmAction")} className="mt-3 rounded-md border-2 border-margin p-3">
          <p className="whitespace-pre-line text-sm font-semibold">{pendingImport.summary}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className={`${btn} flex-[1_1_9rem] bg-margin text-paper`} onClick={confirmImport}>
              {t(lang, "confirmAction")}
            </button>
            <button
              autoFocus
              className={`${btn} flex-[1_1_9rem] border border-register text-register`}
              onClick={() => setPendingImport(null)}
            >
              {t(lang, "cancel")}
            </button>
          </div>
        </div>
      )}

      <div className="tabular mt-4 grid grid-cols-2 gap-2 text-sm">
        <p className="mw-card p-4">
          <span className="block text-xs text-ballpoint">
            {t(lang, "opCollect")} · {periodLabel(month, billingStartDayOf(state), lang)}
          </span>
          <strong dir="ltr" className="text-lg">
            {formatRs(totals.diyePaisa, hide)}
          </strong>
        </p>
        <p className="mw-card p-4">
          <span className="block text-xs text-ballpoint">{t(lang, "opBaqiTotal")}</span>
          <strong dir="ltr" className="text-lg text-margin">
            {formatRs(totals.positiveBaqiPaisa, hide)}
          </strong>
        </p>
      </div>

      <div className="tabular mt-2 grid grid-cols-2 gap-2 text-sm">
        <p className="mw-card p-4">
          <span className="block text-xs text-ballpoint">{t(lang, "opCashToday")}</span>
          <strong dir="ltr" className="text-lg">
            {formatRs(cashToday, hide)}
          </strong>
        </p>
        <p className="mw-card p-4">
          <span className="block text-xs text-ballpoint">
            {t(lang, "opLoad")} · {dateLabel(date, lang)}
          </span>
          <strong dir="ltr" className="text-lg">
            {loadRows.length ? loadRows.map((l) => `${formatQty(l.qtyMilli)} ${unitLabelDisplay(l.unitLabel, lang)}`).join(" · ") : "—"}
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
          className="flex min-h-12 min-w-12 items-center justify-center rounded-md border border-register/70 disabled:opacity-55"
          onClick={() => setDate(addDays(date, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      <button
        className={`${btn} mt-2 w-full bg-register text-paper disabled:opacity-55`}
        disabled={date > today || routeToday.length === 0}
        onClick={() => {
          update((s) => confirmRoute(s, date));
          showToast(t(lang, "saved"));
        }}
      >
        <Check className="me-1 inline" size={16} aria-hidden /> {t(lang, "opSabConfirm")}
      </button>

      {houses.length > 0 && (
        <div className="mt-3 rounded-md border border-ballpoint/60 p-3">
          <h4 className="font-extrabold text-ballpoint">{t(lang, "gharBand")}</h4>
          <p className="mt-1 text-sm">{t(lang, "gharBandHint")}</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-sm font-semibold">
              {t(lang, "from")}
              <input type="date" value={pauseFrom} min={today} onChange={(e) => setPauseFrom(e.target.value)} className={inputCls} />
            </label>
            <label className="text-sm font-semibold">
              {t(lang, "to")}
              <input type="date" value={pauseTo} min={pauseFrom} onChange={(e) => setPauseTo(e.target.value)} className={inputCls} />
            </label>
            <button
              className={`${btn} bg-ballpoint text-paper`}
              onClick={() => {
                const r = bulkPlannedPause(state, pauseFrom, pauseTo, today);
                if (!r.applied) return showToast(t(lang, "pauseRangeError"));
                update(() => r.state);
                showToast(`${t(lang, "gharBandDone")}: ${r.applied}${r.skipped ? ` · ${t(lang, "gharBandSkipped")}: ${r.skipped}` : ""}`);
              }}
            >
              {t(lang, "apply")}
            </button>
          </div>
        </div>
      )}
      {houses.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="min-w-0 flex-[1_1_12rem] text-sm font-semibold">
            <span className="sr-only">{t(lang, "opSearch")}</span>
            <input
              className={inputCls}
              type="search"
              value={search}
              placeholder={t(lang, "opSearch")}
              onChange={(ev) => setSearch(ev.target.value)}
            />
          </label>
          <button
            className={`${btn} border border-register text-register`}
            onClick={() => {
              const url = URL.createObjectURL(new Blob([operatorCsv(state, month, today)], { type: "text/csv" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = `monthly-walay-operator-${month}.csv`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            {t(lang, "opCsv")}
          </button>
        </div>
      )}
      {houses.length === 0 && <p className="ghost mt-4 rounded-md p-4">{t(lang, "opEmpty")}</p>}
      {houses.length > 0 && visibleHouses.length === 0 && <p className="ghost mt-4 rounded-md p-4">{t(lang, "opNoMatch")}</p>}
      <ol className="mt-3 space-y-3">
        {visibleHouses.map((w) => {
          const i = houses.indexOf(w);
          const e = entryFor(w.id);
          const bill = totals.bills.get(w.id);
          const closed = (w.closedMonths ?? []).includes(month);
          return (
            <li key={w.id} className="mw-card p-4">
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
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-register/60 disabled:opacity-55"
                    onClick={() => update((s) => moveHouse(s, w.id, -1))}
                  >
                    <ArrowUp size={16} aria-hidden />
                  </button>
                  <button
                    aria-label={`${w.name} — ${t(lang, "opMoveDown")}`}
                    disabled={i === houses.length - 1}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-register/60 disabled:opacity-55"
                    onClick={() => update((s) => moveHouse(s, w.id, 1))}
                  >
                    <ArrowDown size={16} aria-hidden />
                  </button>
                </span>
              </div>

              {openPause(w) && (
                <p className="mt-2 text-sm font-semibold text-ballpoint">
                  <span className="stamp text-ballpoint">{t(lang, "paused")}</span> {t(lang, "pausedSince")}{" "}
                  {dateLabel(openPause(w)!.from, lang)}
                </p>
              )}
              {(w.pauses ?? []).filter((x) => x.from > today).length > 0 && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-ballpoint">
                  <span className="stamp text-ballpoint">{t(lang, "pausePlanned")}</span>
                  {(w.pauses ?? [])
                    .filter((x) => x.from > today)
                    .map((x) => `${dateLabel(x.from, lang)} – ${x.to ? dateLabel(x.to, lang) : "…"}`)
                    .join(" · ")}
                  <button
                    className="min-h-11 font-bold text-margin underline"
                    onClick={() =>
                      update((st) => ({ ...st, walay: st.walay.map((x) => (x.id === w.id ? cancelPauseFrom(x, addDays(today, 1)) : x)) }))
                    }
                  >
                    {t(lang, "cancelPause")}
                  </button>
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <details className="w-full">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-ballpoint">
                    {t(lang, "plannedPause")}
                  </summary>
                  <div className="mt-1 flex flex-wrap items-end gap-2">
                <label className="text-sm font-semibold">
                  {t(lang, "from")}
                  <input type="date" value={pauseFrom} min={today} onChange={(e) => setPauseFrom(e.target.value)} className={inputCls} />
                </label>
                <label className="text-sm font-semibold">
                  {t(lang, "to")}
                  <input type="date" value={pauseTo} min={pauseFrom} onChange={(e) => setPauseTo(e.target.value)} className={inputCls} />
                </label>
                <button
                  className={`${btn} border border-ballpoint text-ballpoint`}
                  onClick={() => {
                    const next = plannedPauseWala(w, pauseFrom, pauseTo, today, state.entries);
                    if (next === w) return showToast(t(lang, "pauseRangeError"));
                    update((st) => ({ ...st, walay: st.walay.map((x) => (x.id === w.id ? next : x)) }));
                    showToast(t(lang, "saved"));
                  }}
                >
                  {t(lang, "apply")}
                </button>
                  </div>
                </details>
                {w.whatsapp && (
                  <a href={`tel:+${w.whatsapp}`} className={`${btn} flex items-center gap-1 border border-register text-register`}>
                    <Phone size={16} aria-hidden /> {t(lang, "callWala")}
                  </a>
                )}
                {w.preset === "paani" && (
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <strong>{t(lang, "bottlesAtHome")}</strong>
                    <span className="flex items-center gap-1" dir="ltr">
                      <button
                        aria-label={`${w.name} ${t(lang, "bottlesAtHome")}: −`}
                        className="min-h-11 min-w-11 rounded-md border border-ballpoint font-bold disabled:opacity-55"
                        disabled={!(w.bottlesAtHome ?? 0)}
                        onClick={() =>
                          update((st) => ({
                            ...st,
                            walay: st.walay.map((x) =>
                              x.id === w.id ? { ...x, bottlesAtHome: Math.max(0, (x.bottlesAtHome ?? 0) - 1) } : x
                            )
                          }))
                        }
                      >
                        −
                      </button>
                      <span aria-live="polite" className="tabular min-w-10 text-center font-extrabold">
                        {w.bottlesAtHome ?? 0}
                      </span>
                      <button
                        aria-label={`${w.name} ${t(lang, "bottlesAtHome")}: +`}
                        className="min-h-11 min-w-11 rounded-md border border-ballpoint font-bold"
                        onClick={() =>
                          update((st) => ({
                            ...st,
                            walay: st.walay.map((x) =>
                              x.id === w.id ? { ...x, bottlesAtHome: Math.min(1000, (x.bottlesAtHome ?? 0) + 1) } : x
                            )
                          }))
                        }
                      >
                        +
                      </button>
                    </span>
                    <span className="text-faint">{t(lang, "bottleHint")}</span>
                  </span>
                )}
              </div>
              {w.rateType === "fixed" ? (
                <p className="mt-2 text-sm text-ballpoint">{t(lang, "opFixedNote")}</p>
              ) : isPausedOn(w, date) ? (
                <p className="mt-2 text-sm text-ballpoint">{t(lang, "pausedDayBlocked")}</p>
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
                      className="min-h-11 min-w-11 rounded-md border border-register/60 font-bold disabled:opacity-55"
                      disabled={(e?.qtyMilli ?? w.defaultQtyMilli) >= OPERATOR_CAPS.qtyMilli}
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
                    {t(lang, "aaya")}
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
                  {bill.pausedDays > 0 && (
                    <span>
                      {bill.pausedDays} {t(lang, "paused")}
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
                <button
                  className={`${btn} flex-[1_1_7rem] bg-register text-paper disabled:opacity-55`}
                  disabled={operatorShareBlock(w, month, today, billingStartDayOf(state)) !== null}
                  onClick={() => void shareHouse(w)}
                >
                  <MessageCircle className="me-1 inline" size={16} aria-hidden /> {t(lang, "bhejein")}
                </button>
                <button
                  className={`${btn} flex-[1_1_7rem] border border-ballpoint text-ballpoint`}
                  aria-expanded={editFor === w.id}
                  onClick={() => setEditFor(editFor === w.id ? null : w.id)}
                >
                  {t(lang, "editWala")}
                </button>
                <button
                  className={`${btn} flex-[1_1_7rem] border border-margin text-margin disabled:opacity-55`}
                  disabled={month > periodOf(today, billingStartDayOf(state))}
                  onClick={() =>
                    update((s) => ({
                      ...s,
                      walay: s.walay.map((x) => (x.id === w.id ? { ...x, closedMonths: toggledClosedMonths(x, month) } : x))
                    }))
                  }
                >
                  {t(lang, closed ? "mahinaKholein" : "mahinaBand")}
                </button>
                {openPause(w) ? (
                  <button
                    className={`${btn} flex items-center gap-1 border border-ballpoint text-ballpoint`}
                    onClick={() => update((s) => ({ ...s, walay: s.walay.map((x) => (x.id === w.id ? resumedWala(x, today) : x)) }))}
                  >
                    <Play size={16} aria-hidden /> {t(lang, "resumeWala")}
                  </button>
                ) : (
                  <button
                    className={`${btn} flex items-center gap-1 border border-ballpoint text-ballpoint`}
                    onClick={() => {
                      const from = entryFor(w.id) && date === today ? addDays(today, 1) : today;
                      update((s) => ({ ...s, walay: s.walay.map((x) => (x.id === w.id ? pausedWala(x, from) : x)) }));
                    }}
                  >
                    <Pause size={16} aria-hidden /> {t(lang, "pauseWala")}
                  </button>
                )}
                <button
                  className={`${btn} border border-faint text-faint`}
                  onClick={() => update((s) => ({ ...s, walay: s.walay.map((x) => (x.id === w.id ? archivedWala(x, today) : x)) }))}
                >
                  {t(lang, "archive")}
                </button>
              </div>
              {awaitingSent === w.id && (
                <button
                  className={`${btn} mt-2 w-full border-2 border-margin text-margin`}
                  onClick={() => {
                    update((s) => markSent(s, w.id, month));
                    setAwaitingSent(null);
                    showToast(t(lang, "sentToast"));
                  }}
                >
                  {t(lang, "bhejDiya")}
                </button>
              )}
              {editFor === w.id && (
                <EditHouse
                  lang={lang}
                  today={today}
                  wala={w}
                  onSave={(edit, ratePaisa, rateFrom) => {
                    const edited = editHouse(state, w.id, edit);
                    if (!edited) return showToast(t(lang, "errorAmount"));
                    let next = edited;
                    if (ratePaisa !== null && ratePaisa !== rateAt(w, rateFrom)) {
                      const rated = changeHouseRate(edited, w.id, ratePaisa, rateFrom, today);
                      if (!rated) return showToast(t(lang, rateFrom > today ? "rateFutureBlocked" : "rateBeforeStart"));
                      next = rated;
                    }
                    update(() => next);
                    setEditFor(null);
                    showToast(t(lang, "saved"));
                  }}
                  showToast={showToast}
                />
              )}
              {payFor === w.id && (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="min-w-0 flex-[1_1_8rem] text-sm font-semibold">
                    {t(lang, "amount")}
                    <input
                      className={inputCls}
                      inputMode="decimal"
                      maxLength={12}
                      value={payAmount}
                      onChange={(ev) => setPayAmount(ev.target.value)}
                    />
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
                  <label className="min-w-0 flex-[1_1_8rem] text-sm font-semibold">
                    {t(lang, "paymentMethod")}
                    <select className={inputCls} value={payMethod} onChange={(ev) => setPayMethod(ev.target.value as PaymentMethod)}>
                      <option value="cash">{t(lang, "methodCash")}</option>
                      <option value="jazzcash">{t(lang, "methodJazzcash")}</option>
                      <option value="easypaisa">{t(lang, "methodEasypaisa")}</option>
                      <option value="bank">{t(lang, "methodBank")}</option>
                      <option value="raast">{t(lang, "methodRaast")}</option>
                      <option value="other">{t(lang, "methodOther")}</option>
                    </select>
                  </label>
                  <button className={`${btn} bg-register text-paper`} onClick={() => addPayment(w)}>
                    {editMoneyId ? t(lang, "editEntry") : t(lang, "save")}
                  </button>
                </div>
              )}
              {payFor === w.id &&
                state.money
                  .filter((m) => m.walaId === w.id && m.appliesToMonth === month)
                  .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
                  .map((m) => (
                    <p key={m.id} className="tabular mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 flex-[1_1_12rem]">
                        {moneyLine(m, lang, hide)} · {periodLabel(m.appliesToMonth, billingStartDayOf(state), lang)}
                      </span>
                      <button
                        className="min-h-11 rounded-md border border-register/60 px-2 font-bold text-register"
                        onClick={() => {
                          setEditMoneyId(m.id);
                          setPayAmount(String(m.amountPaisa / 100));
                          setPayKind(m.kind);
                          setPayMethod(m.method ?? "cash");
                          setDupWarned(null);
                        }}
                      >
                        {t(lang, "editEntry")}
                      </button>
                      <button
                        className="min-h-11 rounded-md border border-ballpoint/60 px-2 font-bold text-ballpoint"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(receiptText(w, m, lang, hide, billingStartDayOf(state)));
                            showToast(t(lang, "copied"));
                          } catch {
                            showToast(t(lang, "copyFail"));
                          }
                        }}
                      >
                        {t(lang, "receipt")}
                      </button>
                      <button
                        aria-label={`${t(lang, "deleteEntry")} — ${dateLabel(m.date, lang)}, ${formatRs(m.amountPaisa, hide)}`}
                        className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-margin/60 text-margin"
                        onClick={() => {
                          update((s) => deleteMoney(s, m.id));
                          showToast(t(lang, "deletedEntryToast"));
                        }}
                      >
                        <Trash2 size={16} aria-hidden />
                      </button>
                    </p>
                  ))}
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
        <strong className="text-register">{periodLabel(month, billingStartDayOf(state), lang)}</strong>
        <button
          aria-label={t(lang, "nextMonth")}
          disabled={month >= periodOf(today, billingStartDayOf(state))}
          className="flex min-h-12 min-w-12 items-center justify-center rounded-md border border-register/70 disabled:opacity-55"
          onClick={() => setMonth(addMonths(month, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      <button
        className={`${btn} mt-2 w-full border border-margin text-margin disabled:opacity-55`}
        disabled={month > periodOf(today, billingStartDayOf(state)) || houses.length === 0}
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

      <button
        className={`${btn} mt-4 w-full bg-register text-paper disabled:opacity-55`}
        disabled={state.walay.length >= OPERATOR_CAPS.houses}
        onClick={() => setShowAdd(!showAdd)}
        aria-expanded={showAdd}
      >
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
          <h3 className="font-bold text-ballpoint">
            {t(lang, "opArchivedHouses")} · {t(lang, "opBaqiTotal")}{" "}
            <span dir="ltr" className="tabular">
              {formatRs(totals.archivedPositiveBaqiPaisa, hide)}
            </span>
          </h3>
          {archived.map((w) => (
            <p key={w.id} className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span dir="auto">
                {w.name}
                {totals.bills.get(w.id) && (
                  <span className="tabular text-ballpoint">
                    {" "}
                    · {t(lang, "baqi")} <span dir="ltr">{formatRs(totals.bills.get(w.id)!.baqiPaisa, hide)}</span>
                  </span>
                )}
              </span>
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

      <section aria-label={t(lang, "recoveryTitle")} className="mt-5 space-y-3 rounded-md border border-register/60 bg-paper p-4">
        <h3 className="font-extrabold text-register">{t(lang, "recoveryTitle")}</h3>
        <p className="text-sm">{t(lang, "recoveryHint")}</p>
        <p className="text-sm">
          {t(lang, "lastBackup")}:{" "}
          {lastBackup ? (
            <span dir="ltr">{new Date(lastBackup).toLocaleString(lang === "ur" ? "ur-PK" : "en-GB")}</span>
          ) : (
            t(lang, "backupNever")
          )}
        </p>
        {mode === "real" && state.walay.length > 0 && (!lastBackup || Date.now() - Date.parse(lastBackup) > 7 * 86_400_000) && (
          <p role="alert" className="rounded-md border border-margin/50 p-3 text-sm font-bold text-margin">
            {t(lang, "backupOld")}
          </p>
        )}
        <p className="text-sm">{t(lang, "recoverySteps")}</p>
        <p className="text-sm">{t(lang, "syncRecoveryNote")}</p>
        <label className="block text-sm font-bold">
          {t(lang, "passphrase")}
          <input
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            className={inputCls}
          />
        </label>
        <p className="text-xs text-faint">{t(lang, "passphraseHint")}</p>
        <div className="flex flex-wrap gap-2">
          <button className={`${btn} flex-[1_1_9rem] border border-ballpoint text-ballpoint`} onClick={() => void shareBackup()}>
            {t(lang, "shareBackup")}
          </button>
          <button
            className={`${btn} flex-[1_1_9rem] border border-ballpoint text-ballpoint`}
            onClick={() => void downloadProtectedBackup()}
          >
            {t(lang, "protectedBackup")}
          </button>
        </div>
      </section>
      <div className="mt-5 flex flex-wrap gap-2">
        <button className={`${btn} flex-[1_1_9rem] border border-register text-register`} onClick={downloadBackup}>
          {t(lang, "opBackup")}
        </button>
        <label
          className={`${btn} flex-[1_1_9rem] cursor-pointer border border-register text-center text-register focus-within:outline-3 focus-within:outline-ballpoint`}
        >
          {t(lang, "opImport")}
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(ev) => {
              const file = ev.target.files?.[0];
              ev.target.value = "";
              if (file) void importBackup(file);
            }}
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
  const [opening, setOpening] = useState("");
  const def = PRESETS.find((p) => p.id === preset)!;
  const submit = () => {
    const ratePaisa = parseRateToPaisa(rate);
    const qtyMilli = def.rateType === "fixed" ? 1000 : parseQtyMilli(qty);
    const wa = whatsapp.trim() ? normalizeWhatsapp(whatsapp) : undefined;
    const openingBaqiPaisa = parseSignedRsToPaisa(opening);
    if (!name.trim() || ratePaisa === null || !qtyMilli || openingBaqiPaisa === null || (whatsapp.trim() && !wa))
      return showToast(t(lang, "errorAmount"));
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
      ...(wa ? { whatsapp: wa } : {}),
      ...(openingBaqiPaisa ? { openingBaqiPaisa } : {})
    });
  };
  return (
    <form
      className="mt-2 mw-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm font-semibold">
        {t(lang, "opHouseName")}
        <input className={inputCls} value={name} maxLength={OPERATOR_CAPS.name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "opAddress")}
        <input className={inputCls} value={address} maxLength={OPERATOR_CAPS.address} onChange={(e) => setAddress(e.target.value)} />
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
          <input className={inputCls} inputMode="decimal" maxLength={12} value={rate} onChange={(e) => setRate(e.target.value)} required />
        </label>
        {def.rateType !== "fixed" && (
          <label className="text-sm font-semibold">
            {t(lang, "qty")} ({unitLabelDisplay(def.unitLabel, lang)})
            <input className={inputCls} inputMode="decimal" maxLength={12} value={qty} onChange={(e) => setQty(e.target.value)} required />
          </label>
        )}
      </div>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "whatsappNumber")}
        <input className={inputCls} inputMode="tel" maxLength={20} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
      </label>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "openingBaqi")}
        <input
          className={inputCls}
          inputMode="decimal"
          maxLength={12}
          value={opening}
          onChange={(e) => setOpening(e.target.value)}
          placeholder="0"
        />
      </label>
      <p className="mt-1 text-xs text-faint">{t(lang, "openingBaqiHint")}</p>
      <button className={`${btn} mt-3 w-full bg-register text-paper`} type="submit">
        {t(lang, "save")}
      </button>
    </form>
  );
}

function EditHouse({
  lang,
  today,
  wala,
  onSave,
  showToast
}: {
  lang: Lang;
  today: string;
  wala: Wala;
  onSave: (
    edit: { name: string; address?: string; whatsapp?: string; defaultQtyMilli: number; openingBaqiPaisa?: number },
    ratePaisa: number | null,
    rateFrom: string
  ) => void;
  showToast: (m: string) => void;
}) {
  const [name, setName] = useState(wala.name);
  const [address, setAddress] = useState(wala.address ?? "");
  const [qty, setQty] = useState(formatQty(wala.defaultQtyMilli));
  const [whatsapp, setWhatsapp] = useState(wala.whatsapp ?? "");
  const [rate, setRate] = useState(String(rateAt(wala, today) / 100));
  const [rateFrom, setRateFrom] = useState(today);
  const [opening, setOpening] = useState(wala.openingBaqiPaisa ? String(wala.openingBaqiPaisa / 100) : "");
  const submit = () => {
    const qtyMilli = wala.rateType === "fixed" ? wala.defaultQtyMilli : parseQtyMilli(qty);
    const ratePaisa = parseRateToPaisa(rate);
    const wa = whatsapp.trim() ? normalizeWhatsapp(whatsapp) : undefined;
    if (!name.trim()) return showToast(t(lang, "errorName"));
    const openingBaqiPaisa = parseSignedRsToPaisa(opening);
    if (!qtyMilli || ratePaisa === null || openingBaqiPaisa === null) return showToast(t(lang, "errorAmount"));
    if (whatsapp.trim() && !wa) return showToast(t(lang, "errorWhatsapp"));
    onSave({ name, address, ...(wa ? { whatsapp: wa } : {}), defaultQtyMilli: qtyMilli, openingBaqiPaisa }, ratePaisa, rateFrom);
  };
  return (
    <form
      className="mt-2 mw-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm font-semibold">
        {t(lang, "opHouseName")}
        <input className={inputCls} value={name} maxLength={OPERATOR_CAPS.name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "opAddress")}
        <input className={inputCls} value={address} maxLength={OPERATOR_CAPS.address} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold">
          {t(lang, "nayaRate")} ({t(lang, "rate")})
          <input className={inputCls} inputMode="decimal" maxLength={12} value={rate} onChange={(e) => setRate(e.target.value)} required />
        </label>
        <label className="text-sm font-semibold">
          {t(lang, "rateFrom")}
          <input
            className={inputCls}
            type="date"
            max={today}
            min={wala.startDate}
            value={rateFrom}
            onChange={(e) => setRateFrom(e.target.value)}
            required
          />
        </label>
        {wala.rateType !== "fixed" && (
          <label className="text-sm font-semibold">
            {t(lang, "qty")} ({unitLabelDisplay(wala.unitLabel, lang)})
            <input className={inputCls} inputMode="decimal" maxLength={12} value={qty} onChange={(e) => setQty(e.target.value)} required />
          </label>
        )}
      </div>
      <p className="mt-1 text-xs text-ballpoint">{t(lang, "rateChangeNote")}</p>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "whatsappNumber")}
        <input className={inputCls} inputMode="tel" maxLength={20} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
      </label>
      <label className="mt-2 block text-sm font-semibold">
        {t(lang, "openingBaqi")}
        <input
          className={inputCls}
          inputMode="decimal"
          maxLength={12}
          value={opening}
          onChange={(e) => setOpening(e.target.value)}
          placeholder="0"
        />
      </label>
      <p className="mt-1 text-xs text-faint">{t(lang, "openingBaqiHint")}</p>
      <button className={`${btn} mt-3 w-full bg-register text-paper`} type="submit">
        {t(lang, "save")}
      </button>
    </form>
  );
}
