# Bulk Pancake – Gửi tin nhắn nhanh hàng loạt trên Pancake

## Cài đặt
1. Cài tiện ích **Tampermonkey**: https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo?hl=vi
   - Vào `chrome://extensions` → Tampermonkey → Chi tiết → bật **Allow User Scripts** (Cho phép tập lệnh người dùng).
2. Bấm link cài script bản mới nhất → bấm **Install / Cài đặt**:
   👉 https://raw.githubusercontent.com/duongfo3g/bulk-pancake/main/pancake-bulk-quickreply.user.js
3. Mở / F5 lại Pancake → panel **Bulk Pancake** hiện ở góc trên bên phải. Kiểm tra số phiên bản trên tiêu đề panel.

Từ v2.9.16, Tampermonkey tự kiểm tra và cập nhật bản mới từ link trên (mặc định 1 lần/ngày; muốn cập nhật ngay: Tampermonkey → Bảng điều khiển → Kiểm tra cập nhật).

## Lưu ý khi dùng
- Lọc khách trên Pancake theo **"Thời gian cập nhật" từ hôm qua trở về trước** để không gửi trùng khách đã được người khác cào tin hôm nay.
- Để cửa sổ Pancake hiển thị khi đang chạy (Chrome làm chậm tab bị ẩn).

## Lịch sử phiên bản
**Khuyến nghị: tất cả máy dùng bản mới nhất.** Các bản cũ nằm trong thư mục [`old/`](old/).

### v2.9.17 (09/12/2026) – Bản khuyên dùng
- Sửa lỗi dừng sau ~30 khách do báo nhầm "hết danh sách": Pancake tải thêm khách chậm → khi chạm đáy, script chờ tối đa ~10s và cuộn nhắc lại, chỉ kết luận hết danh sách sau 3 lần chờ không có khách mới.
- Panel hiện "Đang chờ Pancake tải thêm khách... (lần x/3)" trong lúc chờ.
- Lưu ý: khi hết khách thật, script mất thêm ~30s mới dừng.
- Gồm toàn bộ thay đổi của v2.9.16.

### v2.9.16 (08/12/2026)
- Page không có mẫu (VD không có /ck26) → không dừng lượt chạy: xóa mã khỏi ô nhập, bỏ qua khách, chạy tiếp.
- Ghi nhớ page thiếu mẫu trong lượt: khách sau cùng page bỏ qua ngay; chọn nhiều mã thì tự dùng mã page đó có.
- Trạng thái mới **⚠ Thiếu mẫu** (không tính lỗi/chặn, lượt sau vẫn gửi được) – có bộ lọc log, Copy CSV, tóm tắt cuối lượt.
- Tự cập nhật qua Tampermonkey từ GitHub.
- Gồm 2.9.15: máy chậm / mẫu có ảnh không còn thi thoảng báo "Không bấm gửi được" (tự bấm Enter lại, chờ tối đa 8s).
- Gồm 2.9.14: nhận đúng mẫu chỉ có ảnh / ảnh nằm ngoài ô nhập (lỗi page Aquamil Cambodia).

### v2.9.13
- Hiện số phiên bản trên tiêu đề panel.
- Xác minh ngay sau khi gửi, thời gian chờ tự học theo máy.
- Tùy chọn "Lỗi #10 coi như gửi được" → gửi nhanh hơn.
- Không làm mất bộ lọc Pancake trong lúc gửi; chỉ dùng ô Tìm kiếm 1 lần khi hết lượt (có cảnh báo đặt lại bộ lọc).
- Chỉ xác minh khách của page đang mở; không xác minh được sau 2 lần → coi như đã nhận.
- Chạy được ở chế độ gộp nhiều page.

### v2.9.2
- Mặc định giãn cách 0-0 (nhanh nhất).
- Nút ☑ Tất cả / ☐ Bỏ chọn mã.
- Bản dùng cho slide hướng dẫn.

### v2.9.1
- Đồng bộ danh sách mã từ Google Sheet chung, ℹ Ghi chú mã, giới hạn 1 tin/khách/ngày.
