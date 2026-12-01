# Hosting the dashboard

`web/` is plain HTML, CSS and JavaScript, with no build step. It talks to Supabase with the public anon key, and
row-level security protects the data. So any static host works.

## Locally
```bash
npx serve web        # then open http://localhost:3000
```
Or open `web/index.html` directly in your browser.

## Vercel (free, works with private repos)
1. Import the repo in Vercel and set **Root Directory** to `web`. No build command is needed.
2. `web/config.js` is git-ignored, so add it in one of two ways:
   - **Easiest:** commit `web/config.js` in your private repo. It only holds the public anon key, so that's acceptable
     for a private repo. Remove `web/config.js` from `.gitignore` if you do this.
   - **Or:** keep it out of git and add it as a file through Vercel's CLI on deploy.
3. Add the deployed URL to Supabase → Authentication → URL Configuration → Site URL.

## Netlify or Cloudflare Pages
Same idea: publish directory `web`, no build command.

## The snapshot page
`snapshot.html` is served from the same host. Links look like `https://your-crm.example.com/snapshot.html?t=<token>`.
Set `CRM_URL` (the Supabase secret) to your host, so alerts link to the CRM.
