import {
  isAutomatic,
  isBackfill,
  projectIdForKey,
  type BackupItem,
  type CloudBackups,
} from "./cloud";
import type { Project } from "./model";
import type { ProjectStore } from "./projectStore";

export type CloudProject = BackupItem & {
  id: string;
  expected?: string;
  multiple: boolean;
};

export function projectReader(
  store: ProjectStore,
  cloud: CloudBackups,
  validate: (data: unknown) => Promise<Project>,
) {
  const legacyIds = new Map<string, string>();
  async function read(key: string) {
    const project = await validate(await cloud.download(key));
    if (!project.id) throw Error("Missing project ID.");
    return project;
  }

  async function list(active = () => true) {
    const records = await store.records();
    const byId = new Map(records.map((row) => [row.id, row]));
    const entries = new Map<string, CloudProject>();
    const seen = new Set<string>();
    for (const row of records) {
      if (row.key && !projectIdForKey(row.key)) legacyIds.set(row.key, row.id);
      for (const old of row.obsolete ?? []) seen.add(old);
    }
    let offset = 0;
    let invalid = false;
    // Supabase returns newest first by server creation time, independent
    // of the device clocks. Manual snapshots never change the active project.
    while (active()) {
      const page = await cloud.list(offset, true);
      for (const item of page.items) {
        if (!active() || seen.has(item.key) || !isAutomatic(item.key)) continue;
        seen.add(item.key);
        let id = projectIdForKey(item.key) ?? legacyIds.get(item.key);
        if (!id) {
          // Earlier versions stored only a random ticket and the display name.
          try {
            id = (await read(item.key)).id;
            legacyIds.set(item.key, id);
          } catch {
            invalid = true;
            continue;
          }
        }
        const current = entries.get(id);
        // Uploading an older browser copy does not make it a new edit.
        // Prefer the newest edited version even across listing pages.
        if (current && (!isBackfill(current.key) || isBackfill(item.key))) {
          current.multiple = true;
          continue;
        }
        if (current) entries.delete(id);
        entries.set(id, {
          ...item,
          id,
          multiple: !!current,
          expected: byId.get(id)?.key,
        });
      }
      if (!page.more || !page.items.length) break;
      offset += page.items.length;
    }
    const items = [...entries.values()].sort(
      (a, b) => Number(isBackfill(a.key)) - Number(isBackfill(b.key)),
    );
    return { items, invalid };
  }

  async function open(entry: CloudProject, active = () => true) {
    const local = (await store.records()).find((row) => row.id === entry.id);
    if (!active() || local?.pending) return;
    if (local?.key === entry.key) {
      const project = await store.getProject(entry.id);
      if (project && active()) return { project, preserved: false };
    }
    if (local?.key !== entry.expected) return;
    const project = await read(entry.key);
    if (project.id !== entry.id) throw Error("Cloud project ID mismatch.");
    return store.receive(
      project,
      entry.key,
      entry.created ?? "",
      entry.expected,
      active,
    );
  }
  return { list, open };
}
