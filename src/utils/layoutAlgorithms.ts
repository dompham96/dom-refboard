import type { CanvasGroup, CanvasImageItem } from '../types/board'

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
export type DistributeMode = 'horizontal' | 'vertical'
export type NormalizeMode = 'width' | 'height' | 'square'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export const GROUP_PAD_X = 22
export const GROUP_PAD_TOP = 42
export const GROUP_PAD_BOTTOM = 22

export function getItemsBounds(items: CanvasImageItem[]): Rect | null {
  if (items.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const item of items) {
    if (item.x < minX) minX = item.x
    if (item.y < minY) minY = item.y
    if (item.x + item.width > maxX) maxX = item.x + item.width
    if (item.y + item.height > maxY) maxY = item.y + item.height
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  }
}

export function computeGroupRect(memberItems: CanvasImageItem[]): Rect | null {
  const b = getItemsBounds(memberItems)
  if (!b) return null
  return {
    x: Math.round(b.x - GROUP_PAD_X),
    y: Math.round(b.y - GROUP_PAD_TOP),
    width: Math.round(b.width + GROUP_PAD_X * 2),
    height: Math.round(b.height + GROUP_PAD_TOP + GROUP_PAD_BOTTOM),
  }
}

/**
 * Create a minimalist section group wrapping the selected items.
 * Automatically prunes any old groups left empty.
 */
export function createGroupFromItems(
  groups: CanvasGroup[],
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  title: string,
  groupId?: string,
): { groups: CanvasGroup[]; items: CanvasImageItem[]; createdGroup: CanvasGroup | null } {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length === 0) {
    return { groups, items, createdGroup: null }
  }

  const rect = computeGroupRect(selected)!
  const id =
    groupId ??
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `grp_${Date.now()}_${Math.random().toString(16).slice(2)}`)

  const createdGroup: CanvasGroup = {
    id,
    title,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  }

  const nextItems = items.map((it) =>
    selectedIds.has(it.id) ? { ...it, groupId: id } : it,
  )

  const nextGroups = fitGroupsBounds([...groups, createdGroup], nextItems)
  return { groups: nextGroups, items: nextItems, createdGroup }
}

/**
 * Recompute bounding boxes of all groups (or specified group IDs) so group frames
 * stay cleanly fitted around their member items, removing any empty groups.
 */
export function fitGroupsBounds(
  groups: CanvasGroup[],
  items: CanvasImageItem[],
  pruneEmpty = true,
): CanvasGroup[] {
  const result: CanvasGroup[] = []
  for (const group of groups) {
    const members = items.filter((it) => it.groupId === group.id)
    if (members.length === 0) {
      if (!pruneEmpty) result.push(group)
      continue
    }
    const rect = computeGroupRect(members)!
    result.push({
      ...group,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    })
  }
  return result
}

/**
 * Detach target items from their group(s) and remove any groups left empty.
 */
export function ungroupItems(
  groups: CanvasGroup[],
  items: CanvasImageItem[],
  targetIds: Set<string>,
): { groups: CanvasGroup[]; items: CanvasImageItem[] } {
  const nextItems = items.map((it) => {
    if (!targetIds.has(it.id) || !it.groupId) return it
    const copy = { ...it }
    delete copy.groupId
    return copy
  })
  const nextGroups = fitGroupsBounds(groups, nextItems, true)
  return { groups: nextGroups, items: nextItems }
}

/**
 * Move a group and all its member items together by (dx, dy).
 */
export function moveGroupWithItems(
  groups: CanvasGroup[],
  items: CanvasImageItem[],
  groupId: string,
  dx: number,
  dy: number,
): { groups: CanvasGroup[]; items: CanvasImageItem[] } {
  const rdx = Math.round(dx)
  const rdy = Math.round(dy)
  return {
    groups: groups.map((g) =>
      g.id === groupId ? { ...g, x: g.x + rdx, y: g.y + rdy } : g,
    ),
    items: items.map((it) =>
      it.groupId === groupId ? { ...it, x: it.x + rdx, y: it.y + rdy } : it,
    ),
  }
}

/**
 * Non-destructive Square Crop toggle.
 * Keeps the image centered and preserves visual scale cleanly.
 * When turned OFF, restores exact original natural aspect ratio.
 */
export function applySquareCrop(
  items: CanvasImageItem[],
  targetIds: Set<string>,
  enable: boolean,
): CanvasImageItem[] {
  return items.map((item) => {
    if (!targetIds.has(item.id)) return item
    if (item.cropSquare === enable) return item

    const cx = item.x + item.width / 2
    const cy = item.y + item.height / 2

    if (enable) {
      // Use geometric mean of current display sides so square feels optically balanced
      const side = Math.max(48, Math.round(Math.sqrt(item.width * item.height)))
      return {
        ...item,
        cropSquare: true,
        width: side,
        height: side,
        x: Math.round(cx - side / 2),
        y: Math.round(cy - side / 2),
      }
    } else {
      // Restore exact original aspect ratio preserving visual area
      const ratio = item.naturalWidth / Math.max(1, item.naturalHeight)
      const area = item.width * item.height
      const newHeight = Math.max(48, Math.round(Math.sqrt(area / ratio)))
      const newWidth = Math.max(48, Math.round(newHeight * ratio))
      return {
        ...item,
        cropSquare: false,
        width: newWidth,
        height: newHeight,
        x: Math.round(cx - newWidth / 2),
        y: Math.round(cy - newHeight / 2),
      }
    }
  })
}

/**
 * Align selected items along one of 6 edges/axes.
 */
export function alignItems(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  mode: AlignMode,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length < 2) return items

  const bounds = getItemsBounds(selected)!
  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2

  return items.map((item) => {
    if (!selectedIds.has(item.id)) return item
    switch (mode) {
      case 'left':
        return { ...item, x: Math.round(bounds.x) }
      case 'centerX':
        return { ...item, x: Math.round(centerX - item.width / 2) }
      case 'right':
        return { ...item, x: Math.round(bounds.x + bounds.width - item.width) }
      case 'top':
        return { ...item, y: Math.round(bounds.y) }
      case 'centerY':
        return { ...item, y: Math.round(centerY - item.height / 2) }
      case 'bottom':
        return { ...item, y: Math.round(bounds.y + bounds.height - item.height) }
    }
  })
}

/**
 * Distribute 3+ selected items evenly between the outermost two items.
 */
export function distributeItems(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  mode: DistributeMode,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length < 3) return items

  const sorted = [...selected].sort((a, b) =>
    mode === 'horizontal' ? a.x - b.x : a.y - b.y,
  )

  const positions = new Map<string, { x: number; y: number }>()

  if (mode === 'horizontal') {
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const totalSpan = last.x + last.width - first.x
    const totalItemWidth = sorted.reduce((acc, it) => acc + it.width, 0)
    const gap = (totalSpan - totalItemWidth) / (sorted.length - 1)

    let cursor = first.x
    for (const item of sorted) {
      positions.set(item.id, { x: Math.round(cursor), y: item.y })
      cursor += item.width + gap
    }
  } else {
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const totalSpan = last.y + last.height - first.y
    const totalItemHeight = sorted.reduce((acc, it) => acc + it.height, 0)
    const gap = (totalSpan - totalItemHeight) / (sorted.length - 1)

    let cursor = first.y
    for (const item of sorted) {
      positions.set(item.id, { x: item.x, y: Math.round(cursor) })
      cursor += item.height + gap
    }
  }

  return items.map((item) => {
    const next = positions.get(item.id)
    return next ? { ...item, x: next.x, y: next.y } : item
  })
}

/**
 * Auto-scale selected items to a unified size:
 * - width: average width (respecting aspect ratio or 1:1 if cropped)
 * - height: average height (respecting aspect ratio or 1:1 if cropped)
 * - square: uniform square side (turns on non-destructive square crop cleanly)
 */
export function normalizeSizeItems(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  mode: NormalizeMode,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length === 0) return items

  const avgWidth = Math.max(
    80,
    Math.round(selected.reduce((s, it) => s + it.width, 0) / selected.length),
  )
  const avgHeight = Math.max(
    80,
    Math.round(selected.reduce((s, it) => s + it.height, 0) / selected.length),
  )
  const avgSide = Math.max(80, Math.round((avgWidth + avgHeight) / 2))

  return items.map((item) => {
    if (!selectedIds.has(item.id)) return item
    const cx = item.x + item.width / 2
    const cy = item.y + item.height / 2
    const ratio = item.cropSquare
      ? 1
      : item.naturalWidth / Math.max(1, item.naturalHeight)

    if (mode === 'square') {
      return {
        ...item,
        cropSquare: true,
        width: avgSide,
        height: avgSide,
        x: Math.round(cx - avgSide / 2),
        y: Math.round(cy - avgSide / 2),
      }
    }

    if (mode === 'width') {
      const nextW = avgWidth
      const nextH = Math.max(48, Math.round(nextW / ratio))
      return {
        ...item,
        width: nextW,
        height: nextH,
        x: Math.round(cx - nextW / 2),
        y: Math.round(cy - nextH / 2),
      }
    }

    // height
    const nextH = avgHeight
    const nextW = Math.max(48, Math.round(nextH * ratio))
    return {
      ...item,
      width: nextW,
      height: nextH,
      x: Math.round(cx - nextW / 2),
      y: Math.round(cy - nextH / 2),
    }
  })
}

/**
 * Arrange items into a single clean horizontal row.
 */
export function arrangeRow(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  gap = 16,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length < 2) return items

  const bounds = getItemsBounds(selected)!
  const sorted = [...selected].sort((a, b) => a.x - b.x || a.y - b.y)
  const maxHeight = Math.max(...sorted.map((i) => i.height))

  const nextMap = new Map<string, { x: number; y: number }>()
  let cursorX = bounds.x
  for (const item of sorted) {
    nextMap.set(item.id, {
      x: Math.round(cursorX),
      y: Math.round(bounds.y + (maxHeight - item.height) / 2),
    })
    cursorX += item.width + gap
  }

  return items.map((item) => {
    const pos = nextMap.get(item.id)
    return pos ? { ...item, ...pos } : item
  })
}

/**
 * Arrange items into a single clean vertical column.
 */
export function arrangeColumn(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  gap = 16,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length < 2) return items

  const bounds = getItemsBounds(selected)!
  const sorted = [...selected].sort((a, b) => a.y - b.y || a.x - b.x)
  const maxWidth = Math.max(...sorted.map((i) => i.width))

  const nextMap = new Map<string, { x: number; y: number }>()
  let cursorY = bounds.y
  for (const item of sorted) {
    nextMap.set(item.id, {
      x: Math.round(bounds.x + (maxWidth - item.width) / 2),
      y: Math.round(cursorY),
    })
    cursorY += item.height + gap
  }

  return items.map((item) => {
    const pos = nextMap.get(item.id)
    return pos ? { ...item, ...pos } : item
  })
}

/**
 * Arrange selected items into a neat balanced grid preserving reading order.
 */
export function arrangeGrid(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  gap = 16,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length < 2) return items

  const bounds = getItemsBounds(selected)!
  const sorted = [...selected].sort((a, b) => a.y - b.y || a.x - b.x)
  const cols = Math.ceil(Math.sqrt(sorted.length))

  const colWidths = new Array<number>(cols).fill(0)
  const rows = Math.ceil(sorted.length / cols)
  const rowHeights = new Array<number>(rows).fill(0)

  sorted.forEach((item, idx) => {
    const r = Math.floor(idx / cols)
    const c = idx % cols
    colWidths[c] = Math.max(colWidths[c], item.width)
    rowHeights[r] = Math.max(rowHeights[r], item.height)
  })

  const colOffsets: number[] = []
  let accX = bounds.x
  for (let c = 0; c < cols; c++) {
    colOffsets[c] = accX
    accX += colWidths[c] + gap
  }

  const rowOffsets: number[] = []
  let accY = bounds.y
  for (let r = 0; r < rows; r++) {
    rowOffsets[r] = accY
    accY += rowHeights[r] + gap
  }

  const nextMap = new Map<string, { x: number; y: number }>()
  sorted.forEach((item, idx) => {
    const r = Math.floor(idx / cols)
    const c = idx % cols
    nextMap.set(item.id, {
      x: Math.round(colOffsets[c] + (colWidths[c] - item.width) / 2),
      y: Math.round(rowOffsets[r] + (rowHeights[r] - item.height) / 2),
    })
  })

  return items.map((item) => {
    const pos = nextMap.get(item.id)
    return pos ? { ...item, ...pos } : item
  })
}

/**
 * PureRef-inspired Optimal Pack:
 * 2D MaxRects-style tight packing that places varying aspect ratios into a
 * compact, balanced cluster with guaranteed zero overlap and uniform gap.
 */
export function optimalPackItems(
  items: CanvasImageItem[],
  selectedIds: Set<string>,
  gap = 12,
): CanvasImageItem[] {
  const selected = items.filter((i) => selectedIds.has(i.id))
  if (selected.length < 2) return items

  const bounds = getItemsBounds(selected)!

  // Sort tallest/largest first for tightest 2D packing
  const sorted = [...selected].sort(
    (a, b) =>
      Math.max(b.height, b.width) - Math.max(a.height, a.width) ||
      b.width * b.height - a.width * a.height,
  )

  const totalArea = sorted.reduce(
    (sum, item) => sum + (item.width + gap) * (item.height + gap),
    0,
  )
  const maxItemW = Math.max(...sorted.map((i) => i.width + gap))
  // Aim for a pleasant ~4:3 horizontal cluster aspect ratio
  const targetWidth = Math.max(maxItemW, Math.ceil(Math.sqrt(totalArea * 1.35)))

  // Maintain list of free rectangles (MaxRects Best Short Side Fit)
  const freeRects: Rect[] = [{ x: 0, y: 0, width: targetWidth, height: 1e7 }]
  const placed = new Map<string, { x: number; y: number }>()

  for (const item of sorted) {
    const w = item.width + gap
    const h = item.height + gap

    let bestIdx = -1
    let bestY = Infinity
    let bestX = Infinity

    for (let i = 0; i < freeRects.length; i++) {
      const fr = freeRects[i]
      if (w <= fr.width && h <= fr.height) {
        // Prefer lowest Y, then leftmost X (Bottom-Left skyline fill)
        if (fr.y < bestY || (fr.y === bestY && fr.x < bestX)) {
          bestY = fr.y
          bestX = fr.x
          bestIdx = i
        }
      }
    }

    if (bestIdx === -1) {
      let maxY = 0
      for (const it of sorted) {
        const p = placed.get(it.id)
        if (p) maxY = Math.max(maxY, p.y + it.height + gap)
      }
      bestX = 0
      bestY = maxY
    }

    const usedRect: Rect = { x: bestX, y: bestY, width: w, height: h }
    placed.set(item.id, {
      x: Math.round(bounds.x + bestX),
      y: Math.round(bounds.y + bestY),
    })

    const nextFree: Rect[] = []
    for (const fr of freeRects) {
      if (!rectsOverlap(fr, usedRect)) {
        nextFree.push(fr)
        continue
      }
      if (usedRect.x > fr.x && usedRect.x < fr.x + fr.width) {
        nextFree.push({
          x: fr.x,
          y: fr.y,
          width: usedRect.x - fr.x,
          height: fr.height,
        })
      }
      if (usedRect.x + usedRect.width < fr.x + fr.width) {
        nextFree.push({
          x: usedRect.x + usedRect.width,
          y: fr.y,
          width: fr.x + fr.width - (usedRect.x + usedRect.width),
          height: fr.height,
        })
      }
      if (usedRect.y > fr.y && usedRect.y < fr.y + fr.height) {
        nextFree.push({
          x: fr.x,
          y: fr.y,
          width: fr.width,
          height: usedRect.y - fr.y,
        })
      }
      if (usedRect.y + usedRect.height < fr.y + fr.height) {
        nextFree.push({
          x: fr.x,
          y: usedRect.y + usedRect.height,
          width: fr.width,
          height: fr.y + fr.height - (usedRect.y + usedRect.height),
        })
      }
    }

    freeRects.length = 0
    for (let i = 0; i < nextFree.length; i++) {
      let contained = false
      for (let j = 0; j < nextFree.length; j++) {
        if (i !== j && rectContains(nextFree[j], nextFree[i])) {
          contained = true
          break
        }
      }
      if (!contained && nextFree[i].width > 1 && nextFree[i].height > 1) {
        freeRects.push(nextFree[i])
      }
    }
  }

  return items.map((item) => {
    const pos = placed.get(item.id)
    return pos ? { ...item, x: pos.x, y: pos.y } : item
  })
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  )
}
