import Anthropic from "@anthropic-ai/sdk";
import type { VercelRequest } from "@vercel/node";
import { execFile } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// Shared code for the Instagram import endpoints (api/instagram/*). Files starting with "_" are not routes.

const run = promisify(execFile);

export const ITEM_TYPES = ["competition", "application", "event", "release", "deal", "deadline", "other"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
/** What the date is: a deadline to act by, the day something happens, the day something comes out, or the day a deal ends. */
export const DATE_KINDS = ["deadline", "event", "release", "ends"] as const;
export type DateIs = (typeof DATE_KINDS)[number];

export type Item = {
  title: string;
  type: ItemType;
  deadline: string | null; // the date that goes on the calendar (a deadline, event day, release day or end of a deal)
  date_is: DateIs;
  deadline_text: string;
  opens: string | null; // when applications open, if the post gives no deadline
  details: string;
  link: string | null;
  label?: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2027-01-10 -> "Jan 10". Adds the year when the date isn't within the next 12 months. */
export function shortDate(date: string, today = todayET()): string {
  const [y, m, d] = date.split("-").map(Number);
  const base = `${MONTHS[m - 1]} ${d}`;
  const ty = Number(today.slice(0, 4));
  const withinYear = date >= today && date < `${ty + 1}${today.slice(4)}`;
  return withinYear ? base : `${base}, ${y}`;
}

export type Plan = { date: string; kind: "due" | "opens" | "none" };

// Full or short month names. "may" only counts before a day or year, so "applications may open" doesn't match.
const MONTH_RE = "(january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|may(?=\\s+\\d))\\b\\.?";
/** "expected to open in early February 2027" -> 2027-02-01. Only when the text talks about opening. */
export function opensFromText(text: unknown, today = todayET()): string | null {
  const t = String(text ?? "").toLowerCase();
  if (!/\bopen/.test(t)) return null;
  const m = t.match(new RegExp(`\\b(?:(early|beginning of|mid|middle of|late|end of)[\\s-]+)?${MONTH_RE}(?:\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?)?(?:,?\\s+(\\d{4}))?`));
  if (!m) return null;
  const month = MONTHS.findIndex((x) => m[2].startsWith(x.toLowerCase())) + 1;
  const part = m[1] ?? "";
  const day = m[3] ? Number(m[3]) : /mid|middle/.test(part) ? 15 : /late|end/.test(part) ? 20 : 1;
  const ty = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, "0");
  let date = `${m[4] ?? ty}-${pad(month)}-${pad(day)}`;
  if (!m[4] && date < today) date = `${ty + 1}-${pad(month)}-${pad(day)}`;
  return isDate(date) ? date : null;
}

/** The date it goes on your calendar: the deadline, else when it opens (the `opens` field or the post's wording, if still ahead), else 14 days from today. */
export function plannedDate(it: Partial<Item>, today = todayET()): Plan {
  if (isDate(it.deadline)) return { date: it.deadline, kind: "due" };
  const opens = isDate(it.opens) ? it.opens : opensFromText(it.deadline_text, today);
  if (opens && opens >= today) return { date: opens, kind: "opens" };
  return { date: addDays(today, 14), kind: "none" };
}

/** Older items had no date_is: they were all deadlines. */
export function dateIs(it: Partial<Item>): DateIs {
  return DATE_KINDS.includes(it.date_is as DateIs) ? (it.date_is as DateIs) : "deadline";
}
const DATE_WORD: Record<DateIs, string> = { deadline: "due", event: "on", release: "out", ends: "ends" };

/** "Title · due Jan 10", "Concert · on Dec 5", "Title · opens ~Feb 1" or "Title · no date yet", unique across the list. */
export function withLabels<T extends Partial<Item>>(items: T[], today = todayET()): (T & { label: string })[] {
  const used = new Set<string>();
  return items.map((it) => {
    const p = plannedDate(it, today);
    const when = p.kind === "due" ? `${DATE_WORD[dateIs(it)]} ${shortDate(p.date, today)}` : p.kind === "opens" ? `opens ~${shortDate(p.date, today)}` : "no date yet";
    const base = `${String(it.title ?? "").trim()} · ${when}`;
    let label = base;
    for (let n = 2; used.has(label); n++) label = `${base} (${n})`;
    used.add(label);
    return { ...it, label };
  });
}

/** Removes spaces, line breaks and invisible characters that copy-paste on a phone tends to add. */
function cleanToken(raw: unknown): string {
  return String(raw ?? "")
    .replace(/^\s*bearer\s+/i, "")
    .replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, "");
}

function same(got: string, want: string): boolean {
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The import token, from any of: `Authorization: Bearer <IMPORT_TOKEN>`, a `token` field in the JSON body,
 * or `?token=` in the URL.
 */
export function importToken(): string {
  return cleanToken(process.env.IMPORT_TOKEN);
}

export function importAuthorized(req: VercelRequest): boolean {
  const want = importToken();
  if (!want) return false;
  const candidates = [req.headers.authorization, body(req).token, req.query?.token];
  return candidates.some((c) => same(cleanToken(Array.isArray(c) ? c[0] : c), want));
}

export function body(req: VercelRequest): any {
  let b: unknown;
  try {
    b = req.body; // Vercel parses JSON lazily and throws on bad JSON
  } catch {
    return {};
  }
  if (typeof b === "string") {
    try {
      return JSON.parse(b);
    } catch {
      return {};
    }
  }
  return b && typeof b === "object" ? b : {};
}

/** Today in your time zone (TIMEZONE, default US Eastern), YYYY-MM-DD. */
export function timeZone(): string {
  return process.env.TIMEZONE || "America/New_York";
}

export function todayET(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone() }).format(new Date());
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** https://www.instagram.com/reel/ABC/?igsh=xyz&utm_source=... -> https://www.instagram.com/reel/ABC/ */
export function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)instagram\.com$|(^|\.)instagr\.am$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/\/(p|reels?|tv)\/([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const kind = m[1] === "p" ? "p" : m[1] === "tv" ? "tv" : "reel";
  return `https://www.instagram.com/${kind}/${m[2]}/`;
}

// ---------- Apify ----------

type Post = { caption: string; images: string[]; videos: { url: string; cover?: string }[]; isReel: boolean; kind: string; shape?: string };

async function apify(actor: string, input: unknown, timeoutSec: number): Promise<any[]> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN is not set on the server");
  const url = `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?timeout=${timeoutSec}&memory=1024&clean=1`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(timeoutSec * 1000 + 1500),
  });
  if (!res.ok) throw new Error(`${actor} returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const items = await res.json();
  return Array.isArray(items) ? items : [];
}

const str = (x: unknown): string | null => (typeof x === "string" && /^https?:\/\//.test(x) ? x : null);
/** Same picture at different sizes or with different signing params has the same file name. */
const imageKey = (u: string) => {
  try {
    return new URL(u).pathname.split("/").pop() || u;
  } catch {
    return u;
  }
};

/**
 * Every slide of the post, from every place Apify might put them: `childPosts` (each with displayUrl or videoUrl),
 * `images` (list of URLs), `sidecarChildren`/`carouselMedia`, and the cover `displayUrl`. Merges all returned items
 * for this post, because a carousel can come back as more than one item.
 */
function toPost(items: any[], code: string): Post | null {
  const mine = items.filter((it) => it && !it.error && (!it.shortCode || it.shortCode === code));
  if (!mine.length) return null;
  const images: string[] = [];
  const videos: Post["videos"] = [];
  const seen = new Set<string>();
  const addImage = (u: unknown) => {
    const url = str(u);
    if (url && !seen.has(imageKey(url))) {
      seen.add(imageKey(url));
      images.push(url);
    }
  };
  const addVideo = (v: unknown, cover: unknown) => {
    const url = str(v);
    if (url && !videos.some((x) => x.url === url)) videos.push({ url, cover: str(cover) ?? undefined });
    if (str(cover)) seen.add(imageKey(str(cover)!)); // the cover is a frame of the video, not its own slide
  };
  let caption = "";
  let kind = "";
  for (const it of mine) {
    caption ||= String(it.caption ?? "");
    kind ||= String(it.type ?? it.productType ?? "");
    const children = [it.childPosts, it.sidecarChildren, it.carouselMedia, it.children].find((x) => Array.isArray(x) && x.length) ?? [];
    for (const c of children) {
      if (str(c?.videoUrl)) addVideo(c.videoUrl, c.displayUrl);
      else addImage(c?.displayUrl ?? c?.imageUrl ?? c?.url);
    }
    if (Array.isArray(it.images)) for (const u of it.images) addImage(typeof u === "string" ? u : u?.url ?? u?.displayUrl);
    if (str(it.videoUrl) && !children.length) addVideo(it.videoUrl, it.displayUrl);
    // The cover is the first slide: keep it first if nothing above listed it.
    if (str(it.displayUrl) && !seen.has(imageKey(it.displayUrl)) && !(str(it.videoUrl) && !children.length)) {
      seen.add(imageKey(it.displayUrl));
      images.unshift(it.displayUrl);
    }
  }
  if (!images.length && !videos.length && !caption) return null;
  // What Apify sent, for debugging: "items:1 childPosts:10 images:10".
  const shape = [`items:${mine.length}`, ...["childPosts", "images", "sidecarChildren", "carouselMedia"].map((k) => (Array.isArray(mine[0][k]) ? `${k}:${mine[0][k].length}` : "")).filter(Boolean)].join(" ");
  return { caption, images, videos, isReel: kind === "Video" || (!images.length && videos.length > 0), kind: kind || "unknown", shape };
}

const isCarousel = (p: Post) => /sidecar|carousel/i.test(p.kind);

/** Get the post through apify/instagram-post-scraper, falling back to apify/instagram-scraper if there's time. */
export async function fetchPost(url: string, mustEndBy: number, notes: string[]): Promise<Post> {
  const left = () => Math.floor((mustEndBy - Date.now()) / 1000);
  const code = url.split("/").filter(Boolean).pop() ?? "";
  let first: Post | null = null;
  try {
    const items = await apify("apify~instagram-post-scraper", { username: [url], resultsLimit: 1, dataDetailLevel: "detailedData" }, Math.max(5, left()));
    first = toPost(items, code);
    // A slideshow that came back with only its cover: ask the other scraper for the slides if there's time.
    if (first && !(isCarousel(first) && first.images.length + first.videos.length < 2)) return first;
    notes.push(first ? "instagram-post-scraper returned only the first slide." : "instagram-post-scraper returned no post.");
  } catch (e) {
    notes.push(`instagram-post-scraper failed (${(e as Error).message}).`);
  }
  if (left() < 6) {
    if (first) return first;
    throw new Error("Instagram (through Apify) was too slow to return the post. Try again in a minute.");
  }
  notes.push("Tried apify/instagram-scraper too.");
  try {
    const items = await apify("apify~instagram-scraper", { directUrls: [url], resultsType: "posts", resultsLimit: 1, addParentData: false }, left());
    const second = toPost(items, code);
    if (second && (!first || second.images.length + second.videos.length > first.images.length + first.videos.length)) return second;
  } catch (e) {
    notes.push(`instagram-scraper failed (${(e as Error).message}).`);
  }
  if (first) return first;
  throw new Error("Couldn't read that Instagram post (it may be private or deleted).");
}

// ---------- Media ----------

export type Img = { media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string };

function mediaType(buf: Buffer, header: string | null): Img["media_type"] {
  if (buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image/webp";
  if (buf.slice(0, 3).toString() === "GIF") return "image/gif";
  if (header && /png|webp|gif/.test(header) && !(buf[0] === 0xff && buf[1] === 0xd8)) return header.split(";")[0] as Img["media_type"];
  return "image/jpeg";
}

async function download(url: string, timeoutMs: number, maxBytes: number): Promise<{ buf: Buffer; type: string | null }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(Math.max(500, timeoutMs)), headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > maxBytes) throw new Error("file too large");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error("file too large");
  return { buf, type: res.headers.get("content-type") };
}

let ffmpegPath: string | null | undefined;
async function ffmpegBin(): Promise<string | null> {
  if (ffmpegPath !== undefined) return ffmpegPath;
  try {
    const mod: any = await import("ffmpeg-static");
    const p = mod.default ?? mod;
    ffmpegPath = typeof p === "string" ? p : null;
  } catch {
    ffmpegPath = null;
  }
  return ffmpegPath;
}

const MAX_SIDE = 1000;

/** Downloads an image and shrinks it to at most 1000px wide (falls back to the original if ffmpeg can't). */
export async function downloadImage(url: string, timeoutMs: number): Promise<Img> {
  const { buf, type } = await download(url, timeoutMs, 8 * 1024 * 1024);
  // Instagram slides are usually 1080px and ~200KB already; only shrink big ones, to save time.
  const ffmpeg = buf.length > 450 * 1024 ? await ffmpegBin() : null;
  if (ffmpeg) {
    const dir = await mkdtemp(join(tmpdir(), "img-"));
    try {
      await writeFile(join(dir, "in"), buf);
      await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", join(dir, "in"), "-vf", `scale='min(${MAX_SIDE},iw)':-2`, "-q:v", "4", "-frames:v", "1", join(dir, "out.jpg")], { timeout: 3000 });
      return { media_type: "image/jpeg", data: (await readFile(join(dir, "out.jpg"))).toString("base64") };
    } catch {
      // keep the original
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  if (buf.length > 4.5 * 1024 * 1024) throw new Error("image too large");
  return { media_type: mediaType(buf, type), data: buf.toString("base64") };
}

/** Up to `max` frames spread over the video (about one every 2 seconds), decoding only keyframes so it's fast. */
export async function videoFrames(url: string, max: number, mustEndBy: number): Promise<Img[]> {
  const ffmpeg = await ffmpegBin();
  if (!ffmpeg) throw new Error("ffmpeg isn't available on this server");
  const dir = await mkdtemp(join(tmpdir(), "reel-"));
  try {
    const { buf } = await download(url, mustEndBy - Date.now() - 2000, 80 * 1024 * 1024);
    const input = join(dir, "in.mp4");
    await writeFile(input, buf);
    // `ffmpeg -i` with no output exits non-zero but prints the duration.
    const probe = await run(ffmpeg, ["-hide_banner", "-i", input], { timeout: 2000 }).catch((e) => e);
    const m = String(probe.stderr ?? "").match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
    const seconds = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 30;
    const every = Math.max(2, seconds / max);
    const left = mustEndBy - Date.now();
    if (left < 800) throw new Error("ran out of time");
    await run(
      ffmpeg,
      ["-hide_banner", "-loglevel", "error", "-skip_frame", "nokey", "-i", input, "-vf", `fps=1/${every.toFixed(3)},scale='min(${MAX_SIDE},iw)':-2`, "-vsync", "vfr", "-frames:v", String(max), "-q:v", "5", join(dir, "f%02d.jpg")],
      { timeout: left },
    ).catch(async (e) => {
      // A timeout still leaves the frames written so far; only fail if there are none.
      if (!(await readdir(dir)).some((f) => f.endsWith(".jpg"))) throw e;
    });
    const files = (await readdir(dir)).filter((f) => f.endsWith(".jpg")).sort();
    const frames = await Promise.all(files.map(async (f) => (await readFile(join(dir, f))).toString("base64")));
    // Sparse keyframes can repeat the same picture: drop exact repeats.
    return frames.filter((d, i) => d !== frames[i - 1]).map((data) => ({ media_type: "image/jpeg" as const, data }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------- Claude ----------

const ITEM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "type", "date", "date_is", "date_text", "opens", "details", "link"],
        properties: {
          title: { type: "string" },
          type: { type: "string", enum: ITEM_TYPES },
          date: { type: ["string", "null"] },
          date_is: { type: "string", enum: DATE_KINDS },
          date_text: { type: "string" },
          opens: { type: ["string", "null"] },
          details: { type: "string" },
          link: { type: ["string", "null"] },
        },
      },
    },
  },
} as const;

function prompt(today: string, caption: string, mediaNote: string): string {
  return `Today is ${today} (${timeZone()}).

This is an Instagram post. ${mediaNote}
Find EVERYTHING in it that someone might want on their calendar or to-do list: any date, deadline, event or opportunity. That includes applications, registrations, sign-ups, competitions, contests, scholarships, programs, internships, jobs, camps, classes, tryouts, auditions, concerts, tours, shows, festivals, games, meetups, workshops, webinars, launches, product drops, show, movie or album premieres and releases, new episodes, sales and deals, promo codes, giveaways, and any other event, deadline or dated thing.
Be generous. If the post mentions applying, registering, signing up, entering, buying, attending, or shows any date or event, include it, even if no date is given. When unsure, include it: the person picks which ones to keep. Only return an empty list if the post truly has no date, event, deadline or opportunity at all.
One post often lists several, usually one per slide of a slideshow, and the first slide is often just a title card, so look at EVERY image and list each one separately. Read the text inside the images carefully, including small print, dates on posters and flyers, and use the caption too. Things with several separate dates (tour stops, a series of sessions or games, early and regular deadlines) get one item per date, with the city, session or round in the title.

For each one return:
- title: a short name, e.g. "Congressional App Challenge", "Summer Robotics Camp", "Olivia Rodrigo concert · Chicago", "Stranger Things season 5 premiere", "Nike Black Friday sale"
- type: "competition" (contests, challenges, hackathons, olympiads, awards you compete for); "application" (scholarships, programs, internships, fellowships, jobs, anything you apply to); "event" (concerts, camps, shows, festivals, games, classes, workshops, meetups, anything you attend); "release" (launches, drops, premieres, new episodes, album, movie or product releases); "deal" (sales, discounts, promo codes, giveaways); "deadline" (any other due date: registration, tickets on sale, payment, RSVP, submission); "other" for anything else
- date: the one date to put on the calendar, as YYYY-MM-DD, or null if the post gives none. For anything you apply, register or sign up for, use that deadline if the post gives one, else the day it happens. For events, the day it happens (the first day if it runs several days). For releases, the release day. For deals, the last day if given, else the first day. Resolve dates without a year (like "Jan 15") to the next upcoming date on or after today. If only a month is given, use the last day of that month for a deadline and the 1st for anything else.
- date_is: "deadline" if the date is a deadline to act by, "event" if it's the day something happens or starts, "release" if it's when something comes out, "ends" if it's when a deal or offer ends
- date_text: exactly what the post says about the date(s), including any times ("" if nothing)
- opens: only when date is null: the date applications, registration or tickets open, if the post says (e.g. "expected to open in early February" -> the 1st of that month, "mid February" -> the 15th, "late February" -> the 20th, "February" -> the 1st), as YYYY-MM-DD resolved to the next upcoming date. Otherwise null.
- details: 1-2 lines: what it is, who it's for, the time and place if given, prizes, price or what you get, key requirements
- link: the sign-up, ticket or info link if one is shown (in the images or caption), else null. Don't make one up.

Caption:
"""
${caption || "(no caption)"}
"""`;
}

/** Asked again when the first read found nothing. */
const LOOK_AGAIN = `

You may have been too strict. Look again at every image and the caption: list anything with a date, any event, deadline, sale, release or anything to apply, register or sign up for. Return an empty list only if there is truly nothing like that.`;

export function cleanType(t: unknown): ItemType {
  return ITEM_TYPES.includes(t as ItemType) ? (t as ItemType) : "other";
}

function cleanItem(it: any): Item {
  const date = isDate(it?.date) ? it.date : isDate(it?.deadline) ? it.deadline : null;
  return {
    title: String(it?.title ?? "").trim(),
    type: cleanType(it?.type),
    deadline: date,
    date_is: dateIs(it ?? {}),
    deadline_text: String(it?.date_text ?? it?.deadline_text ?? ""),
    opens: !date && isDate(it?.opens) ? it.opens : null,
    details: String(it?.details ?? ""),
    link: typeof it?.link === "string" && it.link.trim() ? it.link.trim() : null,
  };
}

/** Pulls every complete {...} item out of a JSON answer that may have been cut off midway. */
export function completeItems(text: string): any[] {
  const start = text.indexOf("[");
  if (start < 0) return [];
  const out: any[] = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let from = -1;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") {
      if (depth === 0) from = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && from >= 0) {
        try {
          out.push(JSON.parse(text.slice(from, i + 1)));
        } catch {
          // skip a broken item
        }
        from = -1;
      }
    } else if (ch === "]" && depth === 0) break;
  }
  return out;
}

const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Same thing seen in two overlapping groups of slides: keep one, preferring the one with more dates/links. Same title on different dates stays separate. */
function merge(lists: Item[][]): Item[] {
  const out: Item[] = [];
  const score = (i: Item) => (i.deadline ? 4 : 0) + (i.opens ? 2 : 0) + (i.link ? 1 : 0) + i.details.length / 1000;
  for (const it of lists.flat()) {
    if (!it.title) continue;
    const k = key(it.title);
    const j = out.findIndex((o) => key(o.title) === k && (!o.deadline || !it.deadline || o.deadline === it.deadline));
    if (j < 0) out.push(it);
    else if (score(it) > score(out[j])) out[j] = it;
  }
  return out;
}

/** One Claude call, streamed so that whatever items are finished by `deadlineAt` are kept. */
async function askClaude(client: Anthropic, images: Img[], firstNo: number, text: string, deadlineAt: number, thinkingOff = true): Promise<{ items: Item[]; cut: boolean }> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    ...images.map((img, i) => [
      { type: "text" as const, text: `Image ${firstNo + i}:` },
      { type: "image" as const, source: { type: "base64" as const, media_type: img.media_type, data: img.data } },
    ]).flat(),
    { type: "text", text },
  ];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, deadlineAt - Date.now()));
  let out = "";
  try {
    const stream = client.beta.messages.stream(
      {
        model: "claude-sonnet-5-5",
        max_tokens: 6000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        // Thinking off: this is reading text off images, and it needs to be fast.
        ...(thinkingOff ? { thinking: { type: "between_tools" } } : {}),
        output_config: { effort: "low", format: { type: "json_schema", schema: ITEM_SCHEMA as any } },
        messages: [{ role: "user", content }],
      } as any,
      { signal: ctrl.signal },
    );
    stream.on("text", (t: string) => (out += t));
    // Don't rely on the abort reaching the network read: stop waiting at the deadline either way.
    const stopped = new Promise<never>((_, reject) => ctrl.signal.addEventListener("abort", () => reject(new Error("deadline"))));
    stopped.catch(() => {});
    const msg = await Promise.race([stream.finalMessage(), stopped]);
    if (msg.stop_reason === "refusal") throw new Error("Claude declined to read this post.");
    return { items: completeItems(out).map(cleanItem), cut: msg.stop_reason === "max_tokens" };
  } catch (e) {
    // If the API ever refuses the thinking-off setting, ask again the normal way.
    if (thinkingOff && !ctrl.signal.aborted && (e as any)?.status === 400 && /thinking/i.test(String((e as Error).message))) {
      clearTimeout(timer);
      return askClaude(client, images, firstNo, text, deadlineAt, false);
    }
    if (!ctrl.signal.aborted) throw e;
    return { items: completeItems(out).map(cleanItem), cut: true };
  } finally {
    clearTimeout(timer);
  }
}

const GROUP = 4; // slides per Claude call when a post has many images

/**
 * Finds every date, event, deadline and opportunity. Posts with more than 6 images are split into overlapping groups of 4 that Claude reads
 * in parallel (much faster than one long answer); results are merged. Anything not finished by `deadlineAt` is
 * dropped, keeping the items that were complete. `notes` gets a line if that happened.
 */
export async function findItems(images: Img[], caption: string, mediaNote: string, deadlineAt: number, notes: string[]): Promise<Item[]> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set on the server");
  const client = new Anthropic({ timeout: Math.max(5000, deadlineAt - Date.now() + 2000), maxRetries: 0 });
  const today = todayET();
  const groups: { from: number; imgs: Img[] }[] = [];
  if (images.length <= 6) groups.push({ from: 0, imgs: images });
  else for (let i = 0; i < images.length - 1; i += GROUP - 1) groups.push({ from: i, imgs: images.slice(i, i + GROUP) });
  const read = (extra: string) =>
    Promise.allSettled(
      groups.map((g) => {
        const part = groups.length > 1 ? `These are images ${g.from + 1}-${g.from + g.imgs.length} of the ${images.length} in the post (the rest are read separately, so only list what these images and the caption show). ` : "";
        return askClaude(client, g.imgs, g.from + 1, prompt(today, caption, part + mediaNote) + extra, deadlineAt);
      }),
    );
  let results = await read("");
  let ok = results.filter((r): r is PromiseFulfilledResult<{ items: Item[]; cut: boolean }> => r.status === "fulfilled");
  // Nothing found but there's time left: ask once more, telling Claude to be less strict.
  if (ok.length && ok.every((r) => !r.value.items.some((it) => it.title)) && deadlineAt - Date.now() > 10_000) {
    const again = await read(LOOK_AGAIN);
    const ok2 = again.filter((r): r is PromiseFulfilledResult<{ items: Item[]; cut: boolean }> => r.status === "fulfilled");
    if (ok2.some((r) => r.value.items.some((it) => it.title))) {
      notes.push("Found on a second look.");
      results = again;
      ok = ok2;
    }
  }
  if (!ok.length) throw (results[0] as PromiseRejectedResult).reason;
  const failed = results.length - ok.length;
  if (failed) notes.push(`${failed} of ${results.length} groups of slides couldn't be read (${(results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason?.message}).`);
  if (ok.some((r) => r.value.cut)) notes.push("Claude ran out of time on part of the post, so some items may be missing. Try again to get the rest.");
  return merge(ok.map((r) => r.value.items)).filter((it) => it.title);
}
