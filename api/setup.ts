import type { VercelRequest, VercelResponse } from "@vercel/node";
import { LABEL, checkDestination, destination } from "./_destinations.js";
import { importAuthorized, importToken, timeZone } from "./_instagram.js";

// The public iCloud link to the "Add to Calendar" Shortcut. Whoever shares this kit pastes it here once
// (see docs/PUBLISHING.md). A SHORTCUT_URL environment variable overrides it.
const SHORTCUT_URL = "";

// GET or POST /api/setup  (needs the import token) -> what's set up and whether the destination answers.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (!importToken()) return res.status(503).json({ error: "IMPORT_TOKEN is not set on the server" });
  if (!importAuthorized(req)) return res.status(401).json({ error: "Wrong import token" });
  const dest = destination();
  return res.status(200).json({
    destination: dest,
    destinationLabel: LABEL[dest],
    destinationError: await checkDestination(),
    timeZone: timeZone(),
    // The project's lasting address (not this one deployment's), so the Shortcut keeps working after redeploys.
    site: process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null,
    shortcutUrl: process.env.SHORTCUT_URL || SHORTCUT_URL || null,
    ready: { apify: !!process.env.APIFY_TOKEN, anthropic: !!process.env.ANTHROPIC_API_KEY },
  });
}
