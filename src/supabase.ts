import { createClient } from "@supabase/supabase-js";

// This key is for browser requests. Privileged keys stay in Edge Functions.
const project = "https://qljwlvaxacseppsrdyqf.supabase.co";
const publishableKey = "sb_publishable_SgOWdUsKSUbn1KK5jyO5vg_7jE3zhYH";
export const workspaceUrl = location.origin + "/workspace/";

export function createAppClient() {
  return createClient(project, publishableKey);
}
