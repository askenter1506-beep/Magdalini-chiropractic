# Magdalini Chiropractic – assessment page

## What is where
- `public/` – the website itself (pages, styles, images). This is what visitors see.
- `functions/api/` – the callback form backend (`/api/config` and `/api/lead`).
- `lib/validation.js` – name and phone checks used by the form backend.
- `.env.example` – list of setting names only. Real values live in Cloudflare, never in this repo.

## Changing text or images
1. On GitHub, open the `public/` folder.
2. Click the file (for example `index.html`), then the pencil icon to edit. Change only the words you need.
3. To replace an image, open `public/`, click **Add file > Upload files**, and upload the new image with exactly the same file name as the old one.
4. Click **Commit changes** (commit directly to `main`).

## How deploys work
Every commit to the `main` branch is deployed automatically by Cloudflare Pages. After a minute or two the live site shows your change. You do not need to do anything else.

## Rolling back
- Quick: in Cloudflare, go to **Workers & Pages > this project > Deployments**, find the last good deployment, open its menu (three dots) and choose **Rollback to this deployment**.
- Permanent: on GitHub, open the bad commit and revert it (or edit the file back). The fix deploys automatically like any other commit.

## Settings and passwords
All keys and passwords are set in Cloudflare: **Workers & Pages > this project > Settings > Variables and Secrets**. Never paste them into files here.
