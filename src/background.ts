import { captureFullPage, captureRegion } from './lib/capture'
import { fetchProjects, fetchTeams, submitIssue } from './lib/linear'
import type { CaptureMode, Msg, PageMetrics, PendingCapture, Rect } from './lib/messages'
import { connect, disconnect, isAuthenticated } from './lib/oauth'

const PENDING_KEY = 'pending_capture'

async function getActiveTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) throw new Error('No active tab.')
  return tab
}

// Pages we cannot script into (browser internal pages, the Web Store).
function isInjectable(url?: string): boolean {
  if (!url) return false
  if (!/^https?:\/\//i.test(url) && !/^file:\/\//i.test(url)) return false
  return !/^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i.test(
    url,
  )
}

function notify(message: string): void {
  chrome.notifications?.create?.({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: 'Linear Quick-Add',
    message,
  })
}

// ---- Injected page functions (must be self-contained — no outer references) ----

function readPageMetrics() {
  return {
    scrollHeight: Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight,
    ),
    clientHeight: window.innerHeight,
    clientWidth: window.innerWidth,
    devicePixelRatio: window.devicePixelRatio || 1,
    selectionText: window.getSelection()?.toString() ?? '',
  }
}

// Draws a drag-to-select overlay in the page and resolves with the chosen rect
// (or null if cancelled). Removes itself before resolving so it isn't captured.
function pageRegionSelect(): Promise<{
  rect: { x: number; y: number; width: number; height: number }
  devicePixelRatio: number
} | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div')
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483647',
      cursor: 'crosshair',
      background: 'rgba(0,0,0,0.15)',
    } as CSSStyleDeclaration)

    const box = document.createElement('div')
    Object.assign(box.style, {
      position: 'fixed',
      display: 'none',
      border: '2px solid #5e6ad2',
      background: 'rgba(94,106,210,0.12)',
      boxShadow: '0 0 0 99999px rgba(0,0,0,0.25)',
      pointerEvents: 'none',
    } as CSSStyleDeclaration)

    const hint = document.createElement('div')
    hint.textContent = 'Drag to select • Esc to cancel'
    Object.assign(hint.style, {
      position: 'fixed',
      top: '16px',
      left: '50%',
      transform: 'translateX(-50%)',
      background: '#1a1a1a',
      color: '#fff',
      font: '13px sans-serif',
      padding: '8px 14px',
      borderRadius: '8px',
      pointerEvents: 'none',
    } as CSSStyleDeclaration)

    overlay.appendChild(box)
    overlay.appendChild(hint)
    document.documentElement.appendChild(overlay)

    let sx = 0
    let sy = 0
    let dragging = false

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cleanup()
        resolve(null)
      }
    }
    const cleanup = () => {
      overlay.remove()
      window.removeEventListener('keydown', onKey, true)
    }
    window.addEventListener('keydown', onKey, true)

    overlay.addEventListener('mousedown', (e) => {
      e.preventDefault()
      dragging = true
      sx = e.clientX
      sy = e.clientY
      box.style.left = `${sx}px`
      box.style.top = `${sy}px`
      box.style.width = '0px'
      box.style.height = '0px'
      box.style.display = 'block'
    })
    overlay.addEventListener('mousemove', (e) => {
      if (!dragging) return
      box.style.left = `${Math.min(e.clientX, sx)}px`
      box.style.top = `${Math.min(e.clientY, sy)}px`
      box.style.width = `${Math.abs(e.clientX - sx)}px`
      box.style.height = `${Math.abs(e.clientY - sy)}px`
    })
    overlay.addEventListener('mouseup', (e) => {
      if (!dragging) return
      dragging = false
      const rect = {
        x: Math.min(e.clientX, sx),
        y: Math.min(e.clientY, sy),
        width: Math.abs(e.clientX - sx),
        height: Math.abs(e.clientY - sy),
      }
      const devicePixelRatio = window.devicePixelRatio || 1
      cleanup()
      if (rect.width < 5 || rect.height < 5) {
        resolve(null)
        return
      }
      // Two frames so the overlay is gone before the screenshot is taken.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve({ rect, devicePixelRatio })),
      )
    })
  })
}

// Mounts the editor as a right-side slideout (an iframe loading editor.html)
// with a dimmed backdrop. Closes on Esc, backdrop click, or a 'close' message
// from the editor. If the iframe never reports 'ready' (page CSP blocked it),
// tears down and asks the background to open a window instead.
function mountSlideout(editorUrl: string) {
  const old = document.getElementById('lqa-root')
  if (old) old.remove()

  const root = document.createElement('div')
  root.id = 'lqa-root'
  Object.assign(root.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483647',
  } as CSSStyleDeclaration)

  const backdrop = document.createElement('div')
  Object.assign(backdrop.style, {
    position: 'absolute',
    inset: '0',
    background: 'rgba(0,0,0,0.35)',
    opacity: '0',
    transition: 'opacity .2s ease',
  } as CSSStyleDeclaration)

  const panel = document.createElement('div')
  Object.assign(panel.style, {
    position: 'absolute',
    top: '0',
    right: '0',
    height: '100%',
    width: 'min(520px, 100vw)',
    background: '#fff',
    boxShadow: '-4px 0 24px rgba(0,0,0,0.25)',
    transform: 'translateX(100%)',
    transition: 'transform .22s ease',
  } as CSSStyleDeclaration)

  const iframe = document.createElement('iframe')
  iframe.src = editorUrl
  Object.assign(iframe.style, {
    width: '100%',
    height: '100%',
    border: '0',
    display: 'block',
  } as CSSStyleDeclaration)

  panel.appendChild(iframe)
  root.appendChild(backdrop)
  root.appendChild(panel)
  document.documentElement.appendChild(root)

  requestAnimationFrame(() => {
    backdrop.style.opacity = '1'
    panel.style.transform = 'translateX(0)'
  })

  let ready = false
  const close = () => {
    backdrop.style.opacity = '0'
    panel.style.transform = 'translateX(100%)'
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('message', onMsg)
    setTimeout(() => root.remove(), 240)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
  }
  const onMsg = (e: MessageEvent) => {
    const d = e.data as { source?: string; type?: string } | null
    if (!d || d.source !== 'lqa-editor') return
    if (d.type === 'ready') ready = true
    else if (d.type === 'close') close()
  }
  backdrop.addEventListener('click', close)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('message', onMsg)

  // Generous window: a full-page capture leaves the host page mid-relayout, so
  // the editor's 'ready' handshake can be delayed. Only fall back to a separate
  // window if the editor truly never reports in (e.g. CSP blocked the iframe).
  setTimeout(() => {
    if (!ready) {
      close()
      try {
        chrome.runtime.sendMessage({ type: 'SLIDEOUT_BLOCKED' })
      } catch {
        /* ignore */
      }
    }
  }, 6000)
}

// ---- Injection helpers ----

async function getMetrics(
  tabId: number,
): Promise<{ metrics: PageMetrics; selectionText: string }> {
  const [inj] = await chrome.scripting.executeScript({
    target: { tabId },
    func: readPageMetrics,
  })
  const r = inj.result as PageMetrics & { selectionText: string }
  return {
    metrics: {
      scrollHeight: r.scrollHeight,
      clientHeight: r.clientHeight,
      clientWidth: r.clientWidth,
      devicePixelRatio: r.devicePixelRatio,
    },
    selectionText: r.selectionText,
  }
}

async function scrollTab(tabId: number, y: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (yy: number) => window.scrollTo(0, yy),
    args: [y],
  })
}

async function selectRegion(
  tabId: number,
): Promise<{ rect: Rect; devicePixelRatio: number } | null> {
  const [inj] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pageRegionSelect,
  })
  return inj.result as { rect: Rect; devicePixelRatio: number } | null
}

// ---- Capture orchestration ----

const EDITOR_URL = () => chrome.runtime.getURL('src/editor/editor.html')

async function openWindowFallback(): Promise<void> {
  await chrome.windows.create({
    url: EDITOR_URL(),
    type: 'popup',
    width: 520,
    height: 840,
  })
}

// Store the capture, then prefer an in-page slideout; fall back to a window if
// the tab can't be scripted (e.g. chrome:// page).
async function openEditor(tab: chrome.tabs.Tab, capture: PendingCapture): Promise<void> {
  await chrome.storage.session.set({ [PENDING_KEY]: capture })
  if (tab.id && isInjectable(tab.url)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: mountSlideout,
        args: [EDITOR_URL()],
      })
      return
    } catch {
      /* fall through to window */
    }
  }
  await openWindowFallback()
}

async function doFullPage(tab: chrome.tabs.Tab): Promise<void> {
  const tabId = tab.id!
  const { metrics, selectionText } = await getMetrics(tabId)
  const imageDataUrl = await captureFullPage(tab.windowId, metrics, (y) =>
    scrollTab(tabId, y),
  )
  await openEditor(tab, {
    imageDataUrl,
    pageUrl: tab.url ?? '',
    pageTitle: tab.title ?? '',
    selectionText,
    mode: 'fullpage',
  })
}

async function doRegion(tab: chrome.tabs.Tab): Promise<void> {
  const tabId = tab.id!
  const sel = await selectRegion(tabId)
  if (!sel) return // cancelled or too small
  const imageDataUrl = await captureRegion(tab.windowId, sel.rect, sel.devicePixelRatio)
  await openEditor(tab, {
    imageDataUrl,
    pageUrl: tab.url ?? '',
    pageTitle: tab.title ?? '',
    mode: 'region',
  })
}

async function doTextOnly(tab: chrome.tabs.Tab): Promise<void> {
  // Best-effort selection text; works without it on non-injectable pages.
  let selectionText = ''
  if (tab.id && isInjectable(tab.url)) {
    try {
      selectionText = (await getMetrics(tab.id)).selectionText
    } catch {
      /* ignore */
    }
  }
  await openEditor(tab, {
    pageUrl: tab.url ?? '',
    pageTitle: tab.title ?? '',
    selectionText,
    mode: 'none',
  })
}

async function runCapture(mode: CaptureMode): Promise<void> {
  const tab = await getActiveTab()
  if (mode === 'none') {
    await doTextOnly(tab)
    return
  }
  if (!isInjectable(tab.url)) {
    notify('Cannot screenshot this page. Try "List issue" for a text-only ticket.')
    return
  }
  if (mode === 'fullpage') await doFullPage(tab)
  else await doRegion(tab)
}

// ---- Keyboard shortcuts ----

chrome.commands.onCommand.addListener((command) => {
  ;(async () => {
    if (!(await isAuthenticated())) {
      try {
        await chrome.action.openPopup()
      } catch {
        notify('Click the toolbar icon to connect to Linear first.')
      }
      return
    }
    try {
      if (command === 'capture-fullpage') await runCapture('fullpage')
      else if (command === 'capture-region') await runCapture('region')
      else if (command === 'capture-note') await runCapture('none')
    } catch (err) {
      notify(`Capture failed: ${(err as Error).message}`)
    }
  })()
})

// ---- Message router ----

chrome.runtime.onMessage.addListener((msg: Msg, _sender, sendResponse) => {
  ;(async () => {
    try {
      switch (msg.type) {
        case 'AUTH_STATUS':
          sendResponse({ ok: true, data: await isAuthenticated() })
          break
        case 'AUTH_CONNECT':
          await connect()
          sendResponse({ ok: true, data: true })
          break
        case 'AUTH_DISCONNECT':
          await disconnect()
          sendResponse({ ok: true, data: true })
          break
        case 'START_CAPTURE':
          // Fire-and-forget: the popup closes immediately, and region select is
          // interactive, so we don't hold the message channel open for it.
          runCapture(msg.mode).catch((err) =>
            notify(`Capture failed: ${(err as Error).message}`),
          )
          sendResponse({ ok: true, data: true })
          break
        case 'SLIDEOUT_BLOCKED':
          await openWindowFallback()
          sendResponse({ ok: true, data: true })
          break
        case 'FETCH_TEAMS':
          sendResponse({ ok: true, data: await fetchTeams() })
          break
        case 'FETCH_PROJECTS':
          sendResponse({ ok: true, data: await fetchProjects(msg.teamId) })
          break
        case 'SUBMIT_ISSUE':
          sendResponse({
            ok: true,
            data: await submitIssue(msg.draft, msg.imageDataUrl),
          })
          break
        default:
          sendResponse({ ok: false, error: 'Unknown message' })
      }
    } catch (err) {
      sendResponse({ ok: false, error: (err as Error).message })
    }
  })()
  return true
})
