import { useState } from "react";
import { dateLabel } from "../domain/dates";
import { formatQty, formatRs } from "../domain/money";
import type { AppState, DayEntry, Lang, MoneyEntry, Wala } from "../domain/types";
import { t } from "../i18n";
import type { SyncConflict, SyncOp } from "./sync";
import type { SyncHook } from "./useSync";

function describeOp(lang: Lang, state: AppState, op: SyncOp): string {
  const walaName = (id: string) => state.walay.find((w) => w.id === id)?.name ?? id;
  if (op.kind === "day") {
    const e = op.payload as DayEntry | null;
    const [walaId, date] = op.key.slice(4).split("|");
    if (!e) return `${walaName(walaId ?? "")} · ${date ? dateLabel(date, lang) : ""} · ${t(lang, "khali")}`;
    const qty = e.qtyMilli ? ` · ${formatQty(e.qtyMilli)}` : "";
    return `${walaName(e.walaId)} · ${dateLabel(e.date, lang)} · ${t(lang, e.status === "aaya" ? "aaya" : "nagha")}${qty}`;
  }
  if (op.kind === "money" || op.kind === "moneyVoid") {
    if (op.kind === "moneyVoid") return `${t(lang, "adaigi")} · ${t(lang, "archive")}`;
    const m = op.payload as MoneyEntry;
    const kind = m.kind === "advance" ? "advance" : m.kind === "bonus" ? "bonus" : m.kind === "deduction" ? "kamDiye" : "adaigi";
    return `${walaName(m.walaId)} · ${dateLabel(m.date, lang)} · ${t(lang, kind)} ${formatRs(m.amountPaisa)}`;
  }
  if (op.kind === "wala") {
    const w = op.payload as Wala | null;
    return w ? w.name : `${walaName(op.key.slice(5))} · ${t(lang, "archive")}`;
  }
  if (op.kind === "settings") {
    const v = op.payload as { householdName?: string; billingStartDay?: number };
    return [v.householdName, v.billingStartDay ? `${t(lang, "billingStart")}: ${v.billingStartDay}` : ""].filter(Boolean).join(" · ") || t(lang, "settings");
  }
  return op.key;
}

export function SyncSettings({
  lang,
  state,
  mode,
  sync,
  showToast,
  confirm
}: {
  lang: Lang;
  state: AppState;
  mode: "demo" | "real";
  sync: SyncHook;
  showToast: (m: string) => void;
  confirm: (message: string, run: () => void, danger?: boolean) => void;
}) {
  const [joinCode, setJoinCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const btn = "min-h-12 flex-[1_1_10rem] rounded-md px-3 font-bold";
  return (
    <section aria-label={t(lang, "syncTitle")} className="space-y-3 rounded-md border border-register/60 bg-paper p-4">
      <h3 className="font-extrabold text-register">{t(lang, "syncTitle")}</h3>
      <p className="text-sm">{t(lang, "syncHint")}</p>
      {mode === "demo" ? (
        <p className="text-sm font-bold">{t(lang, "syncDemoNote")}</p>
      ) : !sync.enabled ? (
        <>
          <p className="text-sm font-bold">{t(lang, "syncOff")}</p>
          <div className="flex flex-wrap gap-2">
            <button
              className={`${btn} bg-register text-paper disabled:opacity-40`}
              disabled={sync.busy}
              onClick={() =>
                void sync.create().then((code) => {
                  if (code) {
                    setShowCode(true);
                    showToast(t(lang, "syncOn"));
                  } else showToast(t(lang, "syncFailed"));
                })
              }
            >
              {sync.busy ? t(lang, "syncing") : t(lang, "syncCreate")}
            </button>
          </div>
          <label className="block text-sm font-bold">
            {t(lang, "syncPairingCode")}
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              dir="ltr"
              className="mt-1 min-h-12 w-full rounded-md border border-register/70 bg-paper px-3 font-mono text-sm"
            />
          </label>
          <button
            className={`${btn} w-full border-2 border-ballpoint text-ballpoint disabled:opacity-40`}
            disabled={sync.busy || !joinCode.trim()}
            onClick={() =>
              void sync.join(joinCode).then((ok) => {
                showToast(t(lang, ok ? "syncDone" : "syncBadCode"));
                if (ok) setJoinCode("");
              })
            }
          >
            {sync.busy ? t(lang, "syncing") : t(lang, "syncJoin")}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm font-bold" role="status">
            {t(lang, "syncOn")}
            {sync.pending > 0 ? ` · ${sync.pending} ${t(lang, "syncPending")}` : ""}
          </p>
          <p className="text-sm">
            {t(lang, "syncLast")}:{" "}
            {sync.lastSyncAt ? (
              <span dir="ltr">{new Date(sync.lastSyncAt).toLocaleString(lang === "ur" ? "ur-PK" : "en-GB")}</span>
            ) : (
              t(lang, "syncNever")
            )}
          </p>
          {sync.error && (
            <p role="alert" className="rounded-md border border-margin/50 p-3 text-sm font-bold text-margin">
              {t(lang, "syncFailed")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              className={`${btn} bg-register text-paper disabled:opacity-40`}
              disabled={sync.busy}
              onClick={() => void sync.syncNow().then((ok) => showToast(t(lang, ok ? "syncDone" : "syncFailed")))}
            >
              {sync.busy ? t(lang, "syncing") : t(lang, "syncNow")}
            </button>
            <button className={`${btn} border border-register text-register`} onClick={() => setShowCode((v) => !v)}>
              {t(lang, "syncShowCode")}
            </button>
          </div>
          {showCode && sync.pairingCode && (
            <div className="space-y-2 rounded-md border border-ballpoint/50 p-3">
              <p className="text-sm font-bold">{t(lang, "syncPairingHint")}</p>
              <p dir="ltr" className="break-all rounded bg-paper p-2 font-mono text-sm select-all">
                {sync.pairingCode}
              </p>
              <button
                className="min-h-12 w-full rounded-md border border-ballpoint font-bold text-ballpoint"
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(sync.pairingCode ?? "")
                    .then(() => showToast(t(lang, "copied")))
                    .catch(() => showToast(t(lang, "syncFailed")))
                }
              >
                {t(lang, "syncCopyCode")}
              </button>
            </div>
          )}
          {sync.conflicts.length > 0 && (
            <div className="space-y-3 rounded-md border-2 border-margin/60 p-3">
              <h4 className="font-extrabold text-margin">{t(lang, "syncConflictTitle")}</h4>
              <p className="text-sm">{t(lang, "syncConflictHint")}</p>
              {sync.conflicts.map((conflict: SyncConflict) => (
                <fieldset key={conflict.key} className="space-y-2">
                  <legend className="text-sm font-bold">{describeOp(lang, state, conflict.provisional)}</legend>
                  {conflict.ops.map((op) => (
                    <button
                      key={op.id}
                      className="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 rounded-md border border-register px-3 py-2 text-start font-semibold disabled:opacity-40"
                      disabled={sync.busy}
                      onClick={() =>
                        void sync.resolve(conflict, op.id).then((ok) => showToast(t(lang, ok ? "syncDone" : "syncFailed")))
                      }
                    >
                      <span>{describeOp(lang, state, op)}</span>
                      <span className="text-sm font-bold text-ballpoint">{t(lang, "syncChoose")}</span>
                    </button>
                  ))}
                </fieldset>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={`${btn} border border-register text-register`} onClick={() => sync.disable()}>
              {t(lang, "syncDisable")}
            </button>
            <button
              className={`${btn} border border-margin text-margin disabled:opacity-40`}
              disabled={sync.busy}
              onClick={() =>
                confirm(
                  t(lang, "syncDeleteWarn"),
                  () => void sync.deleteServer().then((ok) => showToast(t(lang, ok ? "deleted" : "syncFailed"))),
                  true
                )
              }
            >
              {t(lang, "syncDeleteServer")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
