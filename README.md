# Dom RefBoard

Bảng lưu ảnh tham khảo tối giản (lấy cảm hứng từ **PureRef** & **Apple Freeform**) dành cho artist — lưu dữ liệu local-first bằng **IndexedDB** và đồng bộ miễn phí trực tiếp vào thư mục `Dom Reference board/` trên **Google Drive** cá nhân.

## Tính năng chính
- **Đa board tối giản**: Nhiều board tách biệt theo chủ đề/dự án, sidebar ẩn gọn bằng 1 click (`B`).
- **Nhập ảnh cực nhanh**: Kéo thả ảnh trực tiếp vào canvas, dán từ clipboard (`Ctrl / ⌘ V`), hoặc chọn ảnh từ thư viện (PC/Mac & iPad).
- **Tối ưu dung lượng thông minh**:
  - Ảnh lớn tự động resize & nén WebP sắc nét (mặc định 1920px / 85%) để load nhanh & tiết kiệm Google Drive.
  - Ảnh nhỏ / pixel art (`≤ 512px`) và GIF động tự động giữ nguyên bản lossless, hiển thị sắc cạnh (`pixelated`).
- **Crop hình vuông không phá hủy (`C`) & Xem full (`Double-click` / `Space`)**:
  - Bật/tắt crop vuông cho từng nhóm ảnh hoặc toàn bộ board mà vẫn giữ nguyên tỉ lệ gốc.
  - Mở Lightbox xem full ảnh tỉ lệ nguyên bản, zoom/pan chi tiết, duyệt ảnh bằng phím mũi tên.
- **Sắp xếp & Auto-Scale (Icon-only)**:
  - Căn lề 6 hướng, giãn đều ngang/dọc, xếp lưới (Grid), hàng (Row), cột (Column).
  - Tự động scale về cùng chiều rộng / cùng chiều cao / cùng kích thước ô vuông.
  - **Optimal Pack (`P`)**: Xếp khít thông minh kiểu PureRef không chồng đè.
- **Nhóm ảnh tối giản (`G` / `Shift+G`) & Tương tác 2 chiều với Antigravity**:
  - Gom các ảnh liên quan thành từng cụm (ví dụ: bộ asset game, tileset, character poses), double-click tên nhóm để sửa, kéo thanh tiêu đề để di chuyển nguyên cụm, khung nhóm tự co giãn khi sắp xếp ảnh bên trong.
  - Đóng gói sẵn skill **Antigravity (`dom-refboard-agent`)** trong [agent-skill/](file:///home/antigravity/dom-refboard/agent-skill) giúp Antigravity đọc & xem ảnh trực tiếp theo từng nhóm qua Google Drive, sắp xếp bố cục, và thêm/thay thế ảnh đã chỉnh sửa ngược lại vào board.
- **Light & Dark Mode** chuẩn màu trung tính studio + sẵn **PWA** cho PC/Mac & iPad.

## Chạy thử cục bộ
```bash
npm install
npm run dev
```

## Kiểm thử & Build
```bash
npm run test
npm run build
```

## Hướng dẫn bật đồng bộ Google Drive miễn phí (3 phút)
App chạy sẵn ở chế độ **Local (IndexedDB)** mà không cần cấu hình. Để đồng bộ đa thiết bị qua thư mục `Dom Reference board/` trên Google Drive cá nhân:

1. Mở [Google Cloud Console](https://console.cloud.google.com/), tạo một Project mới (miễn phí).
2. Vào **APIs & Services → Library**, tìm và bật **Google Drive API**.
3. Vào **OAuth consent screen** → chọn **External** → điền tên app → thêm chính email Google của bạn vào mục **Test users**.
4. Vào **Credentials → Create Credentials → OAuth client ID → Web application**:
   - Tại **Authorized JavaScript origins**, thêm địa chỉ web bạn chạy (ví dụ `http://localhost:5173`, `https://<user>.github.io`, hoặc domain Vercel).
5. Copy **Client ID** và dán vào mục **Cài đặt (⚙️) → Đồng bộ Google Drive** trong app (hoặc đặt `VITE_GOOGLE_CLIENT_ID` trong `.env` trước khi build/deploy).

## Deploy miễn phí (GitHub Pages / Vercel)
Dự án đã cấu hình sẵn `base: './'` trong `vite.config.ts`:
- **Vercel**: Kết nối repo và deploy trực tiếp (build command: `npm run build`, output: `dist`).
- **GitHub Pages**: Build `npm run build` và publish thư mục `dist/`.
