// Message contracts shared across service worker, content script, popup, editor.

export type CaptureMode = 'fullpage' | 'region' | 'none'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Team {
  id: string
  name: string
  key: string
}

export interface Project {
  id: string
  name: string
  teamId: string
}

export interface IssueDraft {
  title: string
  description: string
  teamId: string
  projectId?: string
}

export interface CreatedIssue {
  id: string
  identifier: string
  url: string
  title: string
}

// Stored under chrome.storage.session for hand-off to the editor.
// imageDataUrl is omitted for text-only ('none') tickets.
export interface PendingCapture {
  imageDataUrl?: string
  pageUrl: string
  pageTitle: string
  selectionText?: string
  mode: CaptureMode
}

// ---- Messages ----

export type Msg =
  // popup -> background
  | { type: 'AUTH_CONNECT' }
  | { type: 'AUTH_DISCONNECT' }
  | { type: 'AUTH_STATUS' }
  | { type: 'START_CAPTURE'; mode: CaptureMode }
  // injected slideout -> background (iframe couldn't mount; open a window instead)
  | { type: 'SLIDEOUT_BLOCKED' }
  // editor -> background
  | { type: 'FETCH_TEAMS' }
  | { type: 'FETCH_PROJECTS'; teamId: string }
  | { type: 'SUBMIT_ISSUE'; draft: IssueDraft; imageDataUrl?: string }

export interface PageMetrics {
  scrollHeight: number
  clientHeight: number
  clientWidth: number
  devicePixelRatio: number
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }
