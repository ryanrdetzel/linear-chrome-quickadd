import type { CaptureMode, Msg, Result } from '../lib/messages'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const statusEl = $<HTMLSpanElement>('status')
const connectedEl = $<HTMLDivElement>('connected')
const disconnectedEl = $<HTMLDivElement>('disconnected')
const errorEl = $<HTMLParagraphElement>('error')

function send<T>(msg: Msg): Promise<Result<T>> {
  return chrome.runtime.sendMessage(msg) as Promise<Result<T>>
}

function showError(message: string) {
  errorEl.textContent = message
  errorEl.classList.remove('hidden')
}

function clearError() {
  errorEl.textContent = ''
  errorEl.classList.add('hidden')
}

async function refresh() {
  const res = await send<boolean>({ type: 'AUTH_STATUS' })
  const authed = res.ok && res.data
  statusEl.textContent = authed ? 'connected' : 'not connected'
  statusEl.className = `status ${authed ? 'status--on' : 'status--off'}`
  connectedEl.classList.toggle('hidden', !authed)
  disconnectedEl.classList.toggle('hidden', authed)
}

async function capture(mode: CaptureMode) {
  clearError()
  // Fire-and-forget: the background grabs the active tab and runs the capture.
  // We close the popup immediately so region-select can interact with the page.
  void send<boolean>({ type: 'START_CAPTURE', mode })
  window.close()
}

$<HTMLButtonElement>('connect').addEventListener('click', async () => {
  clearError()
  const res = await send<boolean>({ type: 'AUTH_CONNECT' })
  if (!res.ok) return showError(res.error)
  await refresh()
})

$<HTMLButtonElement>('disconnect').addEventListener('click', async () => {
  clearError()
  await send<boolean>({ type: 'AUTH_DISCONNECT' })
  await refresh()
})

$<HTMLButtonElement>('fullpage').addEventListener('click', () => capture('fullpage'))
$<HTMLButtonElement>('region').addEventListener('click', () => capture('region'))
$<HTMLButtonElement>('note').addEventListener('click', () => capture('none'))

refresh()
