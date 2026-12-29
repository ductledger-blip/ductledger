import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { workspaceUrl } from "./supabase";

export function PasswordReset({
  client,
  updating,
  close,
}: {
  client: SupabaseClient;
  updating: boolean;
  close: (notice?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [sent, setSent] = useState(false);

  return (
    <main className="auth-card">
      <a href="/">DuctLedger</a>
      <h1>{updating ? "Choose a new password" : "Reset password"}</h1>
      {!sent && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const password = String(form.get("password") ?? "");
            if (updating && password !== form.get("repeat")) {
              setNotice("The passwords do not match.");
              return;
            }
            setBusy(true);
            setNotice("");
            try {
              const { error } = updating
                ? await client.auth.updateUser({ password })
                : await client.auth.resetPasswordForEmail(
                    String(form.get("email")).trim(),
                    { redirectTo: workspaceUrl },
                  );
              if (error) {
                setNotice(
                  updating
                    ? error.message
                    : "Could not send the reset link. Try again later or contact ductledger@gmail.com.",
                );
              } else if (updating) {
                close("Password updated.");
              } else {
                setSent(true);
                setNotice(
                  "If your account can receive a reset email, check your inbox and open the link in this browser.",
                );
              }
            } catch {
              setNotice("Connection failed. Please try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {updating ? (
            <>
              <label>
                New password
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  required
                />
              </label>
              <label>
                Confirm new password
                <input
                  name="repeat"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  required
                />
              </label>
            </>
          ) : (
            <>
              <p>
                Reset emails are currently limited to project team members. For
                account help, contact{" "}
                <a href="mailto:ductledger@gmail.com">ductledger@gmail.com</a>.
              </p>
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </label>
            </>
          )}
          <button disabled={busy}>
            {busy
              ? "Please wait…"
              : updating
                ? "Save password"
                : "Send reset link"}
          </button>
        </form>
      )}
      <p role="status">{notice}</p>
      <button disabled={busy} onClick={() => close()}>
        {updating ? "Cancel" : "Back to login"}
      </button>
    </main>
  );
}
