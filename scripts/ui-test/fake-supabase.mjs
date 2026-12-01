// A small stand-in for Supabase Auth + the `records` table, for testing Kshema's accounts locally.
// Mimics row-level security (a token reads and writes only its own row) and supabase/schema.sql's trigger
// (the server stamps updated_at). Run: node scripts/ui-test/fake-supabase.mjs, then start the app with
// SUPABASE_URL=http://localhost:54321 SUPABASE_ANON_KEY=sb_publishable_test PORT=3478 node server.js
import http from "node:http";
import { randomUUID } from "node:crypto";

const users = new Map(); // email -> { id, password }
const tokens = new Map(); // access or refresh token -> user id
const rows = new Map(); // user id -> { data, updated_at }
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS" };
const send = (res, code, body) => { res.writeHead(code, { ...cors, "content-type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
const session = (id, email) => {
  const access = randomUUID(); const refresh = randomUUID();
  tokens.set(access, id); tokens.set(refresh, id);
  return { access_token: access, refresh_token: refresh, expires_in: 3600, user: { id, email } };
};

http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204);
  if (req.method === "GET" && process.env.SLOW) await new Promise((r) => setTimeout(r, 1500)); // a slow network
  let body = ""; for await (const c of req) body += c;
  const json = body ? JSON.parse(body) : {};
  const url = new URL(req.url, "http://x");
  if (!req.headers.apikey) return send(res, 401, { message: "No API key found in request" });
  if (url.pathname === "/auth/v1/signup") {
    if (users.has(json.email)) return send(res, 422, { code: 422, error_code: "user_already_exists", msg: "User already registered" });
    if ((json.password || "").length < 6) return send(res, 422, { error_code: "weak_password", msg: "Password should be at least 6 characters." });
    const id = randomUUID(); users.set(json.email, { id, password: json.password });
    return send(res, 200, session(id, json.email));
  }
  if (url.pathname === "/auth/v1/token") {
    if (url.searchParams.get("grant_type") === "password") {
      const u = users.get(json.email);
      if (!u || u.password !== json.password) return send(res, 400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      return send(res, 200, session(u.id, json.email));
    }
    const id = tokens.get(json.refresh_token);
    if (!id) return send(res, 400, { error_code: "refresh_token_not_found" });
    const email = [...users].find(([, u]) => u.id === id)[0];
    return send(res, 200, session(id, email));
  }
  if (url.pathname === "/auth/v1/logout" || url.pathname === "/auth/v1/recover") return send(res, 204);
  if (url.pathname === "/rest/v1/records") {
    const id = tokens.get((req.headers.authorization || "").replace("Bearer ", ""));
    if (!id) return send(res, 401, { message: "JWT expired" });
    const want = (url.searchParams.get("user_id") || "").replace("eq.", "");
    if (req.method === "GET") return send(res, 200, want === id && rows.has(id) ? [rows.get(id)] : []);
    const stamp = () => new Date().toISOString().replace("Z", "123+00:00"); // microseconds, like Postgres
    if (req.method === "POST") {
      if (json.user_id !== id) return send(res, 403, { message: "new row violates row-level security policy" });
      if (rows.has(id)) return send(res, 409, { code: "23505", message: "duplicate key value violates unique constraint" });
      rows.set(id, { data: json.data, updated_at: stamp() });
      return send(res, 201, [{ updated_at: rows.get(id).updated_at }]);
    }
    if (req.method === "PATCH") {
      const since = url.searchParams.get("updated_at")?.replace("eq.", "");
      const row = rows.get(id);
      if (want !== id || !row || (since && Date.parse(since) !== Date.parse(row.updated_at))) return send(res, 200, []);
      rows.set(id, { data: json.data, updated_at: stamp() });
      return send(res, 200, [{ updated_at: rows.get(id).updated_at }]);
    }
    if (req.method === "DELETE") { if (want === id) rows.delete(id); return send(res, 204); }
  }
  if (url.pathname === "/_debug") return send(res, 200, { users: [...users.keys()], rows: [...rows].map(([k, v]) => ({ k, people: v.data.people?.length, names: v.data.people?.map((p) => p.name) })) });
  send(res, 404, { message: "not found" });
}).listen(54321, () => console.log("fake supabase on 54321"));
