export type ThemeMode = 'dark' | 'light'

export type CompressionPreset = 'light' | 'balanced' | 'sharp' | 'original'

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'error'

export interface ViewportState {
  x: number
  y: number
  zoom: number
}

export interface CanvasGroup {
  id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  /** Optional short context note for artist & AI agent (e.g. "16x16 forest tileset") */
  note?: string
}

export interface CanvasImageItem {
  id: string
  assetHash: string
  /** Relative Drive path (e.g. "assets/img_<hash>.png") for zero-guesswork AI agent access */
  assetFile?: string
  mimeType?: string
  /** Optional parent group ID linking related references/assets */
  groupId?: string
  /** Optional short label readable by artist & AI agent */
  label?: string
  x: number
  y: number
  /** Current display width on canvas (world units) */
  width: number
  /** Current display height on canvas (world units) */
  height: number
  /** Original uncropped image dimensions */
  naturalWidth: number
  naturalHeight: number
  /** Non-destructive square crop toggle */
  cropSquare: boolean
  /** Stacking order */
  zIndex: number
  /** Preserves crisp pixel rendering for small/pixel art assets */
  isPixelArt: boolean
  /** Optional filename metadata */
  name?: string
}

export interface BoardData {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  rev: number
  viewport: ViewportState
  boardSquareCrop: boolean
  groups: CanvasGroup[]
  items: CanvasImageItem[]
  /** Remote Google Drive file ID for boards/board_<id>.json */
  driveFileId?: string
  /** True when local edits haven't been pushed to Drive yet */
  dirty?: boolean
}

export interface BoardSummary {
  id: string
  name: string
  updatedAt: number
  rev: number
  itemCount: number
  driveFileId?: string
}

export interface ImageAssetRecord {
  hash: string
  mimeType: string
  ext: string
  width: number
  height: number
  sizeBytes: number
  isPixelArt: boolean
  blob: Blob
  thumbBlob: Blob
  driveFileId?: string
  synced: boolean
  createdAt: number
}

export interface AppSettings {
  theme: ThemeMode
  compressionPreset: CompressionPreset
  driveClientId: string
  driveFolderId: string
  autoSync: boolean
  lastSyncAt?: number
}

export interface DriveIndexManifest {
  schemaVersion: number
  updatedAt: number
  boards: Array<{
    id: string
    name: string
    updatedAt: number
    rev: number
    itemCount: number
    fileName: string
    groups: Array<{
      id: string
      title: string
      itemCount: number
      note?: string
    }>
  }>
}

export const DEFAULT_DRIVE_FOLDER_ID = '19JEg2yVv_LaMVkAoOJ4qCySmtIrHoV5B'

export const COMPRESSION_PRESETS: Record<
  CompressionPreset,
  {
    label: string
    subtitle: string
    maxDimension: number
    quality: number
    enabled: boolean
  }
> = {
  light: {
    label: 'Nhẹ & Siêu nhanh',
    subtitle: 'Tối đa 1280px · WebP 80%',
    maxDimension: 1280,
    quality: 0.8,
    enabled: true,
  },
  balanced: {
    label: 'Cân bằng (Khuyên dùng)',
    subtitle: 'Tối đa 1920px · WebP 85%',
    maxDimension: 1920,
    quality: 0.85,
    enabled: true,
  },
  sharp: {
    label: 'Sắc nét cao',
    subtitle: 'Tối đa 2560px · WebP 90%',
    maxDimension: 2560,
    quality: 0.9,
    enabled: true,
  },
  original: {
    label: 'Giữ nguyên gốc',
    subtitle: 'Không nén · Lưu file gốc',
    maxDimension: Infinity,
    quality: 1,
    enabled: false,
  },
}
