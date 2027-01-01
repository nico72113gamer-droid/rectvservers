# Rec TV Servers

Cloudflare Worker API for [rectvweb](https://github.com/nico72113gamer-droid/rectvweb). Deploy from the Cloudflare dashboard; **Wrangler is not required**.

## Cloudflare setup (dashboard)

1. Open **Workers & Pages → Create → Worker**, name it (for example, `rectvservers`), and deploy the starter.
2. Open **Edit code**, replace the starter with the contents of `worker.js`, and click **Deploy**.
3. In **Settings → Bindings**, add:
   - **D1 database** binding named `DB`. Create a D1 database (for example, `rectv-tv`).
   - **R2 bucket** binding named `MEDIA`. Create a bucket (for example, `rectv-tv-media`).
4. In **Settings → Variables and Secrets**, add secret `ADMIN_PIN` with a numeric PIN you choose. Do not put it in website code or GitHub.
5. Optional: set `PUBLIC_MEDIA_BASE` only if you configure a public media domain. Otherwise leave it unset and the Worker serves media from `/media/:id`.
6. Deploy again after adding bindings/secrets. Open the Worker URL; it should return a JSON service status.

The Worker creates its D1 tables automatically. You can also run `schema.sql` in the D1 Console if you prefer.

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
