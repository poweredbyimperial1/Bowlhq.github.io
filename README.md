# ReelCrate — fast, self-hosted Instagram downloader

ReelCrate turns your own PC into a clean, fast Instagram downloader for **public** reels, posts, photos, carousels and IGTV. No ads, no sign-up, no watermark — and no third-party download site storing your links.

- **Direct downloads** — photos and standard MP4s stream straight from Instagram's CDN to the browser; nothing is saved on disk.
- **HD when available** — if Instagram exposes a sharper DASH stream and ffmpeg is installed, ReelCrate muxes video + audio into a clean 1080p (or best available) MP4 on your PC.
- **Carousels as ZIP** — download one slide or all of them in a single archive.
- **Runs on your PC** — use it at `localhost`, from your phone on the same Wi-Fi, or share it with a temporary public link.
- **Private by design** — lookups live in memory for 30 minutes; temporary HD files are deleted on expiry or when the server stops.

---

## 1. Quick start (Windows)

**Requirements:** Windows 10/11, [Node.js 20 or newer](https://nodejs.org) (includes npm) and an internet connection. `ffmpeg` is optional (only needed for HD merging).

1. Double-click **`start.bat`**.
   - First run installs the one dependency (`archiver`) and downloads the `yt-dlp` engine (about 20–25 MB) into `bin\`.
2. Open **http://localhost:3000** in your browser.
3. Paste a public Instagram link and press **Grab it**.

Prefer the terminal?

```powershell
cd "D:\Fast Instagram Downloder"
npm install
npm run setup      # downloads bin\yt-dlp.exe (first run only)
npm start
```

Stop the server with **Ctrl+C** in its window. The PC must stay on and the window must stay open while anyone is using the site.

> If Windows Firewall asks, allow Node.js on **Private networks** so phones on your Wi-Fi can connect.

---

## 2. Use it from your phone (same Wi-Fi)

When the server starts, it prints two kinds of addresses:

```
On this PC     http://localhost:3000
On your Wi-Fi  http://192.168.x.x:3000
```

Open the **On your Wi-Fi** address on a phone or another computer connected to the same network. If it doesn't load, allow Node.js through Windows Firewall (Windows Security → Firewall & network protection → Allow an app) or check that your router isn't set to "guest network / client isolation".

To keep the site private to this PC only, start it with `set HOST=127.0.0.1 && npm start` (cmd) or `$env:HOST="127.0.0.1"; npm start` (PowerShell).

---

## 3. Share it publicly (temporary link)

Double-click **`share.bat`** (or run `npm run share`). It:

1. Starts ReelCrate on port 3000 if it isn't already running.
2. Tries a free **Cloudflare Quick Tunnel** first. On first use it downloads Cloudflare's `cloudflared` helper into `bin\` (about 60 MB, one time).
3. If Cloudflare assigns an address that isn't actually reachable from your network, it automatically falls back to free SSH tunnels using the OpenSSH client built into Windows 10/11, in this order (the method that worked last time is remembered for 24 hours and tried first on the next run):
   - **tunnl.gg** (`https://….tunnl.gg`) — up to 24 hours, closes after 2 hours without traffic, 5 GB a day. Speed drops to 1 Mbit/s after the first 4 MB of each file. Browser visitors click a one-time warning page.
   - **Pinggy** (`https://….run.pinggy-free.link`) — lasts 60 minutes. Browser visitors click a one-time screening page. Free speed is slow, so big HD videos take several minutes.
   - **Serveo** (`https://….serveousercontent.com`) — last resort: anonymous tunnels last only about 10 minutes and downloads larger than about 10 MB get cut off.
4. Checks the public address end-to-end against `/api/health` and only then prints the link. Every method it tries is shown in the window, and if the link later stops answering the window tells you.

Send that link to anyone. Keep the window open — **the link only works while `share.bat` is running**, and every run creates a new random address. Close it with **Ctrl+C**.

Good to know:

- There is **no password** on the public link. Anyone with the URL can use your ReelCrate while the window is open. Close it when you're done.
- Visitors use your PC's internet connection to download media. The built-in limits (below) keep one person from overwhelming it.
- If you added a `cookies.txt` for your own account, remove it before sharing publicly — visitors would otherwise be using your Instagram session.
- On some networks Cloudflare's quick-tunnel address never resolves (that was the case while building this project), so you may get a tunnl.gg link instead. Which method you get depends on your network; if none work, `share.bat` lists the reason for each and local/Wi-Fi use is unaffected. The last working method is saved in `tmp\last_tunnel.json` so later runs skip methods that failed.
- Free tunnel services can change their limits or disappear. The methods in `scripts\share.mjs` are tried in order, so adding or reordering one is a small edit.
- Some networks (offices, schools, locked-down Wi-Fi) block tunnels. A mobile hotspot is a quick way to test.
- For a permanent address with your own domain, see Cloudflare's "Named tunnels" documentation and point the tunnel at `http://127.0.0.1:3000`.

---

## 4. What works

| Link type | Support |
| --- | --- |
| Public Reels (`instagram.com/reel/...`, `/reels/...`, share links) | Yes — standard MP4 + HD MP4 when available |
| Public photo / video posts (`instagram.com/p/...`) | Yes |
| Carousels (photos, videos or mixed) | Yes — per-slide download or all as one ZIP |
| IGTV (`instagram.com/tv/...`) | Yes |
| Stories (`instagram.com/stories/user/id`) | Best effort; Instagram usually requires a logged-in session |

Paste the link straight from Instagram's **Share → Copy link** menu, with or without tracking parameters (`?igsh=...`, `?utm_source=...`). ReelCrate extracts the first Instagram link it finds, validates it against a strict allowlist, and rejects everything else.

**Not supported:** private accounts, posts you can't see without logging in, likes/followers, profile bulk downloads, or anything that bypasses Instagram's access controls.

### Limits (built in to keep an ordinary PC responsive)

- 2 lookups run at once; extra requests wait in a short queue.
- 12 lookups per minute and 60 per 10 minutes, per visitor IP.
- Lookups stay valid for 30 minutes (max 80 cached in memory, max 20 slides per post).
- HD files are muxed one at a time and cached only for the life of the lookup.

---

## 5. HD downloads and ffmpeg (optional)

Instagram publishes a standard MP4 for every public video, and ReelCrate always offers that first ("Download MP4" — fastest, straight from the source).

When a higher-resolution DASH stream exists, ReelCrate adds an **HD 1080p** button. The HD file is created locally with ffmpeg by joining Instagram's video and audio streams without re-encoding (`-c copy`), so it takes only a few seconds. No ffmpeg means no HD button — everything else still works.

Install ffmpeg if it isn't already available:

```powershell
winget install Gyan.FFmpeg
```

or download it from [ffmpeg.org](https://ffmpeg.org/download.html) and add its `bin` folder to PATH. If ffmpeg lives somewhere unusual, point ReelCrate at it:

```powershell
$env:FFMPEG_PATH = "C:\tools\ffmpeg\bin\ffmpeg.exe"; npm start
```

Check what the server detected at **http://localhost:3000/api/health** (`"ffmpeg": true` and the yt-dlp version).

---

## 6. Restricted posts and `cookies.txt` (optional, advanced)

Instagram sometimes asks anonymous visitors to log in before it shows a public post ("login required" / "rate-limited"). Usually waiting a minute and retrying works. If a post is only visible to your own logged-in session, you can give ReelCrate your own session cookies:

1. Export Instagram cookies in **Netscape `cookies.txt` format** using a browser extension such as *Get cookies.txt LOCALLY*, while logged in to the account you want to use.
2. Save the file as **`cookies.txt`** in this folder (next to `start.bat`), or set `IG_COOKIES` to its path.
3. Restart the server.

Please read before using this:

- **Treat `cookies.txt` like your password.** Anyone who gets the file can access your Instagram account.
- Cookies are used for **every** lookup the server makes. **Delete `cookies.txt`/disable it before running `share.bat`** or exposing the site to other people.
- Instagram may invalidate exported cookies at any time; export a fresh file if lookups start failing again.
- Cookies help with posts your own account can see. They do **not** unlock private accounts you don't follow and are not a way around Instagram's rules.

---

## 7. Configuration

Set these as environment variables before `npm start` / `npm run share`, or edit the defaults in `server.js` / `src/ytdlp.js`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port the site listens on. `set PORT=3001 && npm start` in cmd, or `$env:PORT=3001; npm start` in PowerShell. `share.bat` follows `PORT` too. |
| `HOST` | `0.0.0.0` | Network interface to bind. Use `127.0.0.1` to allow this PC only. |
| `FFMPEG_PATH` | auto-detected | Full path to `ffmpeg.exe` if it isn't on PATH. |
| `IG_COOKIES` | `cookies.txt` in project root | Path to a Netscape-format cookie file. |

API endpoints, should you want to script them:

- `GET /api/health` — engine versions and ffmpeg status.
- `POST /api/resolve` with `{"url": "https://www.instagram.com/reel/..."}` — returns a lookup ID and item list.
- `GET /api/thumb/:id/:index` — poster/thumbnail image.
- `GET /api/media/:id/:index` — inline preview (supports Range requests).
- `GET /api/download/:id/:index` or `...?quality=hd` — single-file download.
- `GET /api/download-all/:id` — ZIP of every slide.

---

## 8. Updating and maintenance

- **Update the engine** when Instagram changes break lookups: `npm run update:ytdlp` (re-downloads the latest `yt-dlp` into `bin\`). Restart the server afterwards.
- **Update cloudflared:** delete `bin\cloudflared.exe`; the next `share.bat` downloads the latest version.
- **Update dependencies:** `npm install` (only `archiver` is required).
- **Clean up:** stop the server and delete the `tmp\` folder. It only holds temporary HD mux files (cleaned automatically at startup and shutdown) plus the SSH `known_hosts` and throwaway tunnel key used by `share.bat`, which are recreated on the next run.
- **Cookies:** delete `cookies.txt` to revoke access.

---

## 9. Troubleshooting

| Symptom | What to try |
| --- | --- |
| "Port 3000 is already in use" | ReelCrate may already be running — open `http://localhost:3000`. Otherwise pick another port: `set PORT=3001 && npm start`. |
| "The downloader engine (yt-dlp) is missing" | Run `npm run setup` (or `start.bat`) while connected to the internet, then restart. |
| "Instagram isn't sharing this post with guests right now" | Instagram is rate-limiting anonymous requests. Wait a minute and retry. If it persists for posts you can see while logged in, see section 6 (`cookies.txt`). |
| "This post is private, removed, or unavailable" | Only public posts can be downloaded. Check the link opens in a private/incognito browser window. |
| No HD button | Either the post has no higher-resolution stream than the standard MP4, or ffmpeg wasn't found. Check `/api/health`. |
| HD stops immediately or fails | Usually a stale media link. Paste the Instagram link again to refresh it; the standard MP4 is offered as a fallback. |
| Download button seems to do nothing | HD buttons need a few seconds while ffmpeg merges the file — a toast appears and the save starts automatically. Check your browser's download bar. |
| Phone can't open the Wi-Fi address | Allow Node.js through Windows Firewall on Private networks; make sure both devices are on the same non-guest Wi-Fi and the server window is open. |
| `share.bat` never prints a link | The window lists why each method failed (Cloudflare, tunnl.gg, Pinggy, Serveo). Check your internet connection, try again, or test on a mobile hotspot. Local and Wi-Fi use are unaffected. |
| Public link says error 1033 / can't be reached | The `share.bat` window was closed or the tunnel dropped. Run `share.bat` again to get a new address. |
| Public link worked, then stopped | Free tunnels expire: tunnl.gg lasts up to 24 hours (2 hours idle), Pinggy 60 minutes, Serveo about 10 minutes. `share.bat` prints a notice when the link stops answering; run it again for a fresh link. |
| `share.bat` says "ssh was not found" | Install the optional Windows feature: Settings → System → Optional features → OpenSSH Client, then run `share.bat` again. |
| Browser shows a "served through a tunnel" warning | tunnl.gg and Pinggy show a one-time warning page to browser visitors; click through to reach ReelCrate. |
| Lookups suddenly fail for everything | Instagram changed something. Run `npm run update:ytdlp`, restart the server and try again. |
| Fonts don't load | Fonts are bundled locally in `public\fonts\`; make sure you open the site through ReelCrate (`http://localhost:3000`), not by double-clicking `public\index.html`. |

Self-check after changes:

```powershell
npm test          # URL validation / CDN allowlist / formatting tests
curl.exe http://localhost:3000/api/health
```

---

## 10. Project structure

```
Fast Instagram Downloder\
├─ start.bat              Double-click to run locally (installs what's missing)
├─ share.bat              Double-click for a temporary public link
├─ server.js              HTTP server, routes, rate limiting, security headers
├─ src\
│  ├─ instagram.js        URL allowlist, yt-dlp lookup, cache, format selection
│  ├─ delivery.js         CDN streaming, ffmpeg HD muxing, ZIP packaging
│  ├─ ytdlp.js            Binary paths, queues, process runner, byte formatting
│  └─ errors.js           User-facing error messages
├─ scripts\
│  ├─ setup.mjs           Downloads / updates yt-dlp
│  └─ share.mjs           Public tunnel helper (Cloudflare → tunnl.gg → Pinggy → Serveo)
├─ public\                Front-end (no build step): HTML, CSS, JS, fonts, SVG art
├─ test\                  node:test unit tests
├─ bin\                   yt-dlp.exe (and cloudflared.exe after first share)
├─ tmp\                   Temporary HD files + SSH tunnel known_hosts/key (auto-created)
├─ cookies.txt            Optional, ignored by git
└─ package.json
```

How a download flows: the browser sends the link to `/api/resolve` → the server validates it against the Instagram host allowlist, runs `yt-dlp` to read the public post metadata, keeps the media URLs in memory under a random ID and returns only safe `/api/...` links → the browser requests a download → the server streams from an allowlisted Instagram/Facebook CDN host (optionally muxing HD with ffmpeg first). Client-supplied media URLs are never fetched, and `yt-dlp`/`ffmpeg` are always spawned without a shell.

---

## 11. Legal and fair use

- ReelCrate is an independent tool and is **not affiliated with Instagram or Meta**. Instagram is a trademark of Meta Platforms, Inc.
- Only download content **you own, created, or have permission to use**, and respect creators' rights and Instagram's Terms of Service.
- ReelCrate only accesses content that Instagram already serves publicly to guests. It does **not** bypass private accounts, login walls, paywalls, or access controls.
- You are responsible for how you host and share it, especially if you expose it to the public internet.
- The software is provided as-is, without warranty; use it at your own risk.
