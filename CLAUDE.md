# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Manifest V3 Chrome extension that captures a web page (full-page or a dragged region), lets you annotate the screenshot, and files it as a Linear issue. Auth is OAuth 2.0 + PKCE (no client secret, no API-key paste). Built with Vite + `@crxjs/vite-plugin`, TypeScript only (no framework).

## Commands

```bash
npm install
npm run build      # tsc --noEmit (typecheck) then vite build → dist/
npm run dev        # vite dev server with HMR; CRXJS writes the dev build to dist/
```

There is **no test or lint setup**. `npm run build` is the only verification gate — it typechecks the whole `src` tree under `strict` + `noUnusedLocals`/`noUnusedParameters` before bundling.

To load: `chrome://extensions` → Developer mode → Load unpacked → select `dist/`.

## Architecture

Three execution contexts, no standing content script:

- **Service worker** (`src/background.ts`) — the hub. Owns OAuth, the keyboard-command and message routers, and all capture orchestration. Page-side logic (region overlay, page metrics, scrolling, slideout mount) lives here as **self-contained functions injected on demand** via `chrome.scripting.executeScript`. These injected functions (`readPageMetrics`, `pageRegionSelect`, `mountSlideout`) run in the page's world and **must not reference any outer-scope symbols** — they are serialized and injected.
- **Popup** (`src/popup/`) — connect/disconnect + the three capture buttons. Sends messages to the worker and closes.
- **Editor** (`src/editor/`) — canvas annotation + issue form. Loaded as `editor.html` from the extension origin, mounted as an **in-page right-side slideout iframe** over the captured tab, with a popup-window fallback when a site's CSP blocks framing (worker handles `SLIDEOUT_BLOCKED` → `chrome.windows.create`).

`src/lib/` holds the worker's logic modules: `oauth.ts` (PKCE flow, token storage + refresh), `linear.ts` (GraphQL client, image upload, issue create), `capture.ts` (screenshot stitching/cropping), and `messages.ts` (**the shared type contract** — all message shapes, DTOs, and `Result<T>` live here; import types from it on both sides).

### Capture flow

1. Worker gets the active tab, checks `isInjectable(url)` (rejects `chrome://`, the Web Store, non-http/file URLs).
2. **Region**: inject `pageRegionSelect` → user drags → returns rect (CSS px) + `devicePixelRatio`; worker calls `chrome.tabs.captureVisibleTab` and crops on an `OffscreenCanvas` (`captureRegion`).
3. **Full-page**: inject `readPageMetrics`, then scroll viewport-by-viewport (injected `window.scrollTo`), capturing each slice with a `CAPTURE_THROTTLE_MS` (350ms) delay to respect Chrome's `captureVisibleTab` rate limit, compositing onto one `OffscreenCanvas` (`captureFullPage`).
4. The capture (a data URL, omitted for text-only `mode: 'none'`) is stashed in `chrome.storage.session` under `pending_capture`, then the editor is opened.
5. Editor reads `pending_capture`, lets the user annotate + fill the form, and sends `SUBMIT_ISSUE` back to the worker.

### Linear submit flow (`linear.ts`)

Screenshots are a **two-step upload**: GraphQL `fileUpload` mutation returns a pre-signed URL → worker `PUT`s the PNG bytes there (the worker is not bound by page CSP/CORS; this is why `storage.googleapis.com` and `*.amazonaws.com` are in `host_permissions`). The returned `assetUrl` is then embedded as `![screenshot](url)` markdown in the issue body before `issueCreate`.

### Auth (`oauth.ts`)

PKCE via `chrome.identity.launchWebAuthFlow`. Tokens live in `chrome.storage.local` (unencrypted, not synced). `getAccessToken()` auto-refreshes 60s before expiry; all `linear.ts` calls go through it. State param is checked for CSRF.

## Critical constraints

- **Pinned extension ID.** `manifest.config.ts` hard-codes a `key` (public half of gitignored `key.pem`) so the OAuth redirect URL `https://adhkgafjciednbjnlajnlpflejmeibnf.chromiumapp.org/` is stable. Regenerating the keypair changes the ID **and** the redirect URL — you'd have to update the manifest `key` and the Linear OAuth app's callback. Don't touch `key` casually.
- **`LINEAR_CLIENT_ID` is a placeholder in `src/config.ts`** (committed), overridden by a gitignored `src/config.local.ts` (copy from `config.local.example.ts`). The override is wired via `import.meta.glob('./config.local.ts', { eager: true })`, which resolves to `{}` when the file is absent so a fresh clone still builds. `connect()` guards against the unreplaced `__REPLACE` placeholder.
- **Injected functions are isolated.** Anything passed to `chrome.scripting.executeScript({ func })` cannot close over module scope; pass data via `args`.
- **`messages.ts` is the source of truth** for cross-context types — change a message shape there and both ends typecheck against it.
- The manifest is defined in **TypeScript** (`manifest.config.ts`), not `manifest.json`; `vite.config.ts` declares `editor.html` as an extra rollup input.
</content>
</invoke>
