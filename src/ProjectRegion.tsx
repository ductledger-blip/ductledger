import { useEffect, useRef, useState } from "react";
import { changeCurrency, exchangeNote, needsExchange } from "./exchange";
import type { Project } from "./model";
import { accountRegion, regionPreset, type RegionalSettings } from "./region";
import { RegionalFields } from "./RegionalFields";
import { Modal } from "./ui";

export function ProjectRegion({
  project,
  apply,
  close,
  frozen,
  convertUnits,
}: {
  project: Project;
  apply: (project: Project) => void;
  close: () => void;
  frozen: boolean;
  convertUnits: () => void;
}) {
  const settings = project.regionalSettings ?? regionPreset("PK");
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<RegionalSettings | null>(null);
  const [failed, setFailed] = useState<RegionalSettings | null>(null);
  useEffect(() => {
    setPending(null);
    setFailed(null);
    return () => request.current?.abort();
  }, [project]);
  function cancel() {
    request.current?.abort();
    close();
  }
  async function change(next: RegionalSettings) {
    request.current?.abort();
    setFailed(null);
    if (next.currency === settings.currency || !needsExchange(project)) {
      setPending(null);
      apply({ ...project, regionalSettings: next });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(next);
    const timeout = setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      setFailed(next);
      setPending(null);
    }, 10000);
    try {
      const converted = await changeCurrency(project, next, controller.signal);
      if (!controller.signal.aborted) apply(converted);
    } catch {
      if (!controller.signal.aborted) setFailed(next);
    } finally {
      clearTimeout(timeout);
      if (!controller.signal.aborted) setPending(null);
    }
  }
  return (
    <Modal title="Project settings" close={cancel}>
      <p>
        Changing currency converts rates and labour across revisions using the
        latest exchange rate. Original prices stay saved.
      </p>
      <RegionalFields
        value={pending ?? settings}
        disabled={!!pending}
        onChange={change}
      />
      {pending ? (
        <p role="status">
          Getting the latest {settings.currency} to {pending.currency} rate…
        </p>
      ) : failed ? (
        <div className="issue" role="alert">
          <p>
            Could not get a current rate. Your settings and {settings.currency}{" "}
            prices are unchanged.
          </p>
          <button onClick={() => change(failed)}>Retry conversion</button>
        </div>
      ) : project.exchange ? (
        <p role="status" className="exchange-note">
          {exchangeNote(project.exchange)}
          <br />
          Rates use their original currencies. This quote stays fixed until you
          change currency again.
        </p>
      ) : null}
      <button disabled={!!pending} onClick={() => change({ ...accountRegion })}>
        Apply account defaults
      </button>
      <button disabled={frozen || !!pending} onClick={convertUnits}>
        Convert working revision rates to {settings.units} units
      </button>
    </Modal>
  );
}
