import {
  LINEAR_AUTHORIZE_URL,
  LINEAR_CLIENT_ID,
  LINEAR_REVOKE_URL,
  LINEAR_SCOPES,
  LINEAR_TOKEN_URL,
} from '../config'

const TOKEN_KEY = 'linear_token'

interface StoredToken {
  accessToken: string
  refreshToken?: string
  // epoch ms; undefined means non-expiring
  expiresAt?: number
  scope: string
}

// ---- PKCE helpers ----

function base64UrlEncode(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes)
  let str = ''
  for (const b of arr) str += String.fromCharCode(b)
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function randomString(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64UrlEncode(bytes.buffer)
}

async function sha256(input: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
}

// ---- Token storage ----

async function readToken(): Promise<StoredToken | null> {
  const got = await chrome.storage.local.get(TOKEN_KEY)
  return (got[TOKEN_KEY] as StoredToken) ?? null
}

async function writeToken(token: StoredToken): Promise<void> {
  await chrome.storage.local.set({ [TOKEN_KEY]: token })
}

export async function clearToken(): Promise<void> {
  await chrome.storage.local.remove(TOKEN_KEY)
}

export async function isAuthenticated(): Promise<boolean> {
  const token = await readToken()
  return !!token?.accessToken
}

// ---- Auth flow ----

export async function connect(): Promise<void> {
  if (LINEAR_CLIENT_ID.startsWith('__REPLACE')) {
    throw new Error(
      'LINEAR_CLIENT_ID is not set. Edit src/config.ts with your OAuth app Client ID.',
    )
  }

  const redirectUri = chrome.identity.getRedirectURL()
  const verifier = randomString(32)
  const challenge = base64UrlEncode(await sha256(verifier))
  const state = randomString(16)

  const authUrl = new URL(LINEAR_AUTHORIZE_URL)
  authUrl.searchParams.set('client_id', LINEAR_CLIENT_ID)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('scope', LINEAR_SCOPES)
  authUrl.searchParams.set('state', state)
  authUrl.searchParams.set('code_challenge', challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  authUrl.searchParams.set('prompt', 'consent')

  const redirectResponse = await chrome.identity.launchWebAuthFlow({
    url: authUrl.toString(),
    interactive: true,
  })
  if (!redirectResponse) throw new Error('Authorization was cancelled.')

  const returned = new URL(redirectResponse)
  const returnedState = returned.searchParams.get('state')
  const code = returned.searchParams.get('code')
  const error = returned.searchParams.get('error')

  if (error) throw new Error(`Linear returned error: ${error}`)
  if (returnedState !== state) throw new Error('State mismatch — possible CSRF.')
  if (!code) throw new Error('No authorization code returned.')

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: LINEAR_CLIENT_ID,
    code_verifier: verifier,
  })

  const res = await fetch(LINEAR_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) {
    throw new Error(`Token exchange failed (${res.status}): ${await res.text()}`)
  }

  const json = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in?: number
    scope: string
  }

  await writeToken({
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
    scope: json.scope,
  })
}

export async function disconnect(): Promise<void> {
  const token = await readToken()
  if (token?.accessToken) {
    // Best-effort revoke; ignore failures.
    try {
      await fetch(LINEAR_REVOKE_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token.accessToken}` },
      })
    } catch {
      /* ignore */
    }
  }
  await clearToken()
}

async function refresh(token: StoredToken): Promise<StoredToken> {
  if (!token.refreshToken) {
    throw new Error('Session expired and no refresh token is available. Reconnect.')
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: token.refreshToken,
    client_id: LINEAR_CLIENT_ID,
  })
  const res = await fetch(LINEAR_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) throw new Error('Token refresh failed. Reconnect.')
  const json = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in?: number
    scope: string
  }
  const updated: StoredToken = {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? token.refreshToken,
    expiresAt: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
    scope: json.scope ?? token.scope,
  }
  await writeToken(updated)
  return updated
}

// Returns a valid access token, refreshing if near expiry.
export async function getAccessToken(): Promise<string> {
  let token = await readToken()
  if (!token?.accessToken) throw new Error('Not connected to Linear.')

  const skew = 60_000 // refresh 1 min before expiry
  if (token.expiresAt && Date.now() > token.expiresAt - skew) {
    token = await refresh(token)
  }
  return token.accessToken
}
