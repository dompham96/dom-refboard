import React, { useState } from 'react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDownToLine,
  ArrowUpToLine,
  Columns3,
  Crop,
  FolderPlus,
  LayoutGrid,
  Maximize2,
  MoveHorizontal,
  MoveVertical,
  Package,
  Rows3,
  Scaling,
  Square,
  Trash2,
  Ungroup,
} from 'lucide-react'
import type {
  AlignMode,
  DistributeMode,
  NormalizeMode,
} from '../utils/layoutAlgorithms'

interface FloatingActionDockProps {
  selectedCount: number
  allSelectedCropped: boolean
  hasGroupedSelection: boolean
  onToggleSquareCrop: () => void
  onOpenLightbox: () => void
  onCreateGroup: () => void
  onUngroup: () => void
  onNormalize: (mode: NormalizeMode) => void
  onAlign: (mode: AlignMode) => void
  onDistribute: (mode: DistributeMode) => void
  onArrangeGrid: () => void
  onArrangeRow: () => void
  onArrangeColumn: () => void
  onOptimalPack: () => void
  onBringToFront: () => void
  onSendToBack: () => void
  onDelete: () => void
}

type PopoverKind = 'none' | 'scale' | 'align'

export const FloatingActionDock: React.FC<FloatingActionDockProps> = ({
  selectedCount,
  allSelectedCropped,
  hasGroupedSelection,
  onToggleSquareCrop,
  onOpenLightbox,
  onCreateGroup,
  onUngroup,
  onNormalize,
  onAlign,
  onDistribute,
  onArrangeGrid,
  onArrangeRow,
  onArrangeColumn,
  onOptimalPack,
  onBringToFront,
  onSendToBack,
  onDelete,
}) => {
  const [openPopover, setOpenPopover] = useState<PopoverKind>('none')

  if (selectedCount === 0) return null

  const activePopover: PopoverKind =
    openPopover === 'align' && selectedCount < 2 ? 'none' : openPopover

  const toggle = (kind: PopoverKind) => {
    setOpenPopover((prev) => (prev === kind ? 'none' : kind))
  }

  return (
    <div
      className="bottom-dock-wrap"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Auto-Scale Popover */}
      {activePopover === 'scale' && (
        <div className="dock-popover" role="toolbar" aria-label="Auto Scale">
          <div className="dock-popover-row">
            <button
              id="btn-scale-width"
              className="icon-btn"
              data-tip="Cùng chiều rộng"
              onClick={() => {
                onNormalize('width')
                setOpenPopover('none')
              }}
              aria-label="Cùng chiều rộng"
            >
              <MoveHorizontal />
            </button>
            <button
              id="btn-scale-height"
              className="icon-btn"
              data-tip="Cùng chiều cao"
              onClick={() => {
                onNormalize('height')
                setOpenPopover('none')
              }}
              aria-label="Cùng chiều cao"
            >
              <MoveVertical />
            </button>
            <button
              id="btn-scale-square"
              className="icon-btn"
              data-tip="Cùng kích thước ô vuông"
              onClick={() => {
                onNormalize('square')
                setOpenPopover('none')
              }}
              aria-label="Cùng kích thước ô vuông"
            >
              <Square />
            </button>
          </div>
        </div>
      )}

      {/* Align & Arrange Popover */}
      {activePopover === 'align' && (
        <div className="dock-popover" role="toolbar" aria-label="Align & Arrange">
          {/* Row 1: 6-way Alignment */}
          <div className="dock-popover-row">
            <button
              id="btn-align-left"
              className="icon-btn"
              data-tip="Căn trái"
              disabled={selectedCount < 2}
              onClick={() => onAlign('left')}
              aria-label="Căn trái"
            >
              <AlignStartVertical />
            </button>
            <button
              id="btn-align-cx"
              className="icon-btn"
              data-tip="Căn giữa ngang"
              disabled={selectedCount < 2}
              onClick={() => onAlign('centerX')}
              aria-label="Căn giữa ngang"
            >
              <AlignCenterVertical />
            </button>
            <button
              id="btn-align-right"
              className="icon-btn"
              data-tip="Căn phải"
              disabled={selectedCount < 2}
              onClick={() => onAlign('right')}
              aria-label="Căn phải"
            >
              <AlignEndVertical />
            </button>

            <span className="pill-divider" />

            <button
              id="btn-align-top"
              className="icon-btn"
              data-tip="Căn trên"
              disabled={selectedCount < 2}
              onClick={() => onAlign('top')}
              aria-label="Căn trên"
            >
              <AlignStartHorizontal />
            </button>
            <button
              id="btn-align-cy"
              className="icon-btn"
              data-tip="Căn giữa dọc"
              disabled={selectedCount < 2}
              onClick={() => onAlign('centerY')}
              aria-label="Căn giữa dọc"
            >
              <AlignCenterHorizontal />
            </button>
            <button
              id="btn-align-bottom"
              className="icon-btn"
              data-tip="Căn dưới"
              disabled={selectedCount < 2}
              onClick={() => onAlign('bottom')}
              aria-label="Căn dưới"
            >
              <AlignEndHorizontal />
            </button>
          </div>

          <div className="dock-popover-divider" />

          {/* Row 2: Distribute + Grid/Row/Col + Optimal Pack */}
          <div className="dock-popover-row">
            <button
              id="btn-dist-h"
              className="icon-btn"
              data-tip="Giãn đều ngang"
              disabled={selectedCount < 3}
              onClick={() => onDistribute('horizontal')}
              aria-label="Giãn đều ngang"
            >
              <AlignHorizontalSpaceAround />
            </button>
            <button
              id="btn-dist-v"
              className="icon-btn"
              data-tip="Giãn đều dọc"
              disabled={selectedCount < 3}
              onClick={() => onDistribute('vertical')}
              aria-label="Giãn đều dọc"
            >
              <AlignVerticalSpaceAround />
            </button>

            <span className="pill-divider" />

            <button
              id="btn-arrange-grid"
              className="icon-btn"
              data-tip="Xếp lưới đều (Grid)"
              disabled={selectedCount < 2}
              onClick={() => {
                onArrangeGrid()
                setOpenPopover('none')
              }}
              aria-label="Xếp lưới đều"
            >
              <LayoutGrid />
            </button>
            <button
              id="btn-arrange-row"
              className="icon-btn"
              data-tip="Xếp thành hàng"
              disabled={selectedCount < 2}
              onClick={() => {
                onArrangeRow()
                setOpenPopover('none')
              }}
              aria-label="Xếp thành hàng"
            >
              <Columns3 />
            </button>
            <button
              id="btn-arrange-col"
              className="icon-btn"
              data-tip="Xếp thành cột"
              disabled={selectedCount < 2}
              onClick={() => {
                onArrangeColumn()
                setOpenPopover('none')
              }}
              aria-label="Xếp thành cột"
            >
              <Rows3 />
            </button>
            <button
              id="btn-optimal-pack"
              className="icon-btn"
              data-tip="Xếp khít thông minh (P)"
              disabled={selectedCount < 2}
              onClick={() => {
                onOptimalPack()
                setOpenPopover('none')
              }}
              aria-label="Xếp khít thông minh"
            >
              <Package />
            </button>
          </div>
        </div>
      )}

      {/* Main Contextual Icon-Only Pill */}
      <div
        id="contextual-dock"
        className="floating-pill"
        role="toolbar"
        aria-label="Image actions"
      >
        {selectedCount > 1 && (
          <span className="selection-badge" title={`${selectedCount} ảnh đang chọn`}>
            {selectedCount}
          </span>
        )}

        <button
          id="btn-dock-crop"
          className={`icon-btn${allSelectedCropped ? ' is-active' : ''}`}
          data-tip={allSelectedCropped ? 'Bỏ crop vuông (C)' : 'Crop hình vuông (C)'}
          onClick={onToggleSquareCrop}
          aria-label="Crop hình vuông"
        >
          <Crop />
        </button>

        <button
          id="btn-dock-full"
          className="icon-btn"
          data-tip="Xem full tỉ lệ gốc (Space)"
          onClick={onOpenLightbox}
          aria-label="Xem full ảnh"
        >
          <Maximize2 />
        </button>

        <span className="pill-divider" />

        <button
          id="btn-dock-scale"
          className={`icon-btn${activePopover === 'scale' ? ' is-active' : ''}`}
          data-tip="Tự động scale kích thước"
          onClick={() => toggle('scale')}
          aria-label="Tự động scale kích thước"
        >
          <Scaling />
        </button>

        <button
          id="btn-dock-align"
          className={`icon-btn${activePopover === 'align' ? ' is-active' : ''}`}
          data-tip="Căn lề & Xếp gọn"
          disabled={selectedCount < 2}
          onClick={() => toggle('align')}
          aria-label="Căn lề và sắp xếp"
        >
          <LayoutGrid />
        </button>

        <span className="pill-divider" />

        <button
          id="btn-dock-group"
          className="icon-btn"
          data-tip="Gom thành nhóm (G)"
          onClick={onCreateGroup}
          aria-label="Gom thành nhóm"
        >
          <FolderPlus />
        </button>

        {hasGroupedSelection && (
          <button
            id="btn-dock-ungroup"
            className="icon-btn"
            data-tip="Tách khỏi nhóm (Shift G)"
            onClick={onUngroup}
            aria-label="Tách khỏi nhóm"
          >
            <Ungroup />
          </button>
        )}

        <span className="pill-divider" />

        <button
          id="btn-dock-front"
          className="icon-btn"
          data-tip="Đưa lên trên"
          onClick={onBringToFront}
          aria-label="Đưa lên trên"
        >
          <ArrowUpToLine />
        </button>
        <button
          id="btn-dock-back"
          className="icon-btn"
          data-tip="Đưa xuống dưới"
          onClick={onSendToBack}
          aria-label="Đưa xuống dưới"
        >
          <ArrowDownToLine />
        </button>

        <span className="pill-divider" />

        <button
          id="btn-dock-delete"
          className="icon-btn is-danger"
          data-tip="Xóa (Del)"
          onClick={onDelete}
          aria-label="Xóa ảnh đang chọn"
        >
          <Trash2 />
        </button>
      </div>
    </div>
  )
}
