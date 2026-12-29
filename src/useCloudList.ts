import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accountKey } from "./account";
import type { CloudBackups } from "./cloud";
import { projects, validateProject } from "./io";
import { projectReader, type CloudProject } from "./receive";

export function useCloudList(cloud: CloudBackups | null, paused: boolean) {
  const reader = useMemo(
    () => cloud && projectReader(projects, cloud, validateProject),
    [cloud],
  );
  const [items, setItems] = useState<CloudProject[]>([]);
  const [ready, setReady] = useState(
    !reader || paused || navigator.onLine === false,
  );
  const [issue, setIssue] = useState("");
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const refresh = useRef(() => {});
  const downloads = useRef(0);
  const enabled = () =>
    navigator.onLine !== false &&
    localStorage.getItem(accountKey("dl-sync-paused")) !== "1";

  useEffect(() => {
    if (!reader || paused) {
      setReady(true);
      return;
    }
    let live = true;
    let sequence = 0;
    const check = async () => {
      if (!live || !enabled()) return;
      const n = ++sequence;
      const active = () => live && n === sequence && enabled();
      try {
        const result = await reader.list(active);
        if (active()) {
          setItems(result.items);
          setIssue(
            result.invalid
              ? "A cloud backup could not be read. Check Cloud backups."
              : "",
          );
        }
      } catch {
        if (active())
          setIssue(
            "Could not check for changes on other devices. Retrying automatically.",
          );
      } finally {
        if (live && n === sequence) setReady(true);
      }
    };
    function visible() {
      // Let large PDF downloads finish even when they span several checks.
      if (document.visibilityState !== "hidden" && downloads.current === 0)
        void check();
    }
    refresh.current = check;
    void check();
    // A slow or unreachable server must not lock users out of local projects.
    const fallback = setTimeout(() => {
      if (live) setReady(true);
    }, 8000);
    const timer = setInterval(visible, 20000);
    window.addEventListener("online", check);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      live = false;
      clearTimeout(fallback);
      clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [reader, paused]);

  const receive = useCallback(
    async (entry: CloudProject, active: () => boolean) => {
      if (!reader || paused || !enabled()) return;
      downloads.current++;
      setReading(true);
      try {
        const result = await reader.open(entry, () => active() && enabled());
        if (active()) setReadError("");
        return result;
      } catch {
        if (active())
          setReadError(
            "Could not open the updated project. Your local work is safe. Retrying automatically.",
          );
      } finally {
        downloads.current--;
        if (!downloads.current) setReading(false);
      }
    },
    [reader, paused],
  );

  return {
    ready,
    items: paused ? [] : items,
    reading,
    issue: readError || issue,
    receive,
    refresh,
  };
}
