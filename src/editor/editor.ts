import './editor.css'
import type {
  CreatedIssue,
  Msg,
  PendingCapture,
  Project,
  Result,
  Team,
} from '../lib/messages'

const PENDING_KEY = 'pending_capture'
const LAST_TEAM_KEY = 'last_team'
// Project is remembered per team: { [teamId]: projectId }
const LAST_PROJECT_BY_TEAM_KEY = 'last_project_by_team'
const LAST_COLOR_KEY = 'last_color'
const LAST_TOOL_KEY = 'last_tool'

async function getPref<T>(key: string): Promise<T | undefined> {
  return (await chrome.storage.local.get(key))[key] as T | undefined
}
async function setPref(key: string, value: unknown): Promise<void> {
  await chrome.storage.local.set({ [key]: value })
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const canvas = $<HTMLCanvasElement>('canvas')
const ctx = canvas.getContext('2d')!
const titleEl = $<HTMLInputElement>('title')
const teamEl = $<HTMLSelectElement>('team')
const projectEl = $<HTMLSelectElement>('project')
const descEl = $<HTMLTextAreaElement>('description')
const submitEl = $<HTMLButtonElement>('submit')
const statusEl = $<HTMLParagraphElement>('status')
const issueLinkEl = $<HTMLAnchorElement>('issueLink')
const colorEl = $<HTMLInputElement>('color')
const capInfoEl = $<HTMLSpanElement>('capInfo')

function send<T>(msg: Msg): Promise<Result<T>> {
  return chrome.runtime.sendMessage(msg) as Promise<Result<T>>
}

// ---- Annotation model ----

type Tool = 'arrow' | 'box' | 'pen' | 'highlight' | 'text'

type Shape =
  | { kind: 'arrow'; x1: number; y1: number; x2: number; y2: number; color: string }
  | { kind: 'box'; x: number; y: number; w: number; h: number; color: string }
  | { kind: 'pen'; points: Array<[number, number]>; color: string }
  | { kind: 'highlight'; x: number; y: number; w: number; h: number; color: string }
  | { kind: 'text'; x: number; y: number; text: string; color: string }

let baseImage: HTMLImageElement | null = null
const shapes: Shape[] = []
let tool: Tool = 'arrow'
let drawing = false
let draft: Shape | null = null

function lineWidth(): number {
  // Scale stroke to image size so it's visible on big screenshots.
  return Math.max(2, Math.round((baseImage?.naturalWidth ?? 1000) / 400))
}

function drawShape(s: Shape) {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = s.color
  ctx.fillStyle = s.color
  ctx.lineWidth = lineWidth()

  switch (s.kind) {
    case 'box':
      ctx.strokeRect(s.x, s.y, s.w, s.h)
      break
    case 'highlight':
      ctx.save()
      ctx.globalAlpha = 0.3
      ctx.fillRect(s.x, s.y, s.w, s.h)
      ctx.restore()
      break
    case 'pen':
      ctx.beginPath()
      s.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.stroke()
      break
    case 'arrow': {
      ctx.beginPath()
      ctx.moveTo(s.x1, s.y1)
      ctx.lineTo(s.x2, s.y2)
      ctx.stroke()
      const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
      const head = lineWidth() * 4
      ctx.beginPath()
      ctx.moveTo(s.x2, s.y2)
      ctx.lineTo(
        s.x2 - head * Math.cos(angle - Math.PI / 6),
        s.y2 - head * Math.sin(angle - Math.PI / 6),
      )
      ctx.lineTo(
        s.x2 - head * Math.cos(angle + Math.PI / 6),
        s.y2 - head * Math.sin(angle + Math.PI / 6),
      )
      ctx.closePath()
      ctx.fill()
      break
    }
    case 'text':
      ctx.font = `${lineWidth() * 8}px system-ui, sans-serif`
      ctx.textBaseline = 'top'
      ctx.fillText(s.text, s.x, s.y)
      break
  }
}

function render() {
  if (!baseImage) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(baseImage, 0, 0)
  for (const s of shapes) drawShape(s)
  if (draft) drawShape(draft)
}

// Map a pointer event to canvas (image) coordinates.
function toCanvasCoords(e: PointerEvent): [number, number] {
  const rect = canvas.getBoundingClientRect()
  const sx = canvas.width / rect.width
  const sy = canvas.height / rect.height
  return [(e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy]
}

// ---- Pointer handling ----

canvas.addEventListener('pointerdown', (e) => {
  if (!baseImage) return
  const [x, y] = toCanvasCoords(e)
  const color = colorEl.value

  if (tool === 'text') {
    placeTextInput(e.clientX, e.clientY, x, y, color)
    return
  }

  drawing = true
  canvas.setPointerCapture(e.pointerId)
  if (tool === 'arrow') draft = { kind: 'arrow', x1: x, y1: y, x2: x, y2: y, color }
  else if (tool === 'box') draft = { kind: 'box', x, y, w: 0, h: 0, color }
  else if (tool === 'highlight') draft = { kind: 'highlight', x, y, w: 0, h: 0, color }
  else if (tool === 'pen') draft = { kind: 'pen', points: [[x, y]], color }
})

canvas.addEventListener('pointermove', (e) => {
  if (!drawing || !draft) return
  const [x, y] = toCanvasCoords(e)
  if (draft.kind === 'arrow') {
    draft.x2 = x
    draft.y2 = y
  } else if (draft.kind === 'box' || draft.kind === 'highlight') {
    draft.w = x - draft.x
    draft.h = y - draft.y
  } else if (draft.kind === 'pen') {
    draft.points.push([x, y])
  }
  render()
})

function endStroke() {
  if (draft) {
    // Normalize negative-size rectangles.
    if (draft.kind === 'box' || draft.kind === 'highlight') {
      if (draft.w < 0) {
        draft.x += draft.w
        draft.w = -draft.w
      }
      if (draft.h < 0) {
        draft.y += draft.h
        draft.h = -draft.h
      }
    }
    shapes.push(draft)
    draft = null
  }
  drawing = false
  render()
}

canvas.addEventListener('pointerup', endStroke)
canvas.addEventListener('pointercancel', endStroke)

function placeTextInput(
  clientX: number,
  clientY: number,
  canvasX: number,
  canvasY: number,
  color: string,
) {
  const input = document.createElement('input')
  input.className = 'text-input'
  input.style.left = `${clientX}px`
  input.style.top = `${clientY}px`
  input.style.color = color
  document.body.appendChild(input)
  input.focus()

  const commit = () => {
    const text = input.value.trim()
    input.remove()
    if (text) {
      shapes.push({ kind: 'text', x: canvasX, y: canvasY, text, color })
      render()
    }
  }
  input.addEventListener('blur', commit)
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') input.blur()
    if (ev.key === 'Escape') {
      input.value = ''
      input.blur()
    }
  })
}

function selectTool(next: Tool) {
  tool = next
  document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === next)
  })
}

document.querySelectorAll<HTMLButtonElement>('.tool').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectTool(btn.dataset.tool as Tool)
    void setPref(LAST_TOOL_KEY, tool)
  })
})

colorEl.addEventListener('change', () => void setPref(LAST_COLOR_KEY, colorEl.value))

$<HTMLButtonElement>('undo').addEventListener('click', () => {
  shapes.pop()
  render()
})

// ---- Form / data ----

function setStatus(text: string, kind: 'ok' | 'error' | '') {
  statusEl.textContent = text
  statusEl.className = `status ${kind}`.trim()
  statusEl.classList.toggle('hidden', !text)
}

async function loadTeams() {
  const res = await send<Team[]>({ type: 'FETCH_TEAMS' })
  if (!res.ok) return setStatus(res.error, 'error')
  teamEl.innerHTML = ''
  for (const t of res.data) {
    const opt = document.createElement('option')
    opt.value = t.id
    opt.textContent = `${t.name} (${t.key})`
    teamEl.appendChild(opt)
  }
  const saved = await getPref<string>(LAST_TEAM_KEY)
  if (saved && res.data.some((t) => t.id === saved)) teamEl.value = saved
  await loadProjects()
}

async function loadProjects() {
  const teamId = teamEl.value
  projectEl.innerHTML = '<option value="">— none —</option>'
  if (!teamId) return
  const res = await send<Project[]>({ type: 'FETCH_PROJECTS', teamId })
  if (!res.ok) return // projects are optional; ignore failures silently
  for (const p of res.data) {
    const opt = document.createElement('option')
    opt.value = p.id
    opt.textContent = p.name
    projectEl.appendChild(opt)
  }
  const map =
    (await getPref<Record<string, string>>(LAST_PROJECT_BY_TEAM_KEY)) ?? {}
  const saved = map[teamId]
  if (saved && res.data.some((p) => p.id === saved)) projectEl.value = saved
}

teamEl.addEventListener('change', async () => {
  await setPref(LAST_TEAM_KEY, teamEl.value)
  await loadProjects()
})

projectEl.addEventListener('change', async () => {
  const map =
    (await getPref<Record<string, string>>(LAST_PROJECT_BY_TEAM_KEY)) ?? {}
  if (teamEl.value) {
    map[teamEl.value] = projectEl.value
    await setPref(LAST_PROJECT_BY_TEAM_KEY, map)
  }
})

let pending: PendingCapture | null = null
let hasImage = false

// When mounted in the slideout we're inside an iframe; tell the parent to close.
// As a standalone window fallback, close the window directly.
const inIframe = window.parent !== window
function dismiss() {
  if (inIframe) window.parent.postMessage({ source: 'lqa-editor', type: 'close' }, '*')
  else window.close()
}

// Tell the slideout host we mounted OK (so it won't fall back to a window).
// We post repeatedly: after a full-page capture the host page is mid-relayout,
// so its main thread can be busy enough that a single message races the host's
// fallback timer. Repeated posts make the handshake reliable.
function announceReady() {
  if (inIframe) window.parent.postMessage({ source: 'lqa-editor', type: 'ready' }, '*')
}
announceReady()
for (const delay of [50, 150, 400, 800, 1500]) setTimeout(announceReady, delay)

$<HTMLButtonElement>('close').addEventListener('click', dismiss)

async function init() {
  announceReady()

  const stored = (await chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as
    | PendingCapture
    | undefined
  if (!stored) {
    setStatus('No capture found. Close this and try again.', 'error')
    return
  }
  pending = stored
  hasImage = !!stored.imageDataUrl

  const label =
    stored.mode === 'fullpage' ? 'Full page' : stored.mode === 'region' ? 'Region' : ''
  capInfoEl.textContent = label

  // Restore remembered annotation color + tool.
  const savedColor = await getPref<string>(LAST_COLOR_KEY)
  if (savedColor) colorEl.value = savedColor
  const savedTool = await getPref<Tool>(LAST_TOOL_KEY)
  if (savedTool) selectTool(savedTool)

  // Prefill title: selected text wins, else page title.
  titleEl.value = (stored.selectionText || stored.pageTitle || '').slice(0, 250)
  descEl.value = `Captured from ${stored.pageUrl}`

  if (hasImage) {
    const img = new Image()
    img.onload = () => {
      baseImage = img
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      render()
    }
    img.src = stored.imageDataUrl!
  } else {
    // Text-only ticket: hide the canvas + annotation toolbar.
    document.body.classList.add('no-image')
  }

  await loadTeams()
  titleEl.focus()
}

submitEl.addEventListener('click', async () => {
  if (!pending) return
  if (!titleEl.value.trim()) return setStatus('Title is required.', 'error')
  if (!teamEl.value) return setStatus('Choose a team.', 'error')

  submitEl.disabled = true
  setStatus(hasImage ? 'Uploading screenshot and creating issue…' : 'Creating issue…', '')

  const imageDataUrl = hasImage ? canvas.toDataURL('image/png') : undefined
  const res = await send<CreatedIssue>({
    type: 'SUBMIT_ISSUE',
    draft: {
      title: titleEl.value.trim(),
      description: descEl.value,
      teamId: teamEl.value,
      projectId: projectEl.value || undefined,
    },
    imageDataUrl,
  })

  if (!res.ok) {
    submitEl.disabled = false
    return setStatus(res.error, 'error')
  }

  setStatus(`Created ${res.data.identifier} — closing…`, 'ok')
  issueLinkEl.textContent = `Open ${res.data.identifier} in Linear →`
  issueLinkEl.href = res.data.url
  issueLinkEl.classList.remove('hidden')

  // Auto-dismiss so there's nothing to remember to close.
  setTimeout(dismiss, 1600)
})

init()
