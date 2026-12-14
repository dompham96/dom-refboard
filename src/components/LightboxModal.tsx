import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Minimize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { assetUrlCache } from '../services/db'
import type { CanvasImageItem } from '../types/board'

interface LightboxModalProps {
  items: CanvasImageItem[]
  activeId: string | null
  onClose: () => void
  onNavigate: (nextId: string) => void
}

export const LightboxModal: React.FC<LightboxModalProps> = ({
  items,
  activeId,
  onClose,
  onNavigate,
}) => {
  const activeIndex = items.findIndex((i) => i.id === activeId)
  const item = activeIndex >= 0 ? items[activeIndex] : null

  const [resolvedEntry, setResolvedEntry] = useState<{
    hash: string
    url: string
  } | null>(null)
  const [transformState, setTransformState] = useState<{
    forId: string | null
    scale: number
    offset: { x: number; y: number }
  }>({ forId: activeId, scale: 1, offset: { x: 0, y: 0 } })
  const [isDragging, setIsDragging] = useState(false)

  const scale = transformState.forId === activeId ? transformState.scale : 1
  const offset =
    transformState.forId === activeId ? transformState.offset : { x: 0, y: 0 }

  const setScale = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setTransformState((prev) => {
        const curScale = prev.forId === activeId ? prev.scale : 1
        const curOffset = prev.forId === activeId ? prev.offset : { x: 0, y: 0 }
        const nextScale =
          typeof updater === 'function' ? updater(curScale) : updater
        return {
          forId: activeId,
          scale: nextScale,
          offset: nextScale <= 1.01 ? { x: 0, y: 0 } : curOffset,
        }
      })
    },
    [activeId],
  )

  const setOffset = useCallback(
    (nextOffset: { x: number; y: number }) => {
      setTransformState((prev) => ({
        forId: activeId,
        scale: prev.forId === activeId ? prev.scale : 1,
        offset: nextOffset,
      }))
    },
    [activeId],
  )

  const dragRef = useRef<{
    startX: number
    startY: number
    origX: number
    origY: number
    moved: boolean
  } | null>(null)

  const cachedUrl = item ? assetUrlCache.getCached(item.assetHash)?.full ?? null : null
  const imgUrl =
    cachedUrl ?? (item && resolvedEntry?.hash === item.assetHash ? resolvedEntry.url : null)

  // Load full-resolution blob URL if not already cached
  useEffect(() => {
    if (!item || assetUrlCache.getCached(item.assetHash)) return
    let alive = true
    assetUrlCache.resolve(item.assetHash).then((res) => {
      if (alive && res) {
        setResolvedEntry({ hash: item.assetHash, url: res.full })
      }
    })
    return () => {
      alive = false
    }
  }, [item])

  // Keyboard navigation inside lightbox
  useEffect(() => {
    if (!item) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Space') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        e.preventDefault()
        const next = items[(activeIndex + 1) % items.length]
        onNavigate(next.id)
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        e.preventDefault()
        const prev = items[(activeIndex - 1 + items.length) % items.length]
        onNavigate(prev.id)
      } else if (e.key === '+' || e.key === '=') {
        setScale((s) => Math.min(8, Number((s * 1.25).toFixed(2))))
      } else if (e.key === '-') {
        setScale((s) => Math.max(0.25, Number((s / 1.25).toFixed(2))))
      } else if (e.key === '0') {
        setScale(1)
        setOffset({ x: 0, y: 0 })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeIndex, item, items, onClose, onNavigate, setOffset, setScale])

  if (!item) return null

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const factor = Math.exp(-e.deltaY * 0.0018)
    setScale((prev) => {
      const next = Math.min(8, Math.max(0.25, prev * factor))
      if (next <= 1.01) setOffset({ x: 0, y: 0 })
      return next
    })
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
      moved: false,
    }
    setIsDragging(true)
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true
    if (scale > 1.02) {
      setOffset({ x: d.origX + dx, y: d.origY + dy })
    }
  }

  const handlePointerUp = () => {
    const d = dragRef.current
    dragRef.current = null
    setIsDragging(false)
    // Click backdrop without dragging closes lightbox smoothly
    if (d && !d.moved && scale <= 1.02) {
      onClose()
    }
  }

  return (
    <div
      id="lightbox-modal"
      className="lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Full image preview"
      onWheel={handleWheel}
    >
      {/* Top-right close icon */}
      <div className="lightbox-controls-top floating-pill">
        <button
          id="btn-lightbox-close"
          className="icon-btn"
          data-tip="Đóng (Esc)"
          data-tip-pos="bottom"
          onClick={onClose}
          aria-label="Đóng xem full"
        >
          <X />
        </button>
      </div>

      {/* Prev / Next arrows */}
      {items.length > 1 && (
        <>
          <div className="lightbox-nav-btn lightbox-nav-btn--prev floating-pill">
            <button
              id="btn-lightbox-prev"
              className="icon-btn"
              data-tip="Ảnh trước (←)"
              data-tip-pos="right"
              onClick={() =>
                onNavigate(items[(activeIndex - 1 + items.length) % items.length].id)
              }
              aria-label="Ảnh trước"
            >
              <ChevronLeft />
            </button>
          </div>
          <div className="lightbox-nav-btn lightbox-nav-btn--next floating-pill">
            <button
              id="btn-lightbox-next"
              className="icon-btn"
              data-tip="Ảnh tiếp (→)"
              data-tip-pos="left"
              onClick={() => onNavigate(items[(activeIndex + 1) % items.length].id)}
              aria-label="Ảnh tiếp theo"
            >
              <ChevronRight />
            </button>
          </div>
        </>
      )}

      {/* Full-ratio image stage */}
      <div
        className={`lightbox-stage${isDragging ? ' is-dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (scale > 1.05) {
            setScale(1)
            setOffset({ x: 0, y: 0 })
          } else {
            setScale(2)
          }
        }}
      >
        {imgUrl && (
          <img
            src={imgUrl}
            alt={item.name ?? 'Reference full view'}
            className={`lightbox-img${item.isPixelArt ? ' is-pixel-art' : ''}`}
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            }}
            draggable={false}
          />
        )}
      </div>

      {/* Bottom minimalist zoom controls & dimensions */}
      <div className="lightbox-controls-bottom floating-pill">
        <button
          className="icon-btn"
          data-tip="Thu nhỏ (-)"
          onClick={() => setScale((s) => Math.max(0.25, Number((s / 1.25).toFixed(2))))}
          aria-label="Thu nhỏ"
        >
          <ZoomOut />
        </button>
        <button
          className="icon-btn"
          data-tip="Vừa màn hình (0)"
          onClick={() => {
            setScale(1)
            setOffset({ x: 0, y: 0 })
          }}
          aria-label="Đặt lại kích thước"
        >
          <Minimize2 />
        </button>
        <button
          className="icon-btn"
          data-tip="Phóng to (+)"
          onClick={() => setScale((s) => Math.min(8, Number((s * 1.25).toFixed(2))))}
          aria-label="Phóng to"
        >
          <ZoomIn />
        </button>
        <span className="pill-divider" />
        <span className="lightbox-meta">
          {item.naturalWidth} × {item.naturalHeight} · {Math.round(scale * 100)}%
        </span>
      </div>
    </div>
  )
}
