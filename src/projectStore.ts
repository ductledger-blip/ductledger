import { openDB, type DBSchema } from "idb";
import type { Project } from "./model";

export type SyncRecord = {
  id: string;
  pending?: string;
  key?: string;
  obsolete?: string[];
};
interface ProjectDB extends DBSchema {
  projects: { key: string; value: Project };
  sync: { key: string; value: SyncRecord };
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

  async function save(p: Project, requireExisting = false, enqueue = false) {
    const tx = (await db).transaction(["projects", "sync"], "readwrite");
    const projects = tx.objectStore("projects");
    const stored = await projects.get(p.id);
    if (requireExisting && !stored)
      throw Error(
        "This project was deleted. Open another project to continue.",
      );
    for (const baseline of stored?.revs.filter((v) => v.frozen) ?? []) {
      const candidate = p.revs.find((v) => v.id === baseline.id);
      if (JSON.stringify(candidate) !== JSON.stringify(baseline)) {
        throw Error(
          "The approved revision on this device has changed. Reopen the saved project before editing.",
        );
      }
    }
    // Store only a ticket alongside the edit. The PDFs stay in one place.
    if (enqueue) {
      const sync = tx.objectStore("sync");
      const previous = await sync.get(p.id);
      await sync.put({ ...previous, id: p.id, pending: crypto.randomUUID() });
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
      return { project, ticket: record.pending, previous: record.key };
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
    if (row.pending === ticket) delete row.pending;
    if (previous && previous !== key)
      row.obsolete = [...(row.obsolete ?? []), previous];
    row.key = key;
    await tx.store.put(row);
    await tx.done;
  }

  async function forget(key: string) {
    const tx = (await db).transaction("sync", "readwrite");
    for (const row of await tx.store.getAll()) {
      if (row.key !== key && !row.obsolete?.includes(key)) continue;
      if (row.key === key) delete row.key;
      row.obsolete = row.obsolete?.filter((old) => old !== key);
      await tx.store.put(row);
    }
    await tx.done;
  }

  return {
    save,
    deleteProject,
    readPending,
    acknowledge,
    forget,
    getProject: async (id: string) => (await db).get("projects", id),
    allProjects: async () => (await db).getAll("projects"),
    records: async () => (await db).getAll("sync"),
  };
}
export type ProjectStore = ReturnType<typeof openProjects>;
