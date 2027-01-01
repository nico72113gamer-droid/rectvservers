# Rec TV Servers

Cloudflare Worker API for [rectvweb](https://github.com/nico72113gamer-droid/rectvweb). It includes `wrangler.jsonc` so Cloudflare's Git-based Worker deployment can identify `worker.js`. You do **not** need to run `wrangler deploy` locally.

## Deploy from GitHub or the dashboard

**GitHub-connected deployment:** In Cloudflare, open **Workers & Pages → Create → Import a repository**, select `nico72113gamer-droid/rectvservers`, and use the repository root as the build directory. The `wrangler.jsonc` file points Cloudflare at `worker.js`; no custom build command or local `wrangler deploy` is needed. If Cloudflare asks for a deploy command, select its Wrangler-based default for Workers Builds rather than a Pages static-site build.

**Dashboard editor deployment:** Alternatively, create a Worker in **Workers & Pages**, open **Edit code**, paste the contents of `worker.js`, and click **Deploy**. This route does not use the GitHub build pipeline.

After either route, configure these Cloudflare resources:

### Required for website chat

1. Open **Workers & Pages → rectvservers → Settings → Bindings**.
2. Add a **D1 database** binding.
3. Set the variable/binding name to exactly **DB** (uppercase).
4. Create or select a D1 database, such as `rectv-tv`.
5. Save and deploy the Worker.

**The DB binding is required for chat.** It stores chat messages and is also used for the site's queue, viewer count, and admin sessions. The Worker creates the required tables automatically on its first request. You do not need to create the chat table manually.

### Required for video uploads and playback

- Add an **R2 bucket** binding named exactly **MEDIA** and select your video bucket.
- Chat does not need R2, but video upload/playback does.

### Required for admin features

- Under **Settings → Variables and Secrets**, add a secret named **ADMIN_PIN** with the numeric PIN you choose. Never put this PIN in the website code or GitHub.

Optional: set **PUBLIC_MEDIA_BASE** only if you configure a public media domain. Otherwise leave it unset and the Worker serves media from `/media/:id`.

After adding bindings/secrets, save and deploy the Worker again. Open the Worker URL; it should return a JSON service status. If the D1 binding is missing, the API now returns a clear setup error rather than the confusing `Cannot read properties of undefined (reading 'batch')` message.

## Connect the website

In `rectvweb/app.js`, set `API_BASE` to your deployed Worker URL, including `https://` and without a trailing slash. Example only:
```js
const API_BASE = "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev";
```
Then commit the change to rectvweb. The Worker supports the website's current routes:
- `GET /api/rec-tv/state`
- `POST /api/rec-tv/admin/login`
- `POST /api/rec-tv/admin/videos` (multipart field `video`)
- `DELETE /api/rec-tv/admin/videos/:id`
- `PUT /api/rec-tv/admin/queue` with `{"videoIds":[]}`
- `GET /api/rec-tv/chat?after=0`
- `POST /api/rec-tv/chat` with `{"name":"Guest","text":"Hello"}`
- `GET /media/:id`

## Notes

- Video files are stored in R2; metadata, queue, chat and sessions are stored in D1.
- Admin sessions expire after 12 hours. Chat messages are retained for 7 days.
- Daily queue order is shuffled server-side at UTC date rollover and shared by viewers.
- Viewer count is an approximate 90-second active count.
- The 500 MB application upload cap is subject to your Cloudflare account and request-size limits. For very large files, use a direct-to-R2 multipart upload design.
- This basic version reports the same selected video to everyone, but browser playback starts when each viewer loads it; it is not frame-perfect synchronized playback.
- The Worker can be pasted/deployed in the Cloudflare dashboard. No `wrangler deploy` command or local build is needed.
