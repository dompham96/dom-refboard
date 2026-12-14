import {
  COMPRESSION_PRESETS,
  type CompressionPreset,
  type ImageAssetRecord,
} from '../types/board'

export const PIXEL_ART_MAX_DIM = 512
export const THUMB_MAX_DIM = 420

export interface OptimizationDecision {
  shouldCompress: boolean
  isPixelArt: boolean
  targetWidth: number
  targetHeight: number
  reason: 'gif-passthrough' | 'pixel-art-lossless' | 'original-preset' | 'smart-webp'
}

/**
 * Pure decision function (easy to unit test) determining how an incoming image
 * should be optimized based on its mime type, dimensions, and chosen preset.
 */
export function decideImageOptimization(
  mimeType: string,
  width: number,
  height: number,
  preset: CompressionPreset,
): OptimizationDecision {
  const maxSide = Math.max(width, height)
  const isGif = mimeType === 'image/gif'
  const isLosslessCandidate =
    mimeType === 'image/png' ||
    mimeType === 'image/webp' ||
    mimeType === 'image/bmp'
  const isPixelArt = !isGif && isLosslessCandidate && maxSide <= PIXEL_ART_MAX_DIM

  if (isGif) {
    return {
      shouldCompress: false,
      isPixelArt: maxSide <= PIXEL_ART_MAX_DIM,
      targetWidth: width,
      targetHeight: height,
      reason: 'gif-passthrough',
    }
  }

  if (isPixelArt) {
    return {
      shouldCompress: false,
      isPixelArt: true,
      targetWidth: width,
      targetHeight: height,
      reason: 'pixel-art-lossless',
    }
  }

  const cfg = COMPRESSION_PRESETS[preset]
  if (!cfg.enabled) {
    return {
      shouldCompress: false,
      isPixelArt: false,
      targetWidth: width,
      targetHeight: height,
      reason: 'original-preset',
    }
  }

  let targetWidth = width
  let targetHeight = height
  if (maxSide > cfg.maxDimension) {
    const scale = cfg.maxDimension / maxSide
    targetWidth = Math.max(1, Math.round(width * scale))
    targetHeight = Math.max(1, Math.round(height * scale))
  }

  return {
    shouldCompress: true,
    isPixelArt: false,
    targetWidth,
    targetHeight,
    reason: 'smart-webp',
  }
}

export async function computeBlobHash(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < 8; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

function extensionForMime(mime: string): string {
  switch (mime) {
    case 'image/webp':
      return 'webp'
    case 'image/png':
      return 'png'
    case 'image/gif':
      return 'gif'
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg'
    default:
      return 'png'
  }
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(url)
      reject(err)
    }
    img.src = url
  })
}

async function renderScaledBlob(
  img: HTMLImageElement,
  width: number,
  height: number,
  mimeType: string,
  quality: number,
  pixelated: boolean,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  ctx.imageSmoothingEnabled = !pixelated
  if (!pixelated) {
    ctx.imageSmoothingQuality = 'high'
  }
  ctx.drawImage(img, 0, 0, width, height)

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))),
      mimeType,
      quality,
    )
  })
}

/**
 * Process an incoming image file/blob:
 * - Preserves animated GIFs & small pixel art untouched
 * - Smartly resizes & compresses large images to crisp WebP
 * - Generates a lightweight thumbnail for fast canvas zoom-out rendering
 */
export async function processIncomingImage(
  file: Blob,
  preset: CompressionPreset,
): Promise<ImageAssetRecord> {
  const mimeType = file.type || 'image/png'
  const img = await loadImageElement(file)
  const naturalW = img.naturalWidth || 1
  const naturalH = img.naturalHeight || 1

  const decision = decideImageOptimization(mimeType, naturalW, naturalH, preset)

  let finalBlob: Blob = file
  let finalMime = mimeType
  let finalW = naturalW
  let finalH = naturalH

  if (decision.shouldCompress) {
    const cfg = COMPRESSION_PRESETS[preset]
    try {
      const encoded = await renderScaledBlob(
        img,
        decision.targetWidth,
        decision.targetHeight,
        'image/webp',
        cfg.quality,
        false,
      )
      // Use compressed blob if it resized down OR actually reduced size
      if (
        decision.targetWidth < naturalW ||
        decision.targetHeight < naturalH ||
        encoded.size < file.size
      ) {
        finalBlob = encoded
        finalMime = 'image/webp'
        finalW = decision.targetWidth
        finalH = decision.targetHeight
      }
    } catch {
      // Fallback safely to original file if WebP encode isn't supported
    }
  }

  // Generate lightweight thumbnail (skip re-encoding tiny images or GIFs)
  let thumbBlob: Blob = finalBlob
  if (
    finalMime !== 'image/gif' &&
    Math.max(finalW, finalH) > THUMB_MAX_DIM &&
    !decision.isPixelArt
  ) {
    const scale = THUMB_MAX_DIM / Math.max(finalW, finalH)
    const tw = Math.max(1, Math.round(finalW * scale))
    const th = Math.max(1, Math.round(finalH * scale))
    try {
      thumbBlob = await renderScaledBlob(img, tw, th, 'image/webp', 0.72, false)
    } catch {
      thumbBlob = finalBlob
    }
  }

  const hash = await computeBlobHash(finalBlob)

  return {
    hash,
    mimeType: finalMime,
    ext: extensionForMime(finalMime),
    width: finalW,
    height: finalH,
    sizeBytes: finalBlob.size,
    isPixelArt: decision.isPixelArt,
    blob: finalBlob,
    thumbBlob,
    synced: false,
    createdAt: Date.now(),
  }
}

/**
 * Compute sensible initial canvas dimensions so pasted/dropped images feel balanced
 * right away (never microscopic for 64px pixel art, never 4000px giant).
 */
export function computeInitialDisplaySize(
  naturalWidth: number,
  naturalHeight: number,
  cropSquare: boolean,
): { width: number; height: number } {
  if (cropSquare) {
    return { width: 260, height: 260 }
  }
  const maxSide = Math.max(naturalWidth, naturalHeight)
  let scale = 1
  if (maxSide > 360) {
    scale = 320 / maxSide
  } else if (maxSide < 120) {
    // Upscale tiny pixel art sprites cleanly so they're readable on canvas
    scale = Math.min(4, Math.ceil(160 / Math.max(1, maxSide)))
  }
  return {
    width: Math.max(48, Math.round(naturalWidth * scale)),
    height: Math.max(48, Math.round(naturalHeight * scale)),
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
