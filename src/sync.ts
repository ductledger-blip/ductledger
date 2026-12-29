import { BackupLimitError, isAutomatic, type CloudBackups } from "./cloud";
import type { ProjectStore } from "./projectStore";

// One pass per batch. Read the latest saved version just before each upload.
// Failure on a single project must not block the others.
export async function syncChanges(
  store: ProjectStore,
  cloud: CloudBackups,
  active = () => true,
) {
  let problem = "",
    retry = false;
  for (const { id, pending } of await store.records()) {
    if (!pending || !active()) continue;
    const work = await store.readPending(id);
    if (!work || !active()) continue;
    try {
      const key = await cloud.upload(work.project, work.ticket);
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
