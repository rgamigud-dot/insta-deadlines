import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";
import { body, importAuthorized } from "./_instagram.js";

// POST /api/waitlist  { email, website }  -> { ok: true }     (website is a hidden field: bots fill it, people don't)
// GET  /api/waitlist?token=<IMPORT_TOKEN>  -> { count, people: [{ email, at }] }  (newest first, for admin.html)

const KEY = "waitlist:v1";

function redis(): Redis | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  const db = redis();
  if (!db) return res.status(503).json({ error: "The waitlist isn't connected to its database yet." });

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
