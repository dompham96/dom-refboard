import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  DEFAULT_DRIVE_FOLDER_ID,
  type AppSettings,
  type BoardData,
  type ImageAssetRecord,
} from '../types/board'

interface RefBoardDB extends DBSchema {
  boards: {
    key: string
    value: BoardData
  }
  assets: {
    key: string
    value: ImageAssetRecord
  }
  meta: {
    key: string
    value: unknown
  }
}

const DB_NAME = 'dom-refboard-db'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<RefBoardDB>> | null = null

function getDB(): Promise<IDBPDatabase<RefBoardDB>> {
  if (!dbPromise) {
    dbPromise = openDB<RefBoardDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('boards')) {
          db.createObjectStore('boards', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('assets')) {
          db.createObjectStore('assets', { keyPath: 'hash' })
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta')
        }
      },
    })
  }
  return dbPromise
}

export function getDefaultSettings(): AppSettings {
  const prefersLight =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: light)').matches

  return {
    theme: prefersLight ? 'light' : 'dark',
    compressionPreset: 'balanced',
    driveClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '',
    driveFolderId: import.meta.env.VITE_DRIVE_FOLDER_ID ?? DEFAULT_DRIVE_FOLDER_ID,
    autoSync: true,
  }
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await getDB()
  const stored = (await db.get('meta', 'settings')) as Partial<AppSettings> | undefined
  return {
    ...getDefaultSettings(),
    ...stored,
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDB()
  await db.put('meta', settings, 'settings')
}

export async function loadActiveBoardId(): Promise<string | undefined> {
  const db = await getDB()
  return (await db.get('meta', 'activeBoardId')) as string | undefined
}

export async function saveActiveBoardId(boardId: string): Promise<void> {
  const db = await getDB()
  await db.put('meta', boardId, 'activeBoardId')
}

export async function listBoards(): Promise<BoardData[]> {
  const db = await getDB()
  const all = await db.getAll('boards')
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getBoard(id: string): Promise<BoardData | undefined> {
  const db = await getDB()
  return db.get('boards', id)
}

export async function putBoard(board: BoardData): Promise<void> {
  const db = await getDB()
  await db.put('boards', board)
}

export async function deleteBoardRecord(id: string): Promise<void> {
  const db = await getDB()
  await db.delete('boards', id)
}

export async function getAsset(hash: string): Promise<ImageAssetRecord | undefined> {
  const db = await getDB()
  return db.get('assets', hash)
}

export async function putAsset(asset: ImageAssetRecord): Promise<void> {
  const db = await getDB()
  await db.put('assets', asset)
}

export async function listAssets(): Promise<ImageAssetRecord[]> {
  const db = await getDB()
  return db.getAll('assets')
}

export async function getStorageStats(): Promise<{
  boardCount: number
  assetCount: number
  totalBytes: number
}> {
  const db = await getDB()
  const [boards, assets] = await Promise.all([
    db.getAll('boards'),
    db.getAll('assets'),
  ])
  const totalBytes = assets.reduce(
    (sum, a) => sum + (a.blob?.size ?? a.sizeBytes ?? 0) + (a.thumbBlob?.size ?? 0),
    0,
  )
  return {
    boardCount: boards.length,
    assetCount: assets.length,
    totalBytes,
  }
}

export async function cleanupOrphanAssets(): Promise<number> {
  const db = await getDB()
  const [boards, assets] = await Promise.all([
    db.getAll('boards'),
    db.getAll('assets'),
  ])

  const referenced = new Set<string>()
  for (const b of boards) {
    for (const item of b.items) {
      referenced.add(item.assetHash)
    }
  }

  let removed = 0
  for (const asset of assets) {
    if (!referenced.has(asset.hash)) {
      await db.delete('assets', asset.hash)
      assetUrlCache.revoke(asset.hash)
      removed++
    }
  }
  return removed
}

/**
 * In-memory ObjectURL cache so rendered images never flicker or leak memory.
 */
class AssetUrlCache {
  private fullUrls = new Map<string, string>()
  private thumbUrls = new Map<string, string>()
  private pending = new Map<string, Promise<{ full: string; thumb: string } | null>>()

  async resolve(hash: string): Promise<{ full: string; thumb: string } | null> {
    const existingFull = this.fullUrls.get(hash)
    const existingThumb = this.thumbUrls.get(hash)
    if (existingFull && existingThumb) {
      return { full: existingFull, thumb: existingThumb }
    }

    const inflight = this.pending.get(hash)
    if (inflight) return inflight

    const task = (async () => {
      const record = await getAsset(hash)
      if (!record) return null
      const full = URL.createObjectURL(record.blob)
      const thumb = record.thumbBlob ? URL.createObjectURL(record.thumbBlob) : full
      this.fullUrls.set(hash, full)
      this.thumbUrls.set(hash, thumb)
      return { full, thumb }
    })().finally(() => {
      this.pending.delete(hash)
    })

    this.pending.set(hash, task)
    return task
  }

  prime(asset: ImageAssetRecord): { full: string; thumb: string } {
    this.revoke(asset.hash)
    const full = URL.createObjectURL(asset.blob)
    const thumb = asset.thumbBlob ? URL.createObjectURL(asset.thumbBlob) : full
    this.fullUrls.set(asset.hash, full)
    this.thumbUrls.set(asset.hash, thumb)
    return { full, thumb }
  }

  getCached(hash: string): { full: string; thumb: string } | null {
    const full = this.fullUrls.get(hash)
    const thumb = this.thumbUrls.get(hash)
    if (!full || !thumb) return null
    return { full, thumb }
  }

  revoke(hash: string): void {
    const full = this.fullUrls.get(hash)
    const thumb = this.thumbUrls.get(hash)
    if (full) URL.revokeObjectURL(full)
    if (thumb && thumb !== full) URL.revokeObjectURL(thumb)
    this.fullUrls.delete(hash)
    this.thumbUrls.delete(hash)
  }
}

export const assetUrlCache = new AssetUrlCache()

/**
 * Export complete local backup (boards + base64 assets) as a portable JSON file.
 */
export async function exportLocalBackup(): Promise<Blob> {
  const [boards, assets] = await Promise.all([listBoards(), listAssets()])
  const serializedAssets = await Promise.all(
    assets.map(async (asset) => ({
      hash: asset.hash,
      mimeType: asset.mimeType,
      ext: asset.ext,
      width: asset.width,
      height: asset.height,
      sizeBytes: asset.sizeBytes,
      isPixelArt: asset.isPixelArt,
      createdAt: asset.createdAt,
      dataUrl: await blobToDataUrl(asset.blob),
    })),
  )

  const payload = {
    schemaVersion: 1,
    exportedAt: Date.now(),
    boards,
    assets: serializedAssets,
  }

  return new Blob([JSON.stringify(payload)], { type: 'application/json' })
}

export async function importLocalBackup(file: File): Promise<{
  boardsImported: number
  assetsImported: number
}> {
  const text = await file.text()
  const parsed = JSON.parse(text) as {
    boards?: BoardData[]
    assets?: Array<{
      hash: string
      mimeType: string
      ext: string
      width: number
      height: number
      sizeBytes: number
      isPixelArt: boolean
      createdAt: number
      dataUrl: string
    }>
  }

  let assetsImported = 0
  for (const a of parsed.assets ?? []) {
    const existing = await getAsset(a.hash)
    if (existing) continue
    const blob = await dataUrlToBlob(a.dataUrl)
    await putAsset({
      hash: a.hash,
      mimeType: a.mimeType,
      ext: a.ext,
      width: a.width,
      height: a.height,
      sizeBytes: blob.size,
      isPixelArt: a.isPixelArt,
      blob,
      thumbBlob: blob,
      synced: false,
      createdAt: a.createdAt || Date.now(),
    })
    assetsImported++
  }

  let boardsImported = 0
  for (const b of parsed.boards ?? []) {
    await putBoard({ ...b, dirty: true })
    boardsImported++
  }

  return { boardsImported, assetsImported }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl)
  return res.blob()
}
