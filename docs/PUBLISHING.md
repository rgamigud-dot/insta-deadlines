# Sharing your own copy of the kit

You do these steps once. After that, anyone can set up their own copy with a Deploy button. Nobody uses your accounts or sees your data: each person deploys their own site with their own keys.

## 1. Put the kit on GitHub

1. Make a GitHub account (github.com) if you don't have one.
2. Create a new **public** repository called `insta-deadlines` (github.com/new). Don't add a README or license.
3. In Terminal, from the kit folder:
   ```bash
   bash scripts/set-github-name.sh YOUR-GITHUB-NAME
   git init -b main
   git add .
   git commit -m "Insta Deadlines kit"
   git remote add origin https://github.com/YOUR-GITHUB-NAME/insta-deadlines.git
   git push -u origin main
   ```
   The first line points the README's Deploy buttons at your repository.

## 2. Try a Deploy button yourself

Open your repository on GitHub and click one of the Deploy buttons. Fill in the settings, deploy, open the site, type your import token, and check every line is green. Then use the test box with a real Instagram link.

Delete test projects afterwards (Vercel > project > Settings > Delete).

## 3. Build and share the Shortcut

Follow `docs/IPHONE-SHORTCUT.md`, paste the iCloud link into `api/setup.ts`, then:

```bash
git commit -am "Add Shortcut link" && git push
```

## 4. Share the link

Send people your GitHub repository link. The README walks them through the rest.

## Selling it

- Each buyer pays for their own Apify and Anthropic usage with their own keys, so you have no running costs.
- To sell it: keep the repository **private**, sell access through something like Gumroad or Lemon Squeezy, and add each buyer as a collaborator on GitHub (repository > Settings > Collaborators). The Deploy buttons work for anyone who can see the repository.
- Pick a license before sharing (repository > Add file > Create new file > `LICENSE` > Choose a license template). MIT lets anyone reuse and resell it. With no license, people can use it but not legally copy or resell your code.
- It reads Instagram through Apify. Tell buyers it's for personal use and may need fixes if Instagram changes.
