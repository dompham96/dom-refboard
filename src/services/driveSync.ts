import type {
  BoardData,
  DriveIndexManifest,
  ImageAssetRecord,
} from '../types/board'
import {
  assetUrlCache,
  getAsset,
  getBoard,
  listAssets,
  listBoards,
  putAsset,
  putBoard,
} from './db'

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client'
const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
// Using full drive scope allows direct read/write inside user's existing
// "Dom Reference board/" folder across all devices seamlessly.
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'

interface GoogleTokenResponse {
  access_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string
            scope: string
            callback: (resp: GoogleTokenResponse) => void
          }) => GoogleTokenClient
          revoke?: (token: string, done?: () => void) => void
        }
      }
    }
  }
}

class DriveSyncService {
  private accessToken: string | null = null
  private tokenExpiresAt = 0
  private gisLoaded = false
  private folderCache = new Map<string, string>()

  isSignedIn(): boolean {
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt - 30_000)
  }

  private async ensureGisLoaded(): Promise<void> {
    if (this.gisLoaded && window.google?.accounts?.oauth2) return
    await new Promise<void>((resolve, reject) => {
      const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`)
      if (existing) {
        if (window.google?.accounts?.oauth2) {
          this.gisLoaded = true
          resolve()
          return
        }
        existing.addEventListener('load', () => {
          this.gisLoaded = true
          resolve()
        })
        existing.addEventListener('error', () =>
          reject(new Error('Không thể tải Google Identity Services')),
        )
        return
      }
      const script = document.createElement('script')
      script.src = GIS_SCRIPT_URL
      script.async = true
      script.defer = true
      script.onload = () => {
        this.gisLoaded = true
        resolve()
      }
      script.onerror = () =>
        reject(new Error('Không thể tải Google Identity Services'))
      document.head.appendChild(script)
    })
  }

  async signIn(clientId: string, interactive = true): Promise<string> {
    if (!clientId.trim()) {
      throw new Error('Chưa cấu hình Google OAuth Client ID trong Cài đặt')
    }
    if (this.isSignedIn() && this.accessToken) {
      return this.accessToken
    }

    await this.ensureGisLoaded()
    const oauth2 = window.google?.accounts?.oauth2
    if (!oauth2) {
      throw new Error('Google OAuth chưa sẵn sàng')
    }

    return new Promise<string>((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: clientId.trim(),
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || 'Đăng nhập Google thất bại'))
            return
          }
          this.accessToken = resp.access_token
          this.tokenExpiresAt = Date.now() + (resp.expires_in ?? 3500) * 1000
          resolve(resp.access_token)
        },
      })
      client.requestAccessToken({ prompt: interactive ? '' : 'none' })
    })
  }

  signOut(): void {
    if (this.accessToken && window.google?.accounts?.oauth2?.revoke) {
      window.google.accounts.oauth2.revoke(this.accessToken)
    }
    this.accessToken = null
    this.tokenExpiresAt = 0
    this.folderCache.clear()
  }

  private async authedFetch(url: string, init?: RequestInit): Promise<Response> {
    if (!this.accessToken) {
      throw new Error('Chưa đăng nhập Google Drive')
    }
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${this.accessToken}`)
    const res = await fetch(url, { ...init, headers })
    if (res.status === 401) {
      this.accessToken = null
      this.tokenExpiresAt = 0
      throw new Error('Phiên Google Drive đã hết hạn — bấm icon Cloud để kết nối lại')
    }
    return res
  }

  private async findChild(
    parentId: string,
    name: string,
    mimeType?: string,
  ): Promise<{ id: string; name: string } | null> {
    const escaped = name.replace(/'/g, "\\'")
    let q = `'${parentId}' in parents and name = '${escaped}' and trashed = false`
    if (mimeType) q += ` and mimeType = '${mimeType}'`
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`
    const res = await this.authedFetch(url)
    if (!res.ok) throw new Error(`Drive list error (${res.status})`)
    const data = (await res.json()) as { files?: Array<{ id: string; name: string }> }
    return data.files?.[0] ?? null
  }

  private async ensureSubfolder(parentId: string, name: string): Promise<string> {
    const cacheKey = `${parentId}/${name}`
    const cached = this.folderCache.get(cacheKey)
    if (cached) return cached

    const existing = await this.findChild(
      parentId,
      name,
      'application/vnd.google-apps.folder',
    )
    if (existing) {
      this.folderCache.set(cacheKey, existing.id)
      return existing.id
    }

    const res = await this.authedFetch(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    })
    if (!res.ok) throw new Error(`Không tạo được thư mục ${name} (${res.status})`)
    const created = (await res.json()) as { id: string }
    this.folderCache.set(cacheKey, created.id)
    return created.id
  }

  private async uploadMultipartFile(
    parentId: string,
    name: string,
    blob: Blob,
    existingFileId?: string,
  ): Promise<string> {
    const boundary = `refboard_${Date.now()}_${Math.random().toString(16).slice(2)}`
    const metadata: Record<string, unknown> = {
      name,
      mimeType: blob.type || 'application/octet-stream',
    }
    if (!existingFileId) {
      metadata.parents = [parentId]
    }

    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`,
    ])

    const url = existingFileId
      ? `${DRIVE_UPLOAD_API}/files/${existingFileId}?uploadType=multipart&fields=id`
      : `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`

    const res = await this.authedFetch(url, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    })

    if (!res.ok) {
      throw new Error(`Lỗi upload ${name} (${res.status})`)
    }
    const json = (await res.json()) as { id: string }
    return json.id
  }

  private async downloadJson<T>(fileId: string): Promise<T> {
    const res = await this.authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`)
    if (!res.ok) throw new Error(`Lỗi tải JSON (${res.status})`)
    return (await res.json()) as T
  }

  private async downloadBlob(fileId: string): Promise<Blob> {
    const res = await this.authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`)
    if (!res.ok) throw new Error(`Lỗi tải ảnh (${res.status})`)
    return res.blob()
  }

  /**
   * Full bidirectional sync:
   * 1. Pull remote index.json & newer board JSONs from other devices
   * 2. Upload unsynced immutable image assets to assets/
   * 3. Push dirty local boards to boards/ and update index.json
   */
  async syncAll(
    clientId: string,
    rootFolderId: string,
    interactive = false,
  ): Promise<{ pulledBoards: number; pushedBoards: number; uploadedAssets: number }> {
    await this.signIn(clientId, interactive)

    const boardsFolderId = await this.ensureSubfolder(rootFolderId, 'boards')
    const assetsFolderId = await this.ensureSubfolder(rootFolderId, 'assets')

    let pulledBoards = 0
    let pushedBoards = 0
    let uploadedAssets = 0

    // 1. Check remote index.json
    const indexFile = await this.findChild(rootFolderId, 'index.json')
    let remoteManifest: DriveIndexManifest | null = null
    if (indexFile) {
      try {
        remoteManifest = await this.downloadJson<DriveIndexManifest>(indexFile.id)
      } catch {
        remoteManifest = null
      }
    }

    if (remoteManifest?.boards?.length) {
      for (const remoteSummary of remoteManifest.boards) {
        const local = await getBoard(remoteSummary.id)
        const remoteNewer =
          !local ||
          remoteSummary.updatedAt > local.updatedAt ||
          remoteSummary.rev > local.rev
        if (remoteNewer) {
          const remoteBoardFile = await this.findChild(
            boardsFolderId,
            remoteSummary.fileName,
          )
          if (remoteBoardFile) {
            const remoteBoard = await this.downloadJson<BoardData>(remoteBoardFile.id)
            await putBoard({
              ...remoteBoard,
              groups: remoteBoard.groups ?? [],
              driveFileId: remoteBoardFile.id,
              dirty: false,
            })
            pulledBoards++
          }
        }
      }
    }

    // 2. Upload unsynced local assets (content-addressed, immutable)
    const localAssets = await listAssets()
    for (const asset of localAssets) {
      if (asset.synced && asset.driveFileId) continue
      const fileName = `img_${asset.hash}.${asset.ext}`
      const existing = await this.findChild(assetsFolderId, fileName)
      const fileId = existing
        ? existing.id
        : await this.uploadMultipartFile(assetsFolderId, fileName, asset.blob)

      await putAsset({
        ...asset,
        driveFileId: fileId,
        synced: true,
      })
      if (!existing) uploadedAssets++
    }

    // 3. Push dirty local boards
    const allBoards = await listBoards()
    for (const board of allBoards) {
      if (!board.dirty && board.driveFileId) continue
      const fileName = `board_${board.id}.json`
      let existingId = board.driveFileId
      if (!existingId) {
        const found = await this.findChild(boardsFolderId, fileName)
        existingId = found?.id
      }
      const cleanBoard: BoardData = {
        ...board,
        groups: board.groups ?? [],
        dirty: false,
      }
      const blob = new Blob([JSON.stringify(cleanBoard, null, 2)], {
        type: 'application/json',
      })
      const fileId = await this.uploadMultipartFile(
        boardsFolderId,
        fileName,
        blob,
        existingId,
      )
      await putBoard({
        ...cleanBoard,
        driveFileId: fileId,
        dirty: false,
      })
      pushedBoards++
    }

    // 4. Write updated index.json (with AI-readable group summaries)
    if (pushedBoards > 0 || !indexFile) {
      const latestBoards = await listBoards()
      const manifest: DriveIndexManifest = {
        schemaVersion: 2,
        updatedAt: Date.now(),
        boards: latestBoards.map((b) => {
          const groups = b.groups ?? []
          return {
            id: b.id,
            name: b.name,
            updatedAt: b.updatedAt,
            rev: b.rev,
            itemCount: b.items.length,
            fileName: `board_${b.id}.json`,
            groups: groups.map((g) => ({
              id: g.id,
              title: g.title,
              itemCount: b.items.filter((it) => it.groupId === g.id).length,
              ...(g.note ? { note: g.note } : {}),
            })),
          }
        }),
      }
      const manifestBlob = new Blob([JSON.stringify(manifest, null, 2)], {
        type: 'application/json',
      })
      await this.uploadMultipartFile(
        rootFolderId,
        'index.json',
        manifestBlob,
        indexFile?.id,
      )
    }

    return { pulledBoards, pushedBoards, uploadedAssets }
  }

  /**
   * Lazy-fetch missing assets for a board pulled from another device or updated by Antigravity.
   */
  async ensureBoardAssets(
    board: BoardData,
    rootFolderId: string,
  ): Promise<number> {
    if (!this.isSignedIn()) return 0
    const missingItems = new Map<string, { assetFile?: string; item: BoardData['items'][number] }>()
    for (const item of board.items) {
      const local = await getAsset(item.assetHash)
      if (!local && !missingItems.has(item.assetHash)) {
        missingItems.set(item.assetHash, { assetFile: item.assetFile, item })
      }
    }
    if (missingItems.size === 0) return 0

    const assetsFolderId = await this.ensureSubfolder(rootFolderId, 'assets')
    let fetched = 0

    for (const [hash, info] of missingItems.entries()) {
      let file: { id: string; name: string; mimeType?: string } | null = null

      if (info.assetFile) {
        const baseName = info.assetFile.split('/').pop()
        if (baseName) {
          file = await this.findChild(assetsFolderId, baseName)
        }
      }

      if (!file) {
        const q = `'${assetsFolderId}' in parents and name contains 'img_${hash}.' and trashed = false`
        const res = await this.authedFetch(
          `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType)&pageSize=1`,
        )
        if (res.ok) {
          const data = (await res.json()) as {
            files?: Array<{ id: string; name: string; mimeType: string }>
          }
          file = data.files?.[0] ?? null
        }
      }

      if (!file) continue

      const blob = await this.downloadBlob(file.id)
      const ext = file.name.split('.').pop() || 'webp'
      const record: ImageAssetRecord = {
        hash,
        mimeType: info.item.mimeType || file.mimeType || blob.type || 'image/webp',
        ext,
        width: info.item.naturalWidth || 512,
        height: info.item.naturalHeight || 512,
        sizeBytes: blob.size,
        isPixelArt: Boolean(info.item.isPixelArt),
        blob,
        thumbBlob: blob,
        driveFileId: file.id,
        synced: true,
        createdAt: Date.now(),
      }
      await putAsset(record)
      assetUrlCache.prime(record)
      fetched++
    }

    return fetched
  }
}

export const driveSync = new DriveSyncService()
