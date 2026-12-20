import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bus,
  Cable,
  Check,
  ChevronLeft,
  ChevronRight,
  Droplets,
  HandHelping,
  Home,
  Lock,
  Phone,
  Printer,
  Search,
  Pause,
  Play,
  MessageCircle,
  Milk,
  Moon,
  Newspaper,
  NotebookPen,
  Plus,
  Route,
  Settings as SettingsIcon,
  Share2,
  ShoppingBasket,
  Sun,
  Trash2,
  Undo2,
  Wheat,
  WifiOff,
  X
} from "lucide-react";
import {
  archivedWala,
  baqiList,
  bulkPlannedPause,
  cancelPauseFrom,
  computeBill,
  computeBills,
  dayConfirmBlock,
  fillBlankEntries,
  isPausedOn,
  isScheduled,
  openPause,
  pausedWala,
  plannedPauseWala,
  rangeNaghaBlock,
  resumedWala,
  rateAt,
  restoredWala,
  scheduleEditedWala,
  rateFromBlock,
  toggledClosedMonths,
  type Bill,
  type DayConfirmBlock
} from "./domain/bill";
import {
  addDays,
  addMonths,
  billingStartDayOf,
  dateLabel,
  eachDate,
  isMonthKey,
  isRealDate,
  nowIso,
  periodEnd,
  periodLabel,
  periodOf,
  periodStart,
  todayLocal,
  weekday
} from "./domain/dates";
import {
  formatQty,
  formatRs,
  parseClaimedToPaisa,
  parseQtyMilli,
  parseRateToPaisa,
  parseRsToPaisa,
  parseSignedRsToPaisa
} from "./domain/money";
import { buildSeed, emptyState, isStaleDemo, reseedIfStaleDemo, uid } from "./domain/seed";
import { billText, methodLabel, moneyLine, negativeBaqiLabelKey, normalizeWhatsapp, receiptText, whatsappUrl } from "./domain/share";
import { monthCsv } from "./domain/operator";
import { milao, milaoPartKey, milaoText } from "./domain/milao";
import {
  PRESETS,
  type AppState,
  type Lang,
  type MoneyEntry,
  type MoneyKind,
  type PaymentMethod,
  type Preset,
  type Wala
} from "./domain/types";
import { mergeStates } from "./domain/merge";
import { createPinRecord, makeRecoveryCode, parsePinRecord, pinRecordState, validPin, verifyPin, verifyRecoveryCode, type PinRecord } from "./domain/pin";
import { decryptBackupText, encryptBackupText, isEncryptedBackupText } from "./domain/backupCrypto";
import { salvageState, validateState } from "./domain/validate";
import { CAME_VERB, PRESET_NAMES, t, unitLabelDisplay } from "./i18n";
import { useSync, type SyncHook } from "./sync/useSync";
const OperatorScreen = lazy(() => import("./operator").then((m) => ({ default: m.OperatorScreen })));
const SyncSettings = lazy(() => import("./sync/SyncSettings").then((m) => ({ default: m.SyncSettings })));

const DEMO_KEY = "mw-demo-v1";
const REAL_KEY = "mw-real-v1";
const PREF_KEY = "mw-prefs-v1";
const PIN_KEY = "mw-pin-v1";
const LAST_BACKUP_KEY = "mw-last-backup-v1";
type Tab = "aaj" | "walay" | "mahina" | "operator" | "settings" | "notfound";
type Sheet =
  | { kind: "addWala"; preset: Preset }
  | { kind: "editWala"; walaId: string }
  | { kind: "rate"; walaId: string }
  | { kind: "money"; walaId: string; month?: string; editId?: string }
  | { kind: "day"; walaId: string; date: string }
  | { kind: "share"; walaId: string; month: string }
  | null;

interface CorruptInfo {
  kept: number;
  dropped: number;
}
let corruptInfo: CorruptInfo | null = null;
function loadState(
  mode: "demo" | "real",
  today: string
): { state: AppState; base: AppState; corruptRaw: string | null; mode: "demo" | "real" } {
  const raw = (() => {
    try {
      return localStorage.getItem(mode === "demo" ? DEMO_KEY : REAL_KEY);
    } catch {
      return null;
    }
  })();
  const tryLoad = (text: string | null): AppState | null => {
    if (!text) return null;
    try {
      const parsed = JSON.parse(text) as { walay?: { sortOrder?: unknown }[] };
      if (Array.isArray(parsed.walay))
        for (const w of parsed.walay)
          if (typeof w.sortOrder === "number") w.sortOrder = Math.min(Math.max(Math.trunc(w.sortOrder), -1000), 1000);
      const v = validateState(parsed);
      return v.ok ? v.state : null;
    } catch {
      return null;
    }
  };
  corruptInfo = null;
  if (raw) {
    const loaded = tryLoad(raw);
    if (loaded) return { state: mode === "demo" ? reseedIfStaleDemo(loaded, today) : loaded, base: loaded, corruptRaw: null, mode };
    try {
      localStorage.setItem(`mw-${mode}-corrupt`, raw);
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
      corruptInfo = {
        kept: salvaged.keptWalay + salvaged.keptEntries + salvaged.keptMoney,
        dropped: salvaged.dropped
      };
      return {
        state: mode === "demo" ? reseedIfStaleDemo(salvaged.state, today) : salvaged.state,
        base: salvaged.state,
        corruptRaw: raw,
        mode
      };
    }
    corruptInfo = { kept: 0, dropped: salvaged?.dropped ?? 0 };
  }
  const fresh = mode === "demo" ? buildSeed(today) : emptyState();
  return { state: fresh, base: fresh, corruptRaw: raw, mode };
}
function initialMode(): "demo" | "real" {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}") as { mode?: string };
    return p.mode === "real" ? "real" : "demo";
  } catch {
    return "demo";
  }
}
const ICONS: Record<Preset, typeof Milk> = {
  doodh: Milk,
  paani: Droplets,
  akhbar: Newspaper,
  kaam: HandHelping,
  roti: Wheat,
  cable: Cable,
  van: Bus,
  other: ShoppingBasket
};

/** Pale preset tints (taste-skill pastel-consumer move, brand hues):
 *  identity colour on the avatar/chip only, never on money. */
const PRESET_TINT: Record<Preset, string> = {
  doodh: "background:#e3f0e8;color:#17573a",
  paani: "background:#e0eef8;color:#1d4e79",
  akhbar: "background:#f3ead9;color:#7a5510",
  kaam: "background:#f6e3ec;color:#8a2a5a",
  roti: "background:#f8ead9;color:#8a5510",
  cable: "background:#e6e8f5;color:#343a7a",
  van: "background:#e2f2ee;color:#0f5f52",
  other: "background:#eceeed;color:#3d4a42"
};
const tintStyle = (preset: Preset): React.CSSProperties =>
  Object.fromEntries(PRESET_TINT[preset].split(";").map((x) => x.split(":"))) as React.CSSProperties;

function dayBlockMessage(lang: Lang, block: DayConfirmBlock): string {
  return t(
    lang,
    block === "future"
      ? "futureBlocked"
      : block === "archived"
        ? "archivedDayBlocked"
        : block === "beforeStart"
          ? "beforeStartBlocked"
          : block === "paused"
            ? "pausedDayBlocked"
            : "fixedNoRoutineBlocked"
  );
}

function displayName(wala: Wala, lang: Lang): string {
  const defaults = Object.values(PRESET_NAMES).map((m) => m[wala.preset]);
  return defaults.includes(wala.name) ? PRESET_NAMES[lang][wala.preset] : wala.name;
}

function radioKeys(e: React.KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const radios = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([disabled])'));
  const idx = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (idx < 0 || radios.length === 0) return;
  e.preventDefault();
  const rtl = document.documentElement.dir === "rtl";
  let next = idx;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = radios.length - 1;
  else {
    const forward = e.key === "ArrowDown" || (e.key === "ArrowRight" ? !rtl : e.key === "ArrowLeft" ? rtl : false);
    next = (idx + (forward ? 1 : -1) + radios.length) % radios.length;
  }
  radios[next]?.focus();
  radios[next]?.click();
}

export default function App() {
  const [today, setToday] = useState(todayLocal);
  useEffect(() => {
    const check = () => setToday((prev) => (prev === todayLocal() ? prev : todayLocal()));
    const id = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const prevTodayRef = useRef(today);
  const [initialLoad] = useState(() => loadState(initialMode(), today));
  const [mode, setMode] = useState<"demo" | "real">(initialLoad.mode);
  const [state, setState] = useState<AppState>(initialLoad.state);
  const [tab, setTab] = useState<Tab>("aaj");
  const [selectedWala, setSelectedWala] = useState<string | null>(null);
  const [viewDate, setViewDate] = useState(today);
  const [viewMonth, setViewMonth] = useState(() => periodOf(today, billingStartDayOf(initialLoad.state)));
  useEffect(() => {
    const prev = prevTodayRef.current;
    if (prev === today) return;
    prevTodayRef.current = today;
    setViewDate((d) => (d === prev ? today : d));
    setViewMonth((m) =>
      m === periodOf(prev, billingStartDayOf(stateRef.current)) ? periodOf(today, billingStartDayOf(stateRef.current)) : m
    );
  }, [today]);
  const [sheet, setSheetRaw] = useState<Sheet>(null);
  const sheetHistoryRef = useRef(false);
  // Sheet back: opening a sheet pushes one history entry so the
  // phone/browser Back closes the sheet instead of leaving the tab.
  // Switching sheet kind reuses the entry; closing by hand pops it.
  const setSheet = useCallback(
    (next: Sheet) => {
      if (next && !sheet) {
        try {
          history.pushState({ mwSheet: true }, "");
          sheetHistoryRef.current = true;
        } catch {
          sheetHistoryRef.current = false;
        }
        setSheetRaw(next);
      } else if (!next && sheet && sheetHistoryRef.current) {
        sheetHistoryRef.current = false;
        setSheetRaw(null);
        history.back();
      } else setSheetRaw(next);
    },
    [sheet]
  );
  useEffect(() => {
    const onPop = () => {
      if (!sheetHistoryRef.current) return;
      sheetHistoryRef.current = false;
      setSheetRaw(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const [bannerReloadConfirm, setBannerReloadConfirm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastSeq, setToastSeq] = useState(0);
  const [storageError, setStorageError] = useState(false);
  const [corrupt, setCorrupt] = useState<CorruptInfo | null>(corruptInfo);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const firstScreenRef = useRef(true);
  const toastRef = useRef<HTMLDivElement>(null);
  const undoPillRef = useRef<HTMLButtonElement>(null);
  const [undoStack, setUndoStack] = useState<AppState[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  // Theme is a device preference, not hisaab data: kept out of
  // AppState/backup/import so sync and money paths never see it.
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() => {
    try {
      const v = localStorage.getItem("mw-theme");
      return v === "light" || v === "dark" ? v : "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("mw-theme", theme);
    } catch {
      /* preference only; app still works */
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    meta?.setAttribute("content", dark ? "#131B16" : "#1E4634");
  }, [theme]);
  const isDark =
    theme === "dark" || (theme === "system" && typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches);
  const [pinRecord, setPinRecord] = useState<PinRecord | null>(() => {
    try {
      return parsePinRecord(localStorage.getItem(PIN_KEY));
    } catch {
      return null;
    }
  });
  const [locked, setLocked] = useState(() => {
    try {
      return parsePinRecord(localStorage.getItem(PIN_KEY)) !== null;
    } catch {
      return false;
    }
  });
  const hiddenAtRef = useRef<number | null>(null);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAtRef.current = Date.now();
      else if (pinRecord && hiddenAtRef.current && Date.now() - hiddenAtRef.current > 120_000) setLocked(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [pinRecord]);
  const savePinRecord = (record: PinRecord | null) => {
    try {
      if (record) localStorage.setItem(PIN_KEY, JSON.stringify(record));
      else localStorage.removeItem(PIN_KEY);
    } catch {
      setStorageError(true);
    }
    setPinRecord(record);
    if (!record) setLocked(false);
  };
  const [updateReady, setUpdateReady] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<Event | null>(null);
  const [onboardStep, setOnboardStep] = useState(0);
  const [justTicked, setJustTicked] = useState<ReadonlySet<string>>(new Set());
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markTicked = (keys: string[]) => {
    setJustTicked(new Set(keys));
    if (tickTimer.current) clearTimeout(tickTimer.current);
    tickTimer.current = setTimeout(() => setJustTicked(new Set()), 700);
  };
  const stateRef = useRef(state);
  stateRef.current = state;
  const lang = state.lang;
  const dir = lang === "ur" ? "rtl" : "ltr";

  useEffect(() => {
    document.documentElement.lang = lang === "ur" ? "ur" : lang === "en" ? "en" : "ur-Latn-PK";
    document.documentElement.dir = dir;
    document.title = `Monthly Walay: ${t(lang, "tagline")}`;
  }, [lang, dir]);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    const upd = () => setUpdateReady(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("mw-update-ready", upd);
    const bip = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", bip);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("mw-update-ready", upd);
      window.removeEventListener("beforeinstallprompt", bip);
    };
  }, []);
  // hash nav
  useEffect(() => {
    const parse = () => {
      const h = location.hash.replace(/^#\/?/, "");
      const [first, second] = h.split("/");
      if (first === "walay" && second) {
        setTab("walay");
        try {
          const id = decodeURIComponent(second);
          setSelectedWala(/^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null);
        } catch {
          setSelectedWala(null);
        }
      } else if (first === "walay") {
        setTab("walay");
        setSelectedWala(null);
      } else if (first === "mahina") setTab("mahina");
      else if (first === "operator") setTab("operator");
      else if (first === "settings") setTab("settings");
      else if (first === "" || first === "aaj") setTab("aaj");
      else setTab("notfound");
    };
    parse();
    window.addEventListener("hashchange", parse);
    return () => window.removeEventListener("hashchange", parse);
  }, []);
  const nav = (next: Tab, walaId?: string) => {
    location.hash = walaId ? `/walay/${encodeURIComponent(walaId)}` : `/${next}`;
  };
  // persistence, debounced + flush on hide. Cross-tab: baseRef is
  // the last state this tab synced with storage; a save first
  // three-way merges anything another tab wrote since then, so
  // neither tab's records are silently overwritten.
  const baseRef = useRef(initialLoad.base);
  const corruptRawRef = useRef<string | null>(initialLoad.corruptRaw);
  const replaceRef = useRef(false);
  const persistNow = useCallback(
    (current: AppState): boolean => {
      const key = mode === "demo" ? DEMO_KEY : REAL_KEY;
      let toWrite = current;
      try {
        if (!replaceRef.current) {
          const storedRaw = localStorage.getItem(key);
          if (storedRaw && storedRaw !== JSON.stringify(baseRef.current)) {
            let stored: AppState | null = null;
            try {
              const v = validateState(JSON.parse(storedRaw));
              if (v.ok) stored = v.state;
            } catch {
              stored = null;
            }
            if (stored) {
              toWrite = mergeStates(baseRef.current, current, stored);
              if (JSON.stringify(toWrite) !== JSON.stringify(current)) setState(toWrite);
            } else if (storedRaw !== corruptRawRef.current) {
              // Stored data this build cannot read may be from a newer
              // build in another tab. Preserve it and refuse to roll back.
              try {
                localStorage.setItem(`mw-${mode}-corrupt`, storedRaw);
              } catch {
                /* banner below still surfaces */
              }
              setStorageError(true);
              setUpdateReady(true);
              return false;
            }
          }
        }
        localStorage.setItem(key, JSON.stringify(toWrite));
        corruptRawRef.current = null;
        baseRef.current = toWrite;
        replaceRef.current = false;
        setStorageError(false);
        if (mode === "real") void navigator.storage?.persist?.().catch(() => false);
        return true;
      } catch {
        setStorageError(true);
        return false;
      }
    },
    [mode]
  );
  useEffect(() => {
    const id = setTimeout(() => persistNow(state), 250);
    return () => clearTimeout(id);
  }, [state, persistNow]);
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "visible" && document.hasFocus()) return;
      persistNow(stateRef.current);
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [persistNow]);

  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armUndoExpiry = () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => {
      if (undoPillRef.current && document.activeElement === undoPillRef.current) headingRef.current?.focus();
      setUndoStack([]);
    }, 30_000);
  };
  const update = useCallback((fn: (s: AppState) => AppState, undoable = true) => {
    if (undoable) armUndoExpiry();
    setState((prev) => {
      const next = fn(prev);
      // Never write a state the next load would call corrupt.
      if (next.walay.length > 100 || next.entries.length > 50_000 || next.money.length > 20_000) {
        setStorageError(true);
        return prev;
      }
      if (undoable) setUndoStack((u) => [...u.slice(-19), prev]);
      return { ...next, updatedAt: nowIso() };
    });
  }, []);
  const undo = () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    if (
      (toastRef.current && toastRef.current.contains(document.activeElement)) ||
      (undoPillRef.current && document.activeElement === undoPillRef.current)
    )
      headingRef.current?.focus();
    setUndoStack((u) => {
      const last = u[u.length - 1];
      if (last) setState(last);
      return u.slice(0, -1);
    });
    setToast(null);
  };
  useEffect(() => {
    if (firstScreenRef.current) {
      firstScreenRef.current = false;
      return;
    }
    // A tab change is a new screen: start at the top instead of
    // retaining the previous screen's scroll position.
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    // Screen swap unmounts the invoking control; land focus on the
    // new screen instead of dropping it to <body>.
    const target = mainRef.current?.querySelector<HTMLElement>("h2, h3") ?? mainRef.current;
    if (target) {
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  }, [tab, selectedWala]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || e.shiftKey) return;
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable))
        return;
      if (undoStack.length === 0) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setToastSeq((n) => n + 1);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      if (toastRef.current && toastRef.current.contains(document.activeElement)) headingRef.current?.focus();
      setToast(null);
    }, 6000);
  }, []);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== (mode === "demo" ? DEMO_KEY : REAL_KEY) || !e.newValue) return;
      try {
        const v = validateState(JSON.parse(e.newValue));
        if (!v.ok) return;
        const localDiverged = JSON.stringify(stateRef.current) !== JSON.stringify(baseRef.current);
        const merged = mergeStates(baseRef.current, stateRef.current, v.state);
        baseRef.current = v.state;
        if (JSON.stringify(merged) !== JSON.stringify(stateRef.current)) {
          setState(merged);
          setUndoStack([]);
          if (localDiverged) showToast(t(merged.lang, "crossTabMerged"));
        }
      } catch {
        /* keep current */
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [mode, showToast]);
  const switchMode = (next: "demo" | "real") => {
    if (!persistNow(stateRef.current)) {
      showToast(t(lang, "storageFull"));
      return;
    }
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ mode: next }));
    } catch {
      setStorageError(true);
      showToast(t(lang, "storageFull"));
      return;
    }
    const load = loadState(next, today);
    const loaded = { ...load.state, lang };
    setMode(next);
    baseRef.current = load.base;
    corruptRawRef.current = load.corruptRaw;
    replaceRef.current = false;
    setCorrupt(corruptInfo);
    setState(loaded);
    setViewMonth(periodOf(today, billingStartDayOf(loaded)));
    setUndoStack([]);
    nav("aaj");
  };
  const downloadText = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const activeWalay = useMemo(() => state.walay.filter((w) => !w.archivedAt).sort((a, b) => a.sortOrder - b.sortOrder), [state.walay]);
  const entryMap = useMemo(() => new Map(state.entries.map((e) => [`${e.walaId}|${e.date}`, e])), [state.entries]);
  const entryFor = useCallback((walaId: string, date: string) => entryMap.get(`${walaId}|${date}`), [entryMap]);

  const confirmDay = (wala: Wala, date: string, qtyMilli?: number, note?: string) => {
    if (qtyMilli !== undefined && (!Number.isSafeInteger(qtyMilli) || qtyMilli <= 0 || qtyMilli > 10_000_000)) {
      showToast(t(lang, "errorAmount"));
      return;
    }
    const block = dayConfirmBlock(wala, date, today);
    if (block) {
      showToast(dayBlockMessage(lang, block));
      return;
    }
    const prevEntry = entryFor(wala.id, date);
    const cleanNote = (note ?? prevEntry?.note)?.trim().slice(0, 200);
    update((s) => ({
      ...s,
      entries: [
        ...s.entries.filter((e) => !(e.walaId === wala.id && e.date === date)),
        {
          walaId: wala.id,
          date,
          status: "aaya" as const,
          qtyMilli: qtyMilli ?? wala.defaultQtyMilli,
          ratePaisa: prevEntry?.ratePaisa ?? rateAt(wala, date),
          ...(cleanNote ? { note: cleanNote } : {})
        }
      ]
    }));
    markTicked([`${wala.id}|${date}`]);
    showToast(t(lang, "saved"));
  };
  const markNagha = (wala: Wala, date: string, note?: string) => {
    if (date > today) {
      showToast(t(lang, "futureBlocked"));
      return;
    }
    if (!isScheduled(wala, date)) {
      showToast(t(lang, "offSchedule"));
      return;
    }
    const cleanNote = (note ?? entryFor(wala.id, date)?.note)?.trim().slice(0, 200);
    update((s) => ({
      ...s,
      entries: [
        ...s.entries.filter((e) => !(e.walaId === wala.id && e.date === date)),
        {
          walaId: wala.id,
          date,
          status: "nagha" as const,
          ...(cleanNote ? { note: cleanNote } : {})
        }
      ]
    }));
    showToast(t(lang, "saved"));
  };
  const confirmRoutine = (date: string) => {
    if (date > today) {
      showToast(t(lang, "futureBlocked"));
      return;
    }
    update((s) => {
      let entries = [...s.entries];
      for (const wala of s.walay.filter((w) => !w.archivedAt && w.preset !== "cable")) {
        if (!isScheduled(wala, date)) continue;
        if (entries.some((e) => e.walaId === wala.id && e.date === date)) continue;
        entries = [
          ...entries,
          { walaId: wala.id, date, status: "aaya" as const, qtyMilli: wala.defaultQtyMilli, ratePaisa: rateAt(wala, date) }
        ];
      }
      return { ...s, entries };
    });
    markTicked(state.walay.filter((w) => !w.archivedAt && w.preset !== "cable" && isScheduled(w, date)).map((w) => `${w.id}|${date}`));
    showToast(t(lang, "saved"));
  };

  const applyRemote = useCallback((next: AppState) => {
    setState({ ...next, updatedAt: nowIso() });
  }, []);
  const sync = useSync({ state, mode, today, applyRemote });

  const showOnboarding = mode === "real" && !state.onboarded && state.walay.length === 0;

  const pinCorrupt = (() => { try { return pinRecordState(localStorage.getItem(PIN_KEY)) === "corrupt"; } catch { return false; } })();
  if (pinCorrupt && !pinRecord)
    return (
      <div className="safha min-h-dvh p-6">
        <h1 className="text-xl font-extrabold text-register">Monthly Walay</h1>
        <p role="alert" className="mt-4 rounded-md border-2 border-margin p-4 font-bold text-margin">
          PIN record kharab hai, hisaab suraksha ke liye band hai. Backup se wapas laane ke liye browser ka site data clear karke backup import karein.
        </p>
      </div>
    );
  if (locked && pinRecord)
    return (
      <PinLockScreen
        lang={lang}
        record={pinRecord}
        onUnlock={() => setLocked(false)}
        onRecoveryUnlock={() => savePinRecord(null)}
        onLang={(l) => update((st) => ({ ...st, lang: l }), false)}
      />
    );

  return (
    <div className="safha min-h-dvh">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
        className="absolute -top-24 start-4 z-50 rounded-md bg-register px-4 py-3 font-bold text-paper focus:top-4"
      >
        {t(lang, "skipToHisaab")}
      </a>
      <div className="mx-auto max-w-[560px] px-3 pb-28 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 md:max-w-[760px] lg:max-w-[980px]">
        <header className="border-b-2 border-register/25 pb-2 print:hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1 ref={headingRef} tabIndex={-1} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[20px] leading-none font-extrabold text-register">
                Monthly Walay
                <span className="urdu urdu-word font-normal" lang="ur">
                  منتھلی والے
                </span>
              </h1>
              <p className="-mt-1 text-[12px] leading-tight text-ballpoint">{t(lang, "tagline")}</p>
            </div>
            {mode === "demo" && <span className="stamp stamp-demo shrink-0 text-xs">{t(lang, "demo")}</span>}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div
              role="radiogroup"
              onKeyDown={radioKeys}
              aria-label={t(lang, "language")}
              className="lang-switch flex w-auto min-w-0 flex-none flex-nowrap overflow-visible rounded-md border border-register bg-paper p-1"
            >
              {(["ur", "roman", "en"] as Lang[]).map((l) => (
                <button
                  key={l}
                  role="radio"
                  aria-checked={lang === l}
                  tabIndex={lang === l ? 0 : -1}
                  onClick={() => update((s) => ({ ...s, lang: l }), false)}
                  className={`min-h-11 min-w-0 flex-none rounded-[4px] px-2.5 text-sm font-semibold whitespace-nowrap sm:px-3.5 ${lang === l ? "bg-register text-paper" : "text-register"}`}
                >
                  <span className={l === "ur" ? "urdu px-1 sm:px-2" : "px-0.5 sm:px-1"} lang={l === "ur" ? "ur" : undefined}>
                    {l === "ur" ? "اردو" : l === "roman" ? "Roman" : "English"}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label={t(lang, isDark ? "themeToLight" : "themeToDark")}
              aria-pressed={isDark}
              onClick={() => setTheme(isDark ? "light" : "dark")}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register bg-paper text-register"
            >
              {isDark ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
            </button>
            {pinRecord && (
              <button
                type="button"
                aria-label={t(lang, "lockNow")}
                onClick={() => {
                  setSheetRaw(null);
                  setToast(null);
                  setLocked(true);
                }}
                className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register bg-paper text-register"
              >
                <Lock size={20} aria-hidden />
              </button>
            )}
            {!online && (
              <span role="status" className="flex items-center gap-1 text-xs font-semibold text-margin">
                <WifiOff size={14} aria-hidden /> {t(lang, "offlineShort")}
              </span>
            )}
          </div>
          {mode === "demo" && (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 rounded-md border border-margin/40 bg-paper px-3 py-1 text-sm">
              {t(lang, "demoBanner")}{" "}
              <button
                className="inline-flex min-h-11 items-center px-1 font-bold text-register underline"
                onClick={() => switchMode("real")}
              >
                {t(lang, "startOwn")}
              </button>
              <details className="text-xs leading-tight text-faint">
                <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-ballpoint">{t(lang, "seedhiBaat")}</summary>
                <p className="pb-1">
                  {t(lang, "trustLine")} {t(lang, "demoSeparate")}
                </p>
              </details>
              {isStaleDemo(state, today) && (
                <p className="mt-1 text-xs font-bold text-margin">
                  {t(lang, "demoStale")}{" "}
                  <button className="inline-flex min-h-12 items-center px-2 underline" onClick={() => setBannerReloadConfirm(true)}>
                    {t(lang, "reloadDemo")}
                  </button>
                </p>
              )}
            </div>
          )}
          {!online && (
            <p role="status" className="mt-3 rounded-md border border-ballpoint/50 p-3 text-sm">
              {t(lang, "offline")}
            </p>
          )}
          {mode === "real" && sync.conflicts.length > 0 && tab !== "settings" && (
            <p role="alert" className="mt-3 rounded-md border-2 border-margin p-3 text-sm font-bold text-margin">
              {t(lang, "syncProvisional")}{" "}
              <button className="min-h-12 font-extrabold underline" onClick={() => nav("settings")}>
                {t(lang, "settings")}
              </button>
            </p>
          )}
          {storageError && (
            <div role="alert" className="mt-3 rounded-md border-2 border-margin p-3 text-sm font-bold text-margin">
              <p>{t(lang, "storageFull")}</p>
              <button
                className="mt-1 min-h-12 font-extrabold underline"
                onClick={() =>
                  downloadText(
                    `monthly-walay-backup-${today}.json`,
                    JSON.stringify({ ...stateRef.current, backupKind: "household", exportedAt: nowIso() })
                  )
                }
              >
                {t(lang, "backup")}
              </button>
            </div>
          )}
          {corrupt && (
            <div role="alert" className="mt-3 rounded-md border-2 border-margin p-3 text-sm">
              <p className="font-bold text-margin">{t(lang, "corruptSalvage")}</p>
              <p className="mt-1">
                {corrupt.kept} {t(lang, "keptRecords")} · {corrupt.dropped} {t(lang, "droppedRecords")}
              </p>
              <div className="mt-1 flex flex-wrap gap-3">
                <button
                  className="min-h-12 font-extrabold text-register underline"
                  onClick={() => {
                    try {
                      const rawCopy = localStorage.getItem(`mw-${mode}-corrupt`);
                      if (rawCopy) downloadText(`monthly-walay-kharab-copy-${today}.json`, rawCopy);
                    } catch {
                      /* copy unavailable */
                    }
                  }}
                >
                  {t(lang, "downloadCorrupt")}
                </button>
                <button className="min-h-12 font-semibold underline" onClick={() => setCorrupt(null)}>
                  {t(lang, "close")}
                </button>
              </div>
            </div>
          )}
          {updateReady && (
            <div className="mt-3 rounded-md bg-register p-3 text-sm text-paper">
              {t(lang, "updateReady")}{" "}
              <button className="min-h-12 font-bold underline" onClick={() => window.dispatchEvent(new CustomEvent("mw-apply-update"))}>
                {t(lang, "reload")}
              </button>
            </div>
          )}
          {installPrompt && mode === "real" && state.walay.length > 0 && (
            <button
              className="mt-2 inline-flex min-h-11 w-auto items-center rounded-full border border-register px-4 text-sm font-bold text-register"
              onClick={async () => {
                const promptEvent = installPrompt as Event & { prompt: () => Promise<void> };
                try {
                  await promptEvent.prompt();
                } catch {
                  /* user dismissed */
                }
                setInstallPrompt(null);
              }}
            >
              {t(lang, "installApp")}
            </button>
          )}
        </header>

        <main id="main" ref={mainRef} tabIndex={-1} className="mt-3">
          {tab === "notfound" ? (
            <section className="ghost mt-6 rounded-md p-4">
              <h2 className="text-lg font-extrabold text-register">{t(lang, "pageNotFound")}</h2>
              <p className="mt-2 text-sm">{t(lang, "pageNotFoundBody")}</p>
              <button className="mt-3 min-h-12 rounded-md bg-register px-4 font-bold text-paper" onClick={() => nav("aaj")}>
                {t(lang, "goAaj")}
              </button>
            </section>
          ) : showOnboarding ? (
            <Onboarding
              step={onboardStep}
              lang={lang}
              onNext={() => setOnboardStep((s) => s + 1)}
              onDone={() => {
                update((s) => ({ ...s, onboarded: true }), false);
                nav("walay");
              }}
            />
          ) : tab === "aaj" ? (
            <AajScreen
              lang={lang}
              today={today}
              viewDate={viewDate}
              setViewDate={setViewDate}
              walay={activeWalay}
              entryFor={entryFor}
              confirmDay={confirmDay}
              markNagha={markNagha}
              confirmRoutine={confirmRoutine}
              justTicked={justTicked}
              hide={state.hideAmounts}
              onOpen={(id) => nav("walay", id)}
              onResume={(id) => {
                update((st) => ({ ...st, walay: st.walay.map((w) => (w.id === id ? resumedWala(w, today) : w)) }));
                showToast(t(lang, "saved"));
              }}
              onGoWalay={() => nav("walay")}
            />
          ) : tab === "walay" && selectedWala ? (
            <WalaDetail
              lang={lang}
              today={today}
              state={state}
              walaId={selectedWala}
              update={update}
              onBack={() => nav("walay")}
              openSheet={setSheet}
              showToast={showToast}
            />
          ) : tab === "walay" ? (
            <WalayScreen
              lang={lang}
              state={state}
              onOpen={(id) => nav("walay", id)}
              openSheet={setSheet}
              update={update}
              showToast={showToast}
            />
          ) : tab === "operator" ? (
            <Suspense fallback={<p className="mt-4 text-sm">{t(lang, "opTitle")}…</p>}>
              <OperatorScreen lang={lang} today={today} hide={state.hideAmounts} showToast={showToast} />
            </Suspense>
          ) : tab === "mahina" ? (
            <MahinaScreen
              lang={lang}
              today={today}
              state={state}
              viewMonth={viewMonth}
              setViewMonth={setViewMonth}
              openSheet={setSheet}
              update={update}
              showToast={showToast}
            />
          ) : (
            <SettingsScreen
              lang={lang}
              state={state}
              mode={mode}
              update={update}
              switchMode={switchMode}
              setState={(next) => {
                setUndoStack((u) => [...u.slice(-19), stateRef.current]);
                armUndoExpiry();
                replaceRef.current = true;
                setViewMonth(periodOf(today, billingStartDayOf(next)));
                setState({ ...next, updatedAt: nowIso() });
              }}
              clearUndo={() => setUndoStack([])}
              showToast={showToast}
              today={today}
              theme={theme}
              setTheme={setTheme}
              pinRecord={pinRecord}
              savePinRecord={savePinRecord}
              lockNow={() => setLocked(true)}
              onBillingStartChange={(day) => setViewMonth(periodOf(today, day))}
              sync={sync}
            />
          )}
        </main>

        <footer className="mt-8 ps-3 text-xs text-faint print:hidden">
          Monthly Walay · {t(lang, "version")} <span dir="ltr">{__COMMIT__}</span>
        </footer>
      </div>

      <nav
        aria-label={t(lang, "mainNav")}
        className="fixed inset-x-0 bottom-0 z-20 border-t-2 border-register/60 bg-paper pb-[env(safe-area-inset-bottom)] "
      >
        <div className="relative mx-auto grid max-w-[560px] grid-cols-[repeat(5,minmax(0,1fr))] md:max-w-[760px] lg:max-w-[980px]">
          {(
            [
              ["aaj", t(lang, "aaj"), Home],
              ["walay", t(lang, "walay"), ShoppingBasket],
              ["mahina", t(lang, "mahina"), NotebookPen],
              ["operator", t(lang, "operator"), Route],
              ["settings", t(lang, "settings"), SettingsIcon]
            ] as [Tab, string, typeof Home][]
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => {
                if (showOnboarding) update((s) => ({ ...s, onboarded: true }), false);
                nav(id);
              }}
              className={`relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 break-words px-1 text-center text-sm font-semibold ${tab === id ? "text-register" : "text-ink"}`}
            >
              <Icon size={22} aria-hidden />
              <span className="w-full min-w-0 break-words leading-tight [font-size:clamp(0.75rem,3.4vw,1rem)]">{label}</span>
              {tab === id && <span className="absolute inset-x-6 bottom-1 h-[3px] rounded bg-margin" />}
            </button>
          ))}
        </div>
      </nav>

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {toast ? toast + (toastSeq % 2 ? "\u200b" : "") : ""}
      </div>
      {!toast && undoStack.length > 0 && (
        <button
          ref={undoPillRef}
          onClick={undo}
          className="fixed bottom-24 end-4 z-30 flex min-h-12 items-center gap-1 rounded-full bg-ink px-4 font-bold text-paper shadow-hard"
        >
          <Undo2 size={16} aria-hidden />
          {t(lang, "undo")}
        </button>
      )}
      {toast && (
        <div
          ref={toastRef}
          className="fixed inset-x-4 bottom-24 z-30 mx-auto flex max-w-[440px] flex-wrap items-center justify-between gap-3 rounded-md bg-ink px-4 py-3 text-paper shadow-hard"
        >
          <span className="text-sm">{toast}</span>
          {undoStack.length > 0 && (
            <button onClick={undo} className="flex min-h-12 items-center gap-1 font-bold text-paper">
              <Undo2 size={16} aria-hidden />
              {t(lang, "undo")}
            </button>
          )}
        </div>
      )}

      {sheet && (
        <SheetShell
          onClose={() => setSheet(null)}
          closeLabel={t(lang, "close")}
          label={t(
            lang,
            sheet.kind === "share"
              ? "bhejein"
              : sheet.kind === "money"
                ? "paisay"
                : sheet.kind === "rate"
                  ? "nayaRate"
                  : sheet.kind === "addWala"
                    ? "addWala"
                    : sheet.kind === "editWala"
                      ? "editWala"
                      : "detail"
          )}
        >
          {sheet.kind === "addWala" && (
            <WalaForm
              lang={lang}
              preset={sheet.preset}
              today={today}
              onClose={() => setSheet(null)}
              onSave={(wala) => {
                update((s) =>
                  s.walay.length >= 100
                    ? s
                    : { ...s, walay: [...s.walay, { ...wala, sortOrder: Math.max(0, ...s.walay.map((w) => w.sortOrder)) + 1 }] }
                );
                setSheet(null);
                showToast(t(lang, "saved"));
              }}
            />
          )}
          {sheet.kind === "editWala" && (
            <EditWalaForm
              lang={lang}
              state={state}
              walaId={sheet.walaId}
              onClose={() => setSheet(null)}
              update={update}
              openSheet={setSheet}
              showToast={showToast}
            />
          )}
          {sheet.kind === "rate" && (
            <RateForm
              lang={lang}
              state={state}
              walaId={sheet.walaId}
              today={today}
              onClose={() => setSheet(null)}
              update={update}
              showToast={showToast}
            />
          )}
          {sheet.kind === "money" && (
            <MoneyForm
              lang={lang}
              walaId={sheet.walaId}
              walaName={(() => {
                const w = state.walay.find((x) => x.id === sheet.walaId);
                return w ? displayName(w, lang) : "";
              })()}
              initialMonth={sheet.month}
              existing={sheet.editId ? state.money.find((m) => m.id === sheet.editId) : undefined}
              allMoney={state.money}
              billingStartDay={billingStartDayOf(state)}
              today={today}
              onClose={() => setSheet(null)}
              update={update}
              showToast={showToast}
            />
          )}
          {sheet.kind === "day" && (
            <DayForm
              lang={lang}
              state={state}
              walaId={sheet.walaId}
              date={sheet.date}
              today={today}
              onClose={() => setSheet(null)}
              confirmDay={confirmDay}
              markNagha={markNagha}
              update={update}
            />
          )}
          {sheet.kind === "share" && (
            <ShareSheet
              lang={lang}
              state={state}
              walaId={sheet.walaId}
              month={sheet.month}
              today={today}
              onClose={() => setSheet(null)}
              update={update}
              showToast={showToast}
              openSheet={setSheet}
            />
          )}
        </SheetShell>
      )}
      {bannerReloadConfirm && (
        <SheetShell label={t(lang, "confirmAction")} closeLabel={t(lang, "close")} onClose={() => setBannerReloadConfirm(false)}>
          <h2 className="font-semibold">{t(lang, "reloadDemo")}?</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="min-h-12 flex-[1_1_10rem] rounded-md bg-register px-4 py-2 leading-snug font-extrabold break-words text-paper"
              onClick={() => {
                setBannerReloadConfirm(false);
                setUndoStack((u) => [...u.slice(-19), stateRef.current]);
                armUndoExpiry();
                replaceRef.current = true;
                setState({ ...buildSeed(today), lang, hideAmounts: state.hideAmounts });
                showToast(t(lang, "saved"));
              }}
            >
              {t(lang, "confirmAction")}
            </button>
            <button
              autoFocus
              data-autofocus="true"
              className="min-h-12 flex-[1_1_8rem] rounded-md border border-register px-4 py-2 leading-snug font-bold break-words"
              onClick={() => setBannerReloadConfirm(false)}
            >
              {t(lang, "cancel")}
            </button>
          </div>
        </SheetShell>
      )}
    </div>
  );
}

function PinLockScreen({
  lang,
  record,
  onUnlock,
  onRecoveryUnlock,
  onLang
}: {
  lang: Lang;
  record: PinRecord;
  onUnlock: () => void;
  onRecoveryUnlock: () => void;
  onLang: (l: Lang) => void;
}) {
  const [pin, setPin] = useState("");
  const [recovery, setRecovery] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (Date.now() < waitUntil) {
      setError(t(lang, "pinWait"));
      return;
    }
    setBusy(true);
    try {
      const ok = useRecovery ? await verifyRecoveryCode(record, recovery) : await verifyPin(record, pin);
      if (ok) {
        if (useRecovery) onRecoveryUnlock();
        else onUnlock();
        return;
      }
      const nextFails = fails + 1;
      setFails(nextFails);
      if (nextFails >= 3) setWaitUntil(Date.now() + Math.min(30, 2 ** (nextFails - 3)) * 1000);
      setError(t(lang, "pinWrong"));
      setPin("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="safha min-h-dvh px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      <main className="mx-auto max-w-[480px] pt-10">
        <p className="text-center text-2xl font-extrabold text-register">
          Monthly Walay{" "}
          <span className="urdu urdu-word" lang="ur">
            منتھلی والے
          </span>
        </p>
        <div className="mt-4 flex justify-center gap-1" role="group" aria-label={t(lang, "language")}>
          {(["ur", "roman", "en"] as Lang[]).map((l) => (
            <button
              key={l}
              aria-pressed={lang === l}
              onClick={() => onLang(l)}
              className={`min-h-11 rounded-md border border-register px-3 font-semibold ${lang === l ? "bg-register text-paper" : "text-register"}`}
            >
              {l === "ur" ? "اردو" : l === "roman" ? "Roman" : "English"}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="mt-8 rounded-md border-2 border-register/60 bg-paper p-5">
          <Lock className="mx-auto text-register" size={36} aria-hidden />
          <h1 className="mt-2 text-center text-xl font-extrabold text-register">{t(lang, "pinLockedTitle")}</h1>
          <p className="mt-1 text-center text-sm">{t(lang, "pinLockedHint")}</p>
          {useRecovery ? (
            <label className="mt-4 block text-sm font-bold">
              {t(lang, "recoveryCode")}
              <input
                autoFocus
                value={recovery}
                onChange={(e) => setRecovery(e.target.value)}
                autoComplete="off"
                dir="ltr"
                className="mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3 text-center tracking-widest"
              />
            </label>
          ) : (
            <label className="mt-4 block text-sm font-bold">
              PIN
              <input
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                inputMode="numeric"
                autoComplete="current-password"
                type="password"
                dir="ltr"
                className="mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3 text-center text-2xl tracking-[0.4em]"
              />
            </label>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm font-bold text-margin">
              {error}
            </p>
          )}
          <button disabled={busy} className="mt-4 min-h-12 w-full rounded-md bg-register font-extrabold text-paper disabled:opacity-55">
            {t(lang, useRecovery ? "recoveryUse" : "unlock")}
          </button>
          <button
            type="button"
            className="mt-2 min-h-12 w-full font-bold text-ballpoint underline"
            onClick={() => {
              setUseRecovery((v) => !v);
              setError("");
            }}
          >
            {t(lang, useRecovery ? "unlock" : "pinForgot")}
          </button>
          <p className="mt-2 text-xs text-faint">{t(lang, "pinHint")}</p>
        </form>
      </main>
    </div>
  );
}

function SheetShell({
  children,
  onClose,
  label,
  closeLabel
}: {
  children: React.ReactNode;
  onClose: () => void;
  label: string;
  closeLabel: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<Element | null>(null);
  // A sheet that marks a safe default (Cancel on a confirm) gets
  // initial focus on it; otherwise the heading takes focus so a
  // screen reader announces the sheet. Heading focus must not
  // override an explicit autofocus target.
  const focusInitial = (dlg: HTMLDialogElement) => {
    const marked = dlg.querySelector<HTMLElement>("[data-autofocus]");
    if (marked) {
      marked.focus();
      return;
    }
    const heading = dlg.querySelector("h2");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      (heading as HTMLElement).focus();
    }
  };
  useEffect(() => {
    returnFocus.current = document.activeElement;
    const dlg = ref.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
      focusInitial(dlg);
    }
    return () => {
      const target = returnFocus.current as HTMLElement | null;
      if (target && target.isConnected && target !== document.body) target.focus();
      else document.querySelector<HTMLElement>("h1")?.focus();
    };
    // focusInitial is stable enough for mount; label effect below refocuses
  }, []);
  useEffect(() => {
    const dlg = ref.current;
    if (dlg?.open && !dlg.contains(document.activeElement)) focusInitial(dlg);
  }, [label]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="mx-auto mb-0 mt-auto w-full max-w-[480px] md:max-w-[640px]"
    >
      <div className="sheet max-h-[88dvh] overflow-y-auto px-5 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="mb-1 flex justify-end">
          <button
            aria-label={closeLabel}
            onClick={onClose}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function Onboarding({ step, lang, onNext, onDone }: { step: number; lang: Lang; onNext: () => void; onDone: () => void }) {
  const steps = [
    [t(lang, "onboard1"), t(lang, "onboard1b")],
    [t(lang, "onboard2"), t(lang, "onboard2b")],
    [t(lang, "onboard3"), `${t(lang, "onboard3b")} ${t(lang, "storyFarq")}`]
  ];
  const [title, body] = steps[Math.min(step, 2)] ?? steps[0]!;
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step > 0) titleRef.current?.focus();
  }, [step]);
  return (
    <section className="mw-card p-5">
      <p className="text-xs font-bold text-margin">{Math.min(step + 1, 3)} / 3</p>
      <h2 ref={titleRef} tabIndex={-1} className="mt-2 text-xl font-extrabold text-register">
        {title}
      </h2>
      <p className="mt-2">{body}</p>
      <div className="mt-5 flex gap-3">
        {step < 2 ? (
          <button
            onClick={onNext}
            className="min-h-12 flex-[1_1_10rem] rounded-md bg-register px-3 py-2 leading-snug font-bold break-words text-paper"
          >
            {t(lang, "next")}
          </button>
        ) : (
          <button
            onClick={onDone}
            className="min-h-12 flex-[1_1_10rem] rounded-md bg-register px-3 py-2 leading-snug font-bold break-words text-paper"
          >
            {t(lang, "start")}
          </button>
        )}
        <button onClick={onDone} className="min-h-12 rounded-md border border-register px-4 font-semibold">
          {t(lang, "skip")}
        </button>
      </div>
    </section>
  );
}

function AajScreen(props: {
  lang: Lang;
  today: string;
  viewDate: string;
  setViewDate: (d: string) => void;
  walay: Wala[];
  entryFor: (id: string, date: string) => AppState["entries"][number] | undefined;
  confirmDay: (w: Wala, date: string, qty?: number, note?: string) => void;
  markNagha: (w: Wala, date: string, note?: string) => void;
  confirmRoutine: (date: string) => void;
  justTicked: ReadonlySet<string>;
  hide: boolean;
  onOpen: (id: string) => void;
  onResume: (id: string) => void;
  onGoWalay: () => void;
}) {
  const { lang, viewDate } = props;
  const rows = props.walay.filter((w) => w.preset !== "cable");
  const pending = rows.filter((w) => isScheduled(w, viewDate) && !props.entryFor(w.id, viewDate));
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          aria-label={t(lang, "prevDay")}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          onClick={() => props.setViewDate(addDays(viewDate, -1))}
        >
          <ChevronLeft className="flip-rtl" aria-hidden />
        </button>
        <h2 className="min-w-0 flex-1 px-1 text-center text-[15px] font-extrabold break-words text-register sm:text-lg">
          {viewDate === props.today ? `${t(lang, "today")} · ` : ""}
          {dateLabel(viewDate, lang)}
        </h2>
        <button
          aria-label={t(lang, "nextDay")}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          onClick={() => props.setViewDate(addDays(viewDate, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      {rows.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2" role="status">
          <span className="mw-chip" style={tintStyle("doodh")}>
            {t(lang, "aaya")}: {rows.filter((w) => props.entryFor(w.id, viewDate)?.status === "aaya").length}
          </span>
          <span className="mw-chip" style={{ background: "#f9e6e1", color: "#b23a2a" }}>
            {t(lang, "nagha")}: {rows.filter((w) => props.entryFor(w.id, viewDate)?.status === "nagha").length}
          </span>
          <span className="mw-chip" style={tintStyle("paani")}>
            {t(lang, "khali")}: {pending.length}
          </span>
        </div>
      )}
      {pending.length > 0 && viewDate <= props.today && (
        <button
          onClick={() => props.confirmRoutine(viewDate)}
          className="mt-3 min-h-12 w-full rounded-md bg-register text-base font-extrabold text-paper"
        >
          {t(lang, "sabRoutine")}
        </button>
      )}
      {viewDate > props.today && <p className="mt-3 text-sm font-bold text-margin">{t(lang, "futureBlocked")}</p>}
      {rows.length === 0 && (
        <div className="ghost mt-6 rounded-md p-4">
          <p>{props.walay.length > 0 ? t(lang, "emptyAajFixed") : t(lang, "emptyAaj")}</p>
          {props.walay.length === 0 && (
            <button className="mt-3 min-h-12 rounded-md bg-register px-4 font-bold text-paper" onClick={props.onGoWalay}>
              {t(lang, "addWala")}
            </button>
          )}
        </div>
      )}
      {pending.length === 0 && rows.length > 0 && viewDate <= props.today && (
        <p className="mt-4 text-sm font-bold text-register">{t(lang, "sabLikhLiya")}</p>
      )}
      <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
        {rows.map((wala) => {
          const entry = props.entryFor(wala.id, viewDate);
          const scheduled = isScheduled(wala, viewDate);
          const block = dayConfirmBlock(wala, viewDate, props.today);
          const Icon = ICONS[wala.preset];
          const qty = entry?.qtyMilli ?? wala.defaultQtyMilli;
          const rate = entry?.ratePaisa ?? rateAt(wala, viewDate);
          return (
            <li key={wala.id} className="mw-card p-4">
              <div className="flex min-h-[72px] items-center gap-3">
                <span className="mw-avatar" style={tintStyle(wala.preset)}>
                  <Icon size={26} aria-hidden />
                </span>
                <button className="min-w-0 flex-1 text-start" onClick={() => props.onOpen(wala.id)}>
                  <span className="block break-words font-semibold" dir="auto">
                    {displayName(wala, lang)}
                  </span>
                  <span className="mw-rate block text-sm text-ballpoint" dir="ltr">
                    {wala.rateType === "fixed"
                      ? formatRs(rate, props.hide)
                      : `${formatQty(qty)} ${unitLabelDisplay(wala.unitLabel, lang)} × ${formatRs(rate, props.hide)}`}
                  </span>
                  <span className="block text-xs">
                    {isPausedOn(wala, viewDate) ? (
                      <span className="stamp text-ballpoint">{t(lang, "paused")}</span>
                    ) : entry?.status === "aaya" ? (
                      <span className="stamp text-register">
                        {t(lang, "aaya")}{" "}
                        <svg key={`${wala.id}-${viewDate}`} className="inline h-4 w-4" viewBox="0 0 24 24" fill="none" aria-hidden>
                          <polyline
                            className={props.justTicked.has(`${wala.id}|${viewDate}`) ? "tick-draw" : undefined}
                            points="4 13 10 19 20 6"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                    ) : entry?.status === "nagha" ? (
                      <span className="stamp text-margin">{t(lang, "nagha")}</span>
                    ) : scheduled ? (
                      wala.rateType === "fixed" ? (
                        t(lang, "fixedMonth")
                      ) : (
                        t(lang, "routineGhost")
                      )
                    ) : (
                      t(lang, "offSchedule")
                    )}
                  </span>
                </button>
              </div>
              {isPausedOn(wala, viewDate) ? (
                <button
                  className="mt-2 flex min-h-12 w-full items-center justify-center gap-1 rounded-md border-2 border-ballpoint font-bold text-ballpoint"
                  onClick={() => props.onResume(wala.id)}
                >
                  <Play size={16} aria-hidden /> {t(lang, "resumeWala")}
                </button>
              ) : (
                <div className="mt-2 grid grid-cols-2 items-stretch gap-2">
                  {wala.rateType === "perUnit" && (
                    <span className="col-span-2 flex flex-wrap items-center gap-1" dir="ltr">
                      <button
                        aria-label={`${displayName(wala, lang)}: ${t(lang, "qtyLess")}`}
                        className="min-h-12 min-w-12 rounded-md border border-ballpoint font-bold disabled:opacity-55"
                        disabled={!!block || entry?.status === "nagha" || qty - wala.qtyStepMilli <= 0}
                        onClick={() => props.confirmDay(wala, viewDate, qty - wala.qtyStepMilli)}
                      >
                        −
                      </button>
                      <span aria-live="polite" className="tabular min-w-10 text-center font-bold">
                        {formatQty(qty)}
                      </span>
                      <button
                        aria-label={`${displayName(wala, lang)}: ${t(lang, "qtyMore")}`}
                        disabled={!!block || entry?.status === "nagha"}
                        className="min-h-12 min-w-12 rounded-md border border-ballpoint font-bold disabled:opacity-55"
                        onClick={() => props.confirmDay(wala, viewDate, qty + wala.qtyStepMilli)}
                      >
                        +
                      </button>
                    </span>
                  )}
                  <button
                    disabled={!!block}
                    aria-label={`${displayName(wala, lang)}: ${CAME_VERB[lang][wala.preset]}`}
                    title={block ? dayBlockMessage(lang, block) : undefined}
                    onClick={() => props.confirmDay(wala, viewDate, qty)}
                    className="h-full min-h-12 w-full min-w-0 rounded-md bg-register px-3 py-2 text-sm leading-snug font-bold break-words text-paper disabled:opacity-55"
                  >
                    {CAME_VERB[lang][wala.preset]}
                  </button>
                  <button
                    disabled={viewDate > props.today || !scheduled}
                    aria-label={`${displayName(wala, lang)}: ${t(lang, "nagha")}`}
                    title={viewDate > props.today ? t(lang, "futureBlocked") : !scheduled ? t(lang, "offSchedule") : undefined}
                    onClick={() => props.markNagha(wala, viewDate)}
                    className="h-full min-h-12 w-full min-w-0 rounded-md border-2 border-margin px-3 py-2 text-sm leading-snug font-bold break-words text-margin disabled:opacity-55"
                  >
                    {t(lang, "nagha")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function WalayScreen({
  lang,
  state,
  onOpen,
  openSheet,
  update,
  showToast
}: {
  lang: Lang;
  state: AppState;
  onOpen: (id: string) => void;
  openSheet: (s: Sheet) => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  showToast: (m: string) => void;
}) {
  const active = state.walay.filter((w) => !w.archivedAt).sort((a, b) => a.sortOrder - b.sortOrder);
  const archived = state.walay.filter((w) => w.archivedAt);
  const [search, setSearch] = useState("");
  const [bandFrom, setBandFrom] = useState(addDays(todayLocal(), 1));
  const [bandTo, setBandTo] = useState(addDays(todayLocal(), 7));
  const query = search.trim().toLowerCase();
  const visible = query
    ? active.filter((w) => `${w.name} ${displayName(w, lang)} ${PRESET_NAMES[lang][w.preset]}`.toLowerCase().includes(query))
    : active;
  const move = (id: string, dir: -1 | 1) =>
    update((st) => {
      const ordered = st.walay.filter((w) => !w.archivedAt).sort((a, b) => a.sortOrder - b.sortOrder);
      const i = ordered.findIndex((w) => w.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= ordered.length) return st;
      const a = ordered[i]!;
      const b = ordered[j]!;
      return {
        ...st,
        walay: st.walay.map((w) =>
          w.id === a.id ? { ...w, sortOrder: b.sortOrder } : w.id === b.id ? { ...w, sortOrder: a.sortOrder } : w
        )
      };
    });
  return (
    <section>
      <h2 className="text-lg font-extrabold text-register">{t(lang, "walay")}</h2>
      {state.walay.length >= 100 && <p className="tabular mt-2 text-sm font-bold text-margin">100 / 100</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            disabled={state.walay.length >= 100}
            onClick={() => openSheet({ kind: "addWala", preset: p.id })}
            style={tintStyle(p.id)}
            className="flex min-h-12 items-center gap-1 rounded-full px-4 font-bold disabled:opacity-55"
          >
            <Plus size={16} aria-hidden />
            {PRESET_NAMES[lang][p.id]}
          </button>
        ))}
      </div>
      {active.length > 1 && (
        <label className="mt-4 flex items-center gap-2 mw-card px-3">
          <Search size={18} aria-hidden />
          <span className="sr-only">{t(lang, "searchWalay")}</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(lang, "searchWalay")}
            className="min-h-12 w-full bg-transparent outline-none"
          />
        </label>
      )}
      {active.length > 0 && (
        <div className="mt-4 mw-card p-3">
          <details>
            <summary className="flex min-h-12 cursor-pointer items-center font-extrabold text-ballpoint">{t(lang, "gharBand")}</summary>
          <p className="mt-1 text-sm">{t(lang, "gharBandHint")}</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-sm font-semibold">
              {t(lang, "from")}
              <input
                type="date"
                value={bandFrom}
                min={todayLocal()}
                onChange={(e) => setBandFrom(e.target.value)}
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-sm font-semibold">
              {t(lang, "to")}
              <input type="date" value={bandTo} min={bandFrom} onChange={(e) => setBandTo(e.target.value)} className={`${inputCls} mt-1`} />
            </label>
            <button
              className="min-h-12 rounded-md bg-ballpoint px-4 font-bold text-paper"
              onClick={() => {
                const result = bulkPlannedPause(state, bandFrom, bandTo, todayLocal());
                if (!result.applied) {
                  showToast(t(lang, "pauseRangeError"));
                  return;
                }
                update(() => result.state);
                showToast(
                  `${result.applied} ${t(lang, "gharBandDone")}${result.skipped ? ` · ${result.skipped} ${t(lang, "gharBandSkipped")}` : ""}`
                );
              }}
            >
              {t(lang, "apply")}
            </button>
          </div>
          </details>
        </div>
      )}
      {query && visible.length === 0 && <p className="mt-4 text-sm font-semibold">{t(lang, "noMatch")}</p>}
      {active.length === 0 && (
        <div className="ghost mt-6 rounded-md p-4">
          <p>{t(lang, "emptyWalay")}</p>
          <button
            className="mt-3 min-h-12 rounded-md bg-register px-4 font-bold text-paper"
            onClick={() => openSheet({ kind: "addWala", preset: "doodh" })}
          >
            {t(lang, "addWala")}
          </button>
        </div>
      )}
      <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
        {visible.map((wala) => {
          const Icon = ICONS[wala.preset];
          return (
            <li key={wala.id} className="mw-card p-4">
              <button onClick={() => onOpen(wala.id)} className="flex min-h-[72px] w-full items-center gap-3 text-start">
                <span className="mw-avatar" style={tintStyle(wala.preset)}>
                  <Icon size={26} aria-hidden />
                </span>
                <span className="flex-1">
                  <span className="block font-bold" dir="auto">
                    {displayName(wala, lang)}
                  </span>
                  <span className="mw-rate block text-sm text-ballpoint" dir="ltr">
                    {wala.rateType === "fixed"
                      ? `${formatRs(rateAt(wala, todayLocal()), state.hideAmounts)} ${t(lang, "perMonth")}`
                      : `${formatQty(wala.defaultQtyMilli)} ${unitLabelDisplay(wala.unitLabel, lang)} × ${formatRs(rateAt(wala, todayLocal()), state.hideAmounts)}`}
                  </span>
                </span>
                <ChevronRight className="flip-rtl" aria-hidden />
              </button>
              {!query && active.length > 1 && (
                <p className="mt-1 flex gap-1">
                  <button
                    aria-label={`${displayName(wala, lang)}: ${t(lang, "opMoveUp")}`}
                    className="min-h-12 min-w-12 rounded-md border border-register/50 font-bold disabled:opacity-55"
                    disabled={active[0]?.id === wala.id}
                    onClick={() => move(wala.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    aria-label={`${displayName(wala, lang)}: ${t(lang, "opMoveDown")}`}
                    className="min-h-12 min-w-12 rounded-md border border-register/50 font-bold disabled:opacity-55"
                    disabled={active[active.length - 1]?.id === wala.id}
                    onClick={() => move(wala.id, 1)}
                  >
                    ↓
                  </button>
                  {wala.whatsapp && (
                    <a
                      href={`tel:+${wala.whatsapp}`}
                      aria-label={`${displayName(wala, lang)}: ${t(lang, "callWala")}`}
                      className="flex min-h-12 items-center gap-1 rounded-md border border-register/50 px-3 font-bold text-register"
                    >
                      <Phone size={16} aria-hidden /> {t(lang, "callWala")}
                    </a>
                  )}
                </p>
              )}
              {openPause(wala) && (
                <p className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="stamp text-ballpoint">
                    {t(lang, "pausedSince")} {dateLabel(openPause(wala)!.from, lang)}
                  </span>
                  <button
                    className="flex min-h-12 items-center gap-1 font-bold text-register underline"
                    onClick={() => {
                      update((st) => ({ ...st, walay: st.walay.map((w) => (w.id === wala.id ? resumedWala(w, todayLocal()) : w)) }));
                      showToast(t(lang, "saved"));
                    }}
                  >
                    <Play size={16} aria-hidden /> {t(lang, "resumeWala")}
                  </button>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {archived.length > 0 && (
        <>
          <h3 className="mt-6 font-bold text-faint">{t(lang, "archived")}</h3>
          <ul className="mt-2 space-y-2">
            {archived.map((wala) => (
              <li key={wala.id} className="flex items-center justify-between rounded-md bg-paper p-3">
                <button className="min-h-12 font-semibold underline" onClick={() => onOpen(wala.id)} dir="auto">
                  {displayName(wala, lang)}
                </button>
                <button
                  aria-label={`${displayName(wala, lang)}: ${t(lang, "restore")}`}
                  className="min-h-12 font-bold text-register underline"
                  onClick={() => {
                    update((s) => ({
                      ...s,
                      walay: s.walay.map((w) => (w.id === wala.id ? restoredWala(w, todayLocal()) : w))
                    }));
                    showToast(t(lang, "restoredToast"));
                  }}
                >
                  {t(lang, "restore")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function WalaDetail({
  lang,
  today,
  state,
  walaId,
  update,
  onBack,
  openSheet,
  showToast
}: {
  lang: Lang;
  today: string;
  state: AppState;
  walaId: string;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  onBack: () => void;
  openSheet: (s: Sheet) => void;
  showToast: (m: string) => void;
}) {
  const wala = state.walay.find((w) => w.id === walaId);
  const startDay = billingStartDayOf(state);
  const [month, setMonth] = useState(() => periodOf(today, billingStartDayOf(state)));
  const prevDetailToday = useRef(today);
  useEffect(() => {
    const prev = prevDetailToday.current;
    if (prev === today) return;
    prevDetailToday.current = today;
    setMonth((m) => (m === periodOf(prev, billingStartDayOf(state)) ? periodOf(today, billingStartDayOf(state)) : m));
    setRangeFrom((d) => (d === prev ? today : d));
    setRangeTo((d) => (d === prev ? today : d));
  }, [today]);
  const bill = useMemo(() => computeBill(state, walaId, month, today), [state, walaId, month, today]);
  const entryMap = useMemo(
    () => new Map(state.entries.filter((e) => e.walaId === walaId).map((e) => [e.date, e])),
    [state.entries, walaId]
  );
  const [rangeFrom, setRangeFrom] = useState(today);
  const [rangeTo, setRangeTo] = useState(today);
  const [pauseFrom, setPauseFrom] = useState(addDays(today, 1));
  const [pauseTo, setPauseTo] = useState(addDays(today, 7));
  // Calendar roving tabindex: one tab stop for the whole grid,
  // arrow keys move by day/week (RTL-aware), Home/End by week.
  const [focusDate, setFocusDate] = useState(today);
  const calRef = useRef<HTMLDivElement>(null);
  const calFocusPending = useRef(false);
  useEffect(() => {
    if (!calFocusPending.current) return;
    calFocusPending.current = false;
    calRef.current?.querySelector<HTMLElement>(`[data-cal-date="${focusDate}"]`)?.focus();
  }, [focusDate, month]);
  if (!wala)
    return (
      <div className="ghost rounded-md p-4">
        <p>{t(lang, "walaNotFound")}</p>
        <button className="mt-3 min-h-12 rounded-md bg-register px-4 font-bold text-paper" onClick={onBack}>
          {t(lang, "back")}
        </button>
      </div>
    );
  const firstWeekday = weekday(periodStart(month, startDay));
  const cells: (string | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...eachDate(periodStart(month, startDay), periodEnd(month, startDay))
  ];
  const entryFor = (date: string) => entryMap.get(date);
  return (
    <section>
      <button onClick={onBack} className="flex min-h-12 items-center gap-1 font-bold text-ballpoint">
        <ChevronLeft className="flip-rtl" aria-hidden />
        {t(lang, "back")}
      </button>
      <h2 className="text-xl font-extrabold text-register" dir="auto">
        {displayName(wala, lang)}
      </h2>
      <p className="mw-rate text-sm text-ballpoint" dir="ltr">
        {wala.rateType === "fixed"
          ? `${formatRs(rateAt(wala, today), state.hideAmounts)} ${t(lang, "perMonth")}`
          : `${formatQty(wala.defaultQtyMilli)} ${unitLabelDisplay(wala.unitLabel, lang)} × ${formatRs(rateAt(wala, today), state.hideAmounts)}`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="min-h-12 rounded-md bg-register px-3 font-bold text-paper" onClick={() => openSheet({ kind: "money", walaId })}>
          {t(lang, "paisay")}
        </button>
        <button
          className="min-h-12 flex-[1_1_4.5rem] rounded-md border border-ballpoint px-3 py-2 leading-snug font-bold break-words text-ballpoint"
          onClick={() => openSheet({ kind: "rate", walaId })}
        >
          {t(lang, "nayaRate")}
        </button>
        <button
          className="min-h-12 rounded-md border border-register px-3 font-bold"
          onClick={() => openSheet({ kind: "editWala", walaId })}
        >
          {t(lang, "editWala")}
        </button>
        <button
          className="min-h-12 rounded-md bg-register px-3 font-bold text-paper"
          onClick={() => openSheet({ kind: "share", walaId, month })}
        >
          {t(lang, "bhejein")}
        </button>
        {!wala.archivedAt &&
          (openPause(wala) ? (
            <button
              className="flex min-h-12 items-center gap-1 rounded-md border-2 border-ballpoint px-3 font-bold text-ballpoint"
              onClick={() => {
                update((st) => ({ ...st, walay: st.walay.map((w) => (w.id === walaId ? resumedWala(w, today) : w)) }));
                showToast(t(lang, "saved"));
              }}
            >
              <Play size={16} aria-hidden /> {t(lang, "resumeWala")}
            </button>
          ) : (
            <button
              className="flex min-h-12 items-center gap-1 rounded-md border-2 border-ballpoint px-3 font-bold text-ballpoint"
              onClick={() => {
                const hasToday = state.entries.some((e) => e.walaId === walaId && e.date === today);
                const from = hasToday ? addDays(today, 1) : today;
                update((st) => ({ ...st, walay: st.walay.map((w) => (w.id === walaId ? pausedWala(w, from) : w)) }));
                showToast(t(lang, "saved"));
              }}
            >
              <Pause size={16} aria-hidden /> {t(lang, "pauseWala")}
            </button>
          ))}
      </div>
      {openPause(wala) && (
        <p className="mt-2 text-sm font-semibold text-ballpoint">
          <span className="stamp text-ballpoint">{t(lang, "paused")}</span> {t(lang, "pausedSince")}{" "}
          {dateLabel(openPause(wala)!.from, lang)}. {t(lang, "pauseNote")} {wala.rateType === "fixed" ? t(lang, "pauseFixedNote") : ""}
        </p>
      )}
      {(wala.pauses ?? []).filter((x) => x.from > today).length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-ballpoint">
          <span className="stamp text-ballpoint">{t(lang, "pausePlanned")}</span>
          {(wala.pauses ?? [])
            .filter((x) => x.from > today)
            .map((x) => `${dateLabel(x.from, lang)} – ${x.to ? dateLabel(x.to, lang) : "…"}`)
            .join(" · ")}
          <button
            className="min-h-12 font-bold text-margin underline"
            onClick={() => {
              update((st) => ({ ...st, walay: st.walay.map((w) => (w.id === walaId ? cancelPauseFrom(w, addDays(today, 1)) : w)) }));
              showToast(t(lang, "saved"));
            }}
          >
            {t(lang, "cancelPause")}
          </button>
        </p>
      )}
      {!wala.archivedAt && (
        <div className="mt-3 mw-card p-3">
          <details>
            <summary className="flex min-h-12 cursor-pointer items-center font-extrabold text-ballpoint">{t(lang, "plannedPause")}</summary>
          <p className="mt-1 text-sm">{t(lang, "plannedPauseHint")}</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-sm font-semibold">
              {t(lang, "from")}
              <input
                type="date"
                value={pauseFrom}
                min={today}
                onChange={(e) => setPauseFrom(e.target.value)}
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-sm font-semibold">
              {t(lang, "to")}
              <input
                type="date"
                value={pauseTo}
                min={pauseFrom}
                onChange={(e) => setPauseTo(e.target.value)}
                className={`${inputCls} mt-1`}
              />
            </label>
            <button
              className="min-h-12 rounded-md bg-ballpoint px-4 font-bold text-paper"
              onClick={() => {
                const next = plannedPauseWala(wala, pauseFrom, pauseTo, today, state.entries);
                if (next === wala) {
                  showToast(t(lang, "pauseRangeError"));
                  return;
                }
                update((st) => ({ ...st, walay: st.walay.map((w) => (w.id === walaId ? next : w)) }));
                showToast(t(lang, "saved"));
              }}
            >
              {t(lang, "apply")}
            </button>
            {wala.whatsapp && (
              <a
                href={`tel:+${wala.whatsapp}`}
                className="flex min-h-12 items-center gap-1 rounded-md border border-register px-3 font-bold text-register"
              >
                <Phone size={16} aria-hidden /> {t(lang, "callWala")}
              </a>
            )}
          </div>
          </details>
          {wala.preset === "paani" && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="font-bold">{t(lang, "bottlesAtHome")}</span>
              <span className="flex items-center gap-1" dir="ltr">
                <button
                  aria-label={`${t(lang, "bottlesAtHome")}: −`}
                  className="min-h-12 min-w-12 rounded-md border border-ballpoint font-bold disabled:opacity-55"
                  disabled={!(wala.bottlesAtHome ?? 0)}
                  onClick={() =>
                    update((st) => ({
                      ...st,
                      walay: st.walay.map((w) => (w.id === walaId ? { ...w, bottlesAtHome: Math.max(0, (w.bottlesAtHome ?? 0) - 1) } : w))
                    }))
                  }
                >
                  −
                </button>
                <span aria-live="polite" className="tabular min-w-10 text-center text-lg font-extrabold">
                  {wala.bottlesAtHome ?? 0}
                </span>
                <button
                  aria-label={`${t(lang, "bottlesAtHome")}: +`}
                  className="min-h-12 min-w-12 rounded-md border border-ballpoint font-bold"
                  onClick={() =>
                    update((st) => ({
                      ...st,
                      walay: st.walay.map((w) =>
                        w.id === walaId ? { ...w, bottlesAtHome: Math.min(1000, (w.bottlesAtHome ?? 0) + 1) } : w
                      )
                    }))
                  }
                >
                  +
                </button>
              </span>
              <span className="text-sm text-faint">{t(lang, "bottleHint")}</span>
            </div>
          )}
        </div>
      )}

      <div className="mt-5 flex items-center justify-between">
        <button
          aria-label={t(lang, "prevMonth")}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          onClick={() => setMonth(addMonths(month, -1) < "2020-01" ? month : addMonths(month, -1))}
        >
          <ChevronLeft className="flip-rtl" aria-hidden />
        </button>
        <h3 className="min-w-0 flex-1 break-words text-center font-extrabold">
          {periodLabel(month, startDay, lang)} · {t(lang, "calendar")}
        </h3>
        <button
          aria-label={t(lang, "nextMonth")}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          onClick={() => setMonth(addMonths(month, 1) > addMonths(periodOf(today, startDay), 12) ? month : addMonths(month, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      <div
        className="weekday mt-2 grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-ballpoint"
        dir={lang === "ur" ? "rtl" : "ltr"}
        aria-hidden
      >
        {(lang === "ur"
          ? ["اتوار", "پیر", "منگل", "بدھ", "جمعرات", "جمعہ", "ہفتہ"]
          : lang === "en"
            ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
            : ["Itw", "Peer", "Mang", "Budh", "Jume", "Juma", "Haft"]
        ).map((d) => (
          <span key={d} className="min-w-0 break-words">
            {d}
          </span>
        ))}
      </div>
      <div
        ref={calRef}
        className="mt-1 grid grid-cols-7 gap-1"
        dir={lang === "ur" ? "rtl" : "ltr"}
        onKeyDown={(e) => {
          const rtl = lang === "ur";
          const delta =
            e.key === "ArrowRight"
              ? rtl
                ? -1
                : 1
              : e.key === "ArrowLeft"
                ? rtl
                  ? 1
                  : -1
                : e.key === "ArrowDown"
                  ? 7
                  : e.key === "ArrowUp"
                    ? -7
                    : e.key === "Home"
                      ? -weekday(focusDate)
                      : e.key === "End"
                        ? 6 - weekday(focusDate)
                        : null;
          if (delta === null) return;
          e.preventDefault();
          const target = addDays(focusDate, delta);
          calFocusPending.current = true;
          if (periodOf(target, startDay) !== month) setMonth(periodOf(target, startDay));
          setFocusDate(target);
        }}
      >
        {cells.map((date, i) =>
          date === null ? (
            <span key={`x${i}`} />
          ) : (
            (() => {
              const e = entryFor(date);
              const scheduled = isScheduled(wala, date);
              const paused = isPausedOn(wala, date);
              const khali = scheduled && !e && date < today;
              return (
                <button
                  key={date}
                  data-cal-date={date}
                  tabIndex={
                    date === focusDate || (periodOf(focusDate, startDay) !== month && date === periodStart(month, startDay)) ? 0 : -1
                  }
                  onFocus={() => setFocusDate(date)}
                  onClick={() => openSheet({ kind: "day", walaId, date })}
                  aria-label={`${displayName(wala, lang)}: ${dateLabel(date, lang)}${date === today ? `, ${t(lang, "aaj")}` : ""} ${paused ? t(lang, "paused") : e ? t(lang, e.status) : khali ? t(lang, "khali") : date > today ? t(lang, "futureBlocked") : scheduled ? t(lang, "scheduled") : t(lang, "offSchedule")}`}
                  className={`flex min-h-12 flex-col items-center justify-center rounded-md border text-sm font-semibold ${date === today ? "ring-2 ring-margin ring-offset-1 ring-offset-paper" : ""} ${
                    paused
                      ? "border-transparent bg-[#e0eef8] text-[#1d4e79]"
                      : e?.status === "aaya"
                        ? "border-transparent bg-[#e3f0e8] font-extrabold text-[#17573a]"
                        : e?.status === "nagha"
                          ? "border-transparent bg-[#f9e6e1] text-[#b23a2a]"
                          : khali
                            ? "border-dashed border-ballpoint bg-surface text-ballpoint"
                            : "border-rule bg-surface text-faint"
                  }`}
                >
                  {Number(date.slice(8, 10))}
                  <span className="flex h-3 items-center justify-center" aria-hidden>
                    {paused ? (
                      <Pause size={11} />
                    ) : e?.status === "aaya" ? (
                      <Check size={12} />
                    ) : e?.status === "nagha" ? (
                      <X size={12} />
                    ) : khali ? (
                      "·"
                    ) : (
                      ""
                    )}
                  </span>
                </button>
              );
            })()
          )
        )}
      </div>
      {bill && bill.khaliDays > 0 && (
        <button
          className="mt-3 min-h-12 w-full rounded-md border-2 border-ballpoint font-bold text-ballpoint"
          onClick={() => {
            update((s) => ({ ...s, entries: fillBlankEntries(s, wala, bill.khaliDates) }));
            showToast(t(lang, "saved"));
          }}
        >
          {t(lang, "fixBlanks")} ({bill.khaliDays})
        </button>
      )}
      <div className="mt-4 rounded-md bg-paper p-4">
        <h3 className="font-extrabold">{t(lang, "rangeNagha")}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-sm font-semibold">
            {t(lang, "from")}
            <input
              type="date"
              value={rangeFrom}
              onChange={(e) => setRangeFrom(e.target.value)}
              className="mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-2"
            />
          </label>
          <label className="text-sm font-semibold">
            {t(lang, "to")}
            <input
              type="date"
              value={rangeTo}
              onChange={(e) => setRangeTo(e.target.value)}
              className="mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-2"
            />
          </label>
        </div>
        <button
          className="mt-3 min-h-12 w-full rounded-md border-2 border-margin font-bold text-margin"
          onClick={() => {
            const rangeBlock = rangeNaghaBlock(rangeFrom, rangeTo, today);
            if (rangeBlock) {
              showToast(
                t(
                  lang,
                  rangeBlock === "missing"
                    ? "rangeMissingDate"
                    : rangeBlock === "reversed"
                      ? "rangeReversed"
                      : rangeBlock === "future"
                        ? "futureBlocked"
                        : "rangeTooLong"
                )
              );
              return;
            }
            update((s) => {
              let entries = s.entries.filter(
                (e) => !(e.walaId === walaId && e.date >= rangeFrom && e.date <= rangeTo && isScheduled(wala, e.date))
              );
              let d = rangeFrom;
              const rangeEnd = rangeTo > today ? today : rangeTo;
              while (d <= rangeEnd) {
                if (isScheduled(wala, d)) entries = [...entries, { walaId, date: d, status: "nagha" as const }];
                d = addDays(d, 1);
              }
              return { ...s, entries };
            });
            showToast(t(lang, "saved"));
          }}
        >
          {t(lang, "apply")}
        </button>
      </div>
      {bill && <BillCard lang={lang} wala={wala} bill={bill} hide={state.hideAmounts} />}
      {state.money.filter((m) => m.walaId === walaId).length > 0 && (
        <div className="mt-4 rounded-md bg-paper p-4">
          <h3 className="font-extrabold">{t(lang, "paisay")}</h3>
          <ul className="mt-2 space-y-2">
            {state.money
              .filter((m) => m.walaId === walaId)
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="tabular min-w-0 flex-[1_1_12rem]">
                    {moneyLine(m, lang, state.hideAmounts)} · {periodLabel(m.appliesToMonth, startDay, lang)}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    <button
                      className="min-h-12 rounded-md border border-register/60 px-2 font-bold text-register"
                      onClick={() => openSheet({ kind: "money", walaId, editId: m.id })}
                    >
                      {t(lang, "editEntry")}
                    </button>
                    <button
                      className="min-h-12 rounded-md border border-ballpoint/60 px-2 font-bold text-ballpoint"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(receiptText(wala, m, lang, state.hideAmounts, startDay));
                          showToast(t(lang, "copied"));
                        } catch {
                          showToast(t(lang, "copyFail"));
                        }
                      }}
                    >
                      {t(lang, "receipt")}
                    </button>
                    <button
                      aria-label={`${t(lang, "deleteEntry")}: ${dateLabel(m.date, lang)}, ${formatRs(m.amountPaisa, state.hideAmounts)}`}
                      className="flex min-h-12 min-w-12 items-center justify-center text-margin"
                      onClick={() => {
                        update((s) => ({ ...s, money: s.money.filter((x) => x.id !== m.id) }));
                        showToast(t(lang, "deletedEntryToast"));
                      }}
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function BillCard({ lang, wala, bill, hide }: { lang: Lang; wala: Wala; bill: Bill; hide: boolean }) {
  return (
    <div className="mt-4 rounded-md border-2 border-register/70 bg-paper p-4">
      <div className="flex items-start justify-between">
        <h3 className="font-extrabold text-register">
          <span dir="auto">{displayName(wala, lang)}</span> · {periodLabel(bill.month, bill.billingStartDay, lang)}
        </h3>
        <span
          className="urdu seal inline-flex -rotate-6 items-center justify-center rounded-full border-2 border-margin text-lg font-normal text-margin"
          lang="ur"
          aria-hidden
        >
          م
        </span>
      </div>
      <div className="tabular mt-2 space-y-1 text-sm">
        {wala.rateType === "fixed" ? (
          <p>
            {t(lang, "fixedMonth")}: {formatRs(bill.fixedPaisa, hide)}
          </p>
        ) : (
          bill.segments.map((seg) => (
            <p key={`${seg.fromDate}-${seg.ratePaisa}`} dir="ltr" className="mw-rate">
              {formatQty(seg.qtyMilli)} {unitLabelDisplay(wala.unitLabel, lang)} ({seg.days} {t(lang, seg.days === 1 ? "dayOne" : "days")},{" "}
              {formatRs(seg.ratePaisa, hide)}): {formatRs(seg.amountPaisa, hide)}
            </p>
          ))
        )}
        <p>
          {t(lang, "aaya")} {bill.aayaDays} · {t(lang, "nagha")} {bill.naghaDays} · {t(lang, "khali")} {bill.khaliDays}
          {bill.pausedDays > 0 ? ` · ${t(lang, "paused")} ${bill.pausedDays}` : ""} /{" "}
          {bill.aayaDays + bill.naghaDays + bill.khaliDays + bill.pausedDays}
        </p>
        {bill.fixedPausedDays > 0 && (
          <p>
            {t(lang, "paused")}: {bill.fixedPausedDays} {t(lang, bill.fixedPausedDays === 1 ? "dayOne" : "days")} ·{" "}
            {formatRs(bill.fixedFullPaisa, hide)} → {formatRs(bill.fixedPaisa, hide)}
          </p>
        )}
        {bill.bonusPaisa > 0 && (
          <p>
            {t(lang, "bonus")}: +{formatRs(bill.bonusPaisa, hide)}
          </p>
        )}
        <p className="font-bold">
          {t(lang, "kul")}: {formatRs(bill.kulPaisa, hide)}
        </p>
        {bill.pichlaBaqiPaisa !== 0 && (
          <p>
            {t(lang, "pichlaBaqi")}: {formatRs(bill.pichlaBaqiPaisa, hide)}
          </p>
        )}
        {bill.advancePaisa > 0 && (
          <p>
            {t(lang, "advance")}: {formatRs(bill.advancePaisa, hide)}
          </p>
        )}
        {bill.paymentPaisa > 0 && (
          <p>
            {t(lang, "adaigi")}: {formatRs(bill.paymentPaisa, hide)}
          </p>
        )}
        {bill.diyePaisa > 0 && bill.advancePaisa > 0 && bill.paymentPaisa > 0 && (
          <p>
            {t(lang, "diye")}: {formatRs(bill.diyePaisa, hide)}
          </p>
        )}
        {bill.katautiPaisa > 0 && (
          <p>
            {t(lang, "katauti")}: {formatRs(bill.katautiPaisa, hide)}
          </p>
        )}
      </div>
      <p className="mt-3 text-lg font-extrabold text-register">
        {bill.baqiPaisa < 0 ? `${t(lang, negativeBaqiLabelKey(bill))}: ` : `${t(lang, "baqi")}: `}
        <span
          className="inline-flex min-w-14 -rotate-2 items-center justify-center rounded-[50%] border-[3px] border-margin px-4 py-1 text-2xl font-extrabold tabular"
          dir="ltr"
        >
          {formatRs(Math.abs(bill.baqiPaisa), hide)}
        </span>
      </p>
    </div>
  );
}

function MahinaScreen({
  lang,
  today,
  state,
  viewMonth,
  setViewMonth,
  openSheet,
  update,
  showToast
}: {
  lang: Lang;
  today: string;
  state: AppState;
  viewMonth: string;
  setViewMonth: (m: string) => void;
  openSheet: (s: Sheet) => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  showToast: (m: string) => void;
}) {
  const allBills = useMemo(() => {
    const byId = computeBills(state, viewMonth, today);
    return [...state.walay]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((wala) => ({ wala, bill: byId.get(wala.id) ?? null }))
      .filter((x) => x.bill);
  }, [state, viewMonth, today]);
  const bills = allBills.filter(
    (x) => !x.wala.archivedAt || (x.bill?.baqiPaisa ?? 0) !== 0 || (x.wala.closedMonths ?? []).includes(viewMonth)
  );
  const totals = allBills.reduce(
    (acc, { bill }) => ({
      kul: acc.kul + (bill?.kulPaisa ?? 0),
      diye: acc.diye + (bill?.diyePaisa ?? 0),
      katauti: acc.katauti + (bill?.katautiPaisa ?? 0),
      baqi: acc.baqi + (bill?.baqiPaisa ?? 0),
      khali: acc.khali + (bill?.khaliDays ?? 0),
      pichla: acc.pichla + (bill?.pichlaBaqiPaisa ?? 0)
    }),
    { kul: 0, diye: 0, katauti: 0, baqi: 0, khali: 0, pichla: 0 }
  );
  void update;
  const startDay = billingStartDayOf(state);
  const currentPeriod = periodOf(today, startDay);
  return (
    <section className="mahina-screen">
      <div className="print-summary hidden print:block">
        <h2 className="text-lg font-extrabold text-register">
          {t(lang, "printSummary")} · {periodLabel(viewMonth, startDay, lang)}
        </h2>
        {viewMonth === currentPeriod && <p className="mt-1 text-sm font-semibold">{t(lang, "abhiTak")}</p>}
        <div className="tabular mt-3 space-y-1 text-sm">
          <p>
            {t(lang, "kul")}: {formatRs(totals.kul, state.hideAmounts)}
          </p>
          <p>
            {t(lang, "diye")}: {formatRs(totals.diye, state.hideAmounts)}
          </p>
          <p>
            {t(lang, "katauti")}: {formatRs(totals.katauti, state.hideAmounts)}
          </p>
          <p>
            {t(lang, "pichlaBaqi")}: {formatRs(totals.pichla, state.hideAmounts)}
          </p>
          <p className="font-extrabold">
            {totals.baqi < 0
              ? t(
                  lang,
                  negativeBaqiLabelKey({
                    diyePaisa: totals.diye,
                    katautiPaisa: totals.katauti,
                    pichlaBaqiPaisa: totals.pichla,
                    kulPaisa: totals.kul
                  })
                )
              : t(lang, "baqi")}
            : {formatRs(Math.abs(totals.baqi), state.hideAmounts)}
          </p>
          {totals.khali > 0 && (
            <p>
              {totals.khali} {t(lang, totals.khali === 1 ? "blankWarnOne" : "blankWarn")}
            </p>
          )}
        </div>
        <ul className="tabular mt-4 space-y-2 text-sm">
          {allBills.map(
            ({ wala, bill }) =>
              bill && (
                <li key={wala.id} className="border-b border-register/60 pb-2">
                  <span className="font-bold" dir="auto">
                    {displayName(wala, lang)}
                  </span>
                  {": "}
                  {t(lang, "kul")} {formatRs(bill.kulPaisa, state.hideAmounts)} · {t(lang, "diye")}{" "}
                  {formatRs(bill.diyePaisa, state.hideAmounts)} · {t(lang, "baqi")} {formatRs(bill.baqiPaisa, state.hideAmounts)}
                  {bill.khaliDays > 0 && (
                    <>
                      {" "}
                      · {bill.khaliDays} {t(lang, "khali")}
                    </>
                  )}
                </li>
              )
          )}
        </ul>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          aria-label={t(lang, "prevMonth")}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          onClick={() => setViewMonth(addMonths(viewMonth, -1) < "2020-01" ? viewMonth : addMonths(viewMonth, -1))}
        >
          <ChevronLeft className="flip-rtl" aria-hidden />
        </button>
        <h2 className="min-w-0 flex-1 px-1 text-center text-[15px] font-extrabold break-words text-register sm:text-lg">
          {periodLabel(viewMonth, startDay, lang)}
        </h2>
        <button
          aria-label={t(lang, "nextMonth")}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-register/70"
          onClick={() => setViewMonth(addMonths(viewMonth, 1) > addMonths(currentPeriod, 12) ? viewMonth : addMonths(viewMonth, 1))}
        >
          <ChevronRight className="flip-rtl" aria-hidden />
        </button>
      </div>
      {viewMonth === currentPeriod && bills.length > 0 && <p className="mt-2 text-sm font-semibold text-ballpoint">{t(lang, "abhiTak")}</p>}
      {viewMonth > currentPeriod && (
        <p role="alert" className="mt-2 rounded-md border border-margin/50 p-3 text-sm font-bold text-margin">
          {t(lang, "shareFuture")}
        </p>
      )}
      {bills.length > 0 && (
        <>
          <div className="tabular mt-4">
            {(
              [
                [t(lang, "kul"), totals.kul],
                [t(lang, "diye"), totals.diye],
                [t(lang, "katauti"), totals.katauti],
                [t(lang, "pichlaBaqi"), totals.pichla]
              ] as [string, number][]
            ).map(([label, value]) => (
              <p key={label} className="flex items-baseline justify-between border-b border-register/60 py-1">
                <span className="text-sm text-ballpoint">{label}</span>
                <span className="font-bold" dir="ltr">
                  {formatRs(value, state.hideAmounts)}
                </span>
              </p>
            ))}
            <p className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-lg font-extrabold text-register">
                {totals.baqi < 0
                  ? t(
                      lang,
                      negativeBaqiLabelKey({
                        diyePaisa: totals.diye,
                        katautiPaisa: totals.katauti,
                        pichlaBaqiPaisa: totals.pichla,
                        kulPaisa: totals.kul
                      })
                    )
                  : t(lang, "baqi")}
              </span>
              <span
                dir="ltr"
                className="inline-flex -rotate-2 items-center justify-center rounded-[50%] border-[3px] border-margin px-4 py-1 text-2xl font-extrabold"
              >
                {formatRs(Math.abs(totals.baqi), state.hideAmounts)}
              </span>
            </p>
          </div>
          {totals.khali > 0 && (
            <p className="mt-3 rounded-md border border-dashed border-ballpoint bg-paper p-3 text-sm">
              {totals.khali} {t(lang, totals.khali === 1 ? "blankWarnOne" : "blankWarn")}
            </p>
          )}
          {totals.baqi > 0 && (
            <p role="status" className="mt-3 rounded-md border-2 border-margin/60 p-3 text-sm font-bold text-margin">
              {[`${t(lang, "dueBaqi")}: ${formatRs(totals.baqi, state.hideAmounts)}`]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2 print:hidden">
            <button
              className="min-h-12 flex-[1_1_10rem] rounded-md border border-register px-3 font-bold text-register"
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob(
                    [
                      monthCsv(
                        state,
                        viewMonth,
                        today,
                        [...state.walay].sort((a, b) => a.sortOrder - b.sortOrder)
                      )
                    ],
                    { type: "text/csv" }
                  )
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = `monthly-walay-${viewMonth}.csv`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              {t(lang, "csvExport")}
            </button>
            <button
              className="flex min-h-12 flex-[1_1_10rem] items-center justify-center gap-2 rounded-md border border-ballpoint px-3 font-bold text-ballpoint"
              onClick={() => window.print()}
            >
              <Printer size={16} aria-hidden /> {t(lang, "printBill")}
            </button>
          </div>
        </>
      )}
      {bills.length > 0 &&
        (() => {
          const glance = baqiList(
            bills.flatMap(({ wala, bill }) =>
              bill
                ? [
                    {
                      walaId: wala.id,
                      baqiPaisa: bill.baqiPaisa,
                      sent: wala.sentMonths.includes(viewMonth),
                      closed: (wala.closedMonths ?? []).includes(viewMonth)
                    }
                  ]
                : []
            )
          );
          if (!glance.rows.length) return null;
          const byId = new Map(bills.map(({ wala }) => [wala.id, wala]));
          return (
            <section aria-label={t(lang, "operatorNazara")} className="mt-4 rounded-md border border-ballpoint/60 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-extrabold text-ballpoint">{t(lang, "operatorNazara")}</h3>
                <span className="tabular font-bold" dir="ltr">
                  {formatRs(glance.totalPositivePaisa, state.hideAmounts)}
                </span>
              </div>
              <p className="mt-1 text-sm">{t(lang, "operatorHint")}</p>
              <ol className="tabular mt-2 space-y-1 text-sm">
                {glance.rows.map((row) => (
                  <li key={row.walaId} className="flex items-baseline justify-between gap-2 border-b border-register/40 py-1">
                    <span dir="auto">
                      {displayName(byId.get(row.walaId)!, lang)}
                      {row.sent && <span className="stamp ms-2 text-register">{t(lang, "sent")}</span>}
                      {row.closed && <span className="stamp ms-2 text-margin">{t(lang, "mahinaBandShuda")}</span>}
                    </span>
                    <span dir="ltr" className="font-bold">
                      {formatRs(row.baqiPaisa, state.hideAmounts)}
                    </span>
                  </li>
                ))}
              </ol>
              <button
                className="mt-3 min-h-12 rounded-md border border-ballpoint px-3 font-bold text-ballpoint"
                onClick={async () => {
                  const text = [
                    `${t(lang, "operatorNazara")} · ${periodLabel(viewMonth, startDay, lang)}`,
                    ...glance.rows.map(
                      (row) => `${displayName(byId.get(row.walaId)!, lang)}: ${formatRs(row.baqiPaisa, state.hideAmounts)}`
                    )
                  ].join("\n");
                  try {
                    await navigator.clipboard.writeText(text);
                    showToast(t(lang, "copied"));
                  } catch {
                    showToast(t(lang, "copyFail"));
                  }
                }}
              >
                {t(lang, "operatorCopy")}
              </button>
              <p className="mt-2 text-xs text-faint">{t(lang, "operatorNote")}</p>
            </section>
          );
        })()}
      <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
        {bills.map(
          ({ wala, bill }) =>
            bill && (
              <li key={wala.id} className="flex h-full flex-col mw-card p-3">
                <div className="flex min-h-8 flex-wrap items-start justify-between gap-2">
                  <span className="font-bold" dir="auto">
                    {displayName(wala, lang)}
                  </span>
                  {wala.archivedAt && <span className="stamp text-faint">{t(lang, "archived")}</span>}
                  {openPause(wala) && <span className="stamp text-ballpoint">{t(lang, "paused")}</span>}
                  {wala.sentMonths.includes(viewMonth) && <span className="stamp text-register">{t(lang, "sent")}</span>}
                  {(wala.closedMonths ?? []).includes(viewMonth) && <span className="stamp text-margin">{t(lang, "mahinaBandShuda")}</span>}
                </div>
                <div className="tabular mt-1 grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="block text-xs text-ballpoint">{t(lang, "kul")}</span>
                    <span className="block font-semibold whitespace-nowrap" dir="ltr">
                      {formatRs(bill.kulPaisa, state.hideAmounts)}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs text-ballpoint">{t(lang, "diye")}</span>
                    <span className="block font-semibold whitespace-nowrap" dir="ltr">
                      {formatRs(bill.diyePaisa, state.hideAmounts)}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs text-ballpoint">{t(lang, "baqi")}</span>
                    <strong
                      className={`block text-base font-extrabold whitespace-nowrap ${bill.baqiPaisa < 0 ? "text-register" : "text-margin"}`}
                      dir="ltr"
                    >
                      {formatRs(bill.baqiPaisa, state.hideAmounts)}
                    </strong>
                  </span>
                </div>
                <p className="min-h-5 text-xs text-ballpoint">
                  {bill.khaliDays > 0 || bill.pausedDays > 0
                    ? `${bill.khaliDays ? `${bill.khaliDays} ${t(lang, "khali")}` : ""}${bill.khaliDays && bill.pausedDays ? " · " : ""}${bill.pausedDays ? `${bill.pausedDays} ${t(lang, "paused")}` : ""}`
                    : "\u00a0"}
                </p>
                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <button
                    aria-label={`${displayName(wala, lang)}: ${t(lang, "bhejein")}`}
                    className="flex min-h-12 min-w-0 flex-[2_1_7rem] items-center justify-center gap-1 rounded-md bg-register px-3 py-2 leading-snug font-bold break-words text-paper"
                    onClick={() => openSheet({ kind: "share", walaId: wala.id, month: viewMonth })}
                  >
                    <Share2 size={16} aria-hidden />
                    {t(lang, "bhejein")}
                  </button>
                  <button
                    aria-label={`${displayName(wala, lang)}: ${t(lang, (wala.closedMonths ?? []).includes(viewMonth) ? "mahinaKholein" : "mahinaBand")}`}
                    disabled={viewMonth > currentPeriod || viewMonth < periodOf(wala.startDate, startDay)}
                    title={
                      viewMonth > currentPeriod
                        ? t(lang, "shareFuture")
                        : viewMonth < periodOf(wala.startDate, startDay)
                          ? t(lang, "shareBeforeStart")
                          : undefined
                    }
                    className="min-h-12 flex-[1_1_7rem] rounded-md border border-margin px-3 py-2 leading-snug font-bold break-words text-margin disabled:opacity-55"
                    onClick={() => {
                      const closed = (wala.closedMonths ?? []).includes(viewMonth);
                      update((st) => ({
                        ...st,
                        walay: st.walay.map((w) => (w.id === wala.id ? { ...w, closedMonths: toggledClosedMonths(w, viewMonth) } : w))
                      }));
                      showToast(t(lang, closed ? "mahinaKholein" : "mahinaBandShuda"));
                    }}
                  >
                    {t(lang, (wala.closedMonths ?? []).includes(viewMonth) ? "mahinaKholein" : "mahinaBand")}
                  </button>
                  <button
                    aria-label={`${displayName(wala, lang)}: ${t(lang, "adaigi")}`}
                    className="min-h-12 flex-[1_1_4.5rem] rounded-md border border-ballpoint px-3 py-2 leading-snug font-bold break-words text-ballpoint"
                    onClick={() => openSheet({ kind: "money", walaId: wala.id, month: viewMonth })}
                  >
                    {t(lang, "adaigi")}
                  </button>
                </div>
              </li>
            )
        )}
      </ul>
      {bills.length === 0 && (
        <div className="ghost mt-6 rounded-md p-4">
          <p>{t(lang, state.walay.length === 0 ? "emptyWalay" : "emptyMahina")}</p>
          <button
            className="mt-3 min-h-12 rounded-md bg-register px-4 font-bold text-paper"
            onClick={() => openSheet({ kind: "addWala", preset: "doodh" })}
          >
            {t(lang, "addWala")}
          </button>
        </div>
      )}
    </section>
  );
}

function PinSettings({
  lang,
  demo,
  pinRecord,
  savePinRecord,
  lockNow,
  showToast
}: {
  lang: Lang;
  demo: boolean;
  pinRecord: PinRecord | null;
  savePinRecord: (record: PinRecord | null) => void;
  lockNow: () => void;
  showToast: (m: string) => void;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 8);
  const save = async () => {
    if (busy) return;
    if (!validPin(next)) return setError(t(lang, "pinInvalid"));
    if (next !== confirm) return setError(t(lang, "pinMismatch"));
    setBusy(true);
    try {
      if (pinRecord && !(await verifyPin(pinRecord, current))) {
        setError(t(lang, "pinWrong"));
        return;
      }
      const code = makeRecoveryCode();
      savePinRecord(await createPinRecord(next, code));
      setRecoveryCode(code);
      setCurrent("");
      setNext("");
      setConfirm("");
      setError("");
      showToast(t(lang, "pinSaved"));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!pinRecord || busy) return;
    setBusy(true);
    try {
      if (!(await verifyPin(pinRecord, current))) {
        setError(t(lang, "pinWrong"));
        return;
      }
      savePinRecord(null);
      setRecoveryCode("");
      setCurrent("");
      setError("");
      showToast(t(lang, "pinRemoved"));
    } finally {
      setBusy(false);
    }
  };
  const input = "mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3";
  return (
    <section aria-label={t(lang, "pinTitle")} className="space-y-3 mw-card p-4">
      <h3 className="flex items-center gap-2 font-extrabold text-register">
        <Lock size={18} aria-hidden /> {t(lang, "pinTitle")}
      </h3>
      <p className="text-sm">{t(lang, "pinHint")}</p>
      {demo && <p className="text-sm font-bold">{t(lang, "pinDemoNote")}</p>}
      {!demo && (
        <>
          {pinRecord && (
            <label className="block text-sm font-bold">
              {t(lang, "pinCurrent")}
              <input
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                dir="ltr"
                value={current}
                onChange={(e) => setCurrent(digits(e.target.value))}
                className={input}
              />
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold">
              {t(lang, "pinNew")}
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                dir="ltr"
                value={next}
                onChange={(e) => setNext(digits(e.target.value))}
                className={input}
              />
            </label>
            <label className="block text-sm font-bold">
              {t(lang, "pinConfirm")}
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                dir="ltr"
                value={confirm}
                onChange={(e) => setConfirm(digits(e.target.value))}
                className={input}
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm font-bold text-margin">
              {error}
            </p>
          )}
          {recoveryCode && (
            <div role="alert" className="rounded-md border-2 border-margin p-3">
              <p className="text-sm font-bold">{t(lang, "recoveryCodeHint")}</p>
              <p dir="ltr" className="mt-2 text-center text-xl font-extrabold tracking-widest">
                {recoveryCode}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              disabled={busy}
              className="min-h-12 flex-[1_1_10rem] rounded-md bg-register px-3 font-bold text-paper disabled:opacity-55"
              onClick={() => void save()}
            >
              {t(lang, pinRecord ? "pinChange" : "pinSet")}
            </button>
            {pinRecord && (
              <>
                <button
                  className="min-h-12 flex-[1_1_10rem] rounded-md border border-register px-3 font-bold text-register"
                  onClick={lockNow}
                >
                  {t(lang, "lockNow")}
                </button>
                <button
                  disabled={busy}
                  className="min-h-12 flex-[1_1_10rem] rounded-md border border-margin px-3 font-bold text-margin disabled:opacity-55"
                  onClick={() => void remove()}
                >
                  {t(lang, "pinRemove")}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function SettingsScreen({
  lang,
  state,
  mode,
  update,
  switchMode,
  setState,
  clearUndo,
  showToast,
  today,
  theme,
  setTheme,
  pinRecord,
  savePinRecord,
  lockNow,
  onBillingStartChange,
  sync
}: {
  lang: Lang;
  state: AppState;
  mode: "demo" | "real";
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  switchMode: (m: "demo" | "real") => void;
  setState: (s: AppState) => void;
  clearUndo: () => void;
  showToast: (m: string) => void;
  today: string;
  theme: "system" | "light" | "dark";
  setTheme: (t: "system" | "light" | "dark") => void;
  pinRecord: PinRecord | null;
  savePinRecord: (record: PinRecord | null) => void;
  lockNow: () => void;
  onBillingStartChange: (day: number) => void;
  sync: SyncHook;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{ message: string; danger?: boolean; run: () => void } | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [lastBackup, setLastBackup] = useState<string | null>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(LAST_BACKUP_KEY) ?? "{}") as { household?: string };
      return parsed.household ?? null;
    } catch {
      return null;
    }
  });
  const markBackup = () => {
    const now = nowIso();
    setLastBackup(now);
    try {
      const parsed = JSON.parse(localStorage.getItem(LAST_BACKUP_KEY) ?? "{}") as Record<string, string>;
      localStorage.setItem(LAST_BACKUP_KEY, JSON.stringify({ ...parsed, household: now }));
    } catch {
      /* device preference only */
    }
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
  const exportBackup = () => {
    const text = JSON.stringify({ ...state, backupKind: "household", exportedAt: nowIso() });
    downloadBackupText(`monthly-walay-${mode}-backup-${today}.json`, text);
    showToast(t(lang, text.length > 11_000_000 ? "backupTooBig" : "exportDone"));
  };
  const shareBackup = async () => {
    const text = JSON.stringify({ ...state, backupKind: "household", exportedAt: nowIso() });
    const file = new File([text], `monthly-walay-${mode}-backup-${today}.json`, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "Monthly Walay backup" });
        markBackup();
        showToast(t(lang, "backupShared"));
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    downloadBackupText(file.name, text);
    showToast(t(lang, "exportDone"));
  };
  const exportProtectedBackup = async () => {
    if (passphrase.length < 8) {
      showToast(t(lang, "passphraseHint"));
      return;
    }
    try {
      const text = await encryptBackupText(JSON.stringify({ ...state, backupKind: "household", exportedAt: nowIso() }), passphrase);
      downloadBackupText(`monthly-walay-${mode}-protected-backup-${today}.json`, text);
      showToast(t(lang, "exportDone"));
    } catch {
      showToast(t(lang, "protectedImportError"));
    }
  };
  const importBackup = async (file: File) => {
    if (importing) return;
    setImporting(true);
    try {
      if (file.size > 12_000_000) {
        showToast(t(lang, "importError"));
        return;
      }
      const fileText = await file.text();
      let plainText = fileText;
      if (isEncryptedBackupText(fileText)) {
        try {
          plainText = await decryptBackupText(fileText, passphrase);
        } catch {
          showToast(t(lang, "protectedImportError"));
          return;
        }
      }
      const raw = JSON.parse(plainText.replace(/^\uFEFF/, "")) as unknown;
      const v = validateState(raw, today);
      if (!v.ok) {
        showToast(t(lang, "importError"));
        return;
      }
      if (v.backupKind && v.backupKind !== "household") {
        showToast(t(lang, "importKindMismatch"));
        return;
      }
      const names = v.state.walay
        .slice(0, 8)
        .map((w) => w.name)
        .join(", ");
      const numbers = v.state.walay
        .filter((w) => w.whatsapp)
        .slice(0, 8)
        .map((w) => `${w.name}: ${w.whatsapp}`)
        .join("\n");
      const summary =
        `${v.state.walay.length} / ${v.state.entries.length} / ${v.state.money.length} ${t(lang, "importSummary")}` +
        `\n${v.state.demoMode ? "Demo" : "Real"} backup${names ? `: ${names}${v.state.walay.length > 8 ? "…" : ""}` : ""}` +
        (numbers ? `\nWhatsApp:\n${numbers}` : "") +
        (mode === "demo" ? `\n${t(lang, "importDemoWarn")}` : v.state.demoMode ? `\n${t(lang, "importDemoIntoReal")}` : "") +
        (v.backupKind ? "" : `\n${t(lang, "importKindUnknown")}`) +
        (sync.enabled ? `\n${t(lang, "importSyncWarn")}` : "") +
        `\n${t(lang, "importPreserveNote")}`;
      const next = v.state;
      const before = state;
      setPendingConfirm({
        message: summary,
        run: () => {
          const preserved = JSON.stringify({ ...before, backupKind: "household", exportedAt: nowIso() });
          try {
            localStorage.setItem(`mw-${mode}-preimport`, preserved);
          } catch {
            /* download below is the preserve copy */
          }
          const url = URL.createObjectURL(new Blob([preserved], { type: "application/json" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = `monthly-walay-before-import-${today}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          // Import replaces this device only; sync off first so the
          // replace never tombstones newer records on other devices.
          // Rejoin with the pairing code to union back.
          if (sync.enabled) sync.disable();
          setState({ ...next, demoMode: mode === "demo" });
          clearUndo();
          showToast(t(lang, "saved"));
        }
      });
    } catch {
      showToast(t(lang, "importError"));
    } finally {
      setImporting(false);
    }
  };
  const row = "flex min-h-14 w-full flex-wrap items-center justify-between gap-3 mw-card p-4 text-start font-semibold";
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-extrabold text-register">{t(lang, "settings")}</h2>
      {pendingConfirm && (
        <SheetShell label={t(lang, "confirmAction")} closeLabel={t(lang, "close")} onClose={() => setPendingConfirm(null)}>
          <h2 className="whitespace-pre-line font-semibold">{pendingConfirm.message}</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className={`min-h-12 flex-[1_1_10rem] rounded-md px-4 py-2 leading-snug font-extrabold break-words text-paper ${pendingConfirm.danger ? "bg-margin" : "bg-register"}`}
              onClick={() => {
                const run = pendingConfirm.run;
                setPendingConfirm(null);
                run();
              }}
            >
              {t(lang, "confirmAction")}
            </button>
            <button
              autoFocus
              data-autofocus="true"
              className="min-h-12 flex-[1_1_8rem] rounded-md border border-register px-4 py-2 leading-snug font-bold break-words"
              onClick={() => setPendingConfirm(null)}
            >
              {t(lang, "cancel")}
            </button>
          </div>
        </SheetShell>
      )}
      <label className={row}>
        <span>{t(lang, "hideAmounts")}</span>
        <input
          type="checkbox"
          role="switch"
          checked={state.hideAmounts}
          className="amount-switch shrink-0"
          onChange={(e) => update((s) => ({ ...s, hideAmounts: e.target.checked }), false)}
        />
      </label>
      <div className={row}>
        <span>{t(lang, "theme")}</span>
        <div role="radiogroup" onKeyDown={radioKeys} aria-label={t(lang, "theme")} className="flex flex-wrap gap-1">
          {(["light", "dark", "system"] as const).map((th) => (
            <button
              key={th}
              role="radio"
              aria-checked={theme === th}
              tabIndex={theme === th ? 0 : -1}
              onClick={() => setTheme(th)}
              className={`min-h-11 rounded-md border border-register px-3 text-sm font-semibold ${theme === th ? "bg-register text-paper" : "text-register"}`}
            >
              {t(lang, th === "light" ? "themeLight" : th === "dark" ? "themeDark" : "themeSystem")}
            </button>
          ))}
        </div>
      </div>
      <div className={row}>
        <span>
          {t(lang, "billingStart")}
          <span className="mt-1 block text-sm font-normal text-ballpoint">{t(lang, "billingStartHint")}</span>
          <span className="block text-sm font-normal">
            {t(lang, "period")}: {periodLabel(periodOf(today, billingStartDayOf(state)), billingStartDayOf(state), lang)}
          </span>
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
              onBillingStartChange(day);
              showToast(t(lang, "saved"));
            };
            if (state.walay.length || state.entries.length || state.money.length)
              setPendingConfirm({ message: t(lang, "billingStartWarn"), run: apply });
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
      <PinSettings
        lang={lang}
        demo={mode === "demo"}
        pinRecord={pinRecord}
        savePinRecord={savePinRecord}
        lockNow={lockNow}
        showToast={showToast}
      />
      <Suspense fallback={<p className="text-sm">{t(lang, "syncTitle")}…</p>}>
        <SyncSettings
          lang={lang}
          state={state}
          mode={mode}
          sync={sync}
          showToast={showToast}
          confirm={(message, run, danger) => setPendingConfirm({ message, run, ...(danger ? { danger } : {}) })}
          startPersonal={() => switchMode("real")}
        />
      </Suspense>
      {mode === "demo" ? (
        <button className={row} onClick={() => switchMode("real")}>
          {t(lang, "startOwn")}
        </button>
      ) : (
        <button className={row} onClick={() => switchMode("demo")}>
          {t(lang, "demo")}
        </button>
      )}
      {mode === "demo" && (
        <button
          className={row}
          onClick={() =>
            setPendingConfirm({
              message: t(lang, "reloadDemo") + "?",
              run: () => {
                setState({ ...buildSeed(today), lang, hideAmounts: state.hideAmounts });
                showToast(t(lang, "saved"));
              }
            })
          }
        >
          {t(lang, "reloadDemo")}
        </button>
      )}
      <section aria-label={t(lang, "recoveryTitle")} className="space-y-3 mw-card p-4">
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
        <div className="flex flex-wrap gap-2">
          <button className="min-h-12 flex-[1_1_10rem] rounded-md bg-register px-3 font-bold text-paper" onClick={exportBackup}>
            {t(lang, "backup")}
          </button>
          <button
            className="min-h-12 flex-[1_1_10rem] rounded-md border border-register px-3 font-bold text-register"
            onClick={() => void shareBackup()}
          >
            {t(lang, "shareBackup")}
          </button>
        </div>
        <label className="block text-sm font-bold">
          {t(lang, "passphrase")}
          <input
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            className="mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3"
          />
        </label>
        <p className="text-xs text-faint">{t(lang, "passphraseHint")}</p>
        <button
          className="min-h-12 w-full rounded-md border-2 border-ballpoint font-bold text-ballpoint"
          onClick={() => void exportProtectedBackup()}
        >
          {t(lang, "protectedBackup")}
        </button>
      </section>
      <button className={row} onClick={exportBackup}>
        {t(lang, "backup")}
      </button>
      <button className={row} disabled={importing} onClick={() => fileRef.current?.click()}>
        {t(lang, "importBackup")}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        aria-label={t(lang, "importBackup")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importBackup(f);
          e.target.value = "";
        }}
      />
      {mode === "real" && (
        <button
          className={`${row} text-margin`}
          onClick={() =>
            setPendingConfirm({
              message: t(lang, "confirmDelete"),
              danger: true,
              run: () => {
                // Stop sync first: wiping local state while sync is on
                // would diff into tombstones and wipe every device.
                sync.disable();
                try {
                  localStorage.removeItem(`mw-${mode}-corrupt`);
                  localStorage.removeItem(`mw-${mode}-preimport`);
                  localStorage.removeItem("mw-operator-real-v1");
                  localStorage.removeItem("mw-operator-real-corrupt");
                  localStorage.removeItem("mw-operator-real-preimport");
                  localStorage.removeItem(PIN_KEY);
                  localStorage.removeItem(LAST_BACKUP_KEY);
                  localStorage.removeItem("mw-sync-config-v1");
                  localStorage.removeItem("mw-sync-log");
                  localStorage.removeItem("mw-sync-outbox");
                  localStorage.removeItem("mw-sync-cursor");
                } catch {
                  /* state overwrite below still runs */
                }
                savePinRecord(null);
                setLastBackup(null);
                setState({ ...emptyState(lang, state.hideAmounts), onboarded: true });
                clearUndo();
                showToast(t(lang, "deleted"));
              }
            })
          }
        >
          <span className="flex items-center gap-2">
            <Trash2 size={18} aria-hidden />
            {t(lang, "deleteAll")}
          </span>
        </button>
      )}
      {(() => {
        let corruptCopy: string | null = null;
        let preImportCopy: string | null = null;
        try {
          corruptCopy = localStorage.getItem(`mw-${mode}-corrupt`);
          preImportCopy = localStorage.getItem(`mw-${mode}-preimport`);
        } catch {
          corruptCopy = null;
          preImportCopy = null;
        }
        const downloadCopy = (name: string, text: string) => {
          const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = name;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        };
        return (
          <>
            {corruptCopy && (
              <button className={row} onClick={() => downloadCopy(`monthly-walay-kharab-copy-${today}.json`, corruptCopy)}>
                {t(lang, "downloadCorrupt")}
              </button>
            )}
            {preImportCopy && (
              <button className={row} onClick={() => downloadCopy(`monthly-walay-before-import-${today}.json`, preImportCopy)}>
                {t(lang, "preImport")}
              </button>
            )}
          </>
        );
      })()}
      <p className="rounded-md bg-paper p-4 text-sm">{t(lang, "privacy")}</p>
      <section aria-label={t(lang, "seedhiBaat")} className="space-y-2 rounded-md border border-register/60 p-4 text-sm">
        <h3 className="text-base font-extrabold text-register">{t(lang, "seedhiBaat")}</h3>
        <p>{t(lang, "storyFarq")}</p>
        <p>
          {t(lang, "sharePrivacy")} {t(lang, "backupWarn")}
        </p>
        <p>
          {t(lang, "faqKhali")} {t(lang, "faqFarq")}
        </p>
        <p>
          {t(lang, "pinHint")} {t(lang, "pauseNote")} {t(lang, "billingStartHint")}
        </p>
        <p>
          {t(lang, "recoveryHint")} {t(lang, "syncRecoveryNote")}
        </p>
        <p>{t(lang, "installHelp")}</p>
        <p>
          {t(lang, "aboutLine")} {t(lang, "aiLine")}
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 font-bold">
          <a className="inline-flex min-h-12 items-center text-ballpoint underline" href="about">
            {t(lang, "websiteLink")}
          </a>
          <a
            className="inline-flex min-h-12 items-center text-ballpoint underline"
            href="https://www.youtube.com/@MonthlyWalay"
            target="_blank"
            rel="noreferrer"
          >
            YouTube @MonthlyWalay
          </a>
          <a
            className="inline-flex min-h-12 items-center text-ballpoint underline"
            href="https://github.com/InamAliSher/MonthlyWalay"
            target="_blank"
            rel="noreferrer"
          >
            GitHub
          </a>
        </p>
      </section>
      <p className="text-sm text-faint">
        {t(lang, "version")} <span dir="ltr">{__COMMIT__}</span> · Ledger Express · Banao Express
      </p>
    </section>
  );
}

const inputCls = "mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3";
const labelCls = "block text-sm font-bold";
const primaryCls = "min-h-12 w-full rounded-md bg-register font-extrabold text-paper disabled:opacity-55";

// Field-tied form errors: the message is tied to its input with
// aria-invalid + aria-describedby, and focus moves to that input.
type FormError = { field: string; msg: string } | null;
const fieldError = (prefix: string, field: string, msg: string): FormError => {
  requestAnimationFrame(() => document.getElementById(`${prefix}-${field}`)?.focus());
  return { field, msg };
};
const errProps = (error: FormError, prefix: string, field: string) =>
  error?.field === field ? { "aria-invalid": true as const, "aria-describedby": `${prefix}-error` } : {};
const FormErrorText = ({ error, prefix }: { error: FormError; prefix: string }) =>
  error ? (
    <p id={`${prefix}-error`} role="alert" className="mt-2 text-sm font-bold text-margin">
      {error.msg}
    </p>
  ) : null;

function WalaForm({
  lang,
  preset,
  today,
  onClose,
  onSave
}: {
  lang: Lang;
  preset: Preset;
  today: string;
  onClose: () => void;
  onSave: (w: Wala) => void;
}) {
  const def = PRESETS.find((p) => p.id === preset) ?? PRESETS[0]!;
  const [name, setName] = useState(PRESET_NAMES[lang][preset]);
  const [rate, setRate] = useState("");
  const [qty, setQty] = useState(String(def.qtyMilli / 1000));
  const [startDate, setStartDate] = useState(today);
  const [unitLabel, setUnitLabel] = useState(def.unitLabel);
  const [opening, setOpening] = useState("");
  const [error, setError] = useState<FormError>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const ratePaisa = parseRateToPaisa(rate);
        const qtyMilli = parseQtyMilli(qty);
        if (!name.trim()) {
          setError(fieldError("wf", "name", t(lang, "errorName")));
          return;
        }
        if (qtyMilli === null) {
          setError(fieldError("wf", "qty", t(lang, "errorQty")));
          return;
        }
        if (ratePaisa === null) {
          setError(fieldError("wf", "rate", t(lang, "errorAmount")));
          return;
        }
        const openingBaqiPaisa = parseSignedRsToPaisa(opening);
        if (openingBaqiPaisa === null) {
          setError(fieldError("wf", "opening", t(lang, "errorAmount")));
          return;
        }
        onSave({
          id: uid("w"),
          preset,
          name: name.trim(),
          rateType: def.rateType,
          unitLabel: (unitLabel.trim() || def.unitLabel).slice(0, 24),
          rateHistory: [{ from: startDate, ratePaisa }],
          defaultQtyMilli: qtyMilli,
          qtyStepMilli: def.stepMilli,
          schedule: def.schedule,
          scheduleHistory: [],
          startDate,
          sentMonths: [],
          sortOrder: 99,
          ...(openingBaqiPaisa ? { openingBaqiPaisa } : {})
        });
      }}
    >
      <h2 className="text-lg font-extrabold text-register">
        {t(lang, "addWala")} · {PRESET_NAMES[lang][preset]}
      </h2>
      <label className={`${labelCls} mt-4`}>
        {t(lang, "name")}
        <input
          id="wf-name"
          {...errProps(error, "wf", "name")}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
          required
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "rate")}
        {def.rateType === "fixed" ? ` / ${unitLabelDisplay("mahina", lang)}` : ` / ${unitLabelDisplay(def.unitLabel, lang)}`}
        <input
          id="wf-rate"
          {...errProps(error, "wf", "rate")}
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          inputMode="decimal"
          className={inputCls}
          required
          placeholder="220"
        />
      </label>
      {def.rateType === "fixed" && <p className="mt-2 text-sm font-semibold text-faint">{t(lang, "fixedFullMonthNote")}</p>}
      {def.rateType === "perUnit" && (
        <label className={`${labelCls} mt-3`}>
          {t(lang, "qty")} ({unitLabelDisplay(def.unitLabel, lang)})
          <input
            id="wf-qty"
            {...errProps(error, "wf", "qty")}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            inputMode="decimal"
            className={inputCls}
            required
          />
        </label>
      )}
      <FormErrorText error={error} prefix="wf" />
      <label className={`${labelCls} mt-3`}>
        {t(lang, "from")} ({t(lang, "cashDate")})
        <input
          type="date"
          value={startDate}
          min="2000-01-01"
          max={today}
          onChange={(e) => setStartDate(e.target.value)}
          className={inputCls}
          required
        />
      </label>
      {def.rateType === "perUnit" && (
        <label className={`${labelCls} mt-3`}>
          {t(lang, "unit")}
          <input value={unitLabel} maxLength={24} onChange={(e) => setUnitLabel(e.target.value)} className={inputCls} />
        </label>
      )}
      <label className={`${labelCls} mt-3`}>
        {t(lang, "openingBaqi")}
        <input
          id="wf-opening"
          {...errProps(error, "wf", "opening")}
          value={opening}
          onChange={(e) => setOpening(e.target.value)}
          inputMode="decimal"
          placeholder="0"
          className={inputCls}
        />
      </label>
      <p className="mt-1 text-sm text-faint">{t(lang, "openingBaqiHint")}</p>
      <button className={`${primaryCls} mt-5`}>{t(lang, "save")}</button>
      <button type="button" onClick={onClose} className="mt-2 min-h-12 w-full font-semibold">
        {t(lang, "cancel")}
      </button>
    </form>
  );
}

function EditWalaForm({
  lang,
  state,
  walaId,
  onClose,
  update,
  openSheet,
  showToast
}: {
  lang: Lang;
  state: AppState;
  walaId: string;
  onClose: () => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  openSheet: (s: Sheet) => void;
  showToast: (m: string) => void;
}) {
  const wala = state.walay.find((w) => w.id === walaId);
  const [name, setName] = useState(wala?.name ?? "");
  const [qty, setQty] = useState(String((wala?.defaultQtyMilli ?? 1000) / 1000));
  const [whatsapp, setWhatsapp] = useState(wala?.whatsapp ?? "");
  const [opening, setOpening] = useState(wala?.openingBaqiPaisa ? String(wala.openingBaqiPaisa / 100) : "");
  const [days, setDays] = useState<number[]>(wala?.schedule ?? []);
  const [error, setError] = useState<FormError>(null);
  if (!wala) return null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const qtyMilli = parseQtyMilli(qty);
        const normalizedWhatsapp = whatsapp.trim() ? normalizeWhatsapp(whatsapp) : null;
        if (!name.trim()) {
          setError(fieldError("ef", "name", t(lang, "errorName")));
          return;
        }
        if (qtyMilli === null) {
          setError(fieldError("ef", "qty", t(lang, "errorQty")));
          return;
        }
        if (whatsapp.trim() && !normalizedWhatsapp) {
          setError(fieldError("ef", "whatsapp", t(lang, "errorWhatsapp")));
          return;
        }
        const openingBaqiPaisa = parseSignedRsToPaisa(opening);
        if (openingBaqiPaisa === null) {
          setError(fieldError("ef", "opening", t(lang, "errorAmount")));
          return;
        }
        update((s) => ({
          ...s,
          walay: s.walay.map((w) => {
            if (w.id !== walaId) return w;
            const { whatsapp: _oldWhatsapp, openingBaqiPaisa: _oldOpening, ...restWala } = w;
            return scheduleEditedWala(
              {
                ...restWala,
                ...(normalizedWhatsapp ? { whatsapp: normalizedWhatsapp } : {}),
                ...(openingBaqiPaisa ? { openingBaqiPaisa } : {}),
                name: name.trim(),
                defaultQtyMilli: qtyMilli
              },
              days,
              todayLocal()
            );
          })
        }));
        showToast(t(lang, "saved"));
        onClose();
      }}
    >
      <h2 className="text-lg font-extrabold text-register">{t(lang, "editWala")}</h2>
      {wala.archivedAt && (
        <p className="mt-2 text-sm font-semibold text-faint">
          <span className="stamp text-faint">{t(lang, "archived")}</span> · {dateLabel(wala.archivedAt, lang)}
          <span className="mt-1 block">{t(lang, "archivedEditNote")}</span>
        </p>
      )}
      <label className={`${labelCls} mt-4`}>
        {t(lang, "name")}
        <input
          id="ef-name"
          {...errProps(error, "ef", "name")}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
          required
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "rate")} ({t(lang, "readOnly")})
        <input value={formatRs(rateAt(wala, todayLocal()))} readOnly className={`${inputCls} bg-paper`} />
      </label>
      <button
        type="button"
        className="mt-2 min-h-12 font-bold text-ballpoint underline"
        onClick={() => openSheet({ kind: "rate", walaId })}
      >
        {t(lang, "nayaRate")}
      </button>
      {wala.rateType === "perUnit" && (
        <label className={`${labelCls} mt-3`}>
          {t(lang, "qty")} ({unitLabelDisplay(wala.unitLabel, lang)})
          <input
            id="ef-qty"
            {...errProps(error, "ef", "qty")}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            inputMode="decimal"
            className={inputCls}
            required
          />
        </label>
      )}
      <label className={`${labelCls} mt-3`}>
        {t(lang, "whatsappNumber")}
        <input
          id="ef-whatsapp"
          {...errProps(error, "ef", "whatsapp")}
          value={whatsapp}
          maxLength={20}
          onChange={(e) => setWhatsapp(e.target.value)}
          inputMode="tel"
          placeholder="92300…"
          className={inputCls}
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "openingBaqi")}
        <input
          id="ef-opening"
          {...errProps(error, "ef", "opening")}
          value={opening}
          onChange={(e) => setOpening(e.target.value)}
          inputMode="decimal"
          placeholder="0"
          className={inputCls}
        />
      </label>
      <p className="mt-1 text-sm text-faint">{t(lang, "openingBaqiHint")}</p>
      <fieldset className="mt-3">
        <legend className="text-sm font-bold">{t(lang, "scheduled")}</legend>
        <div className="mt-1 flex flex-wrap gap-1">
          {(lang === "ur"
            ? ["اتوار", "پیر", "منگل", "بدھ", "جمعرات", "جمعہ", "ہفتہ"]
            : lang === "en"
              ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
              : ["Itwar", "Peer", "Mangal", "Budh", "Jumerat", "Juma", "Hafta"]
          ).map((label, d) => (
            <button
              type="button"
              key={label}
              aria-pressed={days.includes(d)}
              onClick={() => setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()))}
              className={`min-h-12 rounded-md px-2 text-sm font-bold ${days.includes(d) ? "bg-register text-paper" : "border border-register"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <FormErrorText error={error} prefix="ef" />
      <button className={`${primaryCls} mt-5`}>{t(lang, "save")}</button>
      {wala.rateType === "fixed" && <p className="mt-3 text-sm font-semibold text-faint">{t(lang, "fixedFullMonthNote")}</p>}
      {!wala.archivedAt && <p className="mt-3 text-sm font-semibold text-faint">{t(lang, "pauseNote")}</p>}
      {!wala.archivedAt &&
        (openPause(wala) ? (
          <button
            type="button"
            className="mt-3 flex min-h-12 w-full items-center justify-center gap-1 rounded-md border-2 border-ballpoint font-bold text-ballpoint"
            onClick={() => {
              update((s) => ({ ...s, walay: s.walay.map((w) => (w.id === walaId ? resumedWala(w, todayLocal()) : w)) }));
              showToast(t(lang, "saved"));
              onClose();
            }}
          >
            <Play size={16} aria-hidden /> {t(lang, "resumeWala")}
          </button>
        ) : (
          <button
            type="button"
            className="mt-3 flex min-h-12 w-full items-center justify-center gap-1 rounded-md border-2 border-ballpoint font-bold text-ballpoint"
            onClick={() => {
              const today = todayLocal();
              const from = state.entries.some((e) => e.walaId === walaId && e.date === today) ? addDays(today, 1) : today;
              update((s) => ({ ...s, walay: s.walay.map((w) => (w.id === walaId ? pausedWala(w, from) : w)) }));
              showToast(t(lang, "saved"));
              onClose();
            }}
          >
            <Pause size={16} aria-hidden /> {t(lang, "pauseWala")}
          </button>
        ))}
      {!wala.archivedAt && (
        <button
          type="button"
          className="mt-3 min-h-12 w-full font-bold text-margin"
          onClick={() => {
            update((s) => ({
              ...s,
              walay: s.walay.map((w) => (w.id === walaId ? archivedWala(w, todayLocal()) : w))
            }));
            showToast(t(lang, "archivedToast"));
            onClose();
          }}
        >
          {t(lang, "archive")}
        </button>
      )}
    </form>
  );
}

function RateForm({
  lang,
  state,
  walaId,
  today,
  onClose,
  update,
  showToast
}: {
  lang: Lang;
  state: AppState;
  walaId: string;
  today: string;
  onClose: () => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  showToast: (m: string) => void;
}) {
  const wala = state.walay.find((w) => w.id === walaId);
  const [rate, setRate] = useState("");
  const [from, setFrom] = useState(today);
  const [error, setError] = useState<FormError>(null);
  if (!wala) return null;
  const oldRate = rateAt(wala, from);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const ratePaisa = parseRateToPaisa(rate);
        if (ratePaisa === null) {
          setError(fieldError("rf", "rate", t(lang, "errorAmount")));
          return;
        }
        const fromBlock = rateFromBlock(wala, from, today);
        if (fromBlock) {
          setError(
            fieldError(
              "rf",
              "from",
              t(lang, fromBlock === "future" ? "rateFutureBlocked" : fromBlock === "beforeStart" ? "rateBeforeStart" : "rangeMissingDate")
            )
          );
          return;
        }
        update((s) => ({
          ...s,
          walay: s.walay.map((w) =>
            w.id === walaId
              ? {
                  ...w,
                  rateHistory: [...w.rateHistory.filter((r) => r.from !== from), { from, ratePaisa }].sort((a, b) =>
                    a.from.localeCompare(b.from)
                  )
                }
              : w
          ),
          entries: s.entries.map((e) => {
            const nextFrom = wala.rateHistory.find((r) => r.from > from)?.from;
            return e.walaId === walaId && e.date >= from && (!nextFrom || e.date < nextFrom) && e.status === "aaya"
              ? { ...e, ratePaisa }
              : e;
          })
        }));
        showToast(t(lang, "saved"));
        onClose();
      }}
    >
      <h2 className="text-lg font-extrabold text-register">
        {t(lang, "nayaRate")} · <span dir="auto">{displayName(wala, lang)}</span>
      </h2>
      <p className="mt-2 text-sm" dir="ltr">
        {formatRs(oldRate)} → {rate ? `Rs ${rate}` : "…"} · {dateLabel(from, lang)}
      </p>
      <p className="text-sm text-ballpoint">{t(lang, "rateChangeNote")}</p>
      <label className={`${labelCls} mt-4`}>
        {t(lang, "rate")}
        <input
          id="rf-rate"
          {...errProps(error, "rf", "rate")}
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          inputMode="decimal"
          className={inputCls}
          required
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "rateFrom")}
        <input
          id="rf-from"
          {...errProps(error, "rf", "from")}
          type="date"
          value={from}
          min={wala.startDate}
          max={today}
          onChange={(e) => setFrom(e.target.value)}
          className={inputCls}
          required
        />
      </label>
      <FormErrorText error={error} prefix="rf" />
      <button className={`${primaryCls} mt-5`}>{t(lang, "save")}</button>
    </form>
  );
}

function MoneyForm({
  lang,
  walaId,
  walaName,
  initialMonth,
  existing,
  allMoney,
  billingStartDay,
  today,
  onClose,
  update,
  showToast
}: {
  lang: Lang;
  walaId: string;
  walaName: string;
  initialMonth?: string | undefined;
  existing?: MoneyEntry | undefined;
  allMoney: MoneyEntry[];
  billingStartDay: number;
  today: string;
  onClose: () => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  showToast: (m: string) => void;
}) {
  const [kind, setKind] = useState<MoneyKind>(existing?.kind ?? "payment");
  const [amount, setAmount] = useState(existing ? String(existing.amountPaisa / 100) : "");
  const [date, setDate] = useState(existing?.date ?? today);
  const [month, setMonth] = useState(existing?.appliesToMonth ?? initialMonth ?? periodOf(today, billingStartDay));
  const [method, setMethod] = useState<PaymentMethod>(existing?.method ?? "cash");
  const [note, setNote] = useState(existing?.note ?? "");
  const [dupWarned, setDupWarned] = useState(false);
  const [error, setError] = useState<FormError>(null);
  const kinds: [MoneyKind, string][] = [
    ["advance", t(lang, "advance")],
    ["payment", t(lang, "adaigi")],
    ["bonus", t(lang, "bonus")],
    ["deduction", t(lang, "kamDiye")]
  ];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const amountPaisa = parseRsToPaisa(amount);
        if (amountPaisa === null) {
          setError(fieldError("mf", "amount", t(lang, "errorAmount")));
          return;
        }
        if (!isRealDate(date) || !isMonthKey(month)) {
          setError(fieldError("mf", isRealDate(date) ? "month" : "date", t(lang, "errorMonth")));
          return;
        }
        if (month > addMonths(periodOf(today, billingStartDay), 12)) {
          setError(fieldError("mf", "month", t(lang, "errorMonth")));
          return;
        }
        if (date > today) {
          setError(fieldError("mf", "date", t(lang, "futureBlocked")));
          return;
        }
        // Duplicate guard: same wala/date/amount/kind/month as an
        // existing record is kept possible (two real payments can
        // match) but never silent. Second Save confirms.
        const duplicate = allMoney.some(
          (m) =>
            m.id !== existing?.id &&
            m.walaId === walaId &&
            m.date === date &&
            m.amountPaisa === amountPaisa &&
            m.kind === kind &&
            m.appliesToMonth === month
        );
        if (duplicate && !dupWarned) {
          setDupWarned(true);
          setError({ field: "amount", msg: t(lang, "duplicateMoney") });
          return;
        }
        const record: MoneyEntry = {
          id: existing?.id ?? uid("m"),
          walaId,
          date,
          appliesToMonth: month,
          kind,
          amountPaisa,
          method,
          ...(note.trim() ? { note: note.trim() } : {})
        };
        update((s) => ({
          ...s,
          money: existing ? s.money.map((m) => (m.id === existing.id ? record : m)) : [...s.money, record]
        }));
        showToast(t(lang, "saved"));
        onClose();
      }}
    >
      <h2 className="text-lg font-extrabold text-register">
        {existing ? t(lang, "editEntry") : t(lang, "paisay")} · <span dir="auto">{walaName}</span>
      </h2>
      <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" onKeyDown={radioKeys} aria-label={t(lang, "paisay")}>
        {kinds.map(([id, label]) => (
          <button
            type="button"
            key={id}
            role="radio"
            aria-checked={kind === id}
            tabIndex={kind === id ? 0 : -1}
            onClick={() => setKind(id)}
            className={`min-h-12 rounded-md px-3 font-bold ${kind === id ? "bg-register text-paper" : "border border-register"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <label className={`${labelCls} mt-4`}>
        {t(lang, "amount")}
        <input
          id="mf-amount"
          {...errProps(error, "mf", "amount")}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          className={inputCls}
          required
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "cashDate")}
        <input
          id="mf-date"
          {...errProps(error, "mf", "date")}
          type="date"
          value={date}
          min="2000-01-01"
          max={today}
          onChange={(e) => setDate(e.target.value)}
          className={inputCls}
          required
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "kisMahinay")}
        <input
          id="mf-month"
          {...errProps(error, "mf", "month")}
          type="month"
          value={month}
          min="2000-01"
          max={addMonths(periodOf(today, billingStartDay), 12)}
          onChange={(e) => setMonth(e.target.value)}
          className={inputCls}
          required
        />
        <span className="mt-1 block text-xs font-normal text-ballpoint">
          {t(lang, "period")}: {isMonthKey(month) ? periodLabel(month, billingStartDay, lang) : "—"}
        </span>
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "paymentMethod")}
        <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className={inputCls}>
          {(["cash", "jazzcash", "easypaisa", "bank", "raast", "other"] as PaymentMethod[]).map((m) => (
            <option key={m} value={m}>
              {methodLabel(lang, m)}
            </option>
          ))}
        </select>
      </label>
      <label className={`${labelCls} mt-3`}>
        {t(lang, "note")}
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={inputCls} />
      </label>
      <FormErrorText error={error} prefix="mf" />
      <button className={`${primaryCls} mt-5`}>{t(lang, "save")}</button>
    </form>
  );
}

function DayForm({
  lang,
  state,
  walaId,
  date,
  today,
  onClose,
  confirmDay,
  markNagha,
  update
}: {
  lang: Lang;
  state: AppState;
  walaId: string;
  date: string;
  today: string;
  onClose: () => void;
  confirmDay: (w: Wala, date: string, qty?: number, note?: string) => void;
  markNagha: (w: Wala, date: string, note?: string) => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
}) {
  const wala = state.walay.find((w) => w.id === walaId);
  const entry = state.entries.find((e) => e.walaId === walaId && e.date === date);
  const [qty, setQty] = useState(String((entry?.qtyMilli ?? wala?.defaultQtyMilli ?? 1000) / 1000));
  const [dayNote, setDayNote] = useState(entry?.note ?? "");
  const [error, setError] = useState<FormError>(null);
  if (!wala) return null;
  const block = dayConfirmBlock(wala, date, today);
  const blockWhy = block ? dayBlockMessage(lang, block) : null;
  return (
    <div>
      <h2 className="text-lg font-extrabold text-register">
        <span dir="auto">{displayName(wala, lang)}</span> · {dateLabel(date, lang)}
      </h2>
      {wala.rateType === "perUnit" && (
        <label className={`${labelCls} mt-4`}>
          {t(lang, "qty")} ({unitLabelDisplay(wala.unitLabel, lang)})
          <input
            id="df-qty"
            {...errProps(error, "df", "qty")}
            value={qty}
            disabled={!!block}
            onChange={(e) => setQty(e.target.value)}
            inputMode="decimal"
            className={`${inputCls} disabled:opacity-55`}
          />
        </label>
      )}
      <button
        disabled={!!block}
        title={blockWhy ?? undefined}
        aria-describedby={blockWhy ? "day-block-why" : undefined}
        className={`${primaryCls} mt-5`}
        onClick={() => {
          if (block) {
            setError({ field: "qty", msg: dayBlockMessage(lang, block) });
            return;
          }
          const qtyMilli = parseQtyMilli(qty);
          if (wala.rateType === "perUnit" && qtyMilli === null) {
            setError(fieldError("df", "qty", t(lang, "errorQty")));
            return;
          }
          confirmDay(wala, date, qtyMilli ?? wala.defaultQtyMilli, dayNote);
          onClose();
        }}
      >
        {CAME_VERB[lang][wala.preset]}
      </button>
      {wala.rateType === "fixed" && !block && <p className="mt-2 text-sm font-semibold text-faint">{t(lang, "fixedFullMonthNote")}</p>}
      <label className={`${labelCls} mt-3`}>
        {t(lang, "dayNote")}
        <input value={dayNote} maxLength={200} onChange={(e) => setDayNote(e.target.value)} className={inputCls} />
      </label>
      <FormErrorText error={error} prefix="df" />
      {blockWhy && (
        <p id="day-block-why" className="mt-1 text-sm font-semibold text-margin">
          {blockWhy}
        </p>
      )}
      <button
        disabled={!!block || !isScheduled(wala, date)}
        aria-describedby={blockWhy ? "day-block-why" : undefined}
        title={blockWhy ?? undefined}
        className="mt-3 min-h-12 w-full rounded-md border-2 border-margin font-extrabold text-margin disabled:opacity-55"
        onClick={() => {
          markNagha(wala, date, dayNote);
          onClose();
        }}
      >
        {t(lang, "nagha")}
      </button>
      {!block && !isScheduled(wala, date) && date <= today && <p className="mt-1 text-sm text-ballpoint">{t(lang, "offSchedule")}</p>}
      {entry && (
        <button
          className="mt-3 min-h-12 w-full font-semibold text-faint"
          onClick={() => {
            update((s) => ({ ...s, entries: s.entries.filter((e) => !(e.walaId === walaId && e.date === date)) }));
            onClose();
          }}
        >
          {t(lang, "entryHata")}
        </button>
      )}
    </div>
  );
}

function ShareSheet({
  lang,
  state,
  walaId,
  month,
  today,
  onClose,
  update,
  showToast,
  openSheet
}: {
  lang: Lang;
  state: AppState;
  walaId: string;
  month: string;
  today: string;
  onClose: () => void;
  update: (fn: (s: AppState) => AppState, undoable?: boolean) => void;
  showToast: (m: string) => void;
  openSheet: (s: Sheet) => void;
}) {
  const wala = state.walay.find((w) => w.id === walaId);
  const bill = useMemo(() => computeBill(state, walaId, month, today), [state, walaId, month, today]);
  const cardRef = useRef<HTMLDivElement>(null);
  const [pngBlob, setPngBlob] = useState<Blob | null>(null);
  const [pngFailed, setPngFailed] = useState(false);
  const [awaitingSent, setAwaitingSent] = useState(false);
  const [claimed, setClaimed] = useState("");
  const [milaoResult, setMilaoResult] = useState<ReturnType<typeof milao>>(null);
  const claimedRef = useRef<HTMLInputElement>(null);
  const billKey = bill ? JSON.stringify([wala?.name, bill]) : "";
  useEffect(() => {
    setMilaoResult(null);
  }, [billKey]);
  useEffect(() => {
    setPngBlob(null);
    setPngFailed(false);
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        if (!cardRef.current) return;
        await document.fonts.ready;
        const { domToBlob } = await import("modern-screenshot");
        const blob = await domToBlob(cardRef.current, {
          scale: 2,
          backgroundColor: getComputedStyle(document.documentElement).getPropertyValue("--color-paper").trim() || "#F3F5F1"
        });
        if (alive && blob) setPngBlob(blob);
        else if (alive) setPngFailed(true);
      } catch {
        if (alive) setPngFailed(true);
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [walaId, month, lang, state.hideAmounts, billKey]);
  if (!wala || !bill) return null;
  const shareGuard =
    month > periodOf(today, bill.billingStartDay)
      ? t(lang, "shareFuture")
      : month < periodOf(wala.startDate, bill.billingStartDay)
        ? t(lang, "shareBeforeStart")
        : null;
  const text = billText(wala, bill, lang, state.hideAmounts, today, state.money);
  const sharePng = async () => {
    if (!pngBlob) {
      showToast(t(lang, "cardPreparing"));
      return;
    }
    const file = new File([pngBlob], `monthly-walay-${wala.id}-${month}.png`, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text });
        setAwaitingSent(true);
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    const url = URL.createObjectURL(pngBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setAwaitingSent(true);
  };
  return (
    <div>
      <h2 className="text-lg font-extrabold text-register">
        {t(lang, "bhejein")} · <span dir="auto">{displayName(wala, lang)}</span>
      </h2>
      <div ref={cardRef} className="safha mt-3 rounded-md border-2 border-register/50 p-4">
        <p className="font-extrabold text-register">
          Monthly Walay{" "}
          <span className="urdu urdu-word" lang="ur">
            منتھلی والے
          </span>
        </p>
        <BillCard lang={lang} wala={wala} bill={bill} hide={state.hideAmounts} />
      </div>
      {shareGuard && (
        <p role="alert" className="mt-3 rounded-md border-2 border-margin p-3 text-sm font-bold text-margin">
          {shareGuard}
        </p>
      )}
      {state.hideAmounts && (
        <p role="alert" className="mt-3 rounded-md border border-margin/50 p-3 text-sm font-bold text-margin">
          {t(lang, "hideAmountsWarn")}
        </p>
      )}
      {(wala.closedMonths ?? []).includes(month) && (
        <p role="status" className="mt-3 rounded-md border border-margin/50 p-3 text-sm font-bold text-margin">
          {t(lang, "mahinaBandShuda")} · {t(lang, "sudharNote")}
        </p>
      )}
      <div className="mt-3 rounded-md border-2 border-register/50 p-3">
        <p className="font-extrabold text-register">{t(lang, "milaoTitle")}</p>
        <p className="mt-1 text-sm">{t(lang, "milaoHint")}</p>
        {state.demoMode && (
          <button
            className="mt-2 min-h-12 font-bold text-ballpoint underline"
            onClick={() => {
              const demo = milao(state, walaId, month, today, bill.baqiPaisa);
              const nagha = demo?.candidates.find((c) => c.kind === "nagha") ?? demo?.candidates[0];
              const claimedPaisa = bill.baqiPaisa + (nagha?.amountPaisa ?? 0);
              setClaimed(String(claimedPaisa / 100));
              setMilaoResult(milao(state, walaId, month, today, claimedPaisa));
            }}
          >
            {t(lang, "milaoDemoExample")}
          </button>
        )}
        <label className="mt-2 block text-sm font-bold" htmlFor="milao-claimed">
          {t(lang, "milaoWalaKul")} (Rs)
        </label>
        <div className="mt-1 flex flex-wrap gap-2">
          <input
            id="milao-claimed"
            ref={claimedRef}
            inputMode="decimal"
            dir="ltr"
            className="min-h-12 min-w-0 flex-[1_1_10rem] rounded-md border border-register/50 bg-paper px-3"
            value={claimed}
            onChange={(e) => setClaimed(e.target.value)}
          />
          <button
            className="min-h-12 flex-[1_1_8rem] rounded-md bg-register px-4 py-2 leading-snug font-extrabold break-words text-paper"
            onClick={() => {
              const paisa = parseClaimedToPaisa(claimed);
              if (paisa === null) {
                showToast(t(lang, "errorAmount"));
                claimedRef.current?.focus();
                return;
              }
              setMilaoResult(milao(state, walaId, month, today, paisa));
            }}
          >
            {t(lang, "milaoButton")}
          </button>
        </div>
        {milaoResult && (
          <div role="status" className="mt-3 text-sm">
            <p dir="ltr">
              {t(lang, "milaoWalaKul")}: {formatRs(milaoResult.claimedPaisa, state.hideAmounts)} · {t(lang, "milaoAppBaqi")}:{" "}
              {formatRs(milaoResult.appBaqiPaisa, state.hideAmounts)} · {t(lang, "milaoFarq")}:{" "}
              {formatRs(milaoResult.farqPaisa, state.hideAmounts)}
            </p>
            {milaoResult.farqPaisa === 0 ? (
              <p className="mt-1 font-bold text-register">{t(lang, "milaoMilGaya")}</p>
            ) : milaoResult.exact ? (
              <>
                <p className="mt-1 font-bold text-register">{t(lang, "milaoExact")}</p>
                <ul className="mt-1 list-disc ps-5">
                  {(milaoResult.parts.length ? milaoResult.parts : milaoResult.candidates).map((part) => (
                    <li key={part.kind} dir="auto">
                      {t(lang, milaoPartKey(part))}
                      {part.days ? ` (${part.days} ${t(lang, "days")})` : ""}:{" "}
                      <span dir="ltr">{formatRs(part.amountPaisa, state.hideAmounts)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <p className="mt-1 font-bold text-margin">
                  {t(lang, "milaoResidual")}: <span dir="ltr">{formatRs(milaoResult.residualPaisa, state.hideAmounts)}</span>
                </p>
                <ul className="mt-1 list-disc ps-5">
                  {milaoResult.candidates.map((part) => (
                    <li key={part.kind} dir="auto">
                      {t(lang, milaoPartKey(part))}
                      {part.days ? ` (${part.days} ${t(lang, "days")})` : ""}:{" "}
                      <span dir="ltr">{formatRs(part.amountPaisa, state.hideAmounts)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!shareGuard && milaoResult.farqPaisa !== 0 && (
              <a
                href={whatsappUrl(milaoText(wala, month, milaoResult, lang, state.hideAmounts), wala.whatsapp)}
                target="_blank"
                rel="noreferrer"
                onClick={() => setAwaitingSent(true)}
                className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-md bg-register font-extrabold text-paper"
              >
                <MessageCircle size={18} aria-hidden />
                {t(lang, "milaoWhatsapp")}
              </a>
            )}
          </div>
        )}
      </div>
      <pre className="mt-3 max-h-40 overflow-y-auto select-text whitespace-pre-wrap rounded-md bg-paper p-3 font-sans text-sm" dir="auto">
        {text}
      </pre>
      {shareGuard ? (
        <button
          disabled
          aria-disabled="true"
          className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-register font-extrabold text-paper opacity-40"
        >
          <MessageCircle size={18} aria-hidden />
          {t(lang, "whatsapp")}
        </button>
      ) : (
        <a
          href={whatsappUrl(text, wala.whatsapp)}
          target="_blank"
          rel="noreferrer"
          onClick={() => setAwaitingSent(true)}
          className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-md bg-register font-extrabold text-paper"
        >
          <MessageCircle size={18} aria-hidden />
          {t(lang, "whatsapp")}
        </a>
      )}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          disabled={!!shareGuard}
          className="min-h-12 rounded-md border border-ballpoint px-2 py-2 leading-snug font-bold break-words text-ballpoint disabled:opacity-55"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              showToast(t(lang, "copied"));
              setAwaitingSent(true);
            } catch {
              showToast(t(lang, "copyFail"));
            }
          }}
        >
          {t(lang, "copyText")}
        </button>
        <button
          disabled={!!shareGuard || (!pngBlob && !pngFailed)}
          className="min-h-12 rounded-md border border-ballpoint px-2 py-2 leading-snug font-bold break-words text-ballpoint disabled:opacity-55"
          onClick={() =>
            pngFailed
              ? void navigator.clipboard
                  .writeText(text)
                  .then(() => {
                    showToast(t(lang, "copied"));
                    setAwaitingSent(true);
                  })
                  .catch(() => showToast(t(lang, "copyFail")))
              : void sharePng()
          }
        >
          {pngFailed ? t(lang, "cardFail") : pngBlob ? t(lang, "cardImage") : t(lang, "cardPreparing")}
        </button>
      </div>
      <button
        className="mt-2 min-h-12 w-full font-bold text-ballpoint underline"
        onClick={() => openSheet({ kind: "money", walaId, month })}
      >
        {t(lang, "adaigi")}
      </button>
      {awaitingSent && (
        <button
          className="mt-2 min-h-12 w-full rounded-md border-2 border-margin font-extrabold text-margin"
          onClick={() => {
            update((s) => ({
              ...s,
              walay: s.walay.map((w) =>
                w.id === walaId && !w.sentMonths.includes(month) ? { ...w, sentMonths: [...w.sentMonths, month].slice(-240) } : w
              )
            }));
            showToast(t(lang, "sentToast"));
            onClose();
          }}
        >
          {t(lang, "bhejDiya")}
        </button>
      )}
      <div className="mt-4 rounded-md border-2 border-ballpoint/50 p-3">
        <p className="font-extrabold text-ballpoint">{t(lang, "rateTay")}</p>
        <p dir="ltr" className="text-sm">
          {wala.rateType === "fixed"
            ? `${formatRs(bill.fixedPaisa, state.hideAmounts)} ${t(lang, "perMonth")}`
            : bill.segments.map((seg) => formatRs(seg.ratePaisa, state.hideAmounts)).join(" → ") ||
              formatRs(rateAt(wala, today), state.hideAmounts)}
        </p>
      </div>
      {awaitingSent && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            className="min-h-12 rounded-md border-2 border-register font-extrabold text-register"
            onClick={() => {
              update((s) => ({
                ...s,
                walay: s.walay.map((w) =>
                  w.id === walaId && !w.sentMonths.includes(month) ? { ...w, sentMonths: [...w.sentMonths, month].slice(-240) } : w
                )
              }));
              showToast(t(lang, "sentToast"));
              onClose();
            }}
          >
            {t(lang, "jawabMaanLiya")}
          </button>
          <button
            className="min-h-12 rounded-md border-2 border-margin font-extrabold text-margin"
            onClick={() => claimedRef.current?.focus()}
          >
            {t(lang, "jawabFarq")}
          </button>
        </div>
      )}
      <p className="mt-2 flex items-center gap-1 text-xs text-faint">
        <Check size={14} aria-hidden />
        {t(lang, "whatsappNote")}
      </p>
    </div>
  );
}
