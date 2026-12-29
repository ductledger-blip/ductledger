// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { openDB } from "idb";
import { test, expect, vi } from "vitest";
import { newProject } from "../src/model";
import { openProjects } from "../src/projectStore";
import { syncChanges } from "../src/sync";
import { BackupLimitError, type CloudBackups } from "../src/cloud";

function storage() {
  return {
    list: vi.fn(),
    download: vi.fn(),
    upload: vi.fn<CloudBackups["upload"]>(
      async (_, ticket) => "auto_" + ticket + ".gz",
    ),
    remove: vi.fn<CloudBackups["remove"]>(async () => {}),
  };
}

test("upgrade retains projects and only enqueues new edits", async () => {
  const name = crypto.randomUUID();
  const db = await openDB(name, 1, {
    upgrade: (db) => db.createObjectStore("projects", { keyPath: "id" }),
  });
  const p = newProject("Old tender", "Lahore");
  p.revs[0].frozen = true;
  await db.put("projects", p);
  db.close();
  const store = openProjects(name);
  expect(await store.getProject(p.id)).toEqual(p);
  expect(await store.records()).toEqual([]);
  const invalid = structuredClone(p);
  invalid.revs[0].frozen = false;
  await expect(store.save(invalid, true, true)).rejects.toThrow(
    "approved revision",
  );
  expect(await store.records()).toEqual([]);
  await store.save({ ...p, name: "Changed" }, true, true);
  expect((await store.readPending(p.id))?.project.name).toBe("Changed");
  await store.deleteProject(p.id);
  expect(await store.records()).toEqual([]);
});

test("edits made during upload remain pending and old copies survive network failures", async () => {
  const name = crypto.randomUUID();
  const store = openProjects(name);
  const p = newProject("First", "Lahore");
  const cloud = storage();
  await store.save(p, false, true);
  cloud.upload.mockImplementationOnce(async () => {
    await store.save({ ...p, name: "Second" }, true, true);
    return "auto_first.gz";
  });
  await syncChanges(store, cloud);
  expect((await store.readPending(p.id))?.project.name).toBe("Second");
  cloud.upload.mockRejectedValueOnce(Error("Network down"));
  expect((await syncChanges(store, cloud)).retry).toBe(true);
  expect(cloud.remove).not.toHaveBeenCalled();
  expect((await store.records())[0].key).toBe("auto_first.gz");

  const reopened = openProjects(name);
  cloud.remove.mockRejectedValueOnce(Error("Cleanup interrupted"));
  expect((await syncChanges(reopened, cloud)).retry).toBe(true);
  expect(cloud.upload.mock.calls[1][1]).toBe(cloud.upload.mock.calls[2][1]);
  expect(await reopened.readPending(p.id)).toBeUndefined();
  expect(cloud.remove).toHaveBeenCalledWith("auto_first.gz", true);
  expect((await syncChanges(reopened, cloud)).retry).toBe(false);
  expect(cloud.remove).toHaveBeenCalledTimes(2);
  expect(cloud.upload).toHaveBeenCalledTimes(3);
  expect((await reopened.records())[0].obsolete).toEqual([]);
});

test("one oversized backup cannot stop other projects syncing", async () => {
  const store = openProjects(crypto.randomUUID());
  const cloud = storage();
  const big = newProject("Large drawing", "");
  const small = newProject("Small drawing", "");
  for (const p of [big, small]) await store.save(p, false, true);
  cloud.upload.mockImplementation(async (project) => {
    if (project.id === big.id) throw new BackupLimitError("Too large");
    return "auto_small.gz";
  });
  const result = await syncChanges(store, cloud);
  expect(result.problem).toContain("Large drawing");
  expect(result.retry).toBe(false);
  expect(await store.readPending(small.id)).toBeUndefined();
  expect(await store.readPending(big.id)).toBeTruthy();
});
