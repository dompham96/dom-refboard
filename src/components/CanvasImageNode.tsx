import React, { memo, useEffect, useState } from 'react'
import { assetUrlCache } from '../services/db'
import type { CanvasImageItem } from '../types/board'

interface CanvasImageNodeProps {
  item: CanvasImageItem
  zoom: number
  isAnimating: boolean
  onPointerDown: (e: React.PointerEvent, item: CanvasImageItem) => void
  onOpenLightbox: (item: CanvasImageItem) => void
}

export const CanvasImageNode: React.FC<CanvasImageNodeProps> = memo(
  ({ item, zoom, isAnimating, onPointerDown, onOpenLightbox }) => {
    const [urls, setUrls] = useState<{ full: string; thumb: string } | null>(() =>
      assetUrlCache.getCached(item.assetHash),
    )

    useEffect(() => {
      let alive = true
      const cached = assetUrlCache.getCached(item.assetHash)
      if (cached) {
        setUrls(cached)
        return
      }
      assetUrlCache.resolve(item.assetHash).then((resolved) => {
        if (alive && resolved) setUrls(resolved)
      })
      return () => {
        alive = false
      }
    }, [item.assetHash])

    // Use thumbnail when very zoomed out on non-pixel-art images for high FPS
    const screenMax = Math.max(item.width, item.height) * zoom
    const src = urls
      ? !item.isPixelArt && screenMax < 260
        ? urls.thumb
        : urls.full
      : undefined

    return (
      <div
        className={`canvas-item${item.isPixelArt ? ' is-pixel-art' : ''}${
          isAnimating ? ' is-animating' : ''
        }`}
        data-item-id={item.id}
        style={{
          transform: `translate3d(${item.x}px, ${item.y}px, 0)`,
          width: `${item.width}px`,
          height: `${item.height}px`,
          zIndex: item.zIndex,
        }}
        onPointerDown={(e) => onPointerDown(e, item)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onOpenLightbox(item)
        }}
      >
        {src ? (
          <img src={src} alt={item.name ?? 'Reference'} decoding="async" draggable={false} />
        ) : null}
      </div>
    )
  },
)

CanvasImageNode.displayName = 'CanvasImageNode'
