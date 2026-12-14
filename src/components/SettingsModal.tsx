import React, { useEffect, useRef, useState } from 'react'
import {
  Cloud,
  Download,
  HardDrive,
  LogOut,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  cleanupOrphanAssets,
  exportLocalBackup,
  getStorageStats,
  importLocalBackup,
} from '../services/db'
import { driveSync } from '../services/driveSync'
import { formatBytes } from '../services/imageOptimizer'
import {
  COMPRESSION_PRESETS,
  type AppSettings,
  type CompressionPreset,
  type SyncStatus,
} from '../types/board'

interface SettingsModalProps {
  isOpen: boolean
  settings: AppSettings
  syncStatus: SyncStatus
  onClose: () => void
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onTriggerSync: (interactive: boolean) => void
  onDataImported: () => void
  onNotify: (msg: string) => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  syncStatus,
  onClose,
  onUpdateSettings,
  onTriggerSync,
  onDataImported,
  onNotify,
}) => {
  const [stats, setStats] = useState<{
    boardCount: number
    assetCount: number
    totalBytes: number
  } | null>(null)
  const [showGuide, setShowGuide] = useState(false)
  const importInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!isOpen) return
    let alive = true
    getStorageStats().then((s) => {
      if (alive) setStats(s)
    })
    return () => {
      alive = false
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const handleExport = async () => {
    const blob = await exportLocalBackup()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `dom-refboard-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    onNotify('Đã xuất file backup cục bộ')
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const res = await importLocalBackup(file)
      onDataImported()
      getStorageStats().then(setStats)
      onNotify(`Đã nhập ${res.boardsImported} board & ${res.assetsImported} ảnh`)
    } catch {
      onNotify('File backup không hợp lệ')
    }
  }

  const handleCleanOrphans = async () => {
    const removed = await cleanupOrphanAssets()
    getStorageStats().then(setStats)
    onNotify(
      removed > 0
        ? `Đã dọn ${removed} ảnh thừa khỏi bộ nhớ đệm`
        : 'Bộ nhớ đệm đã gọn sạch',
    )
  }

  const isSignedIn = driveSync.isSignedIn()

  return (
    <div
      id="settings-modal"
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Cài đặt</h2>
          <button
            id="btn-settings-close"
            className="icon-btn"
            onClick={onClose}
            aria-label="Đóng cài đặt"
          >
            <X />
          </button>
        </div>

        <div className="modal-body">
          {/* 1. Smart Image Optimization */}
          <section className="settings-section">
            <span className="settings-label">Tối ưu dung lượng ảnh</span>
            <p className="settings-desc">
              Ảnh nhỏ / pixel art (≤ 512px) và ảnh GIF động luôn tự động giữ nguyên
              bản không làm nhòe.
            </p>
            <div className="preset-grid">
              {(Object.keys(COMPRESSION_PRESETS) as CompressionPreset[]).map(
                (key) => {
                  const preset = COMPRESSION_PRESETS[key]
                  const selected = settings.compressionPreset === key
                  return (
                    <button
                      key={key}
                      className={`preset-card${selected ? ' is-selected' : ''}`}
                      onClick={() => onUpdateSettings({ compressionPreset: key })}
                    >
                      <span className="preset-card-title">{preset.label}</span>
                      <span className="preset-card-sub">{preset.subtitle}</span>
                    </button>
                  )
                },
              )}
            </div>
          </section>

          {/* 2. Google Drive Free Sync */}
          <section className="settings-section">
            <span className="settings-label">Đồng bộ Google Drive (Miễn phí)</span>
            <p className="settings-desc">
              Dữ liệu hiện lưu cục bộ trong trình duyệt (IndexedDB). Gắn Google
              OAuth Client ID để tự đồng bộ đa thiết bị vào thư mục{' '}
              <strong>Dom Reference board/</strong> của bạn.
            </p>

            <div className="field-group">
              <label className="field-label" htmlFor="input-drive-client-id">
                Google OAuth Client ID
              </label>
              <input
                id="input-drive-client-id"
                className="field-input"
                placeholder="xxxx-xxxx.apps.googleusercontent.com"
                value={settings.driveClientId}
                onChange={(e) =>
                  onUpdateSettings({ driveClientId: e.target.value.trim() })
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="input-drive-folder-id">
                Google Drive Folder ID
              </label>
              <input
                id="input-drive-folder-id"
                className="field-input"
                value={settings.driveFolderId}
                onChange={(e) =>
                  onUpdateSettings({ driveFolderId: e.target.value.trim() })
                }
              />
            </div>

            <div className="action-row">
              <button
                className="btn-subtle btn-primary"
                disabled={!settings.driveClientId.trim() || syncStatus === 'syncing'}
                onClick={() => onTriggerSync(true)}
              >
                {syncStatus === 'syncing' ? <RefreshCw /> : <Cloud />}
                <span>
                  {isSignedIn ? 'Đồng bộ ngay' : 'Kết nối Google Drive'}
                </span>
              </button>

              {isSignedIn && (
                <button
                  className="btn-subtle"
                  onClick={() => {
                    driveSync.signOut()
                    onNotify('Đã ngắt phiên Google Drive')
                  }}
                >
                  <LogOut />
                  <span>Ngắt kết nối</span>
                </button>
              )}

              <button
                className="btn-subtle"
                onClick={() => setShowGuide((v) => !v)}
              >
                <span>{showGuide ? 'Ẩn hướng dẫn' : 'Cách lấy Client ID (3 phút)'}</span>
              </button>
            </div>

            {showGuide && (
              <div className="settings-desc">
                1. Mở Google Cloud Console → Tạo project mới (miễn phí) → Bật{' '}
                <strong>Google Drive API</strong>.
                <br />
                2. Vào <strong>OAuth consent screen</strong> → chọn External → thêm
                chính email của bạn vào mục <strong>Test users</strong>.
                <br />
                3. Vào <strong>Credentials → Create OAuth Client ID (Web)</strong> →
                thêm URL web của bạn (ví dụ <code>http://localhost:5173</code> hoặc
                link GitHub Pages/Vercel) vào <strong>Authorized JavaScript origins</strong>,
                rồi dán Client ID vào ô trên.
              </div>
            )}
          </section>

          {/* 3. Local Storage & Backup */}
          <section className="settings-section">
            <span className="settings-label">Bộ nhớ cục bộ & Sao lưu</span>
            {stats && (
              <p className="settings-desc">
                <HardDrive
                  size={13}
                  style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }}
                />
                {stats.boardCount} board · {stats.assetCount} ảnh ·{' '}
                <strong>{formatBytes(stats.totalBytes)}</strong> trong IndexedDB
              </p>
            )}
            <div className="action-row">
              <button className="btn-subtle" onClick={handleExport}>
                <Download />
                <span>Xuất backup</span>
              </button>
              <button
                className="btn-subtle"
                onClick={() => importInputRef.current?.click()}
              >
                <Upload />
                <span>Nhập backup</span>
              </button>
              <button className="btn-subtle" onClick={handleCleanOrphans}>
                <Trash2 />
                <span>Dọn ảnh thừa</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json"
                style={{ display: 'none' }}
                onChange={handleImportFile}
              />
            </div>
          </section>

          {/* 4. Shortcuts Cheat Sheet */}
          <section className="settings-section">
            <span className="settings-label">Phím tắt nhanh</span>
            <div className="shortcuts-list">
              <span>Di chuyển canvas (Pan)</span>
              <span>
                <span className="kbd">Chuột phải</span> / <span className="kbd">Space</span>
              </span>
              <span>Dán ảnh từ clipboard</span>
              <span className="kbd">Ctrl / ⌘ V</span>
              <span>Xem full ảnh tỉ lệ gốc</span>
              <span>
                <span className="kbd">Double-click</span> / <span className="kbd">Space</span>
              </span>
              <span>Bật / tắt Crop hình vuông</span>
              <span className="kbd">C</span>
              <span>Gom thành nhóm / Tách nhóm</span>
              <span>
                <span className="kbd">G</span> / <span className="kbd">Shift G</span>
              </span>
              <span>Xếp khít thông minh (Optimal Pack)</span>
              <span className="kbd">P</span>
              <span>Vừa khung nhìn (Fit All)</span>
              <span className="kbd">F</span>
              <span>Ẩn / hiện danh sách Board</span>
              <span className="kbd">B</span>
              <span>Hoàn tác / Làm lại</span>
              <span>
                <span className="kbd">Ctrl Z</span> / <span className="kbd">Ctrl Shift Z</span>
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
