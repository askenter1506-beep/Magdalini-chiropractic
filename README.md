# Magdalini Chiropractic – Assessment Page

## Where things are
- **public/** – the website itself (pages, styles, images, form script).
- **functions/** – the form backend (what receives callback requests).

## How changes go live
Every commit to the `main` branch deploys automatically to Cloudflare Pages. It takes about 1–2 minutes. You can watch progress in this repository's **Actions** tab (green tick = live, red cross = failed).

## How to roll back
If a change breaks something:
1. Open the Cloudflare dashboard.
2. Go to **Workers & Pages** > **assessment-magdalinichiropractic** > **Deployments**.
3. Pick an older deployment that worked.
4. Click **Rollback**.

## Important rule
**callback-form.js must always call /api/... on the same site (apiUrl returns the path unchanged); never add a hardcoded Vercel or other API address.**
