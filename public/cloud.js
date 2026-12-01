// Accounts and sync through Supabase: email + password sign-in (Supabase Auth) and one row per account
// in the `records` table, which row-level security limits to its owner. Used only when the server
// reports a project (SUPABASE_URL and SUPABASE_ANON_KEY; the anon key is public by design).
const SESSION = "kshema.session";
const CONFIG = "kshema.cloud"; // the project address, remembered so the app knows about accounts offline
let cfg = null;
let session = null;
// Read at load, not after the server answers, so a change made in the first moments (or offline) is still
// marked for upload.
try {
  session = JSON.parse(localStorage.getItem(SESSION));
  cfg = JSON.parse(localStorage.getItem(CONFIG));
} catch {
  session = cfg = null;
}

// info: the server's /api/info answer, or {} when it couldn't be reached (then the remembered project stays).
export function initCloud(info) {
  if (info && "supabase" in info) {
    cfg = info.supabase?.url && info.supabase.anonKey ? info.supabase : null;
    if (cfg) localStorage.setItem(CONFIG, JSON.stringify(cfg));
    else localStorage.removeItem(CONFIG);
  }
  return !!cfg;
}

export const cloudReady = () => !!cfg;
export const currentUser = () => session?.user ?? null;

// Supabase's error replies, turned into codes the page translates.
function authError(j) {
  const code = j.error_code || j.code || "";
  const msg = `${j.msg || j.message || j.error_description || ""}`;
  if (code === "invalid_credentials" || /invalid login/i.test(msg)) return "wrong_login";
  if (code === "user_already_exists" || /already registered/i.test(msg)) return "account_exists";
  if (code === "weak_password" || /password/i.test(msg)) return "weak_password";
  if (/rate limit/i.test(msg) || code.includes("rate_limit")) return "busy";
  if (code === "validation_failed" || /email/i.test(msg)) return "bad_email";
  return "auth_failed";
}

async function call(url, init) {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error("offline");
  }
}

async function auth(path, body) {
  const r = await call(`${cfg.url}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: cfg.anonKey, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(authError(j));
  return j;
}

function keep(j) {
  session = {
    access: j.access_token,
    refresh: j.refresh_token,
    expires: Date.now() + (Number(j.expires_in) - 60) * 1000,
    user: { id: j.user.id, email: j.user.email },
  };
  localStorage.setItem(SESSION, JSON.stringify(session));
}

function forget() {
  session = null;
  localStorage.removeItem(SESSION);
}

export async function signUp(email, password) {
  const j = await auth("signup", { email, password });
  if (!j.access_token) throw new Error("confirm_email"); // the project still asks new accounts to confirm by email
  keep(j);
}

export async function signIn(email, password) {
  keep(await auth("token?grant_type=password", { email, password }));
}

export const sendReset = (email) => auth("recover", { email });

export async function signOut() {
  if (session && cfg) {
    await call(`${cfg.url}/auth/v1/logout`, { method: "POST", headers: { apikey: cfg.anonKey, authorization: `Bearer ${session.access}` } }).catch(() => {});
  }
  forget();
}

// A valid access token, refreshed when it has expired; a refused refresh signs the device out.
async function token(force = false) {
  if (!session) throw new Error("signed_out");
  if (force || Date.now() > session.expires) {
    try {
      keep(await auth("token?grant_type=refresh_token", { refresh_token: session.refresh }));
    } catch (e) {
      if (e.message === "offline") throw e;
      forget();
      throw new Error("signed_out");
    }
  }
  return session.access;
}

async function rest(method, query = "", body, retried = false) {
  const r = await call(`${cfg.url}/rest/v1/records${query}`, {
    method,
    headers: {
      apikey: cfg.anonKey,
      authorization: `Bearer ${await token(retried)}`,
      "content-type": "application/json",
      prefer: "return=representation",
    },
    body: body && JSON.stringify(body),
  });
  if (r.status === 401 && !retried) return rest(method, query, body, true);
  if (r.status === 409) throw new Error("conflict"); // a row already exists: another device got there first
  if (!r.ok) throw new Error("sync_failed");
  return r;
}

// This account's saved records, or null when it has none yet.
export async function pull() {
  const rows = await (await rest("GET", `?select=data,updated_at&user_id=eq.${session.user.id}`)).json();
  return rows[0] ?? null;
}

// Save only over the version this device last saw (`base`, the row's updated_at), so a newer save from
// another device is never overwritten; "conflict" means pull, merge and try again. Returns the new version.
export async function push(data, base) {
  // The database sets updated_at itself when supabase/schema.sql's trigger is installed; this is the fallback.
  const body = { user_id: session.user.id, data, updated_at: new Date().toISOString() };
  const r = base
    ? await rest("PATCH", `?user_id=eq.${session.user.id}&updated_at=eq.${encodeURIComponent(base)}&select=updated_at`, body)
    : await rest("POST", "?select=updated_at", body);
  const rows = await r.json();
  if (!rows.length) throw new Error("conflict");
  return rows[0].updated_at;
}

export const wipe = () => rest("DELETE", `?user_id=eq.${session.user.id}`);
