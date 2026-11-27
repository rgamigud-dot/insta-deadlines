# Test it before sharing (no GitHub needed)

1. Unzip `insta-deadlines-kit.zip` into `~/Projects`, so you have `~/Projects/insta-deadlines`.
2. In Terminal:
   ```bash
   cd ~/Projects/insta-deadlines && npx vercel@latest deploy --prod --yes
   ```
   It makes a new Vercel project called `insta-deadlines`. Your HQ isn't touched.
3. In Vercel, open the new **insta-deadlines** project > Settings > Environment Variables and add:
   - `IMPORT_TOKEN`: make one up
   - `APIFY_TOKEN` and `ANTHROPIC_API_KEY`: the same ones your HQ uses
   - To test Todoist: `TODOIST_API_TOKEN`. To test Notion: `NOTION_TOKEN` and `NOTION_DATABASE_ID`. Add neither to test the calendar.
4. Run the deploy command from step 2 again so the settings take effect.
5. Open the site address it prints, type your import token, and check everything is green. Paste an Instagram link in the test box.
6. Build the Shortcut from `docs/IPHONE-SHORTCUT.md`, using this site's address and token, and share a real post to it.

To switch destinations while testing, set `DESTINATION` to `calendar`, `todoist` or `notion` and deploy again.
