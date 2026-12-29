// Opt-in integration test. Create a fresh account only when signup sends no mail.
// Only this run's new, matching user can be removed by the cleanup step.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

const config = readFileSync("src/supabase.ts", "utf8");
const url = config.match(/https:\/\/[a-z]+\.supabase\.co/)[0];
const apikey = config.match(/sb_publishable_[\w-]+/)[0];
assert.equal(url, "https://qljwlvaxacseppsrdyqf.supabase.co");
const settings = await fetch(url + "/auth/v1/settings", {
  headers: { apikey },
});
assert.ok(settings.ok);
const policy = await settings.json();
assert.ok(
  policy.external.email && !policy.disable_signup && policy.mailer_autoconfirm,
);
const email = "dl-check-" + randomUUID() + "@example.com";
const password = "Dl9!" + randomUUID();
const nextPassword = "Dl8!" + randomUUID();
const client = createClient(url, apikey, {
  auth: { persistSession: false, autoRefreshToken: false, flowType: "pkce" },
});
const { data, error } = await client.auth.signUp({ email, password });
if (error)
  throw new Error("Signup failed: " + error.code + " (" + error.status + ")");
assert.ok(
  data.session &&
    data.user.email === email &&
    data.user.id === data.session.user.id,
);
const id = data.user.id;
console.log("Signup and session OK");
let activePassword = password;
try {
  const regionalSettings = {
    region: "UK",
    units: "metric",
    currency: "GBP",
    terminology: "variation",
  };
  const update = await client.auth.updateUser({ data: { regionalSettings } });
  assert.ifError(update.error);
  const changed = await client.auth.updateUser({ password: nextPassword });
  assert.ifError(changed.error);
  activePassword = nextPassword;
  assert.ifError((await client.auth.signOut({ scope: "local" })).error);
  const login = await client.auth.signInWithPassword({
    email,
    password: activePassword,
  });
  assert.ifError(login.error);
  const identity = await client.auth.getUser();
  assert.equal(identity.data.user?.id, id);
  assert.deepEqual(
    identity.data.user.user_metadata.regionalSettings,
    regionalSettings,
  );
  console.log("Password change, logout, login and regional preferences OK");
  const mismatch = await client.functions.invoke("rapid-function", {
    body: { confirmEmail: "" },
  });
  assert.equal(mismatch.error?.context?.status, 400);
  console.log("Mismatched email refused");
} finally {
  let user = (await client.auth.getUser()).data.user;
  if (!user)
    user = (
      await client.auth.signInWithPassword({ email, password: activePassword })
    ).data.user;
  assert.ok(user?.id === id && user.email === email);
  const deleted = await client.functions.invoke("rapid-function", {
    body: { confirmEmail: email },
  });
  if (deleted.data?.message !== "Account deleted.")
    throw new Error("Cleanup response: " + deleted.error?.context?.status);
  assert.equal((await client.auth.getUser()).data.user, null);
  console.log("Temporary account deleted and access revoked");
}
