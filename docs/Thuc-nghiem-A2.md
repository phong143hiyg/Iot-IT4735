# Chặng E — Thực nghiệm thư viện A2

**Sa bàn** gồm khu `A2`, bàn `T05`, ghế `S01` và `S02`, Seat/Zone Node `esp32s3-t05` và Gate `G01`. Số liệu bên dưới được ghi ngày 17/12/2026 theo giờ Việt Nam. Các ca phần mềm dùng broker, PostgreSQL và Redis riêng, với chế độ demo nhanh. Ca trên hệ thống thật được ghi rõ trong bảng.

## Kết quả TC01–TC10

| Ca | Kết quả đã quan sát | Phần còn cần đo trên sa bàn |
| --- | --- | --- |
| TC01 · Ngồi yên | Chưa đo trên ghế thật. | Ngồi yên 30 phút, theo dõi `OCCUPIED` và số lần báo `AWAY` nhầm. |
| TC02 · Để balo giữ chỗ | Đạt ở môi trường thử với `ABSENT_ITEM`, `AWAY`, tự trả ghế và cờ còn đồ. | Đặt balo trên ghế thật, đo lại mốc 5 phút và hạn giải phóng theo cấu hình chuẩn. |
| TC03 · Người ở ghế bên | Mốc trống chưa đạt. Sau khi người thao tác báo đã dọn hai ghế, cả hai ghế vẫn có bản tin `PRESENT` với mục tiêu gần khoảng 30 cm. | Hiệu chỉnh FSR và vị trí radar, sau đó giữ ghế đích trống và thử người ngồi cách khoảng 1 m. |
| TC04 · Không đến | Đạt ở môi trường demo. Backend chuyển `NO_SHOW`, trả ghế và ghi vi phạm. | Đo lại hạn 15 phút trên cấu hình chuẩn. Telegram vẫn tắt theo lựa chọn của nhóm. |
| TC05 · Check-in từ xa | Backend từ chối QR sai chữ ký. QR hợp lệ với bản tin `ABSENT` vẫn chờ cảm biến và chỉ xác nhận khi nhận `PRESENT` mới trong cửa sổ kiểm tra. | Thử QR hợp lệ từ xa đủ 60 giây sau khi xác nhận cảm biến báo trống đúng. |
| TC06 · Hai người đặt trùng | **Đạt trên hệ thống thật.** `SV001` nhận HTTP `201` sau 7,7 ms, `SV002` nhận `409` sau 9,0 ms khi cùng đặt `A2-T05-S02`. Lượt đặt thử đã được hủy và API trả `200`. | Hai thời gian là thời gian phản hồi HTTP quan sát tại máy chạy phép thử. |
| TC07 · Quẹt OUT | Đạt ở môi trường thử. `OUT` kết thúc phiên, ghế về `FREE`, gửi LED xanh và phản hồi MQTT khoảng 42 ms. Gate thật đã được kiểm tra với hai UID đã gán. | Quẹt `OUT` khi đang có phiên ngồi thật và đo thời gian tới khi LED tại ghế đổi màu. |
| TC08 · Mất mạng | Nhật ký thật ghi Gate chuyển `offline` rồi `online`. | Tạo gián đoạn 10 phút có kiểm soát cho ESP32-S3 #1, quan sát LED cục bộ và đối chiếu bản tin gửi bù. |
| TC09 · Cảnh báo ồn | Máy chủ thật tạo cảnh báo sau 180,1 giây kể từ bản tin bắt đầu chuỗi vượt ngưỡng. Môi trường thử cũng xác nhận cảnh báo khi `lux` trống. | Đối chiếu bằng máy đo tham chiếu và ghi lại thời điểm bắt đầu phát âm. |
| TC10 · Chính xác và độ trễ | Đường MQTT → backend → Socket.IO truyền đúng cả 100 bản tin kiểm thử phần mềm. Trung vị 4,98 ms, P95 15,08 ms. | Thu đủ 100 mẫu thao tác thật để đánh giá cảm biến, bộ lọc 10 giây và độ trễ hiển thị toàn luồng. |

## Nhật ký và mốc đo

- Nhật ký MQTT thật bắt đầu lúc **19:38:37**. Bộ ghi theo dõi các gói trạng thái thiết bị, ghế, môi trường và Gate trong 7 ngày nếu laptop, broker và thiết bị chạy liên tục. UID thẻ không được lưu trong file đo.
- File [nhật ký MQTT](thuc-nghiem/mqtt-2026-12-17T12-38-37-043Z.jsonl) lưu thời gian nhận tại máy chủ. File [kết quả TC06](thuc-nghiem/ca-kiem-thu.jsonl) lưu mã HTTP, thời gian và kết quả hủy lượt thử.
- [Ảnh dashboard thật](thuc-nghiem/dashboard-a2.png) ghi lại giao diện trong giai đoạn hiệu chỉnh.
- Sau khoảng 82 phút, nhật ký ghi 440 bản tin, trong đó có 174 bản tin trạng thái mới từ S01, 158 từ S02 và 79 bản tin môi trường. Khoảng thời gian này bao gồm cả các lần nạp lại firmware và kết nối lại.
- Cửa sổ đo ADC đầu tiên gồm 160 mẫu S01 (3.172–4.095) và 159 mẫu S02 (2.650–4.095), với lần lượt 63 và 47 mẫu chạm 4.095. Ngưỡng đang dùng là 800 cho cả hai ghế. Cửa sổ này chưa có nhãn tải đồng bộ nên dùng để phát hiện dải ADC cao, chưa dùng để chọn ngưỡng mới.
- Lúc 21:01, sau khi người thao tác báo đã thả tự do cả hai miếng FSR, cửa sổ 16 mẫu mỗi ghế vẫn cho S01 dao động 2.323–4.095 và S02 dao động 31–4.095. [Log hiệu chỉnh](thuc-nghiem/hieu-chinh.jsonl) chứa các mẫu gốc. Kết quả chưa cho mốc không tải ổn định. Bước kiểm tra tiếp theo là điểm ADC ở GPIO 4 và GPIO 5, từng điện trở 10 kΩ kéo xuống GND chung và từng FSR nối tới 3V3.
- Sau lần kiểm tra dây đầu tiên, bốn bản tin mỗi ghế vẫn ghi S01 2.347–4.095 và S02 852–3.654. Kết quả nằm trong [log đo lại ADC](thuc-nghiem/kiem-tra-fsr.jsonl). Phép thử tiếp theo tách riêng nhánh FSR khỏi 3V3, giữ các điện trở kéo xuống để đo điểm ADC độc lập.
- Khi người thao tác báo đã tách nguồn 3V3 khỏi cả hai FSR, bốn bản tin mỗi ghế vẫn ghi S01 1.674–4.095 và S02 ở 4.095. Mốc trống chưa ổn định ngay cả khi tách nhánh FSR, vì vậy cần xác nhận đường kéo xuống bằng cách nối riêng mỗi điện trở 10 kΩ tới chân GND của chính board.
- Trong năm lần thăm dò trên board #1, cả GPIO 4 và GPIO 5 đều đọc LOW ở cả 11 mẫu khi bật kéo xuống nội và HIGH ở cả 11 mẫu khi bật kéo lên nội ở chế độ đầu vào số. Kết quả phù hợp với điểm đo có trở kháng cao, chưa thấy tác dụng kéo xuống ổn định của điện trở ngoài. Sau khi khôi phục ADC, GPIO 4 vẫn đọc 3.567–3.929 và GPIO 5 đọc 331–951. [Log thăm dò chân](thuc-nghiem/adc-kiem-tra-noi.jsonl)
- Khoảng cách giữa các gói, RSSI và các lần đổi trạng thái được theo dõi trực tiếp. Tỷ lệ mất gói cần dữ liệu phát/nhận đối chiếu theo cùng chu kỳ hoặc có số thứ tự bản tin.

## Độ trễ phần mềm trên bộ thử riêng

Phát 100 bản tin MQTT đã gắn trạng thái, luân phiên hai ghế, rồi đối chiếu trạng thái trên Socket.IO theo ghế và dấu thời gian. Nhận đúng 100/100, độ trễ nhỏ nhất 3,07 ms, trung vị 4,98 ms, P95 15,08 ms và lớn nhất 15,89 ms. Phép đo bắt đầu từ lúc phát MQTT, sau bước nhận diện và ổn định cảm biến trong luồng thực.

- [Dữ liệu 100 bản tin kiểm thử phần mềm](thuc-nghiem/tc10-phan-mem.csv)
- [Biểu đồ phân bố độ trễ](thuc-nghiem/tc10-phan-mem.png)

## Đo thêm trên sa bàn

Firmware hiệu chỉnh gửi thêm `fsr_adc`, `move_cm` và `still_cm` trong bản tin ghế. Sau khi nạp cho Seat/Zone Node, ghi mẫu ghế trống, đặt balo và ngồi thật cho từng ghế. Chỉ đổi ngưỡng nếu các vùng ADC trống và có tải tách biệt. Thử để ghế bên trống và giữ người ngoài vùng 75 cm để đối chiếu radar.

Lệnh `adc-pulls` trong Serial Monitor ở 115200 baud kiểm tra điện trở kéo nội trên GPIO 4 và GPIO 5 rồi khôi phục ADC cho firmware. Các giá trị dùng để chẩn đoán kết nối, còn ngưỡng FSR được giữ nguyên.

```sh
docker compose -p esp32-library -f backend/compose.yaml --profile experiment up -d --no-deps evidence
python3 backend/tools/test-booking-race.py --output docs/thuc-nghiem/ca-kiem-thu.jsonl
python3 backend/tools/measure-seat.py --seat S01 --samples 100
```

`measure-seat.py` dùng thời điểm người thao tác bấm Enter và thời điểm nhận MQTT. Chỉ số sau trừ khoảng ổn định 10 giây là độ trễ tới MQTT, cần đối chiếu riêng với thời điểm trình duyệt và LED cập nhật để nghiệm thu toàn luồng.
