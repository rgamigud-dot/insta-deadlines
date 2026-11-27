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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  const db = redis();
  if (!db) return res.status(503).json({ error: "The waitlist isn't connected to its database yet." + storageNames() });

  if (req.method === "POST") {
    const b = body(req);
    if (b.website) return res.status(200).json({ ok: true }); // bot
    const email = String(b.email ?? "").trim().toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) return res.status(400).json({ error: "That email doesn't look right. Check it and try again." });
    await db.hsetnx(KEY, email, new Date().toISOString());
    return res.status(200).json({ ok: true });
  }

  if (req.method === "GET") {
    if (!importAuthorized(req)) return res.status(401).json({ error: "Wrong password" });
    const all = ((await db.hgetall<Record<string, string>>(KEY)) ?? {}) as Record<string, string>;
    const people = Object.entries(all)
      .map(([email, at]) => ({ email, at: String(at) }))
      .sort((a, b) => b.at.localeCompare(a.at));
    return res.status(200).json({ count: people.length, people });
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "Method not allowed" });
}
