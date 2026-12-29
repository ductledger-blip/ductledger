import { RegionalFields } from "./RegionalFields";
import {
  suggestedRegion,
  regionPreset,
  setAccountRegion,
  validSettings,
} from "./region";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createAppClient, workspaceUrl } from "./supabase";
import { hasPreviousSession, openPreviousSession } from "./previousSession";
import { cloudBackups } from "./cloud";
import { PasswordReset } from "./PasswordReset";
import { accountId, bindAccount } from "./account";
import "./auth.css";
const flags = new URLSearchParams(location.search);
const previous = flags.get("previous") === "1" && hasPreviousSession();
const returnToPlans = flags.get("next") === "pricing" && !previous;
const recoveryLink = new URLSearchParams(location.hash.slice(1));
const client = previous ? openPreviousSession() : createAppClient();
const Workspace = lazy(() => import("./App"));
export default function Auth() {
  const beforeLogout = useRef<(() => Promise<boolean>) | null>(null);
  const [user, setUser] = useState(""),
    [loading, setLoading] = useState(true),
    [signup, setSignup] = useState(
      () => new URLSearchParams(location.search).get("auth") === "signup",
    ),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(
      recoveryLink.has("error")
        ? "This email link is invalid or has expired. Please request a new one."
        : "",
    );
  const [reset, setReset] = useState<"request" | "update" | null>(
    !previous &&
      recoveryLink.get("type") === "recovery" &&
      recoveryLink.has("access_token")
      ? "update"
      : null,
  );
  const [settings, showSettings] = useState(false);
  const [prefs, setPrefs] = useState(() =>
    regionPreset(suggestedRegion(navigator.language)),
  );
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    let current = 0;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!previous && event === "PASSWORD_RECOVERY") setReset("update");
      const version = ++current;
      if (accountId && accountId !== session?.user.id) {
        location.replace(workspaceUrl);
        return;
      }
      if (!session) {
        setUser("");
        setReset(null);
        setLoading(false);
        return;
      }
      if (accountId === session.user.id) return;
      // Run outside the auth notification lock and verify the session remotely.
      setTimeout(async () => {
        const result = await client.auth
          .getUser(session.access_token)
          .catch(() => null);
        if (current !== version) return;
        if (result?.data.user && result.data.user.id === session.user.id) {
          if (returnToPlans && recoveryLink.get("type") !== "recovery") {
            location.replace("/pricing/");
            return;
          }
          if (flags.has("auth")) {
            const url = new URL(location.href);
            url.searchParams.delete("auth");
            history.replaceState(null, "", url);
          }
          const stored = result.data.user.user_metadata?.regionalSettings;
          const defaults = validSettings(stored) ? stored : regionPreset("PK");
          setAccountRegion(defaults);
          setPrefs(defaults);
          bindAccount(result.data.user.id);
          setUser(result.data.user.email || "Signed in");
        } else {
          setReset(null);
          setMessage(
            "Connect to the internet and sign in to open your workspace.",
          );
        }
        setLoading(false);
      }, 0);
    });
    return () => {
      current++;
      data.subscription.unsubscribe();
    };
  }, []);
  if (loading) return <p className="auth-card">Checking your session…</p>;
  if (previous && !user)
    return (
      <main className="auth-card">
        <p>{message || "Your previous session has expired."}</p>
        <a href="/workspace/">Return to login</a>
      </main>
    );
  if (reset === "request" || (reset === "update" && user))
    return (
      <PasswordReset
        client={client}
        updating={reset === "update"}
        close={(notice) => {
          setReset(null);
          setMessage(notice || "");
        }}
      />
    );
  if (user)
    return (
      <>
        <div className="auth-bar">
          {user}{" "}
          {previous ? (
            <span>
              Previous workspace. Export a backup before leaving.{" "}
              <a href="/workspace/">Current workspace</a>
            </span>
          ) : (
            <>
              <a href="/pricing/">Plans</a>{" "}
              {hasPreviousSession() && (
                <a href="/workspace/?previous=1">Previous workspace</a>
              )}
              <button onClick={() => showSettings(!settings)}>Settings</button>
            </>
          )}
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (beforeLogout.current) {
                  setMessage("Finishing cloud sync…");
                  let timer: ReturnType<typeof setTimeout> | undefined;
                  const synced = await Promise.race([
                    beforeLogout.current().catch(() => false),
                    new Promise<boolean>((resolve) => {
                      timer = setTimeout(() => resolve(false), 12000);
                    }),
                  ]);
                  clearTimeout(timer);
                  setMessage("");
                  if (
                    !synced &&
                    !window.confirm(
                      "Some changes may still be waiting to sync. They will be available on other devices after this browser finishes uploading. Log out anyway?",
                    )
                  )
                    return;
                }
                const { error } = await client.auth.signOut({ scope: "local" });
                if (error) setMessage(error.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Log out
          </button>{" "}
          {!previous && (
            <button
              onClick={() => {
                setMessage("");
                setDeleting(true);
              }}
            >
              Delete my account
            </button>
          )}
          <span role="status">{message}</span>
        </div>
        {settings && (
          <section className="auth-card">
            <button
              onClick={() => {
                showSettings(false);
                setReset("update");
              }}
            >
              Change password
            </button>
            <RegionalFields value={prefs} onChange={setPrefs} />
            <button
              onClick={async () => {
                const { error } = await client.auth.updateUser({
                  data: { regionalSettings: prefs },
                });
                if (error) setMessage(error.message);
                else {
                  setAccountRegion(prefs);
                  showSettings(false);
                  setMessage("Defaults saved for new projects.");
                }
              }}
            >
              Save account defaults
            </button>
          </section>
        )}
        {deleting && (
          <section className="auth-card" aria-label="Confirm account deletion">
            <h2>Permanently delete your account?</h2>
            <p>
              You will lose access to this workspace. Project files remain on
              this device. Download any cloud backups you want to keep and
              remove them under Projects → Cloud backups first. Deleting your
              account does not cancel a Paddle subscription.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const email = new FormData(e.currentTarget).get("email");
                if (email !== user) {
                  setMessage("Enter your signed-in email exactly.");
                  return;
                }
                setBusy(true);
                setMessage("");
                try {
                  const backups = await cloudBackups(client, accountId).list();
                  if (backups.items.length) {
                    setMessage(
                      "Remove your cloud backups under Projects → Cloud backups before deleting your account.",
                    );
                    return;
                  }
                  const { data, error } = await client.functions.invoke(
                    "rapid-function",
                    { body: { confirmEmail: email } },
                  );
                  if (error || data?.message !== "Account deleted.") {
                    setMessage(
                      "Could not confirm account deletion. Please try again.",
                    );
                    return;
                  }
                  setUser("");
                  setMessage("Account deleted.");
                  await client.auth.signOut({ scope: "local" });
                } catch {
                  setMessage(
                    "Could not confirm account deletion. Please try again.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                Confirm your email
                <input
                  type="email"
                  name="email"
                  autoComplete="off"
                  required
                  autoFocus
                />
              </label>
              <button disabled={busy} type="submit">
                Permanently delete my account
              </button>
              <button
                disabled={busy}
                type="button"
                onClick={() => {
                  setDeleting(false);
                  setMessage("");
                }}
              >
                Cancel
              </button>
            </form>
          </section>
        )}
        <Suspense fallback={<p>Opening workspace…</p>}>
          <Workspace
            cloudClient={previous ? undefined : client}
            beforeLogout={beforeLogout}
          />
        </Suspense>
      </>
    );
  return (
    <main className="auth-card">
      <a href="/">DuctLedger</a>
      <h1>{signup ? "Create an account" : "Log in"}</h1>
      <p>
        {returnToPlans
          ? "Sign in to return to your selected plan."
          : "All projects for this account, including those already in this browser, sync to private Supabase storage. Your latest synced project opens when you sign in."}
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const credentials = {
            email: String(form.get("email")).trim(),
            password: String(form.get("password")),
          };
          setBusy(true);
          setMessage("");
          try {
            const result = signup
              ? await client.auth.signUp({
                  ...credentials,
                  options: {
                    data: { regionalSettings: prefs },
                    emailRedirectTo: workspaceUrl,
                  },
                })
              : await client.auth.signInWithPassword(credentials);
            if (result.error) setMessage(result.error.message);
            else if (signup && !result.data.session)
              setMessage(
                "Check your email to confirm your account, then log in here.",
              );
          } catch {
            setMessage("Connection failed. Please try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {signup && <RegionalFields value={prefs} onChange={setPrefs} />}
        <label>
          Email
          <input type="email" name="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            type="password"
            name="password"
            minLength={signup ? 6 : undefined}
            autoComplete={signup ? "new-password" : "current-password"}
            required
          />
        </label>
        <button disabled={busy}>
          {busy ? "Please wait…" : signup ? "Sign up" : "Log in"}
        </button>
      </form>
      <p role="status">{message}</p>
      {!signup && (
        <button disabled={busy} onClick={() => setReset("request")}>
          Forgot password?
        </button>
      )}
      <button
        disabled={busy}
        onClick={() => {
          setSignup(!signup);
          setMessage("");
        }}
      >
        {signup ? "Already registered? Log in" : "Create an account"}
      </button>
      {hasPreviousSession() && (
        <p>
          <a href="/workspace/?previous=1">
            Open your previous workspace to export projects
          </a>
        </p>
      )}
    </main>
  );
}
