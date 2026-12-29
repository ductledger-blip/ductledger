const legacySite = "https://ductledger-qii6.vercel.app";
const site = "https://www.ductledger.site";
const commonHeaders = {
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

export async function removeAccount(req: Request) {
  const headers = {
    ...commonHeaders,
    "Access-Control-Allow-Origin": req.headers.get("Origin") === legacySite ? legacySite : site,
  };
  const reply = (status: number, message: string) =>
    Response.json({ message }, { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply(405, "Use POST.");
  const authorization = req.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(401, "Sign in again.");

  const base = Deno.env.get("SUPABASE_URL") + "/auth/v1";
  const publicKey = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}").default
    || Deno.env.get("SUPABASE_ANON_KEY");
  const secret = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default;
  const adminKey = secret || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!publicKey || !adminKey) return reply(503, "Service unavailable.");

  // Only the verified Auth response can identify the account to delete.
  const verified = await fetch(base + "/user", {
    headers: { apikey: publicKey, authorization },
  });
  if (!verified.ok) return reply(401, "Sign in again.");
  const user = await verified.json();
  const body = await req.json().catch(() => null);
  if (!user.id || !user.email || body?.confirmEmail !== user.email)
    return reply(400, "Confirm your email.");

  const admin = new Headers({ apikey: adminKey });
  if (!secret) admin.set("Authorization", "Bearer " + adminKey);
  const result = await fetch(base + "/admin/users/" + encodeURIComponent(user.id), {
    method: "DELETE",
    headers: admin,
  });
  return result.ok ? reply(200, "Account deleted.") : reply(502, "Deletion failed.");
}

Deno.serve(removeAccount);
