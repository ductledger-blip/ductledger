import { BackupLimitError, isAutomatic, type CloudBackups } from "./cloud";
import type { ProjectStore } from "./projectStore";

// One pass per batch. Read the latest saved version just before each upload.
// Failure on a single project must not block the others.
export async function syncChanges(
  store: ProjectStore,
  cloud: CloudBackups,
  active = () => true,
  lastLocalId?: string | null,
) {
  let problem = "",
    retry = false;
  // Upload live edits first. Among older files, keep the last open project
  // as the most recent choice when there are no edited projects in the cloud.
  const rows = await store.records();
  const priority = (row: (typeof rows)[number]) =>
    !row.backfill ? 0 : row.id === lastLocalId ? 2 : 1;
  for (const { id, pending } of rows.sort(
    (a, b) => priority(a) - priority(b),
  )) {
    if (!pending || !active()) continue;
    const work = await store.readPending(id);
    if (!work || !active()) continue;
    try {
      const key = await cloud.upload(work.project, work.ticket, work.backfill);
      await store.acknowledge(id, work.ticket, work.previous, key);
    } catch (e) {
      if (e instanceof BackupLimitError) {
        problem =
          work.project.name +
          " exceeds the backup limit. Download a local backup.";
      } else {
        retry = true;
        problem ||=
          "Could not upload " +
          work.project.name +
          ". Changes are saved locally. Retrying automatically.";
      }
    }
  }

  // Only retire automatic objects recorded by this browser after the next
  // upload is safely committed. Failed cleanup can resume on another pass.
  for (const row of await store.records()) {
    for (const key of row.obsolete ?? []) {
      if (!active() || !isAutomatic(key) || row.key === key) continue;
      try {
        await cloud.remove(key, true);
        await store.forget(key);
      } catch {
        retry = true;
      }
    }
  }
  return { retry, problem };
}
