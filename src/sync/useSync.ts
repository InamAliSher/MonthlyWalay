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
  resolveConflictOp,
  type HouseholdKeys,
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
  `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export interface SyncHook {
  enabled: boolean;
  busy: boolean;
  error: boolean;
  pending: number;
  conflicts: SyncConflict[];
  lastSyncAt: string | null;
  pairingCode: string | null;
  create: () => Promise<string | null>;
  join: (code: string) => Promise<boolean>;
  syncNow: () => Promise<boolean>;
  resolve: (conflict: SyncConflict, chosenId: string) => Promise<boolean>;
  disable: () => void;
  deleteServer: () => Promise<boolean>;
}

/**
 * Household sync wiring. Local hisaab is the working copy; every
 * real-state change diffs into the offline outbox. Demo mode never
 * enqueues, pulls or applies. Operator hisaab is separate and is
 * deliberately not synced here.
 */
export function useSync(opts: {
  state: AppState;
  mode: "demo" | "real";
  today: string;
  applyRemote: (next: AppState) => void;
}): SyncHook {
  const { state, mode, today, applyRemote } = opts;
  const [config, setConfig] = useState<SyncConfig | null>(loadConfig);
  const [keys, setKeys] = useState<HouseholdKeys | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const clientRef = useRef<SyncClient | null>(null);
  const prevRef = useRef<AppState | null>(null);
  const readyRef = useRef(false);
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
    setPending(client.pending().length);
    setConflicts(materialize(client.log()).conflicts);
  }, []);

  const makeClient = useCallback(
    (cfg: SyncConfig, k: HouseholdKeys): SyncClient => {
      const client = new SyncClient(storage, { baseUrl: RELAY_BASE, keys: k }, false);
      clientRef.current = client;
      return client;
    },
    []
  );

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
      .catch(() => setError(true));
    return () => {
      live = false;
    };
  }, [config, keys, makeClient, refreshStatus]);

  const applyFromLog = useCallback(
    (client: SyncClient): boolean => {
      const log = client.log();
      if (!log.length) return true;
      const next = applyMaterialized(stateRef.current, materialize(log), today);
      prevRef.current = next;
      readyRef.current = true;
      if (JSON.stringify(next) !== JSON.stringify(stateRef.current)) applyRemote(next);
      refreshStatus();
      return true;
    },
    [applyRemote, refreshStatus, today]
  );

  const runSync = useCallback(
    async (client: SyncClient, cfg: SyncConfig): Promise<boolean> => {
      if (modeRef.current !== "real") return false;
      setBusy(true);
      setError(false);
      try {
        await client.syncNow();
        const ok = applyFromLog(client);
        const stamped = { ...cfg, lastSyncAt: new Date().toISOString() };
        storage.set(CONFIG_KEY, JSON.stringify(stamped));
        setConfig(stamped);
        refreshStatus();
        return ok;
      } catch {
        setError(true);
        refreshStatus();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [applyFromLog, refreshStatus]
  );

  // Diff every real-state change into the outbox once initialised.
  useEffect(() => {
    if (mode !== "real" || !config || !clientRef.current || !readyRef.current) {
      if (mode === "real") prevRef.current = state;
      return;
    }
    const prev = prevRef.current;
    prevRef.current = state;
    if (!prev || prev.demoMode || state.demoMode) return;
    try {
      const ops = diffToOps(prev, state, config.deviceId, hlc(), clientRef.current.heads());
      if (ops.length) {
        clientRef.current.enqueue(ops);
        refreshStatus();
        if (navigator.onLine) void runSync(clientRef.current, config);
      }
    } catch {
      setError(true);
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

  const create = useCallback(async (): Promise<string | null> => {
    if (modeRef.current !== "real" || busy) return null;
    setBusy(true);
    setError(false);
    try {
      const k = await generateHouseholdKeys();
      const cfg: SyncConfig = { pairingCode: k.pairingCode, deviceId: newDeviceId() };
      const client = makeClient(cfg, k);
      client.clearLocal();
      client.enqueue(initialOps(stateRef.current, cfg.deviceId, hlc()));
      storage.set(CONFIG_KEY, JSON.stringify(cfg));
      setConfig(cfg);
      setKeys(k);
      prevRef.current = stateRef.current;
      readyRef.current = true;
      refreshStatus();
      await runSync(client, cfg);
      return k.pairingCode;
    } catch {
      setError(true);
      return null;
    } finally {
      setBusy(false);
    }
  }, [busy, hlc, makeClient, refreshStatus, runSync]);

  const join = useCallback(
    async (code: string): Promise<boolean> => {
      if (modeRef.current !== "real" || busy) return false;
      setBusy(true);
      setError(false);
      try {
        const k = await keysFromPairingCode(code.trim());
        const cfg: SyncConfig = { pairingCode: k.pairingCode, deviceId: newDeviceId() };
        const client = makeClient(cfg, k);
        client.clearLocal();
        // Pull first, then union any unseen local records. Local ops
        // get no remote parents, so same-record differences surface
        // as conflicts instead of silently winning.
        await client.syncNow();
        const remote = materialize(client.log());
        const local = stateRef.current;
        if (local.walay.length || local.entries.length || local.money.length) {
          const { householdName: _hn, billingStartDay: _bsd, ...rest } = local;
          const joinOps = diffToOps({ ...rest, walay: [], entries: [], money: [] }, local, cfg.deviceId, hlc(), () => []);
          // Drop ops whose payload already matches the remote record.
          const remoteJson = new Map<string, string>();
          for (const w of remote.walay) remoteJson.set(`wala:${w.id}`, JSON.stringify(w));
          for (const e of remote.entries) remoteJson.set(`day:${e.walaId}|${e.date}`, JSON.stringify(e));
          for (const m of remote.money) remoteJson.set(`money:${m.id}`, JSON.stringify(m));
          client.enqueue(joinOps.filter((op) => remoteJson.get(op.key) !== JSON.stringify(op.payload)));
        }
        storage.set(CONFIG_KEY, JSON.stringify(cfg));
        setConfig(cfg);
        setKeys(k);
        const ok = await runSync(client, cfg);
        refreshStatus();
        return ok;
      } catch {
        setError(true);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [busy, hlc, makeClient, refreshStatus, runSync, today]
  );

  const syncNow = useCallback(async (): Promise<boolean> => {
    if (!config || !keys || busy) return false;
    const client = clientRef.current ?? makeClient(config, keys);
    return runSync(client, config);
  }, [config, keys, busy, makeClient, runSync]);

  const resolve = useCallback(
    async (conflict: SyncConflict, chosenId: string): Promise<boolean> => {
      if (!config || !clientRef.current) return false;
      const chosen = conflict.ops.find((o) => o.id === chosenId);
      if (!chosen) return false;
      try {
        clientRef.current.enqueue([resolveConflictOp(conflict, chosen, config.deviceId, hlc())]);
        applyFromLog(clientRef.current);
        return runSync(clientRef.current, config);
      } catch {
        setError(true);
        return false;
      }
    },
    [config, hlc, applyFromLog, runSync]
  );

  const disable = useCallback(() => {
    clientRef.current?.clearLocal();
    clientRef.current = null;
    readyRef.current = false;
    prevRef.current = null;
    try {
      localStorage.removeItem(CONFIG_KEY);
    } catch {
      /* local hisaab untouched either way */
    }
    setConfig(null);
    setKeys(null);
    setPending(0);
    setConflicts([]);
    setError(false);
  }, []);

  const deleteServer = useCallback(async (): Promise<boolean> => {
    if (!config || !keys || busy) return false;
    setBusy(true);
    try {
      const client = clientRef.current ?? makeClient(config, keys);
      await client.deleteServerCopy();
      disable();
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  }, [config, keys, busy, makeClient, disable]);

  return {
    enabled: config !== null,
    busy,
    error,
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
