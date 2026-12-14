import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Upload } from 'lucide-react'
import type { CanvasGroup, CanvasImageItem, ViewportState } from '../types/board'
import {
  fitGroupsBounds,
  getItemsBounds,
  moveGroupWithItems,
  type Rect,
} from '../utils/layoutAlgorithms'
import { CanvasImageNode } from './CanvasImageNode'

interface CanvasStageProps {
  groups: CanvasGroup[]
  items: CanvasImageItem[]
  viewport: ViewportState
  selectedIds: Set<string>
  isAnimatingLayout: boolean
  onViewportChange: (next: ViewportState) => void
  onSelectChange: (next: Set<string>) => void
  onLiveChange: (nextGroups: CanvasGroup[], nextItems: CanvasImageItem[]) => void
  onCommitChange: (
    before: { groups: CanvasGroup[]; items: CanvasImageItem[] },
    after: { groups: CanvasGroup[]; items: CanvasImageItem[] },
  ) => void
  onRenameGroup: (groupId: string, title: string) => void
  onOpenLightbox: (item: CanvasImageItem) => void
  onDropFiles: (files: File[], worldPoint: { x: number; y: number }) => void
}

type HandleCorner = 'nw' | 'ne' | 'sw' | 'se'

type InteractionState =
  | { type: 'none' }
  | {
      type: 'pan'
      startX: number
      startY: number
      originVp: ViewportState
      moved: boolean
      button: number
    }
  | {
      type: 'drag'
      startWorldX: number
      startWorldY: number
      initialGroups: CanvasGroup[]
      initialItems: CanvasImageItem[]
      dragIds: Set<string>
      moved: boolean
    }
  | {
      type: 'drag-group'
      groupId: string
      startWorldX: number
      startWorldY: number
      initialGroups: CanvasGroup[]
      initialItems: CanvasImageItem[]
      moved: boolean
    }
  | {
      type: 'resize'
      corner: HandleCorner
      anchorX: number
      anchorY: number
      initialBounds: Rect
      initialGroups: CanvasGroup[]
      initialItems: CanvasImageItem[]
      resizeIds: Set<string>
      moved: boolean
    }
  | {
      type: 'marquee'
      startScreenX: number
      startScreenY: number
      currentScreenX: number
      currentScreenY: number
      additive: boolean
      initialSelected: Set<string>
    }

const MIN_ZOOM = 0.08
const MAX_ZOOM = 8

export const CanvasStage: React.FC<CanvasStageProps> = ({
  groups,
  items,
  viewport,
  selectedIds,
  isAnimatingLayout,
  onViewportChange,
  onSelectChange,
  onLiveChange,
  onCommitChange,
  onRenameGroup,
  onOpenLightbox,
  onDropFiles,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const interactionRef = useRef<InteractionState>({ type: 'none' })
  const latestGroupsRef = useRef(groups)
  const latestItemsRef = useRef(items)
  const viewportRef = useRef(viewport)

  useEffect(() => {
    latestGroupsRef.current = groups
  }, [groups])
  useEffect(() => {
    latestItemsRef.current = items
  }, [items])
  useEffect(() => {
    viewportRef.current = viewport
  }, [viewport])

  // Multi-touch tracking for iPad pinch-to-zoom & 2-finger pan
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{
    startDist: number
    startMidX: number
    startMidY: number
    originVp: ViewportState
  } | null>(null)

  const [isSpaceDown, setIsSpaceDown] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const [marqueeRect, setMarqueeRect] = useState<Rect | null>(null)
  const [stageSize, setStageSize] = useState({ width: 1280, height: 800 })
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [groupTitleDraft, setGroupTitleDraft] = useState('')

  const lastTapRef = useRef<{ id: string; time: number } | null>(null)

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight })
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Track Spacebar for Space+Drag panning (when not typing in an input)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !e.repeat &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        setIsSpaceDown(true)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setIsSpaceDown(false)
    }
    const onBlur = () => setIsSpaceDown(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const screenToWorld = useCallback(
    (clientX: number, clientY: number, vp = viewportRef.current) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const sx = clientX - (rect?.left ?? 0)
      const sy = clientY - (rect?.top ?? 0)
      return {
        x: (sx - vp.x) / vp.zoom,
        y: (sy - vp.y) / vp.zoom,
        sx,
        sy,
      }
    },
    [],
  )

  // Cursor-centered wheel zoom
  useEffect(() => {
    const el = stageRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const vp = viewportRef.current
      const rect = el.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top

      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0016))
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom * factor))
      const ratio = nextZoom / vp.zoom

      onViewportChange({
        x: sx - (sx - vp.x) * ratio,
        y: sy - (sy - vp.y) * ratio,
        zoom: nextZoom,
      })
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [onViewportChange])

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent) => {
      const el = stageRef.current
      if (!el) return

      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

      // 2-finger pinch / pan on iPad/touchscreen
      if (activePointersRef.current.size === 2) {
        const pts = Array.from(activePointersRef.current.values())
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
        const rect = el.getBoundingClientRect()
        pinchRef.current = {
          startDist: Math.max(10, dist),
          startMidX: (pts[0].x + pts[1].x) / 2 - rect.left,
          startMidY: (pts[0].y + pts[1].y) / 2 - rect.top,
          originVp: { ...viewportRef.current },
        }
        interactionRef.current = { type: 'none' }
        setMarqueeRect(null)
        return
      }

      // Pan with Right-click (PureRef classic), Middle-click, or Space + Left-click
      if (e.button === 1 || e.button === 2 || (e.button === 0 && isSpaceDown)) {
        e.preventDefault()
        el.setPointerCapture(e.pointerId)
        interactionRef.current = {
          type: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          originVp: { ...viewportRef.current },
          moved: false,
          button: e.button,
        }
        setIsPanning(true)
        return
      }

      // Left-click on empty background -> start marquee box selection
      if (e.button === 0) {
        el.setPointerCapture(e.pointerId)
        const rect = el.getBoundingClientRect()
        const sx = e.clientX - rect.left
        const sy = e.clientY - rect.top
        if (!e.shiftKey) {
          onSelectChange(new Set())
        }
        interactionRef.current = {
          type: 'marquee',
          startScreenX: sx,
          startScreenY: sy,
          currentScreenX: sx,
          currentScreenY: sy,
          additive: e.shiftKey,
          initialSelected: new Set(selectedIds),
        }
      }
    },
    [isSpaceDown, onSelectChange, selectedIds],
  )

  const handleGroupHeaderPointerDown = useCallback(
    (e: React.PointerEvent, group: CanvasGroup) => {
      if (e.button === 1 || e.button === 2 || (e.button === 0 && isSpaceDown)) {
        return
      }
      if (e.button !== 0 || editingGroupId === group.id) return
      e.stopPropagation()

      // Select all items belonging to this group so user can Align / Grid / Pack the whole group
      const memberIds = new Set(
        latestItemsRef.current
          .filter((it) => it.groupId === group.id)
          .map((it) => it.id),
      )
      onSelectChange(memberIds)

      const world = screenToWorld(e.clientX, e.clientY)
      interactionRef.current = {
        type: 'drag-group',
        groupId: group.id,
        startWorldX: world.x,
        startWorldY: world.y,
        initialGroups: latestGroupsRef.current,
        initialItems: latestItemsRef.current,
        moved: false,
      }
    },
    [editingGroupId, isSpaceDown, onSelectChange, screenToWorld],
  )

  const handleItemPointerDown = useCallback(
    (e: React.PointerEvent, item: CanvasImageItem) => {
      if (e.button === 1 || e.button === 2 || (e.button === 0 && isSpaceDown)) {
        return
      }
      if (e.button !== 0) return

      e.stopPropagation()

      if (e.pointerType === 'touch') {
        const now = Date.now()
        if (
          lastTapRef.current &&
          lastTapRef.current.id === item.id &&
          now - lastTapRef.current.time < 320
        ) {
          lastTapRef.current = null
          onOpenLightbox(item)
          return
        }
        lastTapRef.current = { id: item.id, time: now }
      }

      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (activePointersRef.current.size >= 2) {
        return
      }

      let nextSelected: Set<string>
      if (e.shiftKey) {
        nextSelected = new Set(selectedIds)
        if (nextSelected.has(item.id)) {
          nextSelected.delete(item.id)
          onSelectChange(nextSelected)
          return
        } else {
          nextSelected.add(item.id)
        }
      } else if (selectedIds.has(item.id)) {
        nextSelected = new Set(selectedIds)
      } else {
        nextSelected = new Set([item.id])
      }

      onSelectChange(nextSelected)

      const world = screenToWorld(e.clientX, e.clientY)
      interactionRef.current = {
        type: 'drag',
        startWorldX: world.x,
        startWorldY: world.y,
        initialGroups: latestGroupsRef.current,
        initialItems: latestItemsRef.current,
        dragIds: nextSelected,
        moved: false,
      }
    },
    [isSpaceDown, onOpenLightbox, onSelectChange, screenToWorld, selectedIds],
  )

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent, corner: HandleCorner, bounds: Rect) => {
      e.stopPropagation()
      e.preventDefault()
      if (e.button !== 0) return

      const anchorX =
        corner === 'nw' || corner === 'sw' ? bounds.x + bounds.width : bounds.x
      const anchorY =
        corner === 'nw' || corner === 'ne' ? bounds.y + bounds.height : bounds.y

      stageRef.current?.setPointerCapture(e.pointerId)
      interactionRef.current = {
        type: 'resize',
        corner,
        anchorX,
        anchorY,
        initialBounds: bounds,
        initialGroups: latestGroupsRef.current,
        initialItems: latestItemsRef.current,
        resizeIds: new Set(selectedIds),
        moved: false,
      }
    },
    [selectedIds],
  )

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      }

      if (activePointersRef.current.size === 2 && pinchRef.current && stageRef.current) {
        const pts = Array.from(activePointersRef.current.values())
        const rect = stageRef.current.getBoundingClientRect()
        const curDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y))
        const curMidX = (pts[0].x + pts[1].x) / 2 - rect.left
        const curMidY = (pts[0].y + pts[1].y) / 2 - rect.top
        const { startDist, startMidX, startMidY, originVp } = pinchRef.current

        const nextZoom = Math.min(
          MAX_ZOOM,
          Math.max(MIN_ZOOM, originVp.zoom * (curDist / startDist)),
        )
        const ratio = nextZoom / originVp.zoom
        const dx = curMidX - startMidX
        const dy = curMidY - startMidY

        onViewportChange({
          x: startMidX - (startMidX - originVp.x) * ratio + dx,
          y: startMidY - (startMidY - originVp.y) * ratio + dy,
          zoom: nextZoom,
        })
        return
      }

      const state = interactionRef.current
      if (state.type === 'none') return

      if (state.type === 'pan') {
        const dx = e.clientX - state.startX
        const dy = e.clientY - state.startY
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) state.moved = true
        onViewportChange({
          ...state.originVp,
          x: state.originVp.x + dx,
          y: state.originVp.y + dy,
        })
        return
      }

      if (state.type === 'drag-group') {
        const world = screenToWorld(e.clientX, e.clientY)
        const dx = world.x - state.startWorldX
        const dy = world.y - state.startWorldY
        if (!state.moved) {
          if (Math.hypot(dx, dy) * viewportRef.current.zoom < 3) return
          state.moved = true
          try {
            stageRef.current?.setPointerCapture(e.pointerId)
          } catch {
            // Pointer may already be released
          }
        }
        const moved = moveGroupWithItems(
          state.initialGroups,
          state.initialItems,
          state.groupId,
          dx,
          dy,
        )
        onLiveChange(moved.groups, moved.items)
        return
      }

      if (state.type === 'drag') {
        const world = screenToWorld(e.clientX, e.clientY)
        const dx = world.x - state.startWorldX
        const dy = world.y - state.startWorldY
        if (!state.moved) {
          if (Math.hypot(dx, dy) * viewportRef.current.zoom < 3) {
            return
          }
          state.moved = true
          try {
            stageRef.current?.setPointerCapture(e.pointerId)
          } catch {
            // Pointer may already be released
          }
        }
        const nextItems = state.initialItems.map((it) =>
          state.dragIds.has(it.id)
            ? { ...it, x: Math.round(it.x + dx), y: Math.round(it.y + dy) }
            : it,
        )
        const nextGroups =
          state.initialGroups.length > 0
            ? fitGroupsBounds(state.initialGroups, nextItems, false)
            : state.initialGroups
        onLiveChange(nextGroups, nextItems)
        return
      }

      if (state.type === 'resize') {
        const world = screenToWorld(e.clientX, e.clientY)
        const rawW =
          state.corner === 'ne' || state.corner === 'se'
            ? world.x - state.anchorX
            : state.anchorX - world.x
        const rawH =
          state.corner === 'sw' || state.corner === 'se'
            ? world.y - state.anchorY
            : state.anchorY - world.y

        const scaleX = rawW / Math.max(1, state.initialBounds.width)
        const scaleY = rawH / Math.max(1, state.initialBounds.height)
        const minScale =
          48 / Math.max(1, Math.min(state.initialBounds.width, state.initialBounds.height))
        const scale = Math.max(minScale, Math.max(scaleX, scaleY))

        state.moved = true
        const nextItems = state.initialItems.map((it) => {
          if (!state.resizeIds.has(it.id)) return it
          const relX = it.x - state.anchorX
          const relY = it.y - state.anchorY
          return {
            ...it,
            x: Math.round(state.anchorX + relX * scale),
            y: Math.round(state.anchorY + relY * scale),
            width: Math.max(40, Math.round(it.width * scale)),
            height: Math.max(40, Math.round(it.height * scale)),
          }
        })
        const nextGroups =
          state.initialGroups.length > 0
            ? fitGroupsBounds(state.initialGroups, nextItems, false)
            : state.initialGroups
        onLiveChange(nextGroups, nextItems)
        return
      }

      if (state.type === 'marquee' && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect()
        state.currentScreenX = e.clientX - rect.left
        state.currentScreenY = e.clientY - rect.top

        const x = Math.min(state.startScreenX, state.currentScreenX)
        const y = Math.min(state.startScreenY, state.currentScreenY)
        const width = Math.abs(state.currentScreenX - state.startScreenX)
        const height = Math.abs(state.currentScreenY - state.startScreenY)

        setMarqueeRect({ x, y, width, height })

        const vp = viewportRef.current
        const wx1 = (x - vp.x) / vp.zoom
        const wy1 = (y - vp.y) / vp.zoom
        const wx2 = (x + width - vp.x) / vp.zoom
        const wy2 = (y + height - vp.y) / vp.zoom

        const hit = state.additive ? new Set(state.initialSelected) : new Set<string>()
        for (const it of latestItemsRef.current) {
          if (
            it.x < wx2 &&
            it.x + it.width > wx1 &&
            it.y < wy2 &&
            it.y + it.height > wy1
          ) {
            hit.add(it.id)
          }
        }
        onSelectChange(hit)
      }
    },
    [onLiveChange, onSelectChange, onViewportChange, screenToWorld],
  )

  const handleStagePointerUp = useCallback(
    (e: React.PointerEvent) => {
      activePointersRef.current.delete(e.pointerId)
      if (activePointersRef.current.size < 2) {
        pinchRef.current = null
      }

      const state = interactionRef.current
      interactionRef.current = { type: 'none' }
      setIsPanning(false)
      setMarqueeRect(null)

      if (
        (state.type === 'drag' || state.type === 'drag-group' || state.type === 'resize') &&
        state.moved
      ) {
        onCommitChange(
          { groups: state.initialGroups, items: state.initialItems },
          { groups: latestGroupsRef.current, items: latestItemsRef.current },
        )
      }
    },
    [onCommitChange],
  )

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      if (!isDragOver) setIsDragOver(true)
    },
    [isDragOver],
  )

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setIsDragOver(false)
  }, [])

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragOver(false)
      const files = Array.from(e.dataTransfer.files).filter((f) =>
        f.type.startsWith('image/'),
      )
      if (files.length === 0) return
      const world = screenToWorld(e.clientX, e.clientY)
      onDropFiles(files, { x: world.x, y: world.y })
    },
    [onDropFiles, screenToWorld],
  )

  const visibleItems = useMemo(() => {
    const buffer = 360 / Math.max(0.1, viewport.zoom)
    const minX = -viewport.x / viewport.zoom - buffer
    const minY = -viewport.y / viewport.zoom - buffer
    const maxX = (stageSize.width - viewport.x) / viewport.zoom + buffer
    const maxY = (stageSize.height - viewport.y) / viewport.zoom + buffer

    return items.filter(
      (it) =>
        it.x + it.width >= minX &&
        it.x <= maxX &&
        it.y + it.height >= minY &&
        it.y <= maxY,
    )
  }, [items, stageSize.height, stageSize.width, viewport.x, viewport.y, viewport.zoom])

  const selectedItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds],
  )

  const selectionBounds = useMemo(
    () => getItemsBounds(selectedItems),
    [selectedItems],
  )

  const groupMemberCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const it of items) {
      if (it.groupId) counts.set(it.groupId, (counts.get(it.groupId) ?? 0) + 1)
    }
    return counts
  }, [items])

  const commitGroupRename = () => {
    if (editingGroupId && groupTitleDraft.trim()) {
      onRenameGroup(editingGroupId, groupTitleDraft.trim())
    }
    setEditingGroupId(null)
  }

  return (
    <div
      ref={stageRef}
      id="canvas-stage"
      className={`canvas-stage${isPanning ? ' is-panning' : ''}${
        isSpaceDown && !isPanning ? ' is-space-down' : ''
      }`}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Transformed Infinite World */}
      <div
        className="canvas-world"
        style={{
          transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
        }}
      >
        {/* Minimalist Section Groups Layer (behind images) */}
        {groups.map((group) => {
          const isEditing = editingGroupId === group.id
          const count = groupMemberCounts.get(group.id) ?? 0
          return (
            <div
              key={group.id}
              className={`canvas-group${isAnimatingLayout ? ' is-animating' : ''}`}
              data-group-id={group.id}
              style={{
                transform: `translate3d(${group.x}px, ${group.y}px, 0)`,
                width: `${group.width}px`,
                height: `${group.height}px`,
              }}
            >
              <div
                className="canvas-group-header"
                onPointerDown={(e) => handleGroupHeaderPointerDown(e, group)}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  setEditingGroupId(group.id)
                  setGroupTitleDraft(group.title)
                }}
              >
                {isEditing ? (
                  <input
                    className="canvas-group-input"
                    value={groupTitleDraft}
                    autoFocus
                    onChange={(e) => setGroupTitleDraft(e.target.value)}
                    onBlur={commitGroupRename}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === 'Enter') commitGroupRename()
                      if (e.key === 'Escape') setEditingGroupId(null)
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  />
                ) : (
                  <>
                    <span className="canvas-group-title">{group.title}</span>
                    <span className="canvas-group-count">{count}</span>
                  </>
                )}
              </div>
            </div>
          )
        })}

        {/* Reference Images Layer */}
        {visibleItems.map((item) => (
          <CanvasImageNode
            key={item.id}
            item={item}
            zoom={viewport.zoom}
            isAnimating={isAnimatingLayout}
            onPointerDown={handleItemPointerDown}
            onOpenLightbox={onOpenLightbox}
          />
        ))}
      </div>

      {/* Screen-space Crisp Selection & Handles Overlay */}
      <div className="canvas-overlay">
        {selectedItems.map((item) => {
          const left = item.x * viewport.zoom + viewport.x
          const top = item.y * viewport.zoom + viewport.y
          const width = item.width * viewport.zoom
          const height = item.height * viewport.zoom
          return (
            <div
              key={item.id}
              className="selection-frame"
              style={{ left, top, width, height }}
            />
          )
        })}

        {selectionBounds && (
          <>
            {selectedItems.length > 1 && (
              <div
                className="selection-group-frame"
                style={{
                  left: selectionBounds.x * viewport.zoom + viewport.x,
                  top: selectionBounds.y * viewport.zoom + viewport.y,
                  width: selectionBounds.width * viewport.zoom,
                  height: selectionBounds.height * viewport.zoom,
                }}
              />
            )}

            {(
              [
                ['nw', selectionBounds.x, selectionBounds.y],
                ['ne', selectionBounds.x + selectionBounds.width, selectionBounds.y],
                ['sw', selectionBounds.x, selectionBounds.y + selectionBounds.height],
                [
                  'se',
                  selectionBounds.x + selectionBounds.width,
                  selectionBounds.y + selectionBounds.height,
                ],
              ] as Array<[HandleCorner, number, number]>
            ).map(([corner, wx, wy]) => (
              <div
                key={corner}
                className={`resize-handle resize-handle--${corner}`}
                style={{
                  left: wx * viewport.zoom + viewport.x,
                  top: wy * viewport.zoom + viewport.y,
                }}
                onPointerDown={(e) =>
                  handleResizePointerDown(e, corner, selectionBounds)
                }
              />
            ))}
          </>
        )}

        {marqueeRect && marqueeRect.width > 2 && marqueeRect.height > 2 && (
          <div
            className="marquee-box"
            style={{
              left: marqueeRect.x,
              top: marqueeRect.y,
              width: marqueeRect.width,
              height: marqueeRect.height,
            }}
          />
        )}
      </div>

      {/* Minimalist Empty Hint */}
      {items.length === 0 && (
        <div className="empty-canvas-hint">
          <div className="empty-canvas-icon">
            <ImagePlus />
          </div>
          <div className="empty-canvas-keys">
            <span>Kéo thả ảnh</span>
            <span>·</span>
            <span className="kbd">Ctrl V</span>
            <span>dán nhanh</span>
          </div>
        </div>
      )}

      {/* Drag-over Drop Overlay */}
      {isDragOver && (
        <div className="drop-overlay">
          <Upload />
          <span>Thả ảnh để thêm vào board</span>
        </div>
      )}
    </div>
  )
}
