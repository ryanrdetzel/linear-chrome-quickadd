# Linear Quick-Add

A Chrome extension to capture a web page — full-page or a dragged region — annotate
the screenshot, and file it as a Linear issue. Authenticates to Linear with OAuth 2.0
(PKCE), so no client secret and no API key paste.

## How it works

| Context | File | Job |
| --- | --- | --- |
| Service worker | `src/background.ts` | OAuth, token storage, Linear API, capture orchestration, on-demand injected page logic (region overlay, scroll, metrics, slideout mount) |
| Popup | `src/popup/` | Connect/disconnect + capture buttons |
| Editor (slideout) | `src/editor/` | Canvas annotation + issue form + submit, mounted as an in-page slideout (iframe) with a window fallback |

Capture runs in the service worker via `chrome.tabs.captureVisibleTab`; the region
overlay, scrolling, and page metrics are injected on demand with
`chrome.scripting.executeScript` (no standing content script). Full-page shots are
stitched by scrolling viewport-by-viewport and compositing on an `OffscreenCanvas`. The screenshot is uploaded to Linear's pre-signed storage, then
embedded in the issue's markdown body.

## Security model

- **OAuth + PKCE** — no client secret is embedded in the extension.
- Tokens live in `chrome.storage.local`: sandboxed to this extension, **not** synced
  to the cloud. Note this is not encrypted at rest — fine for a personal tool, the
  same posture as any "connect your account" extension.
- Scopes requested: `read,write` (read teams/projects, write issues + uploads).
- "Disconnect" revokes the token with Linear and clears local storage.

## Setup

### 1. Create a Linear OAuth application

The extension ID is **pinned** (via the `key` field in `manifest.config.ts`), so the
redirect URL is fixed and known up front — no need to load the extension first:

```
https://adhkgafjciednbjnlajnlpflejmeibnf.chromiumapp.org/
```

1. Go to **Linear → Settings → API → OAuth applications → Create new**.
2. Set the **Callback URL** to the redirect URL above.
3. Enable **public client / PKCE** (no client secret).
4. Copy the **Client ID**.

> The pinned ID comes from `key.pem` (gitignored). If you ever regenerate the
> keypair, the ID and redirect URL change — update both the `key` in the manifest
> and the Linear app. To derive them from a key:
> ```bash
> openssl rsa -in key.pem -pubout -outform DER | openssl base64 -A      # → manifest `key`
> openssl rsa -in key.pem -pubout -outform DER | shasum -a 256 | head -c 32 | tr '0-9a-f' 'a-p'  # → extension ID
> ```

### 2. Configure the client ID

Keep your Client ID out of git by putting it in a local override file:

```bash
cp src/config.local.example.ts src/config.local.ts   # gitignored
```

Then set `LINEAR_CLIENT_ID` in `src/config.local.ts`. It overrides the
placeholder in `src/config.ts` (which is safe to commit). If you don't mind
committing the ID, you can instead just edit the placeholder in `src/config.ts`
directly.

> A Linear OAuth client ID isn't a secret (PKCE clients send it from the
> browser), but it identifies **your** OAuth app registration — so each person
> running this should use their own.

### 3. Build and load

```bash
npm install
npm run build      # outputs to dist/
```

Then in Chrome:

1. Go to `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select the `dist/` folder.
3. (First time) grab the redirect URL as described above, finish the OAuth app
   config, rebuild if you changed `config.local.ts`, and reload the extension.

For live development with HMR: `npm run dev`, then load `dist/` (CRXJS writes the dev
build there).

## Usage

1. Click the toolbar icon → **Connect to Linear** (one time).
2. On any page, click the icon and choose:
   - **Full-page screenshot**
   - **Select a region**
   - **List issue (no screenshot)** — a text-only ticket that still records the page URL
3. The editor opens as a **slideout panel on the page**: annotate (arrow / box / pen /
   highlight / text), set the title (pre-filled from the page or your selection), pick
   team + project, add details, and **Create issue**.
4. The slideout closes automatically after filing, and you can also dismiss it any time
   with **Esc**, the **×**, or clicking the dimmed backdrop — nothing to remember to close.
5. Your last-used team, project (per team), color, and tool are remembered as defaults.

### Keyboard shortcuts

| Action | macOS | Windows/Linux |
| --- | --- | --- |
| Full-page screenshot | `⌘⇧Y` | `Ctrl+Shift+Y` |
| Select a region | `⌘⇧U` | `Ctrl+Shift+U` |
| List issue (no screenshot) | `⌘⇧L` | `Ctrl+Shift+L` |

Rebind at `chrome://extensions/shortcuts` if any collide.

## Notes / known limitations

- The editor mounts as an in-page slideout (an iframe of `editor.html`). If a site's
  Content Security Policy blocks framing the extension, it falls back automatically to
  a small popup window.
- Full-page stitching scrolls the page; pages with sticky headers or heavy lazy
  loading may show minor seams. The throttle between captures respects Chrome's
  `captureVisibleTab` rate limit.
- Capture logic is injected on demand via `chrome.scripting` using the `activeTab`
  permission (granted when you click the icon or press a shortcut) — so it works on
  tabs that were already open, and the extension has no standing "read all sites"
  access. It cannot run on `chrome://` pages or the Web Store (browser restriction);
  you'll get a notification if you try.
- Screenshot uploads go to Linear's pre-signed **Google Cloud Storage** URLs
  (`storage.googleapis.com`), which is in `host_permissions` so the service worker
  can `PUT` without hitting CORS. `*.amazonaws.com` is kept as a fallback in case an
  account is issued S3-backed upload URLs.

## License

[MIT](LICENSE) © Ryan Detzel
