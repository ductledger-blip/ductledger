import { createClient } from "@supabase/supabase-js";

// The original deployment used a different Auth project. Only reopen an
// existing session on explicit request, so users can export local backups.
export function hasPreviousSession() {
  try {
    return !!localStorage.getItem("sb-njztmcerqhpthokztdip-auth-token");
  } catch {
    return false;
  }
}

export function openPreviousSession() {
  return createClient(
    "https://njztmcerqhpthokztdip.supabase.co",
    "sb_publishable_V_B6Al2qnbEThgAY_1xhRw_uAErRRj6",
    { auth: { detectSessionInUrl: false } },
  );
}
