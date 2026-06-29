import { LINEAR_GRAPHQL_URL } from '../config'
import type { CreatedIssue, IssueDraft, Project, Team } from './messages'
import { getAccessToken } from './oauth'

async function gql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const token = await getAccessToken()
  const res = await fetch(LINEAR_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  })
  if (res.status === 401) {
    throw new Error('Linear authentication expired. Please reconnect.')
  }
  const json = (await res.json()) as { data?: T; errors?: Array<{ message: string }> }
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '))
  }
  if (!json.data) throw new Error('Empty response from Linear.')
  return json.data
}

export async function fetchTeams(): Promise<Team[]> {
  const data = await gql<{ teams: { nodes: Team[] } }>(
    `query { teams(first: 250) { nodes { id name key } } }`,
  )
  return data.teams.nodes
}

export async function fetchProjects(teamId: string): Promise<Project[]> {
  const data = await gql<{
    team: { projects: { nodes: Array<{ id: string; name: string }> } }
  }>(
    `query Projects($teamId: String!) {
      team(id: $teamId) {
        projects(first: 250) { nodes { id name } }
      }
    }`,
    { teamId },
  )
  return data.team.projects.nodes.map((p) => ({ ...p, teamId }))
}

// Two-step upload: request a pre-signed URL, then PUT the bytes.
// Runs in the service worker, which is not bound by page CSP.
async function uploadImage(blob: Blob, filename: string): Promise<string> {
  const data = await gql<{
    fileUpload: {
      success: boolean
      uploadFile: {
        uploadUrl: string
        assetUrl: string
        headers: Array<{ key: string; value: string }>
      } | null
    }
  }>(
    `mutation FileUpload($contentType: String!, $filename: String!, $size: Int!) {
      fileUpload(contentType: $contentType, filename: $filename, size: $size) {
        success
        uploadFile { uploadUrl assetUrl headers { key value } }
      }
    }`,
    { contentType: blob.type, filename, size: blob.size },
  )

  const uf = data.fileUpload.uploadFile
  if (!data.fileUpload.success || !uf) throw new Error('Could not get an upload URL.')

  const headers = new Headers()
  headers.set('Content-Type', blob.type)
  headers.set('Cache-Control', 'public, max-age=31536000')
  for (const { key, value } of uf.headers) headers.set(key, value)

  const put = await fetch(uf.uploadUrl, { method: 'PUT', headers, body: blob })
  if (!put.ok) throw new Error(`Image upload failed (${put.status}).`)

  return uf.assetUrl
}

async function createIssue(
  draft: IssueDraft,
  description: string,
): Promise<CreatedIssue> {
  const data = await gql<{
    issueCreate: {
      success: boolean
      issue: { id: string; identifier: string; url: string; title: string } | null
    }
  }>(
    `mutation IssueCreate($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue { id identifier url title }
      }
    }`,
    {
      input: {
        title: draft.title,
        description,
        teamId: draft.teamId,
        projectId: draft.projectId || undefined,
      },
    },
  )
  if (!data.issueCreate.success || !data.issueCreate.issue) {
    throw new Error('Linear rejected the issue.')
  }
  return data.issueCreate.issue
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',')
  const mime = /:(.*?);/.exec(meta)?.[1] ?? 'image/png'
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

// Upload the screenshot (if any), then create the issue with the image embedded
// in the markdown body. For text-only tickets, imageDataUrl is omitted.
export async function submitIssue(
  draft: IssueDraft,
  imageDataUrl?: string,
): Promise<CreatedIssue> {
  let body = draft.description.trim()

  if (imageDataUrl) {
    const blob = dataUrlToBlob(imageDataUrl)
    const filename = `screenshot-${draft.title.slice(0, 40).replace(/\W+/g, '-')}.png`
    const assetUrl = await uploadImage(blob, filename)
    body = `${body}\n\n![screenshot](${assetUrl})`
  }

  return createIssue(draft, body)
}
