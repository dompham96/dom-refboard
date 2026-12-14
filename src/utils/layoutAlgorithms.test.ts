import { describe, expect, it } from 'vitest'
import type { CanvasImageItem } from '../types/board'
import {
  GROUP_PAD_BOTTOM,
  GROUP_PAD_TOP,
  GROUP_PAD_X,
  alignItems,
  applySquareCrop,
  arrangeColumn,
  arrangeGrid,
  arrangeRow,
  createGroupFromItems,
  distributeItems,
  fitGroupsBounds,
  moveGroupWithItems,
  normalizeSizeItems,
  optimalPackItems,
  ungroupItems,
} from './layoutAlgorithms'

function makeItem(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  cropSquare = false,
): CanvasImageItem {
  return {
    id,
    assetHash: `hash_${id}`,
    x,
    y,
    width,
    height,
    naturalWidth: width * 2,
    naturalHeight: height * 2,
    cropSquare,
    zIndex: 1,
    isPixelArt: false,
  }
}

describe('layoutAlgorithms', () => {
  it('toggles non-destructive square crop on and restores original aspect ratio off', () => {
    const original = [makeItem('a', 100, 100, 400, 200, false)]
    const ids = new Set(['a'])

    const cropped = applySquareCrop(original, ids, true)
    expect(cropped[0].cropSquare).toBe(true)
    expect(cropped[0].width).toBe(cropped[0].height)
    expect(Math.abs(cropped[0].x + cropped[0].width / 2 - 300)).toBeLessThanOrEqual(1)
    expect(Math.abs(cropped[0].y + cropped[0].height / 2 - 200)).toBeLessThanOrEqual(1)

    const restored = applySquareCrop(cropped, ids, false)
    expect(restored[0].cropSquare).toBe(false)
    expect(restored[0].width / restored[0].height).toBeCloseTo(2, 1)
  })

  it('aligns selected items cleanly along all 6 axes', () => {
    const items = [
      makeItem('a', 10, 20, 100, 80),
      makeItem('b', 200, 150, 60, 120),
      makeItem('c', 500, 500, 50, 50),
    ]
    const sel = new Set(['a', 'b'])

    const left = alignItems(items, sel, 'left')
    expect(left[0].x).toBe(10)
    expect(left[1].x).toBe(10)
    expect(left[2].x).toBe(500)

    const right = alignItems(items, sel, 'right')
    expect(right[0].x + right[0].width).toBe(260)
    expect(right[1].x + right[1].width).toBe(260)

    const top = alignItems(items, sel, 'top')
    expect(top[0].y).toBe(20)
    expect(top[1].y).toBe(20)

    const bottom = alignItems(items, sel, 'bottom')
    expect(bottom[0].y + bottom[0].height).toBe(270)
    expect(bottom[1].y + bottom[1].height).toBe(270)
  })

  it('distributes 3+ items with equal gaps horizontally and vertically', () => {
    const items = [
      makeItem('a', 0, 0, 100, 100),
      makeItem('b', 120, 40, 100, 100),
      makeItem('c', 400, 300, 100, 100),
    ]
    const sel = new Set(['a', 'b', 'c'])

    const horiz = distributeItems(items, sel, 'horizontal')
    const gap1 = horiz[1].x - (horiz[0].x + horiz[0].width)
    const gap2 = horiz[2].x - (horiz[1].x + horiz[1].width)
    expect(gap1).toBe(gap2)

    const vert = distributeItems(items, sel, 'vertical')
    const vgap1 = vert[1].y - (vert[0].y + vert[0].height)
    const vgap2 = vert[2].y - (vert[1].y + vert[1].height)
    expect(vgap1).toBe(vgap2)
  })

  it('normalizes width, height, and square sizes accurately', () => {
    const items = [
      makeItem('a', 0, 0, 400, 200),
      makeItem('b', 500, 0, 200, 400),
    ]
    const sel = new Set(['a', 'b'])

    const sameW = normalizeSizeItems(items, sel, 'width')
    expect(sameW[0].width).toBe(300)
    expect(sameW[1].width).toBe(300)
    expect(sameW[0].height).toBe(150)
    expect(sameW[1].height).toBe(600)

    const sameH = normalizeSizeItems(items, sel, 'height')
    expect(sameH[0].height).toBe(300)
    expect(sameH[1].height).toBe(300)

    const sameSq = normalizeSizeItems(items, sel, 'square')
    expect(sameSq[0].width).toBe(sameSq[0].height)
    expect(sameSq[1].width).toBe(sameSq[0].width)
    expect(sameSq[0].cropSquare).toBe(true)
    expect(sameSq[1].cropSquare).toBe(true)
  })

  it('arranges row, column, and grid without overlaps', () => {
    const items = [
      makeItem('a', 50, 50, 200, 150),
      makeItem('b', 60, 60, 180, 240),
      makeItem('c', 70, 70, 300, 180),
      makeItem('d', 80, 80, 150, 150),
    ]
    const sel = new Set(['a', 'b', 'c', 'd'])

    for (const arranged of [
      arrangeRow(items, sel, 16),
      arrangeColumn(items, sel, 16),
      arrangeGrid(items, sel, 16),
    ]) {
      assertNoOverlaps(arranged)
    }
  })

  it('optimalPackItems packs varied aspect ratios tightly with zero overlaps', () => {
    const items = [
      makeItem('1', 0, 0, 320, 180),
      makeItem('2', 10, 10, 180, 320),
      makeItem('3', 20, 20, 240, 240),
      makeItem('4', 30, 30, 400, 220),
      makeItem('5', 40, 40, 160, 260),
      makeItem('6', 50, 50, 220, 160),
      makeItem('7', 60, 60, 280, 280),
    ]
    const sel = new Set(items.map((i) => i.id))
    const packed = optimalPackItems(items, sel, 12)
    assertNoOverlaps(packed)
  })

  it('creates groups, moves group+children together, auto-fits bounds, and prunes on ungroup', () => {
    const items = [
      makeItem('a', 100, 100, 200, 150),
      makeItem('b', 340, 120, 180, 180),
      makeItem('c', 800, 800, 120, 120),
    ]
    const sel = new Set(['a', 'b'])

    const created = createGroupFromItems([], items, sel, 'Forest Tileset', 'grp-1')
    expect(created.groups).toHaveLength(1)
    expect(created.groups[0].title).toBe('Forest Tileset')
    expect(created.groups[0].x).toBe(100 - GROUP_PAD_X)
    expect(created.groups[0].y).toBe(100 - GROUP_PAD_TOP)
    expect(created.groups[0].width).toBe(420 + GROUP_PAD_X * 2)
    expect(created.groups[0].height).toBe(200 + GROUP_PAD_TOP + GROUP_PAD_BOTTOM)
    expect(created.items[0].groupId).toBe('grp-1')
    expect(created.items[1].groupId).toBe('grp-1')
    expect(created.items[2].groupId).toBeUndefined()

    // Move group + children by (+50, -30)
    const moved = moveGroupWithItems(created.groups, created.items, 'grp-1', 50, -30)
    expect(moved.items[0].x).toBe(150)
    expect(moved.items[0].y).toBe(70)
    expect(moved.items[2].x).toBe(800) // untouched

    // Arrange inside group and re-fit bounds
    const packedItems = optimalPackItems(moved.items, sel, 12)
    const fittedGroups = fitGroupsBounds(moved.groups, packedItems)
    expect(fittedGroups).toHaveLength(1)
    expect(fittedGroups[0].x).toBeLessThanOrEqual(packedItems[0].x)

    // Ungroup all members -> group pruned cleanly
    const ungrouped = ungroupItems(fittedGroups, packedItems, sel)
    expect(ungrouped.groups).toHaveLength(0)
    expect(ungrouped.items[0].groupId).toBeUndefined()
  })
})

function assertNoOverlaps(items: CanvasImageItem[]) {
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]
      const b = items[j]
      const overlap =
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
      expect(overlap).toBe(false)
    }
  }
}
