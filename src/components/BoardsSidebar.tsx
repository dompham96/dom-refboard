import React, { useState } from 'react'
import { Check, LayoutGrid, Pencil, Plus, Trash2, X } from 'lucide-react'
import type { BoardData } from '../types/board'

interface BoardsSidebarProps {
  isOpen: boolean
  boards: BoardData[]
  activeBoardId: string
  onClose: () => void
  onSelectBoard: (id: string) => void
  onCreateBoard: () => void
  onRenameBoard: (id: string, name: string) => void
  onDeleteBoard: (id: string) => void
}

export const BoardsSidebar: React.FC<BoardsSidebarProps> = ({
  isOpen,
  boards,
  activeBoardId,
  onClose,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const beginRename = (board: BoardData) => {
    setEditingId(board.id)
    setDraftName(board.name)
    setConfirmDeleteId(null)
  }

  const commitRename = () => {
    if (editingId && draftName.trim()) {
      onRenameBoard(editingId, draftName.trim())
    }
    setEditingId(null)
  }

  return (
    <>
      {isOpen && <div className="sidebar-backdrop" onClick={onClose} />}
      <aside
        id="boards-sidebar"
        className={`boards-sidebar${isOpen ? ' is-open' : ''}`}
        aria-label="Boards"
      >
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <LayoutGrid size={15} strokeWidth={1.7} />
            <span>Boards</span>
          </div>
          <div className="sidebar-header-actions">
            <button
              id="btn-new-board"
              className="icon-btn"
              data-tip="Tạo board mới"
              data-tip-pos="bottom"
              onClick={onCreateBoard}
              aria-label="Tạo board mới"
            >
              <Plus />
            </button>
            <button
              id="btn-close-sidebar"
              className="icon-btn"
              data-tip="Ẩn (B)"
              data-tip-pos="bottom"
              onClick={onClose}
              aria-label="Ẩn danh sách board"
            >
              <X />
            </button>
          </div>
        </div>

        <div className="sidebar-list">
          {boards.map((board) => {
            const isActive = board.id === activeBoardId
            const isEditing = editingId === board.id
            const isConfirming = confirmDeleteId === board.id

            return (
              <div
                key={board.id}
                className={`board-row${isActive ? ' is-active' : ''}`}
                onClick={() => {
                  if (!isEditing) {
                    onSelectBoard(board.id)
                    setConfirmDeleteId(null)
                  }
                }}
                onDoubleClick={() => beginRename(board)}
              >
                {isEditing ? (
                  <input
                    className="board-row-input"
                    value={draftName}
                    autoFocus
                    onChange={(e) => setDraftName(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename()
                      if (e.key === 'Escape') setEditingId(null)
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <>
                    <span className="board-row-name">{board.name}</span>
                    <span className="board-row-count">{board.items.length}</span>
                    <div
                      className="board-row-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isConfirming ? (
                        <>
                          <button
                            className="board-row-mini-btn is-danger"
                            title="Xác nhận xóa"
                            onClick={() => {
                              onDeleteBoard(board.id)
                              setConfirmDeleteId(null)
                            }}
                          >
                            <Check />
                          </button>
                          <button
                            className="board-row-mini-btn"
                            title="Hủy"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            <X />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            className="board-row-mini-btn"
                            title="Đổi tên"
                            onClick={() => beginRename(board)}
                          >
                            <Pencil />
                          </button>
                          {boards.length > 1 && (
                            <button
                              className="board-row-mini-btn is-danger"
                              title="Xóa board"
                              onClick={() => setConfirmDeleteId(board.id)}
                            >
                              <Trash2 />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      </aside>
    </>
  )
}
