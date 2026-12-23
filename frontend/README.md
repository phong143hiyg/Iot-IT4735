# Web Thư viện A2

Mở [web quản trị trên laptop](http://127.0.0.1:5174) bằng tài khoản thủ thư hoặc quản trị viên. Tài khoản seed `ADMIN` dùng mật khẩu trong `backend/.env`.

Web hiển thị số người có mặt, sơ đồ ghế, môi trường, nhật ký RFID và tình trạng thiết bị. Trong **Quản trị**, có thể gán thẻ và cấu hình cảnh báo.

## Chạy với Docker

Chạy từ thư mục gốc, sau khi Mosquitto đã chạy. Dùng lệnh seed lần đầu theo [hướng dẫn backend](../backend/README.md).

```sh
docker compose --env-file backend/.env -p esp32-library -f backend/compose.yaml up -d --build
```

### Cài PWA trên điện thoại

Máy chủ HTTPS nội bộ dùng `LAN_HOST` và `LAN_HTTPS_PORT` trong `backend/.env`, mặc định là `192.168.1.4:8443`. Điện thoại cần cùng mạng với laptop. Cài đặt PWA cần trình duyệt tin cậy chứng chỉ HTTPS. [Tài liệu về ngữ cảnh bảo mật](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)

```sh
docker compose --env-file backend/.env -p esp32-library -f backend/compose.yaml --profile lan-https up -d web-lan
docker compose --env-file backend/.env -p esp32-library -f backend/compose.yaml cp web-lan:/data/caddy/pki/authorities/local/root.crt docs/A2-LAN-root.crt
```

Chuyển file **chứng chỉ công khai** `docs/A2-LAN-root.crt` đến điện thoại demo và đặt tin cậy trong cài đặt thiết bị. Sau đó mở [web HTTPS trên LAN](https://192.168.1.4:8443). Khóa riêng của CA nằm trong volume Docker. Có thể xóa chứng chỉ khỏi điện thoại sau buổi demo. [Caddy Local HTTPS](https://caddyserver.com/docs/automatic-https#local-https)

Trình duyệt hỗ trợ PWA sẽ có tùy chọn **Cài ứng dụng** hoặc **Thêm vào màn hình chính**. Khi mất mạng, ứng dụng có thể mở giao diện đã lưu. Dữ liệu trực tuyến lấy từ backend.

Cảnh báo tiếng ồn xuất hiện trong mục **Thông báo** của dashboard.
