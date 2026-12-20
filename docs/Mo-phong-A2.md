# Chạy thử quản lý Thư viện A2

- Mở [web quản trị](http://127.0.0.1:5175/) và đăng nhập bằng `ADMIN` với mật khẩu `QuanTriA2-SIM-01`.
- Mở [sa bàn ảo A2](http://127.0.0.1:5175/simulator) ở tab khác. Hai thẻ sinh viên mẫu là `SV001` (UID `A2010001`) và `SV002` (UID `A2010002`).

## Thử các luồng quản lý

1. Trên sa bàn, để cổng G01 ở **VÀO · IN** rồi quẹt thẻ `SV001`. OLED hiện lời chào, LED cổng chuyển xanh và mục **Tổng quan** tăng số người trong thư viện. Quẹt lại cùng thẻ ở chiều vào để kiểm tra bộ đếm chỉ tính một người.
2. Chọn **Ngồi xuống** ở S01. Sau vài giây, ghế hiện **Có người** và LED chuyển đỏ. Thử **Đặt balo** để ghế hiện **Còn đồ**, LED nhấp nháy cam. Chọn **Ghế trống** để ghế trở lại màu xanh.
3. Bấm **Đổi chiều IN/OUT** cho đến khi OLED hiện **RA · OUT**, rồi quẹt lại thẻ `SV001`. Số người trong thư viện giảm. Sơ đồ ghế tiếp tục phản ánh số đo cảm biến ở bàn.
4. Tắt **Wi-Fi #1** để kiểm tra ghế chuyển sang **Mất tín hiệu** và được loại khỏi số ghế trống. Tắt Wi-Fi #2, quẹt thẻ rồi bật lại để kiểm tra nhật ký được đồng bộ theo thời điểm quẹt.
5. Xem **Thiết bị và ra vào** để tra nhật ký, **Quản trị** để gán thẻ hoặc cấu hình ngưỡng môi trường, **Thống kê** để xem tỷ lệ lấp đầy và xuất CSV, hoặc **Lưu trữ** để tra hồ sơ từ phiên bản đặt chỗ.

## Điều khiển linh kiện

| Vị trí | Điều khiển và kết quả |
| --- | --- |
| Board #1, bàn T05 | Hai FSR402 và hai LD2410C ở S01/S02. Dùng các kịch bản có sẵn hoặc chỉnh ADC, khoảng cách và năng lượng radar. Quan sát màu hai dải WS2812B. |
| Board #1, khu A2 | SHT31 đo nhiệt độ và độ ẩm, BH1750 đo ánh sáng, INMP441 đo độ ồn. Bấm **Áp dụng số đo**, sau đó **Gửi mẫu môi trường**. Có thể tắt từng cảm biến. |
| Board #2, cổng G01 | RC522 đọc thẻ mẫu hoặc UID nhập tay, nút IN/OUT, OLED SSD1306, hai LED và còi. Bật **Âm thanh** để nghe còi từ trình duyệt. |
| Cả hai board | Bật/tắt nguồn và Wi-Fi độc lập. Hàng đợi trong bộ nhớ giữ tối đa 128 sự kiện cho mỗi board khi mất Wi-Fi. |

Sa bàn mô phỏng linh kiện và giao tiếp MQTT ở mức ứng dụng. Docker chạy web, API, Mosquitto, PostgreSQL và Redis với dữ liệu riêng. Mặc định **Đo nhanh** dùng 2 giây để ổn định trạng thái ghế trong sa bàn.

## Khởi động lại

Chạy từ thư mục `ESP32_Project` sau khi Docker đã mở.

```sh
sh backend/tools/start-simulation.sh
```

Chạy `SIM_FAST_RULES=true sh backend/tools/start-simulation.sh` để thử cảnh báo ồn với mốc 10 giây. Giữ file `backend/.simulation.env` để dùng lại dữ liệu mô phỏng.

Dừng bản mô phỏng và giữ dữ liệu bằng lệnh dưới đây.

```sh
docker compose --env-file backend/.simulation.env -p esp32-library-sim -f backend/compose.simulation.yaml stop
```

Cổng web mô phỏng chỉ nhận kết nối trên máy đang chạy Docker.
