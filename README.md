# IoT IT4735 · Thư viện A2

Dự án quản lý thư viện với hai ESP32-S3. Board bàn T05 theo dõi hai ghế và môi trường. Board cổng G01 ghi nhận lượt vào, ra qua RFID. Dashboard hiển thị dữ liệu qua MQTT, PostgreSQL và Socket.IO.

## Chạy mô phỏng

```sh
sh backend/tools/start-simulation.sh
```

Xem [hướng dẫn mô phỏng](docs/Mo-phong-A2.md) để mở dashboard và thử các kịch bản.

## Nạp firmware

Tạo cấu hình cục bộ khi triển khai trên máy mới.

```sh
cp -n include/deploy_secrets.example.h include/deploy_secrets.h
```

Điền Wi-Fi và thông tin Mosquitto trong `include/deploy_secrets.h`. Thiết lập broker và dashboard theo [hướng dẫn backend](backend/README.md). Chọn môi trường PlatformIO `seat_zone` cho board #1 và `gate_rfid` cho board #2.

- [Hướng dẫn lắp phần cứng](https://www.aurelionsol.io.vn/huong-dan-lap-rap.html)
- [Báo cáo dự án](docs/TranVanPhong.pdf)
