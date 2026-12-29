// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { openDB } from "idb";
import { test, expect, vi } from "vitest";
import { newProject } from "../src/model";
import { openProjects } from "../src/projectStore";
import { syncChanges } from "../src/sync";
import { projectReader } from "../src/receive";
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

test("upgraded projects sync without an edit, then normal edits take priority", async () => {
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
  await store.queueUntracked();
  expect((await store.readPending(p.id))?.backfill).toBe(true);
  await store.save({ ...p, name: "Changed" }, true, true);
  expect((await store.readPending(p.id))?.backfill).toBe(false);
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

test("a slow cloud download cannot replace a local edit, deletion, or newer download", async () => {
  const store = openProjects(crypto.randomUUID());
  const original = newProject("Workshop", "Lahore");
  const active = () => true;
  await store.receive(
    original,
    "auto_first.gz",
    "2026-12-10",
    undefined,
    active,
  );
  const changed = { ...original, location: "London" };
  const incoming = { ...original, location: "Glasgow" };
  expect(
    await store.receive(
      changed,
      "auto_second.gz",
      "2026-12-12",
      "auto_first.gz",
      active,
    ),
  ).toBeTruthy();
  expect(
    await store.receive(
      incoming,
      "auto_old.gz",
      "2026-12-11",
      "auto_first.gz",
      active,
    ),
  ).toBeUndefined();
  expect(await store.getProject(original.id)).toEqual(changed);
  await store.save({ ...original, location: "Karachi" }, true, true);
  expect(
    await store.receive(
      incoming,
      "auto_third.gz",
      "2026-12-13",
      "auto_second.gz",
      active,
    ),
  ).toBeUndefined();
  expect((await store.readPending(original.id))?.project.location).toBe(
    "Karachi",
  );
  await store.deleteProject(original.id);
  expect(
    await store.receive(
      incoming,
      "auto_third.gz",
      "2026-12-13",
      "auto_second.gz",
      active,
    ),
  ).toBeUndefined();
  expect(await store.getProject(original.id)).toBeUndefined();
});

test("untracked projects and divergent approved revisions survive as local copies", async () => {
  const store = openProjects(crypto.randomUUID());
  const original = newProject("Previous project", "Lahore");
  await store.save(original);
  const updated = structuredClone(original);
  updated.revs[0].frozen = true;
  const received = await store.receive(
    updated,
    "auto_new.gz",
    "2026-12-10",
    undefined,
    () => true,
  );
  expect(received?.preserved).toBe(true);
  const next = structuredClone(updated);
  next.revs[0].date = "2026-12-24";
  expect(
    (
      await store.receive(
        next,
        "auto_last.gz",
        "2026-12-25",
        "auto_new.gz",
        () => true,
      )
    )?.preserved,
  ).toBe(true);
  expect(await store.getProject(original.id)).toEqual(next);
  const copies = (await store.allProjects()).filter(
    (p) => p.id !== original.id,
  );
  expect(copies.map((p) => p.revs)).toEqual(
    expect.arrayContaining([original.revs, updated.revs]),
  );
  expect((await store.records()).length).toBe(3);
  for (const copy of copies)
    expect((await store.readPending(copy.id))?.backfill).toBe(true);
});

test("old automatic backups work across pages, manual copies are skipped and duplicate names stay distinct", async () => {
  const store = openProjects(crypto.randomUUID());
  const cloud = storage();
  const first = newProject("Same name", "UK");
  const second = newProject("Same name", "PK");
  function item(key: string) {
    return { key, name: first.name, bytes: 100, created: "2026-12-10" };
  }
  const old = "auto_" + crypto.randomUUID() + "_U2FtZQ.gz";
  const other =
    "auto_v2_" + second.id + "_" + crypto.randomUUID() + "_U2FtZQ.gz";
  cloud.list.mockImplementation(async (offset = 0) =>
    offset === 0
      ? { items: [item("manual.gz"), item(old)], more: true }
      : { items: [item(other)], more: false },
  );
  cloud.download.mockImplementation(async (key: string) =>
    key === old ? first : second,
  );
  const reader = projectReader(
    store,
    cloud,
    async (value) => value as typeof first,
  );
  const result = await reader.list();
  expect(result.items.map((entry) => entry.id)).toEqual([first.id, second.id]);
  expect(cloud.download.mock.calls).toEqual([[old]]);
  expect((await reader.open(result.items[0]))?.project).toEqual(first);
  expect((await reader.open(result.items[1]))?.project).toEqual(second);
  expect(await store.allProjects()).toHaveLength(2);
  expect(await store.readPending(first.id)).toBeUndefined();
  await reader.list();
  expect(cloud.download).toHaveBeenCalledTimes(3);
});

test("invalid or mismatched cloud data never reaches the local workspace", async () => {
  const store = openProjects(crypto.randomUUID());
  const cloud = storage();
  const existing = newProject("Existing", "PK");
  await store.save(existing);
  const key =
    "auto_v2_" + existing.id + "_" + crypto.randomUUID() + "_U2FtZQ.gz";
  const entry = {
    key,
    id: existing.id,
    name: existing.name,
    created: "2026-12-10",
    bytes: 100,
    multiple: false,
  };
  cloud.download.mockResolvedValue(newProject("Wrong project", "UK"));
  const reader = projectReader(
    store,
    cloud,
    async (value) => value as typeof existing,
  );
  await expect(reader.open(entry)).rejects.toThrow("ID mismatch");
  const invalid = projectReader(store, cloud, async () => {
    throw Error("Invalid backup");
  });
  await expect(invalid.open(entry)).rejects.toThrow("Invalid backup");
  expect(await store.allProjects()).toEqual([existing]);
});

test("every untracked project is queued once, respecting other accounts and explicit cloud deletes", async () => {
  const name = crypto.randomUUID();
  const store = openProjects(name);
  const other = openProjects(crypto.randomUUID());
  const cloud = storage();
  const main = newProject("Existing tender", "PK");
  const old = newProject("Other tender", "UK");
  await store.save(main);
  await store.save(old);
  await other.save(newProject("Private", "EU"));
  await Promise.all([
    store.queueUntracked(),
    openProjects(name).queueUntracked(),
  ]);
  expect(await store.records()).toHaveLength(2);
  expect(await other.records()).toEqual([]);
  await syncChanges(store, cloud, () => true, main.id);
  expect(cloud.upload.mock.calls.map(([p]) => p.id)).toEqual([old.id, main.id]);
  const key = (await store.records()).find((row) => row.id === main.id)!.key!;
  await store.forget(key);
  const reopened = openProjects(name);
  await reopened.queueUntracked();
  await syncChanges(reopened, cloud);
  expect(cloud.upload).toHaveBeenCalledTimes(2);
  await reopened.save({ ...main, location: "Changed" }, true, true);
  await syncChanges(reopened, cloud);
  expect(cloud.upload).toHaveBeenCalledTimes(3);
  expect(cloud.upload.mock.calls[2][2]).toBe(false);
});
