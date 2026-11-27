import type { VercelRequest, VercelResponse } from "@vercel/node";
import { body, cleanUrl, downloadImage, fetchPost, findItems, importAuthorized, importToken, videoFrames, withLabels, type Img } from "../_instagram.js";

// POST /api/instagram/extract  { url, token }  (token in the body, or Authorization: Bearer <IMPORT_TOKEN>, or ?token=)
// -> { count, labels: ["<title> · due Jan 10", ...], items: [...each with its label], source, notes, found: { type, slides, slidesRead, ... }, timings }
// Saves nothing; send the items you keep to /api/instagram/confirm.
//
// Usually answers in 10-20 seconds and always answers with JSON by about 47 seconds (the iPhone gives up at 60).
// Each step has its own share of the time; if a step runs late, what's ready is used and `notes` says so.

const BUDGET_MS = 45_000; // Claude must be done by then; anything unfinished is dropped, keeping the complete items
const APIFY_MS = 18_000; // getting the post
const MEDIA_MS = 6_000; // downloading images and pulling reel frames
const MIN_CLAUDE_MS = 15_000;
const MAX_IMAGES = 20;
const MAX_FRAMES = 12;

type Out = { status: number; json: Record<string, unknown> };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const started = Date.now();
  const timings: Record<string, number> = {};
  const notes: string[] = [];
  let source: string | null = null;
  const found: Record<string, unknown> = {};
  const fail = (status: number, error: string): Out => ({ status, json: { error, count: 0, labels: [], items: [], source, notes: notes.join(" "), found, timings } });

  const work = async (): Promise<Out> => {
    if (req.method !== "POST") return fail(405, "Use POST");
    if (!importToken()) return fail(503, "IMPORT_TOKEN is not set on the server");
    if (!importAuthorized(req)) return fail(401, "Wrong or missing import token");
    source = cleanUrl(body(req).url);
    if (!source) return fail(400, 'Send { "url": "<instagram post or reel link>" }');
    const end = started + BUDGET_MS;

    // 1. The post, through Apify.
    let t = Date.now();
    const post = await fetchPost(source, Math.min(t + APIFY_MS, end - MIN_CLAUDE_MS - 1000), notes);
    timings.apify = Date.now() - t;
    Object.assign(found, { apify: post.shape, type: post.kind, slides: post.images.length, videos: post.videos.length, captionChars: post.caption.length });

    // 2. Images and reel frames, all at once, with a hard stop.
    t = Date.now();
    const mediaEnd = Math.min(t + MEDIA_MS, end - MIN_CLAUDE_MS);
    const imageUrls = post.images.slice(0, MAX_IMAGES);
    if (post.images.length > MAX_IMAGES) notes.push(`Only the first ${MAX_IMAGES} of ${post.images.length} slides were read.`);
    const slides: (Img | null)[] = imageUrls.map(() => null);
    const imageJobs = imageUrls.map((u, i) => downloadImage(u, mediaEnd - Date.now()).then((img) => (slides[i] = img)));
    const frames: Img[] = [];
    const covers: Img[] = [];
    let framesLeft = MAX_FRAMES;
    const videoJobs = post.videos.slice(0, 3).map(async (v) => {
      try {
        const f = await videoFrames(v.url, Math.max(4, Math.floor(MAX_FRAMES / Math.min(3, post.videos.length))), mediaEnd);
        if (!f.length) throw new Error("no frames came out");
        frames.push(...f.slice(0, framesLeft));
        framesLeft -= Math.min(framesLeft, f.length);
      } catch (e) {
        notes.push(`Couldn't pull frames from the video (${(e as Error).message}), so its cover image was used.`);
        if (v.cover) await downloadImage(v.cover, mediaEnd - Date.now() + 1500).then((c) => covers.push(c)).catch(() => notes.push("The video's cover couldn't be downloaded either."));
      }
    });
    const all = Promise.allSettled([...imageJobs, ...videoJobs]);
    await Promise.race([all, new Promise((r) => setTimeout(r, Math.max(0, mediaEnd - Date.now() + 1500)))]);
    const gotSlides = slides.filter((x): x is Img => !!x);
    if (gotSlides.length < imageUrls.length) notes.push(`${imageUrls.length - gotSlides.length} of ${imageUrls.length} slide image(s) couldn't be downloaded in time.`);
    const images = [...gotSlides, ...covers, ...frames];
    timings.media = Date.now() - t;
    Object.assign(found, { slidesRead: gotSlides.length, videoFrames: frames.length, imagesSentToClaude: images.length });
    if (!images.length && !post.caption) return fail(502, "The post had no images or caption that could be read.");

    // 3. Claude reads everything.
    t = Date.now();
    const mediaNote = [
      `${images.length} image(s) are attached.`,
      gotSlides.length ? `${gotSlides.length} are the post's slides in order.` : "",
      frames.length ? `${frames.length} are frames taken in order from a video, a few seconds apart.` : "",
    ].filter(Boolean).join(" ");
    const items = withLabels(await findItems(images, post.caption, mediaNote, end, notes));
    timings.claude = Date.now() - t;
    if (!items.length) notes.push("No competitions or applications found in this post.");
    return { status: 200, json: { count: items.length, labels: items.map((i) => i.label), items, source, notes: notes.join(" "), found, timings } };
  };

  // Hard stop: answer by ~25s no matter what is still running.
  const overtime = new Promise<Out>((r) =>
    setTimeout(() => r(fail(504, "Reading this post took too long. Try again; if it keeps happening, the post may be very large.")), BUDGET_MS + 2000),
  );
  let out: Out;
  try {
    out = await Promise.race([work(), overtime]);
  } catch (e) {
    const msg = (e as Error)?.message || "Unexpected error";
    const timedOut = /timed? ?out|abort/i.test(msg);
    out = fail(timedOut ? 504 : 502, timedOut ? `A step took too long (${msg}). Try again.` : msg);
  }
  timings.total = Date.now() - started;
  console.log(JSON.stringify({ route: "instagram/extract", status: out.status, source, found, timings, notes: notes.join(" "), error: out.json.error }));
  res.setHeader("Cache-Control", "no-store");
  if (out.status === 405) res.setHeader("Allow", "POST");
  return res.status(out.status).json(out.json);
}
