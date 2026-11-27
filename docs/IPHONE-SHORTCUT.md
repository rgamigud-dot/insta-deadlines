# The "Add Deadlines" iPhone Shortcut

Apple doesn't let a website create a Shortcut file, so the Shortcut is built by hand **once**, by whoever shares this kit, and then shared as an iCloud link. Everyone else taps the link and answers two questions. This page is for that one-time build. It takes about 15 minutes.

One Shortcut works for every destination. When the site sends deadlines to Todoist or Notion, the calendar part simply has nothing to add.

## Build it

Open **Shortcuts**, tap **+**, and name it **Add Deadlines**. Add these actions in order. Words in **bold** are what you search for in the action list. "Variable" means tap the field and pick that magic variable from the bar above the keyboard.

### Setup

1. Tap **ⓘ** (details) at the bottom. Turn on **Show in Share Sheet**. Under **Share Sheet Types**, keep only **URLs** and **Text**. Under **If there's no input**, choose **Continue**.
2. **Text**: type `https://your-site.vercel.app`. Long-press the action's title, choose **Rename**, and call it `Site`.
3. **Text**: type `paste-import-token-here`. Rename it `Token`.

### Get the link

4. **If**: **Shortcut Input** **has any value**.
5. Inside the If: **Get URLs from Input**, Input = **Shortcut Input**.
6. In **Otherwise**: **Get Clipboard**, then **Get URLs from Input** with Input = **Clipboard**. (So it also works if you copy a link and run it from the Shortcuts app.)
7. After **End If**: **Set Variable** `Post` to **If Result**.

### Read the post

8. **Get Contents of URL**. In the URL field, insert the **Site** variable, then type `/api/instagram/extract` right after it (no space). Tap **Show More**:
   - Method: **POST**
   - Headers: none (iOS sometimes drops the connection with an Authorization header).
   - Request Body: **JSON** with two **Text** fields: `url` = **Post**, and `token` = **Token**.
9. **Set Variable** `Found` to **Contents of URL**.
10. **Get Dictionary Value**: **Value** for `error` in **Found**.
11. **If** **Dictionary Value** **has any value**: **Show Alert** `Couldn't read that post: ` followed by **Dictionary Value**, then **Stop This Shortcut**. **End If**.
12. **Get Dictionary Value**: **Value** for `labels` in **Found**.
13. **Count** **Items** in **Dictionary Value**. **If** **Count** **is** `0`: **Show Notification** `No deadlines found in that post.`, then **Stop This Shortcut**. **End If**.

### Pick and send

14. **Choose from List**: list = the `labels` **Dictionary Value** from step 12. Turn on **Select Multiple**. Prompt: `Add which ones?`
15. **Combine Text**: **Chosen Item**, with **New Lines**.
16. **Get Contents of URL**: **Site** followed by `/api/instagram/confirm`. Show More:
    - Method: **POST**
    - Request Body: **JSON** with three **Text** fields: `extract` = **Found**, `selected` = **Combined Text**, `token` = **Token**.
17. **Set Variable** `Saved` to **Contents of URL**.

### Add to the calendar (only used by the calendar version)

18. **Get Dictionary Value**: **Value** for `events` in **Saved**.
19. **Repeat with Each** item in **Dictionary Value**. Inside the Repeat:
    - **Get Dictionary Value**: **Value** for `title` in **Repeat Item**. Then **Set Variable** `EventTitle`.
    - **Get Dictionary Value**: **Value** for `dateText` in **Repeat Item**. Then **Get Dates from Input** (Input = that Dictionary Value). Then **Set Variable** `EventDate` to **Dates**.
    - **Get Dictionary Value**: **Value** for `notes` in **Repeat Item**. Then **Set Variable** `EventNotes`.
    - **Add New Event**: Title = **EventTitle**. Tap **Show More**: turn on **All Day**, Start Date = **EventDate**, End Date = **EventDate**, Notes = **EventNotes**. Leave **Calendar** on the default, so it uses each person's default calendar.
20. After **End Repeat**: **Get Dictionary Value**: **Value** for `message` in **Saved**, then **Show Notification** with **Dictionary Value**.

## Add the two import questions

1. Open the Shortcut's **ⓘ**, then the **Setup** tab (on a Mac: the Setup section of the details panel).
2. **Add Import Question**, pick the **Site** Text action. Question: `What's your site address? (On your setup page, tap Copy)`.
3. **Add Import Question**, pick the **Token** Text action. Question: `What's your import token? (Same page)`.

## Test it

1. Put your own site address and token in the two Text actions.
2. In Instagram, open a post about a competition, tap **Share**, then **Add Deadlines**. A list should show up in 10 to 45 seconds. Pick one and check it lands where it should.
3. Also try a reel and a slideshow. If you can, test once with a Todoist or Notion deploy too.

## Share it

1. **Put the placeholders back** in both Text actions (`https://your-site.vercel.app` and `paste-import-token-here`). The iCloud link contains the Shortcut exactly as it is, so never share it with your token in it.
2. Long-press the Shortcut, then **Share** > **Copy iCloud Link**.
3. Paste the link into `api/setup.ts` (the `SHORTCUT_URL` line) in your GitHub copy and commit. Every site deployed from your buttons then shows a **Get the "Add Deadlines" Shortcut** button on its setup page.

If you change the Shortcut later, copy a new iCloud link and update `SHORTCUT_URL`. Old links keep the old version.
