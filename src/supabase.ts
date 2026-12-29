import { createClient } from "@supabase/supabase-js";

// This key is for browser requests. Privileged keys stay in Edge Functions.
const project = "https://qljwlvaxacseppsrdyqf.supabase.co";
const publishableKey = "sb_publishable_SgOWdUsKSUbn1KK5jyO5vg_7jE3zhYH";
export const workspaceUrl = location.origin + "/workspace/";

export function createAppClient() {
  // Honor recovery links sent before we switched to authorization codes.
  const legacy = new URLSearchParams(location.hash.slice(1)).has(
    "access_token",
  );
  return createClient(project, publishableKey, {
    auth: { flowType: legacy ? "implicit" : "pkce" },
  });
}

export async function googleEnabled() {
  const response = await fetch(project + "/auth/v1/settings", {
    headers: { apikey: publishableKey },
    cache: "no-store",
  });
  return response.ok && (await response.json()).external?.google === true;
}
