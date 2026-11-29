import type { VercelRequest, VercelResponse } from "@vercel/node";
import { LABEL, destination, longDate, send, type Entry } from "../_destinations.js";
import { body, cleanType, cleanUrl, dateIs, importAuthorized, importToken, plannedDate, shortDate, todayET, withLabels } from "../_instagram.js";

// POST /api/instagram/confirm  (token in the body as `token`, or Authorization: Bearer <IMPORT_TOKEN>, or ?token=)
// Body, either:
//   { items: [...the items you kept...], source }
//   { extract: "<the whole /extract response as a JSON string>", selected: "<chosen labels, one per line>" }   (for iPhone Shortcuts)
// Sends each item to the destination (Todoist, Notion, or back to the Shortcut for the calendar).
// -> { destination, created: [{ title, date }], skipped: [{ title, date, reason }], events: [...], message }
//    `events` is filled only when the destination is the calendar: { title, date, dateText, notes, link } for the Shortcut to add.

const norm = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

function parseJson(x: unknown): any {
  if (typeof x !== "string") return x;
  try {
    return JSON.parse(x);
  } catch {
    return null;
  }
}

/** Works out which items to add and the post link, from either body format. */
function pick(b: any): { items: any[]; source: string; error?: string } {
  if (b.extract !== undefined) {
    const ex = parseJson(b.extract);
    if (!ex || !Array.isArray(ex.items)) return { items: [], source: "", error: "`extract` must be the /extract response (as JSON text)" };
    const all = ex.items.every((i: any) => typeof i?.label === "string") ? ex.items : withLabels(ex.items);
    const raw = Array.isArray(b.selected) ? b.selected.join("\n") : String(b.selected ?? "");
    const wanted = new Set(raw.split(/\r?\n/).map(norm).filter(Boolean));
    return { items: all.filter((i: any) => wanted.has(norm(i.label))), source: String(b.source ?? ex.source ?? "") };
  }
  return { items: Array.isArray(b.items) ? b.items : [], source: String(b.source ?? "") };
}

async function handle(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST" });
  }
  if (!importToken()) return res.status(503).json({ error: "IMPORT_TOKEN is not set on the server" });
  if (!importAuthorized(req)) return res.status(401).json({ error: "Wrong or missing import token" });

  const dest = destination();
  const picked = pick(body(req));
  if (picked.error) return res.status(400).json({ error: picked.error, message: picked.error });
  const source = cleanUrl(picked.source) ?? (picked.source || null);
  if (!picked.items.length) return res.status(200).json({ destination: dest, created: [], skipped: [], events: [], message: "Nothing selected, so nothing was added." });

  const today = todayET();
  const entries: Entry[] = [];
  for (const it of picked.items) {
    const title = String(it?.title ?? "").trim();
    if (!title) continue;
    const plan = plannedDate(it ?? {}, today);
    const said = String(it?.deadline_text ?? "").trim();
    const link = it?.link ? String(it.link).trim() : null;
    const notes = [
      plan.kind === "opens" ? "Opens around this date, check for the real date." : plan.kind === "none" ? "No date found, check the post." : "",
      String(it?.details ?? "").trim(),
      said ? `${plan.kind === "due" && dateIs(it ?? {}) === "deadline" ? "Deadline" : "Post says"}: ${said}` : "",
      link ? `Link: ${link}` : "",
      source ? `Instagram: ${source}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    entries.push({ title, date: plan.date, kind: plan.kind, type: cleanType(it?.type), notes, link, source });
  }

  const r = await send(entries);
  const list = (xs: { title: string; date: string }[]) => xs.map((x) => `${x.title} (${shortDate(x.date, today)})`).join(", ");
  const where = LABEL[dest];
  const parts = [
    r.created.length ? `Added ${r.created.length} to ${where}: ${list(r.created)}` : `Nothing new added to ${where}`,
    r.skipped.length ? `Skipped ${r.skipped.length}: ${list(r.skipped)}` : "",
  ].filter(Boolean);
  const events = dest === "calendar" ? r.created.map((e) => ({ title: e.title, date: e.date, dateText: longDate(e.date), notes: e.notes, link: e.link })) : [];
  return res.status(200).json({
    destination: dest,
    created: r.created.map((e) => ({ title: e.title, date: e.date })),
    skipped: r.skipped,
    events,
    message: parts.join(". ") + ".",
  });
}

/** Always answers with JSON and a status, even if something throws. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    return await handle(req, res);
  } catch (e) {
    const error = (e as Error)?.message || "Unexpected error";
    console.log(JSON.stringify({ route: "instagram/confirm", status: 500, error }));
    if (!res.headersSent) return res.status(500).json({ error, created: [], skipped: [], events: [], message: `Couldn't add them: ${error}` });
  }
}
