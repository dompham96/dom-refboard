import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Cloud,
  Crop,
  Maximize,
  Moon,
  PanelLeft,
  Plus,
  Redo2,
  Settings,
  Sun,
  Undo2,
} from 'lucide-react'
import { BoardsSidebar } from './components/BoardsSidebar'
import { CanvasStage } from './components/CanvasStage'
import { FloatingActionDock } from './components/FloatingActionDock'
import { LightboxModal } from './components/LightboxModal'
import { SettingsModal } from './components/SettingsModal'
import {
  assetUrlCache,
  deleteBoardRecord,
  getAsset,
  getDefaultSettings,
  listBoards,
  loadActiveBoardId,
  loadSettings,
  putAsset,
  putBoard,
  saveActiveBoardId,
  saveSettings,
} from './services/db'
import { driveSync } from './services/driveSync'
import {
  computeInitialDisplaySize,
  formatBytes,
  processIncomingImage,
} from './services/imageOptimizer'
import type {
  AppSettings,
  BoardData,
  CanvasGroup,
  CanvasImageItem,
  SyncStatus,
  ViewportState,
} from './types/board'
import {
  alignItems,
  applySquareCrop,
  arrangeColumn,
  arrangeGrid,
  arrangeRow,
  createGroupFromItems,
  distributeItems,
  fitGroupsBounds,
  normalizeSizeItems,
  optimalPackItems,
  ungroupItems,
  type AlignMode,
  type DistributeMode,
  type NormalizeMode,
} from './utils/layoutAlgorithms'

const MAX_HISTORY = 50

interface BoardSnapshot {
  groups: CanvasGroup[]
  items: CanvasImageItem[]
}

function normalizeBoard(board: BoardData): BoardData {
  return {
    ...board,
    groups: board.groups ?? [],
    items: board.items ?? [],
  }
}

function createBlankBoard(name: string): BoardData {
  const now = Date.now()
  return {
    id: crypto.randomUUID
      ? crypto.randomUUID()
      : `b_${now}_${Math.random().toString(16).slice(2)}`,
    name,
    createdAt: now,
    updatedAt: now,
    rev: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    boardSquareCrop: false,
    groups: [],
    items: [],
    dirty: true,
  }
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => getDefaultSettings())
  const [boards, setBoards] = useState<BoardData[]>([])
  const [activeBoardId, setActiveBoardId] = useState<string>('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [lightboxId, setLightboxId] = useState<string | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local')
  const [isAnimatingLayout, setIsAnimatingLayout] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  // Undo / Redo stacks for active board (tracks both groups & items)
  const [undoStack, setUndoStack] = useState<BoardSnapshot[]>([])
  const [redoStack, setRedoStack] = useState<BoardSnapshot[]>([])

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const animTimerRef = useRef<number | null>(null)
  const vpSaveTimerRef = useRef<number | null>(null)
  const autoSyncTimerRef = useRef<number | null>(null)
  const lastFocusPullRef = useRef<number>(0)
  const spaceTapStateRef = useRef<{ downAt: number; panned: boolean } | null>(null)

  const notify = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400)
  }, [])

  const triggerLayoutAnimation = useCallback(() => {
    setIsAnimatingLayout(true)
    if (animTimerRef.current) window.clearTimeout(animTimerRef.current)
    animTimerRef.current = window.setTimeout(() => setIsAnimatingLayout(false), 230)
  }, [])

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? boards[0] ?? null,
    [boards, activeBoardId],
  )

  const activeBoardRef = useRef(activeBoard)
  const settingsRef = useRef(settings)
  useEffect(() => {
    activeBoardRef.current = activeBoard
  }, [activeBoard])
  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme)
  }, [settings.theme])

  // Reload helper (after local backup import)
  const reloadFromDB = useCallback(async () => {
    const [loadedSettings, loadedBoardsRaw, savedActiveId] = await Promise.all([
      loadSettings(),
      listBoards(),
      loadActiveBoardId(),
    ])
    const loadedBoards = loadedBoardsRaw.map(normalizeBoard)
    setSettings(loadedSettings)

    if (loadedBoards.length === 0) {
      const initial = createBlankBoard('Board 1')
      await putBoard(initial)
      await saveActiveBoardId(initial.id)
      setBoards([initial])
      setActiveBoardId(initial.id)
    } else {
      setBoards(loadedBoards)
      const exists = loadedBoards.some((b) => b.id === savedActiveId)
      const nextId = exists && savedActiveId ? savedActiveId : loadedBoards[0].id
      setActiveBoardId(nextId)
    }
    setReady(true)
  }, [])

  // Initial hydration from IndexedDB
  useEffect(() => {
    let cancelled = false
    Promise.all([loadSettings(), listBoards(), loadActiveBoardId()]).then(
      async ([loadedSettings, loadedBoardsRaw, savedActiveId]) => {
        if (cancelled) return
        const loadedBoards = loadedBoardsRaw.map(normalizeBoard)
        setSettings(loadedSettings)
        if (loadedBoards.length === 0) {
          const initial = createBlankBoard('Board 1')
          await putBoard(initial)
          await saveActiveBoardId(initial.id)
          if (cancelled) return
          setBoards([initial])
          setActiveBoardId(initial.id)
        } else {
          setBoards(loadedBoards)
          const exists = loadedBoards.some((b) => b.id === savedActiveId)
          const nextId = exists && savedActiveId ? savedActiveId : loadedBoards[0].id
          setActiveBoardId(nextId)
        }
        setReady(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  // Google Drive sync runner (bidirectional: Artist <-> Antigravity)
  const runDriveSync = useCallback(
    async (interactive: boolean) => {
      const cfg = settingsRef.current
      if (!cfg.driveClientId.trim()) {
        if (interactive) {
          setSettingsOpen(true)
          notify('Gắn Google OAuth Client ID để bật đồng bộ Drive')
        }
        return
      }

      setSyncStatus('syncing')
      try {
        const res = await driveSync.syncAll(
          cfg.driveClientId,
          cfg.driveFolderId,
          interactive,
        )
        const freshBoards = (await listBoards()).map(normalizeBoard)
        setBoards(freshBoards)

        // Download any new/edited assets added by Antigravity or another device
        const cur =
          freshBoards.find((b) => b.id === activeBoardRef.current?.id) ??
          freshBoards[0]
        if (cur) {
          const fetched = await driveSync.ensureBoardAssets(cur, cfg.driveFolderId)
          if (fetched > 0) {
            // Trigger clean re-render for newly downloaded assets
            setBoards((prev) => [...prev])
          }
        }

        const nextSettings = { ...settingsRef.current, lastSyncAt: Date.now() }
        setSettings(nextSettings)
        await saveSettings(nextSettings)
        setSyncStatus('synced')

        if (interactive || res.pulledBoards > 0) {
          const parts: string[] = []
          if (res.pulledBoards > 0) parts.push(`cập nhật ${res.pulledBoards} board từ Drive`)
          if (res.uploadedAssets > 0) parts.push(`lưu ${res.uploadedAssets} ảnh`)
          if (res.pushedBoards > 0) parts.push(`đẩy ${res.pushedBoards} board`)
          notify(
            parts.length > 0
              ? `Google Drive: ${parts.join(', ')}`
              : 'Đã đồng bộ với Google Drive',
          )
        }
      } catch (err) {
        setSyncStatus('error')
        if (interactive) {
          notify(err instanceof Error ? err.message : 'Đồng bộ Drive thất bại')
        }
      }
    },
    [notify],
  )

  // Auto-pull updates pushed by Antigravity when returning to this browser tab
  useEffect(() => {
    const onFocus = () => {
      const cfg = settingsRef.current
      if (!cfg.autoSync || !cfg.driveClientId.trim() || !driveSync.isSignedIn()) {
        return
      }
      const now = Date.now()
      if (now - lastFocusPullRef.current < 8000) return
      lastFocusPullRef.current = now
      runDriveSync(false)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [runDriveSync])

  const scheduleAutoSync = useCallback(() => {
    const cfg = settingsRef.current
    if (!cfg.autoSync || !cfg.driveClientId.trim() || !driveSync.isSignedIn()) return
    if (autoSyncTimerRef.current) window.clearTimeout(autoSyncTimerRef.current)
    autoSyncTimerRef.current = window.setTimeout(() => {
      runDriveSync(false)
    }, 2500)
  }, [runDriveSync])

  // Persist a board update cleanly
  const updateActiveBoard = useCallback(
    (updater: (board: BoardData) => BoardData, markDirty = true) => {
      const current = activeBoardRef.current
      if (!current) return
      const nextRaw = updater(current)
      const next: BoardData = markDirty
        ? {
            ...nextRaw,
            updatedAt: Date.now(),
            rev: current.rev + 1,
            dirty: true,
          }
        : nextRaw

      setBoards((prev) => prev.map((b) => (b.id === next.id ? next : b)))
      putBoard(next)
      if (markDirty) scheduleAutoSync()
    },
    [scheduleAutoSync],
  )

  // Live update during drag/resize without spamming history or IndexedDB
  const handleLiveChange = useCallback(
    (nextGroups: CanvasGroup[], nextItems: CanvasImageItem[]) => {
      const cur = activeBoardRef.current
      if (!cur) return
      setBoards((prev) =>
        prev.map((b) =>
          b.id === cur.id ? { ...b, groups: nextGroups, items: nextItems } : b,
        ),
      )
    },
    [],
  )

  // Commit state mutation with Undo/Redo snapshot
  const commitBoardMutation = useCallback(
    (before: BoardSnapshot, after: BoardSnapshot, animate = false) => {
      if (before.items === after.items && before.groups === after.groups) return
      if (animate) triggerLayoutAnimation()
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), before])
      setRedoStack([])
      updateActiveBoard(
        (b) => ({ ...b, groups: after.groups, items: after.items }),
        true,
      )
    },
    [triggerLayoutAnimation, updateActiveBoard],
  )

  // Convenience helper when mutating items and auto-fitting affected groups
  const commitItemsWithGroupFit = useCallback(
    (
      cur: BoardData,
      nextItems: CanvasImageItem[],
      animate = true,
      pruneEmpty = false,
    ) => {
      const nextGroups =
        cur.groups.length > 0
          ? fitGroupsBounds(cur.groups, nextItems, pruneEmpty)
          : cur.groups
      commitBoardMutation(
        { groups: cur.groups, items: cur.items },
        { groups: nextGroups, items: nextItems },
        animate,
      )
    },
    [commitBoardMutation],
  )

  const handleViewportChange = useCallback((nextVp: ViewportState) => {
    if (spaceTapStateRef.current) {
      spaceTapStateRef.current.panned = true
    }
    const cur = activeBoardRef.current
    if (!cur) return
    setBoards((prev) =>
      prev.map((b) => (b.id === cur.id ? { ...b, viewport: nextVp } : b)),
    )
    if (vpSaveTimerRef.current) window.clearTimeout(vpSaveTimerRef.current)
    vpSaveTimerRef.current = window.setTimeout(() => {
      const latest = activeBoardRef.current
      if (latest) putBoard(latest)
    }, 350)
  }, [])

  // Fit all images & groups on board into view
  const handleFitAll = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur) return
    if (cur.items.length === 0 && cur.groups.length === 0) {
      handleViewportChange({ x: 0, y: 0, zoom: 1 })
      return
    }
    const allRects = [
      ...cur.items.map((i) => ({ x: i.x, y: i.y, width: i.width, height: i.height })),
      ...cur.groups.map((g) => ({ x: g.x, y: g.y, width: g.width, height: g.height })),
    ]
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const r of allRects) {
      if (r.x < minX) minX = r.x
      if (r.y < minY) minY = r.y
      if (r.x + r.width > maxX) maxX = r.x + r.width
      if (r.y + r.height > maxY) maxY = r.y + r.height
    }
    const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    const pad = 80
    const vw = window.innerWidth
    const vh = window.innerHeight
    const zoom = Math.min(
      1.5,
      Math.max(
        0.1,
        Math.min(
          (vw - pad * 2) / Math.max(1, bounds.width),
          (vh - pad * 2) / Math.max(1, bounds.height),
        ),
      ),
    )
    const x = vw / 2 - (bounds.x + bounds.width / 2) * zoom
    const y = vh / 2 - (bounds.y + bounds.height / 2) * zoom
    handleViewportChange({ x, y, zoom })
  }, [handleViewportChange])

  // Ingest incoming image files/blobs at given world coordinate
  const ingestImages = useCallback(
    async (files: Blob[], anchorWorld?: { x: number; y: number }) => {
      const cur = activeBoardRef.current
      if (!cur || files.length === 0) return

      const vp = cur.viewport
      const centerWorld = anchorWorld ?? {
        x: (window.innerWidth / 2 - vp.x) / vp.zoom,
        y: (window.innerHeight / 2 - vp.y) / vp.zoom,
      }

      const preset = settingsRef.current.compressionPreset
      let maxZ = cur.items.reduce((m, i) => Math.max(m, i.zIndex), 0)
      const createdItems: CanvasImageItem[] = []

      let savedBytesTotal = 0
      let originalBytesTotal = 0

      // If dropped directly inside an existing group frame, auto-attach to that group
      const targetGroup = cur.groups.find(
        (g) =>
          centerWorld.x >= g.x &&
          centerWorld.x <= g.x + g.width &&
          centerWorld.y >= g.y &&
          centerWorld.y <= g.y + g.height,
      )

      for (let i = 0; i < files.length; i++) {
        const blob = files[i]
        originalBytesTotal += blob.size
        try {
          const processed = await processIncomingImage(blob, preset)
          const existing = await getAsset(processed.hash)
          if (!existing) {
            await putAsset(processed)
            assetUrlCache.prime(processed)
          } else {
            assetUrlCache.prime(existing)
          }
          const asset = existing ?? processed
          savedBytesTotal += asset.sizeBytes

          const { width, height } = computeInitialDisplaySize(
            asset.width,
            asset.height,
            cur.boardSquareCrop,
          )

          const cols = Math.ceil(Math.sqrt(files.length))
          const col = i % cols
          const row = Math.floor(i / cols)
          const offsetX =
            (col - (Math.min(cols, files.length) - 1) / 2) * (width + 16)
          const offsetY = row * (height + 16)

          maxZ += 1
          createdItems.push({
            id: crypto.randomUUID
              ? crypto.randomUUID()
              : `img_${Date.now()}_${i}_${Math.random().toString(16).slice(2)}`,
            assetHash: asset.hash,
            assetFile: `assets/img_${asset.hash}.${asset.ext}`,
            mimeType: asset.mimeType,
            ...(targetGroup ? { groupId: targetGroup.id } : {}),
            x: Math.round(centerWorld.x - width / 2 + offsetX),
            y: Math.round(centerWorld.y - height / 2 + offsetY),
            width,
            height,
            naturalWidth: asset.width,
            naturalHeight: asset.height,
            cropSquare: cur.boardSquareCrop,
            zIndex: maxZ,
            isPixelArt: asset.isPixelArt,
            name: blob instanceof File ? blob.name : undefined,
          })
        } catch {
          // Skip invalid/corrupt image silently
        }
      }

      if (createdItems.length === 0) return

      const latestBoard = activeBoardRef.current ?? cur
      const nextItems = [...latestBoard.items, ...createdItems]
      commitItemsWithGroupFit(latestBoard, nextItems, false, false)
      setSelectedIds(new Set(createdItems.map((c) => c.id)))

      if (originalBytesTotal > savedBytesTotal * 1.15 && preset !== 'original') {
        notify(
          `Đã thêm ${createdItems.length} ảnh · tối ưu ${formatBytes(originalBytesTotal)} → ${formatBytes(savedBytesTotal)}`,
        )
      } else {
        notify(`Đã thêm ${createdItems.length} ảnh`)
      }
    },
    [commitItemsWithGroupFit, notify],
  )

  // Global Copy-Paste listener (Ctrl+V / Cmd+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return
      }
      const items = e.clipboardData?.items
      if (!items) return
      const imageFiles: Blob[] = []
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) imageFiles.push(file)
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault()
        ingestImages(imageFiles)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [ingestImages])

  // Undo / Redo handlers
  const handleUndo = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || undoStack.length === 0) return
    const previous = undoStack[undoStack.length - 1]
    setUndoStack((s) => s.slice(0, -1))
    setRedoStack((s) => [
      ...s.slice(-(MAX_HISTORY - 1)),
      { groups: cur.groups, items: cur.items },
    ])
    triggerLayoutAnimation()
    updateActiveBoard(
      (b) => ({ ...b, groups: previous.groups, items: previous.items }),
      true,
    )
  }, [triggerLayoutAnimation, undoStack, updateActiveBoard])

  const handleRedo = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || redoStack.length === 0) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack((s) => s.slice(0, -1))
    setUndoStack((s) => [
      ...s.slice(-(MAX_HISTORY - 1)),
      { groups: cur.groups, items: cur.items },
    ])
    triggerLayoutAnimation()
    updateActiveBoard(
      (b) => ({ ...b, groups: next.groups, items: next.items }),
      true,
    )
  }, [redoStack, triggerLayoutAnimation, updateActiveBoard])

  // Selection / Group / Board-level Actions
  const targetSelectionOrAll = useCallback((): Set<string> => {
    const cur = activeBoardRef.current
    if (!cur) return new Set()
    if (selectedIds.size > 0) return selectedIds
    return new Set(cur.items.map((i) => i.id))
  }, [selectedIds])

  const allSelectedCropped = useMemo(() => {
    if (!activeBoard || selectedIds.size === 0) return false
    const selected = activeBoard.items.filter((i) => selectedIds.has(i.id))
    return selected.length > 0 && selected.every((i) => i.cropSquare)
  }, [activeBoard, selectedIds])

  const hasGroupedSelection = useMemo(() => {
    if (!activeBoard || selectedIds.size === 0) return false
    return activeBoard.items.some((i) => selectedIds.has(i.id) && Boolean(i.groupId))
  }, [activeBoard, selectedIds])

  const handleCreateGroup = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || selectedIds.size === 0) return
    const nextIdx = cur.groups.length + 1
    const res = createGroupFromItems(
      cur.groups,
      cur.items,
      selectedIds,
      `Group ${nextIdx}`,
    )
    if (!res.createdGroup) return
    commitBoardMutation(
      { groups: cur.groups, items: cur.items },
      { groups: res.groups, items: res.items },
      true,
    )
    notify(`Đã tạo ${res.createdGroup.title} (double-click tên để sửa)`)
  }, [commitBoardMutation, notify, selectedIds])

  const handleUngroup = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || selectedIds.size === 0) return
    const res = ungroupItems(cur.groups, cur.items, selectedIds)
    commitBoardMutation(
      { groups: cur.groups, items: cur.items },
      { groups: res.groups, items: res.items },
      true,
    )
    notify('Đã tách khỏi nhóm')
  }, [commitBoardMutation, notify, selectedIds])

  const handleRenameGroup = useCallback(
    (groupId: string, title: string) => {
      const cur = activeBoardRef.current
      if (!cur) return
      const nextGroups = cur.groups.map((g) =>
        g.id === groupId ? { ...g, title } : g,
      )
      commitBoardMutation(
        { groups: cur.groups, items: cur.items },
        { groups: nextGroups, items: cur.items },
        false,
      )
    },
    [commitBoardMutation],
  )

  const handleToggleSelectionCrop = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || cur.items.length === 0) return
    const targets = targetSelectionOrAll()
    const targetItems = cur.items.filter((i) => targets.has(i.id))
    const enable = !targetItems.every((i) => i.cropSquare)
    const next = applySquareCrop(cur.items, targets, enable)
    commitItemsWithGroupFit(cur, next, true)
  }, [commitItemsWithGroupFit, targetSelectionOrAll])

  const handleToggleBoardSquareCrop = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur) return
    const nextFlag = !cur.boardSquareCrop
    const allIds = new Set(cur.items.map((i) => i.id))
    const nextItems = applySquareCrop(cur.items, allIds, nextFlag)
    const nextGroups =
      cur.groups.length > 0
        ? fitGroupsBounds(cur.groups, nextItems, false)
        : cur.groups
    setUndoStack((prev) => [
      ...prev.slice(-(MAX_HISTORY - 1)),
      { groups: cur.groups, items: cur.items },
    ])
    setRedoStack([])
    triggerLayoutAnimation()
    updateActiveBoard(
      (b) => ({
        ...b,
        boardSquareCrop: nextFlag,
        groups: nextGroups,
        items: nextItems,
      }),
      true,
    )
    notify(nextFlag ? 'Đã bật tự động crop vuông cho board' : 'Đã tắt crop vuông')
  }, [notify, triggerLayoutAnimation, updateActiveBoard])

  const handleNormalize = useCallback(
    (mode: NormalizeMode) => {
      const cur = activeBoardRef.current
      if (!cur) return
      const targets = targetSelectionOrAll()
      const next = normalizeSizeItems(cur.items, targets, mode)
      commitItemsWithGroupFit(cur, next, true)
    },
    [commitItemsWithGroupFit, targetSelectionOrAll],
  )

  const handleAlign = useCallback(
    (mode: AlignMode) => {
      const cur = activeBoardRef.current
      if (!cur || selectedIds.size < 2) return
      const next = alignItems(cur.items, selectedIds, mode)
      commitItemsWithGroupFit(cur, next, true)
    },
    [commitItemsWithGroupFit, selectedIds],
  )

  const handleDistribute = useCallback(
    (mode: DistributeMode) => {
      const cur = activeBoardRef.current
      if (!cur || selectedIds.size < 3) return
      const next = distributeItems(cur.items, selectedIds, mode)
      commitItemsWithGroupFit(cur, next, true)
    },
    [commitItemsWithGroupFit, selectedIds],
  )

  const handleArrangeGrid = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur) return
    const targets = targetSelectionOrAll()
    if (targets.size < 2) return
    commitItemsWithGroupFit(cur, arrangeGrid(cur.items, targets), true)
  }, [commitItemsWithGroupFit, targetSelectionOrAll])

  const handleArrangeRow = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur) return
    const targets = targetSelectionOrAll()
    if (targets.size < 2) return
    commitItemsWithGroupFit(cur, arrangeRow(cur.items, targets), true)
  }, [commitItemsWithGroupFit, targetSelectionOrAll])

  const handleArrangeColumn = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur) return
    const targets = targetSelectionOrAll()
    if (targets.size < 2) return
    commitItemsWithGroupFit(cur, arrangeColumn(cur.items, targets), true)
  }, [commitItemsWithGroupFit, targetSelectionOrAll])

  const handleOptimalPack = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur) return
    const targets = targetSelectionOrAll()
    if (targets.size < 2) return
    commitItemsWithGroupFit(cur, optimalPackItems(cur.items, targets), true)
  }, [commitItemsWithGroupFit, targetSelectionOrAll])

  const handleBringToFront = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || selectedIds.size === 0) return
    let maxZ = cur.items.reduce((m, i) => Math.max(m, i.zIndex), 0)
    const next = cur.items.map((it) =>
      selectedIds.has(it.id) ? { ...it, zIndex: ++maxZ } : it,
    )
    commitBoardMutation(
      { groups: cur.groups, items: cur.items },
      { groups: cur.groups, items: next },
      false,
    )
  }, [commitBoardMutation, selectedIds])

  const handleSendToBack = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || selectedIds.size === 0) return
    let minZ = cur.items.reduce((m, i) => Math.min(m, i.zIndex), 1)
    const next = cur.items.map((it) =>
      selectedIds.has(it.id) ? { ...it, zIndex: --minZ } : it,
    )
    commitBoardMutation(
      { groups: cur.groups, items: cur.items },
      { groups: cur.groups, items: next },
      false,
    )
  }, [commitBoardMutation, selectedIds])

  const handleDeleteSelected = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || selectedIds.size === 0) return
    const next = cur.items.filter((i) => !selectedIds.has(i.id))
    commitItemsWithGroupFit(cur, next, false, true)
    setSelectedIds(new Set())
  }, [commitItemsWithGroupFit, selectedIds])

  const handleOpenSelectedLightbox = useCallback(() => {
    const cur = activeBoardRef.current
    if (!cur || selectedIds.size === 0) return
    const first = cur.items.find((i) => selectedIds.has(i.id))
    if (first) setLightboxId(first.id)
  }, [selectedIds])

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lightboxId || settingsOpen) return
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return
      }

      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault()
        handleUndo()
        return
      }
      if (
        (mod && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (mod && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault()
        handleRedo()
        return
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        const cur = activeBoardRef.current
        if (cur) setSelectedIds(new Set(cur.items.map((i) => i.id)))
        return
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.size > 0) {
          e.preventDefault()
          handleDeleteSelected()
        }
        return
      }
      if (e.key === 'Escape') {
        setSidebarOpen(false)
        setSelectedIds(new Set())
        return
      }
      if (!mod && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
        return
      }
      if (!mod && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        handleFitAll()
        return
      }
      if (!mod && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        handleToggleSelectionCrop()
        return
      }
      if (!mod && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        handleOptimalPack()
        return
      }
      if (!mod && e.key.toLowerCase() === 'g' && !e.shiftKey) {
        if (selectedIds.size > 0) {
          e.preventDefault()
          handleCreateGroup()
        }
        return
      }
      if (!mod && e.key.toLowerCase() === 'g' && e.shiftKey) {
        if (selectedIds.size > 0) {
          e.preventDefault()
          handleUngroup()
        }
        return
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        spaceTapStateRef.current = { downAt: Date.now(), panned: false }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spaceTapStateRef.current) {
        const tap = spaceTapStateRef.current
        spaceTapStateRef.current = null
        if (!tap.panned && Date.now() - tap.downAt < 260 && selectedIds.size >= 1) {
          handleOpenSelectedLightbox()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    handleCreateGroup,
    handleDeleteSelected,
    handleFitAll,
    handleOpenSelectedLightbox,
    handleOptimalPack,
    handleRedo,
    handleToggleSelectionCrop,
    handleUndo,
    handleUngroup,
    lightboxId,
    selectedIds.size,
    settingsOpen,
  ])

  // Board management actions
  const handleSelectBoard = useCallback(
    async (id: string) => {
      setActiveBoardId(id)
      setSelectedIds(new Set())
      setUndoStack([])
      setRedoStack([])
      await saveActiveBoardId(id)
      const target = boards.find((b) => b.id === id)
      if (target && driveSync.isSignedIn()) {
        await driveSync.ensureBoardAssets(target, settingsRef.current.driveFolderId)
      }
    },
    [boards],
  )

  const handleCreateBoard = useCallback(async () => {
    const nextNum = boards.length + 1
    const created = createBlankBoard(`Board ${nextNum}`)
    await putBoard(created)
    await saveActiveBoardId(created.id)
    setBoards((prev) => [created, ...prev])
    setActiveBoardId(created.id)
    setSelectedIds(new Set())
    setUndoStack([])
    setRedoStack([])
    scheduleAutoSync()
  }, [boards.length, scheduleAutoSync])

  const handleRenameBoard = useCallback(
    async (id: string, name: string) => {
      const target = boards.find((b) => b.id === id)
      if (!target) return
      const updated: BoardData = {
        ...target,
        name,
        updatedAt: Date.now(),
        rev: target.rev + 1,
        dirty: true,
      }
      await putBoard(updated)
      setBoards((prev) => prev.map((b) => (b.id === id ? updated : b)))
      scheduleAutoSync()
    },
    [boards, scheduleAutoSync],
  )

  const handleDeleteBoard = useCallback(
    async (id: string) => {
      if (boards.length <= 1) return
      await deleteBoardRecord(id)
      const remaining = boards.filter((b) => b.id !== id)
      setBoards(remaining)
      if (activeBoardId === id) {
        const nextId = remaining[0].id
        setActiveBoardId(nextId)
        setSelectedIds(new Set())
        setUndoStack([])
        setRedoStack([])
        await saveActiveBoardId(nextId)
      }
      scheduleAutoSync()
    },
    [activeBoardId, boards, scheduleAutoSync],
  )

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      saveSettings(next)
      return next
    })
  }, [])

  const toggleTheme = useCallback(() => {
    handleUpdateSettings({
      theme: settingsRef.current.theme === 'dark' ? 'light' : 'dark',
    })
  }, [handleUpdateSettings])

  if (!ready || !activeBoard) return null

  const syncTip =
    syncStatus === 'synced'
      ? 'Google Drive đã đồng bộ (bấm để sync)'
      : syncStatus === 'syncing'
        ? 'Đang đồng bộ Google Drive...'
        : syncStatus === 'error'
          ? 'Lỗi đồng bộ Drive — bấm để thử lại'
          : settings.driveClientId
            ? 'Kết nối & đồng bộ Google Drive'
            : 'Chế độ Local (bấm để thiết lập Drive)'

  return (
    <main className="app-shell">
      <h1 className="sr-only">Dom RefBoard — Minimalist Reference Board</h1>

      {/* Infinite Canvas */}
      <CanvasStage
        groups={activeBoard.groups}
        items={activeBoard.items}
        viewport={activeBoard.viewport}
        selectedIds={selectedIds}
        isAnimatingLayout={isAnimatingLayout}
        onViewportChange={handleViewportChange}
        onSelectChange={setSelectedIds}
        onLiveChange={handleLiveChange}
        onCommitChange={(before, after) =>
          commitBoardMutation(before, after, false)
        }
        onRenameGroup={handleRenameGroup}
        onOpenLightbox={(item) => setLightboxId(item.id)}
        onDropFiles={(files, worldPoint) => ingestImages(files, worldPoint)}
      />

      {/* Top-Left Minimal Boards Toggle */}
      <div className="top-left-bar">
        <div className="floating-pill">
          <button
            id="btn-toggle-sidebar"
            className={`icon-btn${sidebarOpen ? ' is-active' : ''}`}
            data-tip="Danh sách Board (B)"
            data-tip-pos="bottom"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label="Mở danh sách board"
          >
            <PanelLeft />
          </button>
          <button
            className="board-title-chip"
            onClick={() => setSidebarOpen(true)}
            title={activeBoard.name}
          >
            {activeBoard.name}
          </button>
        </div>
      </div>

      {/* Top-Right Minimal Icon-Only Controls */}
      <div className="top-right-bar">
        <div className="floating-pill">
          <button
            id="btn-add-images"
            className="icon-btn"
            data-tip="Thêm ảnh"
            data-tip-pos="bottom"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Thêm ảnh từ máy"
          >
            <Plus />
          </button>

          <button
            id="btn-drive-sync"
            className="icon-btn"
            data-tip={syncTip}
            data-tip-pos="bottom"
            onClick={() => runDriveSync(true)}
            aria-label="Đồng bộ Google Drive"
          >
            <Cloud />
            <span className={`sync-dot sync-dot--${syncStatus}`} />
          </button>

          <button
            id="btn-toggle-theme"
            className="icon-btn"
            data-tip={settings.theme === 'dark' ? 'Chế độ Sáng' : 'Chế độ Tối'}
            data-tip-pos="bottom"
            onClick={toggleTheme}
            aria-label="Chuyển giao diện sáng tối"
          >
            {settings.theme === 'dark' ? <Sun /> : <Moon />}
          </button>

          <button
            id="btn-open-settings"
            className="icon-btn"
            data-tip="Cài đặt"
            data-tip-pos="bottom"
            onClick={() => setSettingsOpen(true)}
            aria-label="Mở cài đặt"
          >
            <Settings />
          </button>
        </div>
      </div>

      {/* Bottom-Center Contextual Selection Dock */}
      <FloatingActionDock
        selectedCount={selectedIds.size}
        allSelectedCropped={allSelectedCropped}
        hasGroupedSelection={hasGroupedSelection}
        onToggleSquareCrop={handleToggleSelectionCrop}
        onOpenLightbox={handleOpenSelectedLightbox}
        onCreateGroup={handleCreateGroup}
        onUngroup={handleUngroup}
        onNormalize={handleNormalize}
        onAlign={handleAlign}
        onDistribute={handleDistribute}
        onArrangeGrid={handleArrangeGrid}
        onArrangeRow={handleArrangeRow}
        onArrangeColumn={handleArrangeColumn}
        onOptimalPack={handleOptimalPack}
        onBringToFront={handleBringToFront}
        onSendToBack={handleSendToBack}
        onDelete={handleDeleteSelected}
      />

      {/* Bottom-Right Subtle Utility Pill */}
      <div className="bottom-right-bar">
        <div className="floating-pill">
          <button
            id="btn-undo"
            className="icon-btn"
            data-tip="Hoàn tác (Ctrl Z)"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            aria-label="Hoàn tác"
          >
            <Undo2 />
          </button>
          <button
            id="btn-redo"
            className="icon-btn"
            data-tip="Làm lại (Ctrl Shift Z)"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            aria-label="Làm lại"
          >
            <Redo2 />
          </button>

          <span className="pill-divider" />

          <button
            id="btn-board-square-crop"
            className={`icon-btn${activeBoard.boardSquareCrop ? ' is-active' : ''}`}
            data-tip={
              activeBoard.boardSquareCrop
                ? 'Tắt tự động crop vuông cả board'
                : 'Tự động crop vuông cả board'
            }
            onClick={handleToggleBoardSquareCrop}
            aria-label="Tự động crop vuông toàn board"
          >
            <Crop />
          </button>

          <button
            id="btn-fit-all"
            className="icon-btn"
            data-tip="Vừa khung nhìn (F)"
            onClick={handleFitAll}
            aria-label="Vừa khung nhìn"
          >
            <Maximize />
          </button>

          <button
            id="btn-zoom-reset"
            className="zoom-btn"
            title="Đặt lại 100%"
            onClick={() =>
              handleViewportChange({
                ...activeBoard.viewport,
                zoom: 1,
              })
            }
          >
            {Math.round(activeBoard.viewport.zoom * 100)}%
          </button>
        </div>
      </div>

      {/* Collapsible Boards Sidebar */}
      <BoardsSidebar
        isOpen={sidebarOpen}
        boards={boards}
        activeBoardId={activeBoard.id}
        onClose={() => setSidebarOpen(false)}
        onSelectBoard={handleSelectBoard}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleDeleteBoard}
      />

      {/* Full-Ratio Lightbox */}
      <LightboxModal
        items={activeBoard.items}
        activeId={lightboxId}
        onClose={() => setLightboxId(null)}
        onNavigate={(nextId) => setLightboxId(nextId)}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        syncStatus={syncStatus}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onTriggerSync={runDriveSync}
        onDataImported={reloadFromDB}
        onNotify={notify}
      />

      {/* Hidden multi-file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : []
          e.target.value = ''
          if (files.length > 0) ingestImages(files)
        }}
      />

      {/* Subtle Toast */}
      {toast && (
        <div className="toast-container" role="status" aria-live="polite">
          <div className="toast-pill">{toast}</div>
        </div>
      )}
    </main>
  )
}

export default App
