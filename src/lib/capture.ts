import type { PageMetrics, Rect } from './messages'

// All capture runs in the service worker. We use chrome.tabs.captureVisibleTab
// (PNG) and OffscreenCanvas for cropping / stitching.

const CAPTURE_THROTTLE_MS = 350 // captureVisibleTab is rate-limited by Chrome

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer()
  let binary = ''
  const bytes = new Uint8Array(buf)
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${blob.type};base64,${btoa(binary)}`
}

async function captureVisible(windowId: number): Promise<ImageBitmap> {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
  const res = await fetch(dataUrl)
  const blob = await res.blob()
  return createImageBitmap(blob)
}

// Crop a region (CSS px) out of the current viewport screenshot.
export async function captureRegion(
  windowId: number,
  rect: Rect,
  devicePixelRatio: number,
): Promise<string> {
  const bitmap = await captureVisible(windowId)
  const dpr = devicePixelRatio || 1
  const sx = Math.round(rect.x * dpr)
  const sy = Math.round(rect.y * dpr)
  const sw = Math.round(rect.width * dpr)
  const sh = Math.round(rect.height * dpr)

  const canvas = new OffscreenCanvas(sw, sh)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return blobToDataUrl(blob)
}

// Stitch a full-page screenshot by scrolling the page viewport-by-viewport.
// `scrollTo` is a callback that asks the content script to set window.scrollY
// and resolves once the page has settled.
export async function captureFullPage(
  windowId: number,
  metrics: PageMetrics,
  scrollTo: (y: number) => Promise<void>,
): Promise<string> {
  const dpr = metrics.devicePixelRatio || 1
  const step = metrics.clientHeight
  const totalHeight = metrics.scrollHeight
  const canvas = new OffscreenCanvas(
    Math.round(metrics.clientWidth * dpr),
    Math.round(totalHeight * dpr),
  )
  const ctx = canvas.getContext('2d')!

  let y = 0
  let first = true
  while (y < totalHeight) {
    await scrollTo(y)
    if (!first) await sleep(CAPTURE_THROTTLE_MS)
    first = false

    const bitmap = await captureVisible(windowId)

    // Last slice may be shorter than a full viewport; clamp so we don't
    // double-draw the bottom strip the page snapped back to.
    const remaining = totalHeight - y
    const sliceCssHeight = Math.min(step, remaining)
    const sourceY = bitmap.height - Math.round(sliceCssHeight * dpr)

    ctx.drawImage(
      bitmap,
      0,
      Math.max(0, sourceY),
      bitmap.width,
      Math.round(sliceCssHeight * dpr),
      0,
      Math.round(y * dpr),
      bitmap.width,
      Math.round(sliceCssHeight * dpr),
    )
    y += step
  }

  await scrollTo(0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return blobToDataUrl(blob)
}
