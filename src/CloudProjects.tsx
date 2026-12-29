import { useEffect, useRef, useState } from "react";
import { CloudUpload, RefreshCw, Trash2 } from "lucide-react";
import { isAutomatic, type BackupItem, type CloudBackups } from "./cloud";
import type { AutoSync } from "./useAutoSync";
import type { Project } from "./model";
import { validateProject } from "./io";
import { Modal } from "./ui";

type Props = {
  cloud: CloudBackups;
  sync?: AutoSync;
  project: Project;
  restore: (copy: Project) => void;
  close: () => void;
};

function details(item: BackupItem) {
  const date = item.created
    ? new Date(item.created).toLocaleString()
    : "Date unavailable";
  return (
    (isAutomatic(item.key) ? "Automatic · " : "Manual · ") +
    date +
    " · " +
    (item.bytes >= 1e6
      ? (item.bytes / 1e6).toFixed(1) + " MB"
      : Math.ceil(item.bytes / 1000) + " KB")
  );
}

export function CloudProjects({ cloud, project, restore, close, sync }: Props) {
  const [items, setItems] = useState<BackupItem[]>([]);
  const [more, setMore] = useState(false);
  const [removing, setRemoving] = useState<BackupItem | null>(null);
  const [pending, setPending] = useState("Loading backups…");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const mounted = useRef(true);
  const busy = Boolean(pending);
  const listedKeys = useRef(sync?.keys);

  async function load(offset = 0) {
    const page = await cloud.list(offset);
    setItems((old) => (offset ? [...old, ...page.items] : page.items));
    setMore(page.more);
  }

  async function run(label: string, action: () => Promise<void>) {
    setPending(label);
    setMessage("");
    setError("");
    try {
      await action();
    } catch (e) {
      const reason =
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Check your connection and try again.";
      setError(label.replace("…", "") + " failed. " + reason);
    } finally {
      setPending("");
    }
  }

  function refresh() {
    return run("Loading backups…", () => load());
  }

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [cloud]);

  useEffect(() => {
    if (busy || removing || sync?.busy || listedKeys.current === sync?.keys)
      return;
    listedKeys.current = sync?.keys;
    void refresh();
  }, [busy, removing, sync?.busy, sync?.keys]);

  async function saveCopy() {
    await run("Saving to cloud…", async () => {
      await cloud.upload(project);
      setMessage(
        "Backup saved. This manual copy will stay until you delete it.",
      );
      try {
        await load();
      } catch {
        setError(
          "Could not refresh your backup list. Select Refresh to retry.",
        );
      }
    });
  }

  return (
    <Modal title="Cloud backups" close={close}>
      <section className="cloud-projects">
        <div className="cloud-source">
          <strong>{project.name}</strong>
          {sync && (
            <>
              <div className="cloud-heading">
                <b aria-live="polite">{sync.status}</b>
                <button className="secondary" onClick={sync.toggle}>
                  {sync.paused ? "Resume auto-sync" : "Pause auto-sync"}
                </button>
              </div>
              <p>
                {sync.paused
                  ? "Automatic uploads and downloads are paused in this browser. An upload already in progress may finish."
                  : "All projects in this account sync to Supabase, including existing projects and restored copies. The workspace checks for updates every 20 seconds while visible."}
              </p>
              {sync.pendingCount > 0 && (
                <p>
                  {sync.pendingCount}{" "}
                  {sync.pendingCount === 1 ? "project" : "projects"} waiting to
                  sync
                </p>
              )}
              {sync.problem && (
                <div className="actionrow wrap">
                  <p className="issue" role="alert">
                    {sync.problem}
                  </p>
                  <button
                    className="secondary"
                    disabled={sync.busy}
                    onClick={sync.retry}
                  >
                    Retry sync
                  </button>
                </div>
              )}
            </>
          )}
          {sync?.remote.some(
            (entry) => entry.id === project.id && entry.multiple,
          ) && (
            <p className="issue">
              This project has multiple versions. The latest upload opens
              automatically. You can restore an earlier version as a separate
              project below.
            </p>
          )}
          <p>Save a separate manual backup to keep this version.</p>
          <button
            className="primary"
            disabled={busy || !!removing}
            onClick={saveCopy}
          >
            <CloudUpload />
            Save to cloud
          </button>
          <small>Up to 50 MB compressed per backup</small>
        </div>
        <div className="cloud-heading">
          <h3>Saved backups</h3>
          <button
            className="secondary"
            disabled={busy || !!removing}
            onClick={refresh}
          >
            <RefreshCw />
            Refresh
          </button>
        </div>
        <p>Restore creates a separate project that syncs to your account.</p>
        <div role="status">{pending || message}</div>
        {error && (
          <p className="issue" role="alert">
            {error}
          </p>
        )}
        {!busy && !error && !more && !items.length && (
          <p>No cloud backups yet.</p>
        )}
        <ul aria-label="Saved cloud backups">
          {items.map((item) => (
            <li key={item.key}>
              <div>
                <strong>{item.name}</strong>
                <small>{details(item)}</small>
              </div>
              {removing?.key === item.key ? (
                <div className="cloud-remove">
                  <p>
                    Permanently delete this cloud backup? Local projects will
                    stay on this device.
                  </p>
                  <div className="actionrow wrap">
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => setRemoving(null)}
                    >
                      Cancel
                    </button>
                    <button
                      className="danger"
                      disabled={busy}
                      onClick={() =>
                        run("Deleting backup…", async () => {
                          await cloud.remove(item.key);
                          if (isAutomatic(item.key))
                            await sync?.removed(item.key);
                          setItems((old) =>
                            old.filter((row) => row.key !== item.key),
                          );
                          setRemoving(null);
                          setMessage("Cloud backup deleted.");
                        })
                      }
                    >
                      Delete backup
                    </button>
                  </div>
                </div>
              ) : (
                <div className="actionrow">
                  <button
                    className="secondary"
                    disabled={busy || !!removing}
                    onClick={() =>
                      run("Restoring backup…", async () => {
                        const copy = await validateProject(
                          await cloud.download(item.key),
                        );
                        if (mounted.current) restore(copy);
                      })
                    }
                  >
                    Restore
                  </button>
                  <button
                    className="secondary"
                    aria-label={
                      "Delete cloud backup of " +
                      item.name +
                      " from " +
                      details(item)
                    }
                    disabled={busy || !!removing}
                    onClick={() => setRemoving(item)}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {more && (
          <button
            className="secondary"
            disabled={busy || !!removing}
            onClick={() =>
              run("Loading more backups…", () => load(items.length))
            }
          >
            Load more
          </button>
        )}
      </section>
    </Modal>
  );
}
