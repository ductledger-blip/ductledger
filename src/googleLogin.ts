const key = "dl-google-return";
const destinations = ["project", "revision", "item", "sample", "next", "auth"];

// Keep workspace links in this tab. Google only needs the fixed callback.
export function rememberDestination() {
  const saved = new URLSearchParams();
  const current = new URLSearchParams(location.search);
  for (const name of destinations) {
    const value = current.get(name);
    if (value) saved.set(name, value);
  }
  saved.set("time", String(Date.now()));
  sessionStorage.setItem(key, saved.toString());
}

export function forgetDestination() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // A browser with storage blocked has no saved destination to clear.
  }
}

export function readCallback() {
  const url = new URL(location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const errors = ["error", "error_code", "error_description"];
  const failed = errors.some((k) => hash.has(k) || url.searchParams.has(k));
  const code = url.searchParams.has("code");
  if (!code && !failed) return "";
  let google = false;
  try {
    const saved = new URLSearchParams(sessionStorage.getItem(key) ?? "");
    forgetDestination();
    google = Date.now() - Number(saved.get("time")) < 30 * 60 * 1000;
    if (google) {
      for (const name of destinations) {
        const value = saved.get(name);
        if (value) url.searchParams.set(name, value);
      }
    }
  } catch {
    // Email links can still open when session storage is unavailable.
  }
  if (failed) {
    url.hash = "";
    for (const name of [...errors, "code"]) url.searchParams.delete(name);
  }
  // The Supabase client consumes the code and removes it after exchange.
  history.replaceState(history.state, "", url);
  if (google) return "Google sign-in didn’t finish. Try again or use email.";
  return "This email link is invalid or has expired. Please request a new one.";
}
