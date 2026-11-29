# Insta Deadlines

See a post about a competition, scholarship, camp, concert, launch, sale or anything else with a date on Instagram? Tap **Share**, then **Add Deadlines**. It reads the caption, every slide of a slideshow and the video of a reel, finds every date, event and deadline in it, lets you pick which ones you want, and adds them to **your own** Google Calendar, Apple Calendar, Todoist or Notion.

It runs on your own free Vercel account with your own keys. Nobody else sees your deadlines.

## Set it up (about 10 minutes)

**1. Pick where your deadlines go and click that button.** Sign in to Vercel with GitHub (free is fine).

| Where | Deploy |
|---|---|
| Google Calendar or Apple Calendar (through your iPhone) | [![Deploy for Calendar](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frgamigud-dot%2Finsta-deadlines&project-name=insta-deadlines&repository-name=insta-deadlines&env=IMPORT_TOKEN%2CAPIFY_TOKEN%2CANTHROPIC_API_KEY&envDescription=IMPORT_TOKEN%3A%20make%20up%20a%20long%20password%2C%20no%20spaces.%20APIFY_TOKEN%20reads%20Instagram%2C%20ANTHROPIC_API_KEY%20finds%20the%20deadlines.%20Deadlines%20go%20to%20your%20iPhone%20calendar%20%28Google%20Calendar%20works%20too%29.&envLink=https%3A%2F%2Fgithub.com%2Frgamigud-dot%2Finsta-deadlines%23what-you-need) |
| Todoist | [![Deploy for Todoist](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frgamigud-dot%2Finsta-deadlines&project-name=insta-deadlines&repository-name=insta-deadlines&env=IMPORT_TOKEN%2CAPIFY_TOKEN%2CANTHROPIC_API_KEY%2CTODOIST_API_TOKEN&envDescription=IMPORT_TOKEN%3A%20make%20up%20a%20long%20password%2C%20no%20spaces.%20APIFY_TOKEN%20reads%20Instagram%2C%20ANTHROPIC_API_KEY%20finds%20the%20deadlines.%20TODOIST_API_TOKEN%3A%20Todoist%20Settings%2C%20Integrations%2C%20Developer.&envLink=https%3A%2F%2Fgithub.com%2Frgamigud-dot%2Finsta-deadlines%23what-you-need) |
| Notion | [![Deploy for Notion](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frgamigud-dot%2Finsta-deadlines&project-name=insta-deadlines&repository-name=insta-deadlines&env=IMPORT_TOKEN%2CAPIFY_TOKEN%2CANTHROPIC_API_KEY%2CNOTION_TOKEN%2CNOTION_DATABASE_ID&envDescription=IMPORT_TOKEN%3A%20make%20up%20a%20long%20password%2C%20no%20spaces.%20APIFY_TOKEN%20reads%20Instagram%2C%20ANTHROPIC_API_KEY%20finds%20the%20deadlines.%20NOTION_TOKEN%20and%20NOTION_DATABASE_ID%3A%20see%20the%20guide.&envLink=https%3A%2F%2Fgithub.com%2Frgamigud-dot%2Finsta-deadlines%23what-you-need) |

**2. Fill in the settings Vercel asks for** (see [What you need](#what-you-need)), then click **Deploy**.

**3. Open your setup page**: your site address with `/setup` on the end, like `https://insta-deadlines-abc.vercel.app/setup`, and type your import token. It checks everything is set up and shows a green tick for each part.

**4. Add the Shortcut to your iPhone.** On that page, tap **Get the "Add Deadlines" Shortcut**. When it asks two questions, paste your address and import token (both have Copy buttons on the page).

**5. Try it.** In Instagram, open a post about a competition, tap **Share**, then **Add Deadlines**. (Not in the list? Scroll the row of apps to the end, tap **More** or **Edit Actions**, and add it.) Pick what you want, and it's added.

## What you need

| Setting | What it is | Where to get it |
|---|---|---|
| `IMPORT_TOKEN` | A password you make up (long, no spaces). The Shortcut sends it so only you can use your site. | You make it up. |
| `APIFY_TOKEN` | Reads Instagram posts. Apify's free plan includes $5 a month, plenty for personal use. | [console.apify.com](https://console.apify.com) > Settings > API & Integrations |
| `ANTHROPIC_API_KEY` | Claude reads the post and finds the deadlines. About a cent per post. | [platform.claude.com](https://platform.claude.com) > API keys (add a few dollars of credit) |
| `TODOIST_API_TOKEN` | Todoist only. | Todoist > Settings > Integrations > Developer > API token |
| `NOTION_TOKEN` | Notion only. | [notion.so/profile/integrations](https://www.notion.so/profile/integrations) > New integration > copy the Internal Integration Secret |
| `NOTION_DATABASE_ID` | Notion only: the link to your database (the whole link is fine). | See below. |

**Google Calendar:** on your iPhone go to Settings > Calendar > Accounts, add your Google account, then set Settings > Calendar > **Default Calendar** to one of your Google calendars. The Shortcut adds deadlines as all-day events there.

**Notion database:** make a database with a **Name** column and a **Date** column (call it Deadline). Optional columns it fills in if they exist: **Type** (select), **Link** (URL), **Notes** (text). Open the database as a full page, click **...** > **Connections** > add your integration. Then copy the page link (Share > Copy link) and use it as `NOTION_DATABASE_ID`.

**Todoist:** tasks go to your Inbox with a due date, priority 1 for real deadlines, and a label for what it is (`competition`, `application`, `event`, `release`, `deal`, `deadline` or `other`). To use another project, add `TODOIST_PROJECT_ID` (the number at the end of the project's web link).

Optional settings, in Vercel > your project > Settings > Environment Variables (redeploy after changing):
- `TIMEZONE`: like `America/Chicago` or `Europe/London`. Default `America/New_York`.
- `DESTINATION`: `calendar`, `todoist` or `notion`, to switch later without removing keys.

## Troubleshooting

- **The setup page shows a red ✗.** It says what's missing. After adding or changing a setting in Vercel, redeploy: Deployments > the top one > **...** > Redeploy.
- **The Shortcut says "couldn't read that post".** The message after it says why. Private accounts can't be read.
- **Nothing found in a post that clearly has a deadline.** Try it on the setup page's test box to see the details, and check your Apify and Anthropic accounts have credit.

## How it works

- `api/instagram/extract.ts`: Apify fetches the post, ffmpeg pulls frames from reels, and Claude reads the caption and every image. Answers in 10 to 45 seconds, always under the iPhone's 60.
- `api/instagram/confirm.ts`: sends what you picked to Todoist or Notion (`api/_destinations.ts`), or hands it back to the Shortcut to add to your calendar.
- `api/setup.ts` and `public/setup.html`: the setup and test page. `public/index.html` and `api/waitlist.ts`: the waitlist page.
- The waitlist saves emails in Upstash Redis (Vercel > Storage > Upstash for Redis, prefix `KV`). See signups at `/admin` with your import token.
- `docs/IPHONE-SHORTCUT.md`: how the Shortcut is built. `docs/PUBLISHING.md`: how to share your own copy.
