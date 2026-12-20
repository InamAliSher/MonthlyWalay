import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState } from "../domain/types";
import {
  SyncClient,
  applyMaterialized,
  diffToOps,
  generateHouseholdKeys,
  initialOps,
  keysFromPairingCode,
  materialize,
  preSyncUnionOps,
  resolveConflictOp,
  syncErrorKind,
  type HouseholdKeys,
  type SyncErrorKind,
  type SyncConflict,
  type SyncStorage
} from "./sync";

// Same-origin Pages Functions relay (functions/api/sync). CSP
// connect-src 'self' already allows it; no third-party origin.
const RELAY_BASE = "/api/sync";
const CONFIG_KEY = "mw-sync-config-v1";

interface SyncConfig {
  pairingCode: string;
  deviceId: string;
  lastSyncAt?: string;
}

const storage: SyncStorage = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storageError banner in App covers quota */
    }
  }
};

function loadConfig(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SyncConfig>;
    return typeof v.pairingCode === "string" && typeof v.deviceId === "string"
      ? { pairingCode: v.pairingCode, deviceId: v.deviceId, ...(v.lastSyncAt ? { lastSyncAt: v.lastSyncAt } : {}) }
      : null;
  } catch {
    return null;
  }
}

const newDeviceId = (): string =>
  `d-${Date.now().toString(36)}-${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(36).padStart(2, "0")).join("")}`;

export interface SyncResult {
  ok: boolean;
  errorKind: SyncErrorKind | null;
  code?: string;
}

export interface SyncHook {
  enabled: boolean;
  busy: boolean;
  error: boolean;
  errorKind: SyncErrorKind | null;
  pending: number;
  conflicts: SyncConflict[];
  lastSyncAt: string | null;
  pairingCode: string | null;
  create: () => Promise<SyncResult>;
  join: (code: string) => Promise<SyncResult>;
  syncNow: () => Promise<SyncResult>;
  resolve: (conflict: SyncConflict, chosenId: string) => Promise<SyncResult>;
  disable: () => void;
  deleteServer: () => Promise<SyncResult>;
}

/**
 * Household sync wiring. Local hisaab is the working copy; every
 * real-state change diffs into the offline outbox. Demo mode never
 * enqueues, pulls or applies. Operator hisaab is separate and is
 * deliberately not synced here.
 */
export function useSync(opts: { state: AppState; mode: "demo" | "real"; today: string; applyRemote: (next: AppState) => void }): SyncHook {
  const { state, mode, today, applyRemote } = opts;
  const [config, setConfig] = useState<SyncConfig | null>(loadConfig);
  const [keys, setKeys] = useState<HouseholdKeys | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKind, setErrorKind] = useState<SyncErrorKind | null>(null);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const clientRef = useRef<SyncClient | null>(null);
  const prevRef = useRef<AppState | null>(null);
  const readyRef = useRef(false);
  // Local state as loaded, before any pre-first-sync edits. The
  // union diff runs initial -> current so deletions made offline
  // after a reload tombstone instead of resurrecting on apply.
  const initialRef = useRef<AppState | null>(null);
  const syncLoopRef = useRef<Promise<SyncResult> | null>(null);
  const syncRerunRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const counterRef = useRef(0);
  const hlc = useCallback((): [number, number] => [Date.now(), counterRef.current++], []);

  const refreshStatus = useCallback(() => {
    const client = clientRef.current;
    if (!client) {
      setPending(0);
      setConflicts([]);
      return;
    }
    try {
      setPending(client.pending().length);
      setConflicts(materialize(client.log()).conflicts);
    } catch (e) {
      // Corrupt sync storage: name it, never crash the effect.
      setErrorKind(syncErrorKind(e));
    }
  }, []);

  const makeClient = useCallback((cfg: SyncConfig, k: HouseholdKeys): SyncClient => {
    const client = new SyncClient(storage, { baseUrl: RELAY_BASE, keys: k }, false);
    clientRef.current = client;
    return client;
  }, []);

  // Derive keys for a saved pairing on load. Until the first sync
  // completes, state changes are not diffed (prev is unknown), so a
  // reload can never enqueue a bogus whole-state diff.
  useEffect(() => {
    if (!config || keys) return;
    let live = true;
    void keysFromPairingCode(config.pairingCode)
      .then((k) => {
        if (!live) return;
        setKeys(k);
        makeClient(config, k);
        refreshStatus();
      })
      .catch((e) => setErrorKind(syncErrorKind(e)));
    return () => {
      live = false;
    };
  }, [config, keys, makeClient, refreshStatus]);

  const applyFromLog = useCallback(
    (client: SyncClient): boolean => {
      const log = client.log();
      if (!log.length) {
        // Empty household log: still ready, or no edit ever enqueues.
        prevRef.current = stateRef.current;
        readyRef.current = true;
        initialRef.current = null;
        refreshStatus();
        return true;
      }
      const next = applyMaterialized(stateRef.current, materialize(log), today);
      prevRef.current = next;
      readyRef.current = true;
      initialRef.current = null;
      if (JSON.stringify(next) !== JSON.stringify(stateRef.current)) applyRemote(next);
      refreshStatus();
      return true;
    },
    [applyRemote, refreshStatus, today]
  );

  const runSyncOnce = useCallback(
    async (client: SyncClient, cfg: SyncConfig): Promise<SyncResult> => {
      if (modeRef.current !== "real") return { ok: false, errorKind: "demo" };
      if (!navigator.onLine) {
        setErrorKind("offline");
        refreshStatus();
        return { ok: false, errorKind: "offline" };
      }
      setBusy(true);
      setErrorKind(null);
      try {
        await client.syncNow();
        if (!readyRef.current) {
          // Edits made before the first sync completes (offline
          // reload) union in; applying the log over them would wipe
          // a payment that was never pushed, and present-only union
          // resurrected one deleted in that window.
          const remote = materialize(client.log());
          const unionOps = preSyncUnionOps(stateRef.current, remote, initialRef.current, cfg.deviceId, hlc(), (key) => client.heads(key));
          if (unionOps.length) {
            client.enqueue(unionOps);
            await client.syncNow();
          }
        }
        const ok = applyFromLog(client);
        const stamped = { ...cfg, lastSyncAt: new Date().toISOString() };
        storage.set(CONFIG_KEY, JSON.stringify(stamped));
        setConfig(stamped);
        refreshStatus();
        return { ok, errorKind: ok ? null : "invalidData" };
      } catch (e) {
        const kind = syncErrorKind(e);
        setErrorKind(kind);
        refreshStatus();
        return { ok: false, errorKind: kind };
      } finally {
        setBusy(false);
      }
    },
    [applyFromLog, refreshStatus, hlc]
  );

  // Serialize sync runs: an edit during a pull enqueues ops and
  // asks for another sync; two interleaved syncNow calls raced on
  // the outbox/cursor and the apply could land over the newer
  // edit. Concurrent callers share the loop and one rerun covers
  // everything enqueued while it ran.
  const runSync = useCallback(
    (client: SyncClient, cfg: SyncConfig): Promise<SyncResult> => {
      if (syncLoopRef.current) {
        syncRerunRef.current = true;
        return syncLoopRef.current;
      }
      const loop = (async (): Promise<SyncResult> => {
        let result = await runSyncOnce(client, cfg);
        while (syncRerunRef.current) {
          syncRerunRef.current = false;
          result = await runSyncOnce(client, cfg);
        }
        return result;
      })();
      syncLoopRef.current = loop;
      void loop.finally(() => {
        if (syncLoopRef.current === loop) syncLoopRef.current = null;
      });
      return loop;
    },
    [runSyncOnce]
  );

  // Diff every real-state change into the outbox once initialised.
  useEffect(() => {
    if (mode !== "real" || !config || !clientRef.current || !readyRef.current) {
      if (mode === "real") {
        prevRef.current = state;
        if (config && !readyRef.current && !initialRef.current && !state.demoMode) initialRef.current = state;
      }
      return;
    }
    const prev = prevRef.current;
    prevRef.current = state;
    if (!prev || prev.demoMode || state.demoMode) return;
    try {
      const ops = diffToOps(prev, state, config.deviceId, hlc(), (key) => clientRef.current!.heads(key));
      if (ops.length) {
        clientRef.current.enqueue(ops);
        refreshStatus();
        if (navigator.onLine) void runSync(clientRef.current, config);
      }
    } catch (e) {
      setErrorKind(syncErrorKind(e));
    }
  }, [state, mode, config, hlc, refreshStatus, runSync]);

  // First sync after load / back online.
  useEffect(() => {
    if (!config || !keys || mode !== "real") return;
    const client = clientRef.current ?? makeClient(config, keys);
    if (!readyRef.current && navigator.onLine) void runSync(client, config);
    const onOnline = () => {
      if (modeRef.current === "real") void runSync(client, config);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [config, keys, mode, makeClient, runSync]);

  const create = useCallback(async (): Promise<SyncResult> => {
    if (modeRef.current !== "real") return { ok: false, errorKind: "demo" };
    if (busy) return { ok: false, errorKind: "unknown" };
    setBusy(true);
    setErrorKind(null);
    try {
      const k = await generateHouseholdKeys();
      const cfg: SyncConfig = { pairingCode: k.pairingCode, deviceId: newDeviceId() };
      const client = makeClient(cfg, k);
      client.clearLocal();
      initialRef.current = null;
      client.enqueue(initialOps(stateRef.current, cfg.deviceId, hlc()));
      storage.set(CONFIG_KEY, JSON.stringify(cfg));
      setConfig(cfg);
      setKeys(k);
      prevRef.current = stateRef.current;
      readyRef.current = true;
      refreshStatus();
      const r = await runSync(client, cfg);
      return { ok: r.ok, errorKind: r.errorKind, code: k.pairingCode };
    } catch (e) {
      const kind = syncErrorKind(e);
      setErrorKind(kind);
      return { ok: false, errorKind: kind };
    } finally {
      setBusy(false);
    }
  }, [busy, hlc, makeClient, refreshStatus, runSync]);

  const join = useCallback(
    async (code: string): Promise<SyncResult> => {
      if (modeRef.current !== "real") return { ok: false, errorKind: "demo" };
      if (busy) return { ok: false, errorKind: "unknown" };
      if (!navigator.onLine) return { ok: false, errorKind: "offline" };
      setBusy(true);
      setErrorKind(null);
      try {
        const k = await keysFromPairingCode(code.trim());
        const cfg: SyncConfig = { pairingCode: k.pairingCode, deviceId: newDeviceId() };
        const client = makeClient(cfg, k);
        client.clearLocal();
        initialRef.current = null;
        // Prove the household exists (typo'd code fails), pull first,
        // then union any unseen local records. Same-record
        // differences surface as conflicts instead of silently
        // winning; records only on the remote side are never
        // tombstoned by a joiner who had not seen them.
        await client.syncNow(fetch, { register: false });
        const remote = materialize(client.log());
        client.enqueue(preSyncUnionOps(stateRef.current, remote, null, cfg.deviceId, hlc(), (key) => client.heads(key)));
        storage.set(CONFIG_KEY, JSON.stringify(cfg));
        setConfig(cfg);
        setKeys(k);
        const r = await runSync(client, cfg);
        refreshStatus();
        return r;
      } catch (e) {
        const kind = syncErrorKind(e);
        setErrorKind(kind);
        return { ok: false, errorKind: kind };
      } finally {
        setBusy(false);
      }
    },
    [busy, hlc, makeClient, refreshStatus, runSync, today]
  );

  const syncNow = useCallback(async (): Promise<SyncResult> => {
    if (modeRef.current !== "real") return { ok: false, errorKind: "demo" };
    if (!config || !keys || busy) return { ok: false, errorKind: "unknown" };
    const client = clientRef.current ?? makeClient(config, keys);
    return runSync(client, config);
  }, [config, keys, busy, makeClient, runSync]);

  const resolve = useCallback(
    async (conflict: SyncConflict, chosenId: string): Promise<SyncResult> => {
      if (modeRef.current !== "real") return { ok: false, errorKind: "demo" };
      if (!config || !clientRef.current) return { ok: false, errorKind: "unknown" };
      const chosen = conflict.ops.find((o) => o.id === chosenId);
      if (!chosen) return { ok: false, errorKind: "unknown" };
      try {
        clientRef.current.enqueue([resolveConflictOp(conflict, chosen, config.deviceId, hlc())]);
        applyFromLog(clientRef.current);
        return runSync(clientRef.current, config);
      } catch (e) {
        const kind = syncErrorKind(e);
        setErrorKind(kind);
        return { ok: false, errorKind: kind };
      }
    },
    [config, hlc, applyFromLog, runSync]
  );

  const disable = useCallback(() => {
    clientRef.current?.clearLocal();
    clientRef.current = null;
    readyRef.current = false;
    prevRef.current = null;
    initialRef.current = null;
    try {
      localStorage.removeItem(CONFIG_KEY);
    } catch {
      /* local hisaab untouched either way */
    }
    setConfig(null);
    setKeys(null);
    setPending(0);
    setConflicts([]);
    setErrorKind(null);
  }, []);

  const deleteServer = useCallback(async (): Promise<SyncResult> => {
    if (!config || !keys || busy) return { ok: false, errorKind: "unknown" };
    setBusy(true);
    try {
      const client = clientRef.current ?? makeClient(config, keys);
      await client.deleteServerCopy();
      disable();
      return { ok: true, errorKind: null };
    } catch (e) {
      const kind = syncErrorKind(e);
      setErrorKind(kind);
      return { ok: false, errorKind: kind };
    } finally {
      setBusy(false);
    }
  }, [config, keys, busy, makeClient, disable]);

  return {
    enabled: config !== null,
    busy,
    error: errorKind !== null,
    errorKind,
    pending,
    conflicts,
    lastSyncAt: config?.lastSyncAt ?? null,
    pairingCode: config?.pairingCode ?? null,
    create,
    join,
    syncNow,
    resolve,
    disable,
    deleteServer
  };
}
