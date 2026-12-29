import { useEffect, useRef, useState } from "react";
import { accountKey } from "./account";
import type { CloudBackups } from "./cloud";
import { projects } from "./io";
import type { SyncRecord } from "./projectStore";
import { syncChanges } from "./sync";

const delay = 1800;
const maxDelay = 12000;

export function useAutoSync(cloud: CloudBackups | null, id?: string) {
  const preference = accountKey("dl-sync-paused");
  const [paused, setPaused] = useState(
    () => localStorage.getItem(preference) === "1",
  );
  const [online, setOnline] = useState(navigator.onLine !== false);
  const [records, setRecords] = useState<SyncRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const [problem, setProblem] = useState("");
  const schedule = useRef((_now = false) => {});

  useEffect(() => {
    if (!cloud) return;
    let alive = true,
      running = false,
      queuedAt = 0,
      attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = () =>
      alive &&
      navigator.onLine !== false &&
      localStorage.getItem(preference) !== "1";
    async function refresh() {
      const rows = await projects.records();
      if (alive) setRecords(rows);
      return rows;
    }
    async function flush() {
      if (running || !alive) return;
      running = true;
      queuedAt = 0;
      let retry = false;
      try {
        const rows = await refresh();
        if (!active()) return;
        if (rows.some((row) => row.pending || row.obsolete?.length)) {
          setBusy(true);
          const upload = () => syncChanges(projects, cloud!, active);
          const result = navigator.locks?.request
            ? await navigator.locks.request(accountKey("dl-sync"), upload)
            : await upload();
          retry = result.retry;
          if (alive) setProblem(result.problem);
          const latest = await refresh();
          if (!result.problem && latest.some((row) => row.pending))
            queuedAt ||= Date.now();
        } else setProblem("");
      } catch {
        retry = true;
        if (alive)
          setProblem("Cloud sync interrupted. Retrying automatically.");
      } finally {
        running = false;
        if (alive) {
          setBusy(false);
          setQueued(!!queuedAt);
          if (!retry) attempts = 0;
          if (active()) {
            if (queuedAt) plan();
            else if (retry)
              timer = setTimeout(
                flush,
                Math.min(120000, 5000 * 2 ** attempts++),
              );
          }
        }
      }
    }
    function plan(now = false) {
      if (!alive) return;
      clearTimeout(timer);
      queuedAt ||= Date.now();
      if (running) return;
      if (now || !active()) void flush();
      else {
        setQueued(true);
        timer = setTimeout(
          flush,
          Math.min(delay, maxDelay - (Date.now() - queuedAt)),
        );
      }
    }
    function connection() {
      setOnline(navigator.onLine !== false);
      plan(true);
    }
    function visibility() {
      if (document.visibilityState === "hidden" && queuedAt) plan(true);
      else if (document.visibilityState === "visible") plan(true);
    }
    function preferenceChanged(event: StorageEvent) {
      if (event.key === preference)
        setPaused(localStorage.getItem(preference) === "1");
    }
    schedule.current = plan;
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    window.addEventListener("storage", preferenceChanged);
    document.addEventListener("visibilitychange", visibility);
    plan(true);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      window.removeEventListener("storage", preferenceChanged);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [cloud, preference, paused]);

  const row = records.find((row) => row.id === id);
  const pending = queued || records.some((row) => row.pending);
  const status = paused
    ? "Cloud sync paused"
    : !online
      ? "Offline · Saved locally"
      : busy
        ? "Syncing to cloud…"
        : problem
          ? "Cloud sync needs attention"
          : pending
            ? "Cloud sync pending"
            : row?.key
              ? "Synced to cloud"
              : "Auto-sync on · Saved locally";
  return {
    status,
    busy,
    paused,
    problem: online && !paused ? problem : "",
    keys: records
      .map((row) => row.key)
      .filter(Boolean)
      .join(","),
    queue: () => schedule.current(),
    retry: () => schedule.current(true),
    toggle() {
      localStorage.setItem(preference, paused ? "0" : "1");
      setPaused(!paused);
    },
    async removed(key: string) {
      await projects.forget(key);
      setRecords(await projects.records());
    },
  };
}
export type AutoSync = ReturnType<typeof useAutoSync>;
