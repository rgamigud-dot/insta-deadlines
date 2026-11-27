import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";
import { body, importAuthorized } from "./_instagram.js";

// POST /api/waitlist  { email, website }  -> { ok: true }     (website is a hidden field: bots fill it, people don't)
// GET  /api/waitlist?token=<IMPORT_TOKEN>  -> { count, people: [{ email, at }] }  (newest first, for admin.html)

const KEY = "waitlist:v1";

// Vercel names these differently depending on how the database was connected (KV_..., UPSTASH_REDIS_..., or a
// custom prefix like STORAGE_KV_...), so look for any REST URL + token pair, then fall back to a redis:// URL.
function redis(): Redis | null {
  const env = process.env;
  const names = Object.keys(env);
  for (const n of names) {
    const m = n.match(/^(.*)(REST_API_URL|REDIS_REST_URL)$/);
    if (!m || !env[n]) continue;
    const token = env[m[1] + m[2].replace(/URL$/, "TOKEN")];
    if (token) return new Redis({ url: env[n]!, token });
  }
  for (const n of names) {
    if (!/(^|_)(KV|REDIS)_URL$/.test(n) || !env[n]) continue;
    try {
      const u = new URL(env[n]!);
      if (u.password && /^rediss?:$/.test(u.protocol)) return new Redis({ url: `https://${u.hostname}`, token: decodeURIComponent(u.password) });
    } catch { /* not a URL */ }
  }
  return null;
}

// Names only (never values), so the error says what the server can see.
function storageNames(): string {
  const found = Object.keys(process.env).filter((n) => /KV|REDIS|UPSTASH/.test(n));
  const e = process.env;
  const where = ` (site ${e.VERCEL_PROJECT_PRODUCTION_URL || "?"}, ${e.VERCEL_ENV || "?"}, build ${(e.VERCEL_GIT_COMMIT_SHA || "?").slice(0, 7)}, ${Object.keys(e).length} settings)`;
  return (found.length ? ` Settings found: ${found.join(", ")}.` : " No database settings found: connect it in Vercel > Storage, then redeploy.") + where;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

// Fallback store when there's no Redis: a named Apify key-value store, using the APIFY_TOKEN the importer already needs.
const APIFY = "https://api.apify.com/v2";
type Store = { add(email: string, at: string): Promise<boolean>; all(): Promise<Record<string, string>> };

function apifyStore(): Store | null {
  const token = process.env.APIFY_TOKEN;
  if (!token) return null;
  const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  let id: string | null = null;
  const storeId = async () => {
    if (id) return id;
    const r = await fetch(`${APIFY}/key-value-stores?name=waitlist-signups`, { method: "POST", headers: h });
    if (!r.ok) throw new Error(`Apify store ${r.status}`);
    id = (await r.json()).data.id as string;
    return id;
  };
  // Record keys allow only a few characters, so key by a hash of the email; the record holds the email itself.
  const keyFor = async (email: string) => {
    const { createHash } = await import("node:crypto");
    return "e-" + createHash("sha256").update(email).digest("hex").slice(0, 32);
  };
  return {
    async add(email, at) {
      const s = await storeId();
      const url = `${APIFY}/key-value-stores/${s}/records/${await keyFor(email)}`;
      const existing = await fetch(url, { headers: h });
      if (existing.ok) return false; // already on the list
      const r = await fetch(url, { method: "PUT", headers: h, body: JSON.stringify({ email, at }) });
      if (!r.ok) throw new Error(`Apify save ${r.status}`);
      return true;
    },
    async all() {
      const s = await storeId();
      const out: Record<string, string> = {};
      let start: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await fetch(`${APIFY}/key-value-stores/${s}/keys?limit=1000${start ? `&exclusiveStartKey=${start}` : ""}`, { headers: h });
        if (!r.ok) throw new Error(`Apify list ${r.status}`);
        const d = (await r.json()).data;
        const keys: string[] = d.items.map((i: { key: string }) => i.key).filter((k: string) => k.startsWith("e-"));
        const recs = await Promise.all(keys.map((k) => fetch(`${APIFY}/key-value-stores/${s}/records/${k}`, { headers: h }).then((x) => (x.ok ? x.json() : null))));
        for (const rec of recs) if (rec?.email) out[rec.email] = rec.at;
        if (!d.isTruncated) break;
        start = d.nextExclusiveStartKey;
      }
      return out;
    },
  };
}

// Not called right now (turned off 2026-11-27). Confirmation email through Apify's send-mail actor (uses APIFY_TOKEN, no email service to set up).
// Starting the run returns right away; a failure here never blocks the signup.
async function sendConfirmation(email: string) {
  const token = process.env.APIFY_TOKEN;
  if (!token) return;
  const text = [
    "You're on the Scheduled waitlist!",
    "",
    "Scheduled turns Instagram posts into deadlines on your own calendar. Share a post, reel or slideshow about a scholarship, competition or program, and every deadline in it lands in Google Calendar, Apple Calendar, Todoist or Notion.",
    "",
    "We'll email you as soon as it's ready for you to try.",
    "",
    "Follow along on Instagram: @scheduled.app",
  ].join("\n");
  const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:16px;line-height:1.55;color:#1B1B1F;max-width:520px">
<p style="font-size:22px;font-weight:800;margin:0 0 12px">You're on the <span style="color:#FF6A2B">Scheduled</span> waitlist!</p>
<p>Scheduled turns Instagram posts into deadlines on your own calendar. Share a post, reel or slideshow about a scholarship, competition or program, and every deadline in it lands in Google Calendar, Apple Calendar, Todoist or Notion.</p>
<p>We'll email you as soon as it's ready for you to try.</p>
<p style="color:#5E6070">Follow along on Instagram: <b>@scheduled.app</b></p></div>`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(`${APIFY}/acts/apify~send-mail/runs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to: email, subject: "You're on the Scheduled waitlist", text, html }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!r.ok) console.error("confirmation email", r.status, await r.text());
  } catch (err) {
    console.error("confirmation email", err);
  }
}

function redisStore(): Store | null {
  const db = redis();
  if (!db) return null;
  return {
    async add(email, at) { return (await db.hsetnx(KEY, email, at)) === 1; },
    async all() { return ((await db.hgetall<Record<string, string>>(KEY)) ?? {}) as Record<string, string>; },
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  const store = redisStore() ?? apifyStore();
  if (!store) return res.status(503).json({ error: "The waitlist isn't connected to its database yet." + storageNames() });

  try {
    if (req.method === "POST") {
      const b = body(req);
      if (b.website) return res.status(200).json({ ok: true }); // bot
      const email = String(b.email ?? "").trim().toLowerCase();
      if (email.length > 254 || !EMAIL.test(email)) return res.status(400).json({ error: "That email doesn't look right. Check it and try again." });
      await store.add(email, new Date().toISOString()); // returns true when new; to email new signups, call sendConfirmation(email) then
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET") {
      if (!importAuthorized(req)) return res.status(401).json({ error: "Wrong password" });
      const people = Object.entries(await store.all())
        .map(([email, at]) => ({ email, at: String(at) }))
        .sort((a, b) => b.at.localeCompare(a.at));
      return res.status(200).json({ count: people.length, people });
    }
  } catch (err) {
    console.error("waitlist", err);
    return res.status(502).json({ error: "Couldn't save that just now. Try again in a minute." });
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "Method not allowed" });
}
