// Where the deadlines go: the person's own Todoist, Notion database, or (through the iPhone Shortcut) their calendar.
// Files starting with "_" are not routes.

export type Entry = {
  title: string;
  date: string; // YYYY-MM-DD
  kind: "due" | "opens" | "none";
  type: string; // competition, application, event, release, deal, deadline or other
  notes: string;
  link: string | null;
  source: string | null;
};

export type Destination = "todoist" | "notion" | "calendar";
export type Result = { created: Entry[]; skipped: { title: string; date: string; reason: string }[] };

/** DESTINATION if set, otherwise whichever service has its keys, otherwise the phone's calendar. */
export function destination(): Destination {
  const want = String(process.env.DESTINATION ?? "").trim().toLowerCase();
  if (want === "todoist" || want === "notion" || want === "calendar") return want;
  if (process.env.TODOIST_API_TOKEN) return "todoist";
  if (process.env.NOTION_TOKEN && process.env.NOTION_DATABASE_ID) return "notion";
  return "calendar";
}

export const LABEL: Record<Destination, string> = { todoist: "Todoist", notion: "Notion", calendar: "your calendar" };

const norm = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

async function call(url: string, init: RequestInit, what: string): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  const text = await r.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!r.ok) {
    const msg = json?.message || json?.error || text.slice(0, 200) || r.statusText;
    const err = new Error(`${what} said ${r.status}: ${msg}`) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return json;
}

// ---------- Todoist ----------

const TODOIST = "https://api.todoist.com";

function todoistHeaders() {
  const token = String(process.env.TODOIST_API_TOKEN ?? "").trim();
  if (!token) throw new Error("TODOIST_API_TOKEN is not set on the server");
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

/** The current API, falling back to the older REST v2 path if Todoist answers 404/410. */
async function todoist(path: string, init: RequestInit = {}): Promise<any> {
  const headers = todoistHeaders();
  try {
    return await call(`${TODOIST}/api/v1${path}`, { ...init, headers }, "Todoist");
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status !== 404 && status !== 410) throw e;
    return call(`${TODOIST}/rest/v2${path}`, { ...init, headers }, "Todoist");
  }
}

async function toTodoist(entries: Entry[]): Promise<Result> {
  const out: Result = { created: [], skipped: [] };
  const project = String(process.env.TODOIST_PROJECT_ID ?? "").trim();
  for (const e of entries) {
    const task: Record<string, unknown> = {
      content: e.title,
      description: e.notes,
      due_date: e.date,
      priority: e.kind === "due" ? 4 : 2,
      labels: [e.type || "other"],
    };
    if (project) task.project_id = project;
    await todoist("/tasks", { method: "POST", body: JSON.stringify(task) });
    out.created.push(e);
  }
  return out;
}

async function checkTodoist(): Promise<string | null> {
  try {
    await todoist("/projects", { method: "GET" });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ---------- Notion ----------

const NOTION = "https://api.notion.com/v1";

function notionHeaders() {
  const token = String(process.env.NOTION_TOKEN ?? "").trim();
  if (!token) throw new Error("NOTION_TOKEN is not set on the server");
  return { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
}

/** Accepts a bare id or a whole Notion link to the database. */
export function notionId(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const m = s.replace(/-/g, "").match(/[0-9a-f]{32}/i);
  return m ? m[0] : s;
}

type Schema = { title: string; date: string; type?: { name: string; kind: "select" | "multi_select" }; url?: string; text?: string };

/** Finds which columns to fill: the title, a date column (one named deadline/due/date if there are several), and optional type, link and notes columns. */
async function notionSchema(): Promise<Schema> {
  const db = await call(`${NOTION}/databases/${notionId(process.env.NOTION_DATABASE_ID)}`, { headers: notionHeaders() }, "Notion");
  const props = Object.entries<any>(db?.properties ?? {});
  const of = (t: string) => props.filter(([, p]) => p.type === t).map(([name]) => name);
  const prefer = (names: string[], re: RegExp) => names.find((n) => re.test(n)) ?? names[0];
  const title = of("title")[0];
  const date = prefer(of("date"), /deadline|due|date/i);
  if (!title) throw new Error("Your Notion database has no title column");
  if (!date) throw new Error("Add a Date column (for example \"Deadline\") to your Notion database");
  const typeName = [...of("select"), ...of("multi_select")].find((n) => /type|category|kind/i.test(n));
  const schema: Schema = { title, date };
  if (typeName) schema.type = { name: typeName, kind: props.find(([n]) => n === typeName)![1].type };
  const url = prefer(of("url"), /link|url|sign/i);
  if (url) schema.url = url;
  const text = of("rich_text").find((n) => /note|detail|desc|info/i.test(n));
  if (text) schema.text = text;
  return schema;
}

const rich = (s: string) => [{ type: "text", text: { content: s.slice(0, 2000) } }];

async function toNotion(entries: Entry[]): Promise<Result> {
  const out: Result = { created: [], skipped: [] };
  const s = await notionSchema();
  const dbId = notionId(process.env.NOTION_DATABASE_ID);
  for (const e of entries) {
    const found = await call(
      `${NOTION}/databases/${dbId}/query`,
      {
        method: "POST",
        headers: notionHeaders(),
        body: JSON.stringify({ page_size: 5, filter: { and: [{ property: s.title, title: { equals: e.title } }, { property: s.date, date: { equals: e.date } }] } }),
      },
      "Notion",
    );
    if (found?.results?.length) {
      out.skipped.push({ title: e.title, date: e.date, reason: "Already in Notion" });
      continue;
    }
    const properties: Record<string, unknown> = {
      [s.title]: { title: rich(e.title) },
      [s.date]: { date: { start: e.date } },
    };
    const typeLabel = (e.type || "other").charAt(0).toUpperCase() + (e.type || "other").slice(1);
    if (s.type) properties[s.type.name] = s.type.kind === "select" ? { select: { name: typeLabel } } : { multi_select: [{ name: typeLabel }] };
    if (s.url && e.link) properties[s.url] = { url: e.link };
    if (s.text && e.notes) properties[s.text] = { rich_text: rich(e.notes) };
    const children = (s.text ? "" : e.notes)
      .split("\n")
      .filter(Boolean)
      .map((line) => ({ object: "block", type: "paragraph", paragraph: { rich_text: rich(line) } }));
    await call(`${NOTION}/pages`, { method: "POST", headers: notionHeaders(), body: JSON.stringify({ parent: { database_id: dbId }, properties, children }) }, "Notion");
    out.created.push(e);
  }
  return out;
}

async function checkNotion(): Promise<string | null> {
  try {
    await notionSchema();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ---------- Calendar (the iPhone Shortcut adds the events) ----------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** 2026-12-01 -> "December 1, 2026", which the Shortcuts app reads as a date. */
export function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

// ---------- shared ----------

export async function send(entries: Entry[]): Promise<Result> {
  // The same item picked twice in one go only counts once.
  const seen = new Set<string>();
  const unique: Entry[] = [];
  const skipped: Result["skipped"] = [];
  for (const e of entries) {
    const key = `${norm(e.title)}|${e.date}`;
    if (seen.has(key)) skipped.push({ title: e.title, date: e.date, reason: "Picked twice" });
    else (seen.add(key), unique.push(e));
  }
  const d = destination();
  const r = d === "todoist" ? await toTodoist(unique) : d === "notion" ? await toNotion(unique) : { created: unique, skipped: [] };
  return { created: r.created, skipped: [...skipped, ...r.skipped] };
}

/** null when the destination works, else what's wrong. */
export async function checkDestination(): Promise<string | null> {
  const d = destination();
  if (d === "todoist") return checkTodoist();
  if (d === "notion") return checkNotion();
  return null;
}
