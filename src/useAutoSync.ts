import { useEffect, useRef, useState } from "react";
import { accountKey } from "./account";
import type { CloudBackups } from "./cloud";
import { projects } from "./io";
import type { SyncRecord } from "./projectStore";
import { syncChanges } from "./sync";
import { useCloudList } from "./useCloudList";
import type { CloudProject } from "./receive";

const delay = 1800;
const maxDelay = 12000;

export function useAutoSync(cloud: CloudBackups | null, id?: string) {
  const preference = accountKey("dl-sync-paused");
  const [paused, setPaused] = useState(
    () => localStorage.getItem(preference) === "1",
  );
  const incoming = useCloudList(cloud, paused);
  const [online, setOnline] = useState(navigator.onLine !== false);
  const [records, setRecords] = useState<SyncRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const [problem, setProblem] = useState("");
  const schedule = useRef((_now = false) => {});
  const finish = useRef(async () => true);

  useEffect(() => {
    if (!cloud) return;
    let alive = true,
      scanned = false,
      running: Promise<void> | undefined,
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
    function flush() {
      if (!alive) return;
      return (running ??= uploadBatch());
    }
    async function uploadBatch() {
      queuedAt = 0;
      let retry = false;
      try {
        if (!scanned && active()) {
          await projects.queueUntracked();
          scanned = true;
        }
        const rows = await refresh();
        if (!active()) return;
        if (rows.some((row) => row.pending || row.obsolete?.length)) {
          setBusy(true);
          const upload = () =>
            syncChanges(
              projects,
              cloud!,
              active,
              localStorage.getItem(accountKey("dl-active")),
            );
          const result = navigator.locks?.request
            ? await navigator.locks.request(accountKey("dl-sync"), upload)
            : await upload();
          retry = result.retry;
          if (alive) setProblem(result.problem);
          const latest = await refresh();
          if (alive && !result.problem) incoming.refresh.current();
          if (!result.problem && latest.some((row) => row.pending))
            queuedAt ||= Date.now();
        } else setProblem("");
      } catch {
        retry = true;
        if (alive)
          setProblem("Cloud sync interrupted. Retrying automatically.");
      } finally {
        running = undefined;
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
    finish.current = async () => {
      // Include edits made during an earlier upload and bypass the debounce
      // while the user still has a valid session.
      if (running) await running;
      clearTimeout(timer);
      await flush();
      return !(await projects.records()).some((row) => row.pending);
    };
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
  const issue = problem || incoming.issue;
  const status = paused
    ? "Cloud sync paused"
    : !online
      ? "Offline · Saved locally"
      : incoming.reading
        ? "Receiving cloud changes…"
        : busy
          ? "Syncing to cloud…"
          : issue
            ? "Cloud sync needs attention"
            : pending
              ? "Cloud sync pending"
              : row?.key
                ? "Synced to cloud"
                : "Auto-sync on · Saved locally";
  return {
    status,
    busy: busy || incoming.reading,
    reading: incoming.reading,
    paused,
    ready: incoming.ready,
    remote: incoming.items,
    currentKey: row?.key,
    pending: !!row?.pending || queued,
    pendingCount: records.filter((item) => item.pending).length,
    check: () => incoming.refresh.current(),
    async receive(entry: CloudProject, active: () => boolean) {
      const result = await incoming.receive(entry, active);
      if (result?.preserved) schedule.current();
      if (result && active()) setRecords(await projects.records());
      return result;
    },
    problem: online && !paused ? issue : "",
    keys: records
      .map((row) => row.key)
      .filter(Boolean)
      .join(","),
    queue: () => schedule.current(),
    finish,
    retry() {
      schedule.current(true);
      incoming.refresh.current();
    },
    toggle() {
      localStorage.setItem(preference, paused ? "0" : "1");
      setPaused(!paused);
    },
    async removed(key: string) {
      await projects.forget(key);
      incoming.refresh.current();
      setRecords(await projects.records());
    },
  };
}
export type AutoSync = ReturnType<typeof useAutoSync>;
