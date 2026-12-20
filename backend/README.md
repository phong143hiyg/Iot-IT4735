# Backend Thư viện A2

Backend quản lý lượt vào/ra bằng RFID, trạng thái ghế từ cảm biến và môi trường khu A2. Ứng dụng sử dụng Express, MQTT.js, PostgreSQL, Redis/BullMQ và Socket.IO.

## Khởi động

Chạy từ thư mục gốc. Dùng `backend/.env.example` để tạo `backend/.env` khi triển khai trên máy mới. Đặt riêng `JWT_SECRET` dài ít nhất 32 ký tự và các mật khẩu demo dài ít nhất 12 ký tự. Dùng cấu hình broker ở `infra/mosquitto/.env`.

```sh
docker compose -p esp32-project-mqtt -f infra/mosquitto/compose.yaml up -d
docker compose --env-file backend/.env -p esp32-library -f backend/compose.yaml up -d --build
docker compose --env-file backend/.env -p esp32-library -f backend/compose.yaml exec api npm run seed
curl -fsS http://127.0.0.1:3000/api/health
```

Lệnh seed tạo `SV001`, `SV002` và `ADMIN` khi chưa có tài khoản. Sinh viên dùng thẻ đã được gán tại cổng. Thủ thư và quản trị viên đăng nhập web. Để thử trước bằng linh kiện ảo, xem [hướng dẫn mô phỏng](../docs/Mo-phong-A2.md).

## API

Các đường dẫn có tiền tố `/api`. Sau khi đăng nhập bằng tài khoản thủ thư hoặc quản trị viên, gửi tiêu đề `Authorization: Bearer <token>`.

| Phương thức và đường dẫn | Dữ liệu hoặc kết quả |
| --- | --- |
| `POST /auth/login`, `GET /auth/me` | Đăng nhập bằng `student_code` và `password`, xem tài khoản hiện tại |
| `GET /seats`, `GET /zones` | Trạng thái ghế và môi trường |
| `GET /presence` | Số người có lượt quẹt hợp lệ gần nhất là vào |
| `PUT /seats/:seatId/availability` | Bật hoặc kết thúc bảo trì bằng `{available}` |
| `GET /gate-logs`, `GET /devices`, `GET /users` | Nhật ký thẻ, trạng thái thiết bị và danh sách tài khoản |
| `PUT /users/:studentCode/card` | Gán UID bằng `{card_uid}` hoặc gửi `null` để gỡ thẻ |
| `GET /reports`, `GET /reports/csv` | Tỷ lệ sử dụng ghế, tiếng ồn, lượt vào và ra trong 24 giờ qua |
| `GET /settings`, `PUT /settings` | Ngưỡng cảnh báo độ ồn và ánh sáng |
| `GET /archive/reservations` | Hồ sơ đặt chỗ cũ, phân trang bằng tham số `before` |

Để gán thẻ, quẹt tại G01 để lấy UID trong nhật ký, rồi mở **Quản trị** trên web. Mỗi người được tính theo chiều của lượt quẹt hợp lệ mới nhất, kể cả khi cổng gửi lại nhật ký sau mất mạng. Tỷ lệ lấp đầy dựa trên thời gian giám sát của các ghế đang hoạt động. Ghế bảo trì hoặc mất tín hiệu được loại khỏi số ghế trống. Mặc định ghế chuyển sang mất tín hiệu sau 45 giây thiếu bản tin cảm biến hoặc ngay khi nhận được thông báo board ngoại tuyến.

Socket.IO nhận token qua `auth.token` và hỗ trợ `seat:updated`, `zones:updated`, `settings:updated`, `device:updated`, `gate:swipe`.

Lần đầu nâng cấp, lượt đặt đang chờ được đánh dấu lưu trữ và phiên sử dụng cũ còn mở kết thúc tại thời điểm chuyển đổi. Các bảng đặt chỗ, phiên, vi phạm và thông báo cũ được giữ trong PostgreSQL. Các nguồn dữ liệu để giám sát tiếp tục hoạt động qua MQTT.
