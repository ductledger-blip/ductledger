import { useEffect, useRef, useState } from "react";
import { CloudUpload, RefreshCw, Trash2 } from "lucide-react";
import type { BackupItem, CloudBackups } from "./cloud";
import type { Project } from "./model";
import { validateProject } from "./io";
import { Modal } from "./ui";

type Props = {
  cloud: CloudBackups;
  project: Project;
  restore: (copy: Project) => void;
  close: () => void;
};

function details(item: BackupItem) {
  const date = item.created ? new Date(item.created).toLocaleString() : "Date unavailable";
  return (
    date +
    " · " +
    (item.bytes >= 1e6
      ? (item.bytes / 1e6).toFixed(1) + " MB"
      : Math.ceil(item.bytes / 1000) + " KB")
  );
}

export function CloudProjects({ cloud, project, restore, close }: Props) {
  const [items, setItems] = useState<BackupItem[]>([]);
  const [more, setMore] = useState(false);
  const [removing, setRemoving] = useState<BackupItem | null>(null);
  const [pending, setPending] = useState("Loading backups…");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const mounted = useRef(true);
  const busy = Boolean(pending);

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

  async function saveCopy() {
    await run("Saving to cloud…", async () => {
      await cloud.upload(project);
      setMessage("Backup saved. Save again after making changes.");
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
          <p>
            Save a private copy of this project, including PDF drawings,
            measurements, rates and revisions. Changes stay on this device until
            you save another copy.
          </p>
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
        <p>Restore opens a separate local copy. Existing projects are kept.</p>
        <div role="status">{pending || message}</div>
        {error && (
          <p className="issue" role="alert">
            {error}
          </p>
        )}
        {!busy && !error && !more && !items.length && <p>No cloud backups yet.</p>}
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
