// Opt-in integration test using only disposable accounts and the sample tender.
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { openProjects } from "../src/projectStore";
import { syncChanges } from "../src/sync";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { cloudBackups } from "../src/cloud";
import { newProject } from "../src/model";
import {
  samplePdfFiles,
  makeSampleSheets,
  makeSampleItems,
  makeSampleRates,
} from "../src/sampleLayout";

const url = "https://qljwlvaxacseppsrdyqf.supabase.co";
const apikey = readFileSync("src/supabase.ts", "utf8").match(
  /sb_publishable_[\w-]+/,
)![0];
const settings = await (
  await fetch(url + "/auth/v1/settings", { headers: { apikey } })
).json();
assert.ok(settings.mailer_autoconfirm);
const connect = () =>
  createClient(url, apikey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
const bucket = "ductledger-drawings";
const cleanup: (() => Promise<void>)[] = [];
async function account() {
  const email = "storage-check-" + randomUUID() + "@example.com",
    password = "Dl7!" + randomUUID();
  const client = connect();
  const { data, error } = await client.auth.signUp({ email, password });
  assert.ifError(error);
  assert.ok(data.session && data.user?.email === email);
  const id = data.user.id;
  const store = cloudBackups(client, id);
  cleanup.push(async () => {
    const verified = (await client.auth.getUser()).data.user;
    assert.ok(verified?.id === id && verified.email === email);
    const listed = await client.storage.from(bucket).list(id);
    if (listed.data?.length) {
      const removed = await client.storage
        .from(bucket)
        .remove(listed.data.map((item) => id + "/" + item.name));
      assert.ifError(removed.error);
    }
    const deleted = await client.functions.invoke("rapid-function", {
      body: { confirmEmail: email },
    });
    assert.equal(deleted.data?.message, "Account deleted.");
    console.log("Test account removed");
  });
  return { id, client, store, email, password };
}
try {
  const a = await account(),
    b = await account();
  const p = newProject("HVAC – لاہور", "Lahore");
  p.revs = (["A", "B"] as const).map((id) => {
    p.documents[id] = readFileSync("public" + samplePdfFiles[id]).toString(
      "base64",
    );
    return {
      id,
      date: "2026-10-05",
      frozen: id === "A",
      sheets: makeSampleSheets(id),
      items: makeSampleItems(id),
      rates: makeSampleRates(id),
      queries: [],
      approved: [],
    };
  });
  const key = await a.store.upload(p);
  console.log("Uploaded two real sample PDFs in one private backup");
  const otherDevice = connect();
  assert.ifError(
    (
      await otherDevice.auth.signInWithPassword({
        email: a.email,
        password: a.password,
      })
    ).error,
  );
  const fresh = cloudBackups(otherDevice, a.id);
  const listed = await fresh.list();
  assert.equal(listed.items[0]?.name, p.name);
  assert.equal(listed.items[0]?.key, key);
  assert.deepEqual(await fresh.download(key), JSON.parse(JSON.stringify(p)));
  console.log(
    "Same account on a new session restored both PDFs and all project data",
  );
  const first = openProjects("device-one");
  const second = openProjects("device-two");
  await first.save(p, false, true);
  await second.save({ ...p, location: "Device two" }, false, true);
  assert.equal((await syncChanges(first, a.store)).problem, "");
  assert.equal((await syncChanges(second, fresh)).problem, "");
  const initialKey = (await first.records())[0].key!;
  const secondKey = (await second.records())[0].key!;
  assert.notEqual(initialKey, secondKey);
  const edited = { ...p, location: "First device edited" };
  await first.save(edited, true, true);
  // Simulate a closed tab between successful upload and local acknowledgement.
  const ticket = (await first.readPending(p.id))!.ticket;
  const latest = await a.store.upload(edited, ticket);
  assert.deepEqual(await syncChanges(first, a.store), {
    problem: "",
    retry: false,
  });
  const copies = (await fresh.list()).items;
  assert.deepEqual(
    copies.map((c) => c.key).sort(),
    [latest, secondKey, key].sort(),
  );
  assert.ok(copies.every((c) => c.name === p.name));
  assert.deepEqual(
    await fresh.download(latest),
    JSON.parse(JSON.stringify(edited)),
  );
  assert.deepEqual(
    await a.store.download(secondKey),
    JSON.parse(JSON.stringify({ ...p, location: "Device two" })),
  );
  console.log(
    "Autosync recovered after interruption and kept the manual and second device copies",
  );
  await a.store.remove(latest);
  await fresh.remove(secondKey);
  const path = a.id + "/" + key;
  for (const client of [b.client, connect()]) {
    const other = client.storage.from(bucket);
    assert.ok(!(await other.list(a.id)).data?.length);
    assert.ok((await other.download(path)).error);
    assert.ok(
      (
        await other.upload(
          a.id + "/" + randomUUID() + ".gz",
          new Uint8Array([1]),
          { contentType: "application/gzip" },
        )
      ).error,
    );
    assert.ok(!(await other.remove([path])).data?.length);
  }
  console.log(
    "Second account and signed-out access denied for listing, reading, writing and removing",
  );
  const files = a.client.storage.from(bucket);
  const overwrite = await files.update(path, new Uint8Array([1]), {
    contentType: "application/gzip",
  });
  assert.ok(overwrite.error);
  assert.deepEqual(await fresh.download(key), JSON.parse(JSON.stringify(p)));
  await a.store.remove(key);
  assert.equal((await fresh.list()).items.length, 0);
  console.log("Overwrite blocked and owner removal verified");
} finally {
  const results = await Promise.allSettled(cleanup.map((clean) => clean()));
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
}
