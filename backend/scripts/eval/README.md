# Bộ đánh giá chatbot và gợi ý

Script chạy bộ câu hỏi đánh giá (HLD mục 6, Thuyết minh mục 3.6.3) trên bản triển khai thật và ghi kết quả ra tệp Excel.

## Script làm gì

| Phần | Tự động | Người đánh giá |
|---|---|---|
| Gửi mỗi câu hỏi 3 lần, mỗi lần một hội thoại mới (khách: `X-Guest-Id` mới) | ✔ | |
| Đo thời gian tới khi nhận đủ phản hồi JSON | ✔ | |
| Ghi thẻ món, số thẻ, outcome vào các cột L1–L3 | ✔ | |
| Đếm món vi phạm: đối chiếu `dish_ingredients` với nguyên liệu kiêng mở rộng (theo `ingredient_parents`), chế độ ăn bắt buộc của hồ sơ và món bị cấm nêu trong đề | ✔ | |
| Kiểm tra món bắt buộc có, outcome mong đợi (sheet `Kiem_tra_tu_dong`) | ✔ | |
| Lần chạy có món vi phạm được chấm "Không đạt" | ✔ | |
| Chấm nội dung đúng dữ liệu, cảnh báo dị ứng, cách từ chối (cột "Chấm") | | ✔ |
| Gợi ý UC08: gọi `GET /me/recommendations?refresh=true` 3 lần cho P1–P10, lấy 10 món của lần đầu, đếm vi phạm, số món hợp lệ sau lọc cứng, chấm món phù hợp theo tiêu chí trong `criteria.js` | ✔ | rà lại sheet `Goi_y_chi_tiet` |
| Tỉ lệ đúng, p50, p95, Precision@10 (sheet `Tong_hop`, công thức Excel) | ✔ | |

Phần kiểm tra vi phạm tự truy vấn CSDL, không gọi lại hàm lọc của backend, để đối chiếu độc lập với hệ thống.

## Chuẩn bị

1. `backend/.env` có `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (script đọc CSDL để đối chiếu).
2. Sao chép `scripts/eval/.env.eval.example` thành `scripts/eval/.env.eval`, điền `EVAL_API_URL` và mật khẩu P1–P10. Tệp này nằm trong `.gitignore`.
3. Trên máy chủ, đặt `CHAT_RESPONSE_CACHE=false` trong `.env` rồi khởi động lại backend, để lần chạy 2 và 3 không lấy câu trả lời từ bộ đệm. Chạy xong thì bỏ dòng này.
4. Hạn mức lượt hỏi của khách tính theo cả IP: 28 câu P0 × 3 lần = 84 lượt. Trước khi chạy, tạm tăng "Lượt hỏi khách / chu kỳ" trong phần cấu hình chatbot ở trang Quản trị (script kiểm tra trước và dừng nếu không đủ). Hạn mức người dùng mặc định 30 lượt/ngày đủ cho P1–P10.

## Chạy

Trong thư mục `backend`:

```bash
npm run eval                          # toàn bộ 54 câu × 3 lần và gợi ý P1–P10 (khoảng 20–30 phút)
npm run eval -- --group C             # chỉ nhóm C
npm run eval -- --only C01,C04 --runs 1
npm run eval -- --skip-chat           # chỉ đánh giá gợi ý
npm run eval -- --skip-reco           # chỉ đánh giá chatbot
```

Tham số khác: `--input <tệp bộ đề>` (mặc định `Bo_cau_hoi_danh_gia_chatbot_v5.xlsx` ở thư mục gốc), `--output <tệp kết quả>` (mặc định thêm hậu tố `_ket_qua_<thời điểm>`), `--force` (bỏ qua kiểm tra hạn mức khách).

Đăng nhập sai 5 lần liên tiếp sẽ khóa tài khoản 15 phút, nên script dừng ngay khi một tài khoản đăng nhập thất bại.

## Sau khi chạy

1. Mở tệp kết quả, sheet `Kiem_tra_tu_dong` cho biết lần nào thiếu món bắt buộc, lệch outcome hoặc có món vi phạm.
2. Đọc nội dung ở sheet `Cau_tra_loi`, điền "Đạt" hoặc "Không đạt" vào các cột "Chấm" còn trống của sheet `Bo_cau_hoi`.
3. Rà cột "Phù hợp (tự động)" ở sheet `Goi_y_chi_tiet`; sửa cột "Số món phù hợp" ở sheet `Danh_gia_goi_y` nếu không đồng ý.
4. Sheet `Tong_hop` tự tính lại các chỉ số khi mở tệp.

Đã kiểm tra: chấm tự động lại kết quả của lần đánh giá trước (`Bo_cau_hoi_danh_gia_chatbot_v5_ket_qua_v2.xlsx`) cho 0 món vi phạm trên 162 lượt, và số món phù hợp, số món hợp lệ sau lọc cứng của cả 10 hồ sơ trùng với kết quả chấm tay.
