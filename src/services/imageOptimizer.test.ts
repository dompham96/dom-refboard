import { describe, expect, it } from 'vitest'
import {
  computeInitialDisplaySize,
  decideImageOptimization,
} from './imageOptimizer'

describe('imageOptimizer decisions', () => {
  it('preserves animated GIFs untouched', () => {
    const res = decideImageOptimization('image/gif', 800, 600, 'balanced')
    expect(res.shouldCompress).toBe(false)
    expect(res.reason).toBe('gif-passthrough')
  })

  it('preserves small PNG pixel art (<= 512px) losslessly and marks isPixelArt', () => {
    const res = decideImageOptimization('image/png', 128, 128, 'balanced')
    expect(res.shouldCompress).toBe(false)
    expect(res.isPixelArt).toBe(true)
    expect(res.reason).toBe('pixel-art-lossless')
  })

  it('resizes large illustrations to 1920px max under balanced preset preserving aspect ratio', () => {
    const res = decideImageOptimization('image/png', 3840, 2160, 'balanced')
    expect(res.shouldCompress).toBe(true)
    expect(res.isPixelArt).toBe(false)
    expect(res.targetWidth).toBe(1920)
    expect(res.targetHeight).toBe(1080)
    expect(res.reason).toBe('smart-webp')
  })

  it('respects original preset without compression', () => {
    const res = decideImageOptimization('image/jpeg', 4000, 3000, 'original')
    expect(res.shouldCompress).toBe(false)
    expect(res.targetWidth).toBe(4000)
    expect(res.targetHeight).toBe(3000)
    expect(res.reason).toBe('original-preset')
  })

  it('computes readable initial display size for tiny pixel art and giant photos', () => {
    const tiny = computeInitialDisplaySize(64, 64, false)
    expect(tiny.width).toBeGreaterThanOrEqual(128)
    expect(tiny.height).toBe(tiny.width)

    const huge = computeInitialDisplaySize(4000, 2000, false)
    expect(huge.width).toBe(320)
    expect(huge.height).toBe(160)

    const cropped = computeInitialDisplaySize(4000, 2000, true)
    expect(cropped.width).toBe(260)
    expect(cropped.height).toBe(260)
  })
})
