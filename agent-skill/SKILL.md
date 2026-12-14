---
name: dom-refboard-agent
description: Đọc, xem ảnh theo nhóm và tương tác 2 chiều (gom nhóm, sắp xếp bố cục, chỉnh sửa/thêm ảnh mới) trực tiếp trên Dom RefBoard của Dom thông qua thư mục Google Drive "Dom Reference board/" (ID 19JEg2yVv_LaMVkAoOJ4qCySmtIrHoV5B). Dùng khi người dùng yêu cầu xem ảnh tham khảo trên Ref Board, đọc bộ asset theo nhóm, sắp xếp lại board, hoặc chỉnh sửa/tạo ảnh rồi đặt lại vào board.
---

# Dom RefBoard Agent Bridge

Skill này kết nối trực tiếp Antigravity với ứng dụng **Dom RefBoard** thông qua thư mục Google Drive chung `Dom Reference board/` (ID mặc định: `19JEg2yVv_LaMVkAoOJ4qCySmtIrHoV5B`).

## Cấu trúc dữ liệu trên Google Drive
```text
Dom Reference board/
├── index.json                      # Danh sách boards + tóm tắt các groups
├── boards/
│   └── board_<id>.json             # Schema v2: groups[], items[] (kèm assetFile, groupId, label)
└── assets/
    └── img_<sha256_16>.<ext>       # Ảnh immutable (deduplicated bằng SHA-256)
```

## Quy trình thao tác chuẩn

Mọi thao tác đọc/ghi Google Drive đều chạy qua script bundled `scripts/refboard_bridge.py` (dùng trực tiếp `gdrive` CLI đã kết nối sẵn).

### 1. Xem danh sách Board & Nhóm ảnh
```bash
python3 <skill_dir>/scripts/refboard_bridge.py list
```
Hiển thị toàn bộ Board, tên các Group (ví dụ: `Tileset Forest`, `Hero Sprites`) và số lượng ảnh trong từng nhóm.

### 2. Tải & Xem trực quan ảnh trong Board / Nhóm
```bash
python3 <skill_dir>/scripts/refboard_bridge.py pull "<board_name_or_id>" --group "<group_name>"
```
- Bỏ `--group` nếu muốn tải toàn bộ ảnh của board.
- Script tải `board_<id>.json` và các file ảnh về `/tmp/refboard/<board_id>/`, đồng thời in danh sách đường dẫn file cục bộ kèm `item_id`, `group`, kích thước gốc.
- Sau khi `pull`, **BẮT BUỘC dùng `view_file`** mở các ảnh cục bộ đó để nhìn trực quan màu sắc, phong cách và chi tiết trước khi phân tích, sắp xếp hoặc chỉnh sửa!

### 3. Sắp xếp bố cục & Gom nhóm trên Board
- **Gom các ảnh liên quan thành nhóm mới**:
  ```bash
  python3 <skill_dir>/scripts/refboard_bridge.py create-group "<board>" --title "Tileset Forest" --items "id1,id2,id3"
  ```
- **Sắp xếp toàn bộ board hoặc riêng 1 nhóm** (`pack`, `grid`, `row`, `column`, `normalize-width`, `normalize-height`, `normalize-square`, `square-crop-on`, `square-crop-off`):
  ```bash
  python3 <skill_dir>/scripts/refboard_bridge.py arrange "<board>" --mode pack --group "Tileset Forest"
  ```

### 4. Thêm ảnh mới hoặc Cập nhật ảnh đã chỉnh sửa ngược lại vào Board
- **Thêm ảnh mới (hoặc biến thể vừa tạo) vào đúng nhóm / đặt ngay cạnh ảnh gốc**:
  ```bash
  python3 <skill_dir>/scripts/refboard_bridge.py add-image "<board>" /path/to/new_asset.png --group "Hero Sprites" --near "<original_item_id>" --label "Hero Variant A"
  ```
- **Thay thế ảnh bằng bản đã chỉnh sửa** (tách nền, sửa màu, sửa pixel...):
  - Thay trực tiếp:
    ```bash
    python3 <skill_dir>/scripts/refboard_bridge.py replace-image "<board>" "<item_id>" /path/to/edited.png
    ```
  - Giữ nguyên ảnh gốc và đặt bản đã sửa ngay cạnh để artist so sánh (khuyên dùng khi chưa chắc artist muốn ghi đè):
    ```bash
    python3 <skill_dir>/scripts/refboard_bridge.py replace-image "<board>" "<item_id>" /path/to/edited.png --keep-original
    ```

### 5. Chỉnh sửa JSON tùy chỉnh nâng cao
Nếu cần đổi tên nhiều nhóm, sắp xếp tọa độ tự do hoặc xóa hàng loạt item:
1. Chỉnh trực tiếp file `/tmp/refboard/<board_id>/board.json` sau khi `pull`.
2. Đẩy lại an toàn (script tự tăng `rev`, cập nhật `updatedAt`, ôm khít lại khung nhóm và cập nhật `index.json`):
   ```bash
   python3 <skill_dir>/scripts/refboard_bridge.py apply-json "<board>" /tmp/refboard/<board_id>/board.json
   ```

## Quy tắc an toàn
- **Không ghi đè ảnh gốc** trừ khi người dùng yêu cầu rõ ràng; mặc định ưu tiên `--keep-original` hoặc `add-image --near <item_id>` để artist dễ đối chiếu trên canvas.
- Ảnh nhỏ / pixel art (`≤ 512px`) luôn được gắn `isPixelArt: true` và giữ nguyên định dạng lossless.
- Sau khi đẩy thay đổi lên Google Drive, thông báo ngắn gọn cho người dùng biết nhóm/board nào đã cập nhật (khi họ quay lại tab Dom RefBoard hoặc bấm icon Cloud Sync, thay đổi sẽ hiện ra ngay).
