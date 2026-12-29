import { openDB, type DBSchema } from "idb";
import type { Project } from "./model";
import { isBackfill } from "./cloud";

export type SyncRecord = {
  id: string;
  pending?: string;
  backfill?: boolean;
  key?: string;
  obsolete?: string[];
  receivedAt?: string;
};
interface ProjectDB extends DBSchema {
  projects: { key: string; value: Project };
  sync: { key: string; value: SyncRecord };
}

function changedBaseline(stored: Project, incoming: Project) {
  return stored.revs.some(
    (baseline) =>
      baseline.frozen &&
      JSON.stringify(incoming.revs.find((rev) => rev.id === baseline.id)) !==
        JSON.stringify(baseline),
  );
}

export function openProjects(name: string) {
  const db = openDB<ProjectDB>(name, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) db.createObjectStore("projects", { keyPath: "id" });
      if (oldVersion < 2) db.createObjectStore("sync", { keyPath: "id" });
    },
    blocking() {
      void db.then((connection) => connection.close());
    },
  });

  // A sync row without a key records an explicit cloud deletion. Only
  // projects with no row have never been considered for upload.
  async function queueUntracked() {
    const tx = (await db).transaction(["projects", "sync"], "readwrite");
    const sync = tx.objectStore("sync");
    const [ids, known] = await Promise.all([
      tx.objectStore("projects").getAllKeys(),
      sync.getAllKeys(),
    ]);
    const tracked = new Set(known);
    for (const id of ids) {
      if (!tracked.has(id))
        await sync.add({ id, pending: crypto.randomUUID(), backfill: true });
    }
    await tx.done;
  }

  async function save(
    p: Project,
    requireExisting = false,
    enqueue: boolean | "backfill" = false,
  ) {
    const tx = (await db).transaction(["projects", "sync"], "readwrite");
    const projects = tx.objectStore("projects");
    const stored = await projects.get(p.id);
    if (requireExisting && !stored)
      throw Error(
        "This project was deleted. Open another project to continue.",
      );
    if (stored && changedBaseline(stored, p))
      throw Error(
        "The approved revision on this device has changed. Reopen the saved project before editing.",
      );
    // Store only a ticket alongside the edit. The PDFs stay in one place.
    if (enqueue) {
      const sync = tx.objectStore("sync");
      const previous = await sync.get(p.id);
      await sync.put({
        ...previous,
        id: p.id,
        pending: crypto.randomUUID(),
        backfill: enqueue === "backfill",
      });
    }
    await projects.put(p);
    await tx.done;
  }

  async function deleteProject(id: string) {
    const tx = (await db).transaction(["projects", "sync"], "readwrite");
    await tx.objectStore("projects").delete(id);
    await tx.objectStore("sync").delete(id);
    await tx.done;
  }

  async function readPending(id: string) {
    const tx = (await db).transaction(["projects", "sync"]);
    const record = await tx.objectStore("sync").get(id);
    if (!record?.pending) return;
    const project = await tx.objectStore("projects").get(id);
    if (project)
      return {
        project,
        ticket: record.pending,
        previous: record.key,
        backfill: record.backfill,
      };
  }

  // A later edit may have committed while the upload was in flight. Only
  // acknowledge our own ticket, and never rotate a newer tab's backup.
  async function acknowledge(
    id: string,
    ticket: string,
    previous: string | undefined,
    key: string,
  ) {
    const tx = (await db).transaction("sync", "readwrite");
    const row = await tx.store.get(id);
    if (!row || row.key !== previous || !row.pending) return;
    if (row.pending === ticket) {
      delete row.pending;
      delete row.backfill;
    }
    if (previous && previous !== key)
      row.obsolete = [...(row.obsolete ?? []), previous];
    row.key = key;
    delete row.receivedAt;
    await tx.store.put(row);
    await tx.done;
  }

  // Recheck the local version in the same transaction as the download write.
  // A save, delete or newer pull during a slow download takes precedence.
  async function receive(
    project: Project,
    key: string,
    created: string,
    expected: string | undefined,
    active: () => boolean,
  ) {
    const tx = (await db).transaction(["projects", "sync"], "readwrite");
    const sync = tx.objectStore("sync");
    const projects = tx.objectStore("projects");
    const row = await sync.get(project.id);
    const stored = await projects.get(project.id);
    if (!active() || row?.pending || row?.key !== expected) return;
    if (
      row?.receivedAt &&
      row.key &&
      !isBackfill(row.key) &&
      Date.parse(created) < Date.parse(row.receivedAt)
    )
      return;

    // Keep any untracked local work and divergent approved revisions intact.
    const preserved =
      !!stored &&
      ((!row?.key && JSON.stringify(stored) !== JSON.stringify(project)) ||
        changedBaseline(stored, project));
    if (preserved) {
      const id = crypto.randomUUID();
      await projects.add({
        ...stored,
        id,
        name: stored.name + " (local copy)",
      });
      await sync.add({ id, pending: crypto.randomUUID(), backfill: true });
    }
    await projects.put(project);
    await sync.put({ ...row, id: project.id, key, receivedAt: created });
    await tx.done;
    return { project, preserved };
  }

  async function forget(key: string) {
    const tx = (await db).transaction("sync", "readwrite");
    for (const row of await tx.store.getAll()) {
      if (row.key !== key && !row.obsolete?.includes(key)) continue;
      if (row.key === key) {
        delete row.key;
        delete row.receivedAt;
      }
      row.obsolete = row.obsolete?.filter((old) => old !== key);
      await tx.store.put(row);
    }
    await tx.done;
  }

  return {
    save,
    queueUntracked,
    deleteProject,
    readPending,
    acknowledge,
    receive,
    forget,
    getProject: async (id: string) => (await db).get("projects", id),
    allProjects: async () => (await db).getAll("projects"),
    records: async () => (await db).getAll("sync"),
  };
}
export type ProjectStore = ReturnType<typeof openProjects>;
