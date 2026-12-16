# Năm đợt tối ưu hiệu năng Reylumi

Ngày 16/12/2026. Bản đối chiếu là `d061779` trên nhánh `fix/notification-confirm-20261215`. Tất cả phép thử dùng dữ liệu giả lập hoặc cơ sở dữ liệu cục bộ tách biệt. Chưa phát hành, chưa chạy migration ở môi trường thật.

## Người dùng sẽ thấy gì

- Khi Owner đang ở Staff mở yêu cầu của người khác, app giữ màn hình hiện tại và kiểm tra người nhận cùng quyền đối với lịch đích. Nhân viên thông thường vẫn chỉ thấy dữ liệu được phép.
- Khi Confirm thành công, popup đóng và danh sách phản ánh phiên bản vừa được máy chủ ghi. Bộ lọc Pending bỏ đúng lịch đó. Nếu người khác sửa lịch trước, app đối chiếu lại thay vì gắn trạng thái mới vào chi tiết cũ.
- Tab Chưa đọc giữ dòng đang xem cho đến khi đổi bộ lọc. Mở lại tab sẽ loại ngay những dòng máy chủ đã xác nhận đọc, kể cả khung hình đầu tiên.
- Settings mở trình chỉnh sửa khi cần và giữ bản nháp đã mở. POS trên điện thoại giữ thanh menu phía trên bảng Waiting và Saved.

## Phạm vi năm đợt

| Đợt | Thay đổi | Ranh giới phải giữ |
|---|---|---|
| 0 · Đo | Ghi mốc chạm, thấy nội dung, Confirm và kết quả đã lưu khi bật chẩn đoán. Đối chiếu mã gốc với mã sửa bằng cùng dữ liệu ở các điểm đọc chính. | Không thêm nội dung khách hàng vào bản ghi chẩn đoán, không tự gửi dữ liệu ra ngoài. Tách thời gian thao tác, số lượt đọc, tải nền và dung lượng. |
| 1 · Khung chung | Năm POST chỉ tra cứu không làm mới toàn app. Gộp kiểm tra phiên đang chạy cùng phạm vi. Với phản hồi thành công của các trang cho phép, giao diện xử lý kết quả song song với kiểm tra phiên. Dùng tập quyền đã xác minh riêng cho từng salon trong Settings. | Giữ kiểm tra ghi tại máy chủ, hết phiên, quản trị, đổi phạm vi và xử lý lỗi. Ownership vẫn đọc danh sách và kiểm tra lại khi mở. |
| 2 · Thông báo và lịch | Tách dữ liệu popup, đánh dấu đã xem, tổng chưa đọc và ảnh. Gom ảnh theo bảng. Xử lý hai đích gửi độc lập song song, giữ thứ tự trong từng đích. Dùng lại khung cho push iOS phù hợp. Đếm lịch Staff bằng HEAD, giảm đọc lịch công khai khi chưa chọn giờ, dùng lại quyền đọc Today, cập nhật riêng dòng Confirm. | Chỉ hiện sau xác thực. Kiểm tra lại yêu cầu có điều kiện 304. Không đánh dấu đã đọc trước khi nội dung hiện. Thiếu phản hồi đầy đủ, đổi tài khoản, hết quyền hay trùng cập nhật đều có đường xử lý riêng. Push khi app chưa sẵn sàng, quyền sắp hết hạn hoặc đang có hộp thoại tiếp tục qua đường mở trực tuyến đã kiểm tra. |
| 3 · POS | Giảm truy vấn Gift và Reward khi bảng bị ẩn. Kiểm tra lại khi mở và thanh toán. Portable bớt đọc trùng. Luồng gửi trực tiếp Owner và Portable ghi phiếu, hoàn tất phiên và đóng nháp trong cùng giao dịch. | Dùng thủ tục tài chính gốc. Khóa đúng mã yêu cầu và phiên bản nháp. Nếu đóng nháp lỗi thì hủy toàn bộ giao dịch. Gửi lại phiếu đã lưu không đóng giỏ sau. Không đổi hàng đợi ngoại tuyến Owner, phép tính tiền, tip hoặc lương. |
| 4 · Các trang khác | Trì hoãn tải mã trình sửa Settings. Chạy song song các phần độc lập của Reports, Payroll, Customers, Activity, Explore, Market, Campaigns, Admin và Support. Giới hạn số lượt đọc song song ở Activity. | Giữ thứ tự, điều kiện khách/người đăng nhập, quyền, kỳ lương, ngày kinh doanh, bộ lọc và tổng đầy đủ. Không lấy một trang dữ liệu để suy ra tổng tài chính. |

## Đo trên app Next.js và Supabase cục bộ

Mỗi luồng mở thông báo có một lượt làm nóng và ba lượt đo. Mỗi lượt bấm trên app trong Chromium, qua proxy Docker cục bộ. So với lần đo trước của cùng dự án, lịch sử thông báo và tải máy đã thay đổi. Các số dưới đây mô tả quan sát, chưa đủ để kết luận p95 hoặc tốc độ production.

| Thao tác | Lần đo trước | Mã cuối | Cách đọc |
|---|---:|---:|---|
| Chạm đến nội dung popup cùng vai trò | 848 ms | 850 ms | Trung vị gần như giữ nguyên. Khoảng mới 839–879 ms. |
| Owner đang ở Staff mở yêu cầu của nhân viên khác | 875 ms | 858 ms | Trung vị. Khoảng mới 843–894 ms. |
| Lưu trạng thái đã đọc | 1.379–1.916 ms | 478–571 ms | Sáu yêu cầu nền mỗi bản. Người dùng không cần chờ bước này để thấy nội dung. |
| Confirm từ trang thông báo | 1.369 ms | 1.475 ms | Một mẫu mỗi bản. Mẫu này chậm hơn. |
| Confirm từ chuông Bookings | 1.466 ms | 861 ms | Danh sách cập nhật sau 872 ms ở lần đo mới. |
| Confirm từ chuông lịch Staff | 1.353 ms | 846 ms | Danh sách cập nhật sau 871 ms ở lần đo mới. |

Cả sáu lượt mở và ba lần Confirm đều giữ khung, không tải lại tài liệu hoặc workspace. Trong ba ca Confirm, khoảng đo nội bộ từ xử lý lệnh tới nhận kết quả là 956, 679 và 673 ms. Thời gian bấm tới đóng popup còn gồm thao tác trình duyệt và dựng giao diện. Ở lần quan sát trước khi chốt bản, một lần mở đạt 1.875 ms. Số truy vấn máy chủ cùng khoảng thời gian có thể tăng do công việc nền. Chỉ có GET preview và POST đánh dấu đã đọc được ghi nhận từ thao tác bấm trên trình duyệt ở sáu mẫu cuối.

## Đối chiếu từng phần

| Điểm đo | Trước | Sau |
|---|---|---|
| Tín hiệu làm mới toàn app từ 5 POST đọc | 5 | 0 |
| Chờ kiểm tra phiên mô phỏng trễ 250 ms ở phản hồi hợp lệ | 252 ms | Dưới 1 ms chờ thêm, vẫn kiểm tra một lần |
| Đọc quyền thêm riêng ở bước dựng 10 cờ Settings cho 1, 3, 10 salon do Manager quản lý | 20, 60, 200 | 0, 0, 0. Vẫn xác minh đối tượng từng salon |
| JavaScript Settings tham chiếu ban đầu, cộng gzip từng tệp của bản build | 50 tệp, 746 KiB | 40 tệp, 474 KiB. Mười trang khác được đo tăng 1–2 KiB mỗi trang |
| Đếm 2.001 dòng Staff đại diện 2 lịch | 3 lần tải, 2.001 ID | 1 HEAD, 0 ID. Fixture PostgREST riêng trả đúng 3 lịch thực nghiệm, lọc nhân viên khác trả 0 |
| Today, bước đọc visits theo quyền được giao | 7 lần kiểm tra và 12 lượt SQL quyền | 1 và 0, dữ liệu visits bằng nhau |
| Đọc ngữ cảnh feed native | 2 | 1, giữ kiểm tra ở lớp ngoài |
| Gift và Reward ẩn trong 30 giây với đồng hồ kiểm soát | 25 và 12 lượt | 2 và 2 lượt. Dữ liệu nền có thể chậm tới 15 giây, mở lại và checkout kiểm tra ngay |
| Kiểm tra quyền ghi khi mở Portable | 3 | 2, giữ lần đầu và lần cuối |
| Campaigns, kiểm tra Owner và đọc cấu hình trong trang tổng hợp | 3 và 3 | 1 và 1. Lệnh độc lập vẫn kiểm tra mới |
| Activity với 9 salon | 9 đợt nối tiếp | 3 đợt, tối đa 4 lượt cùng lúc, tổng 9 lượt |
| Hồ sơ nhân viên liên kết, tra múi giờ bổ sung trong Payroll Analytics | 3 và 2 | 2 và 0 |

Đo mở thông tin salon lần đầu trên máy dev cho kết quả 24,85 giây khi trình biên dịch đang làm việc, 5,99 giây khi một số tuyến còn biên dịch và 2,39 giây khi đã làm nóng. Mở lại trong cùng phiên lần lượt mất 67, 63 và 59 ms. Tách mã giảm dung lượng đầu vào nhưng vẫn có chi phí lần mở đầu. Không dùng tốc độ trình biên dịch dev làm số liệu người dùng thật.

## Kiểm thử và giới hạn

- Bộ tổng trên bản sao đầu tiên có 2.831 ca, gồm 2.783 đạt, 21 lỗi thuộc 8 tệp và 27 bỏ qua theo điều kiện môi trường. Đã xử lý các lỗi test mô phỏng thiếu provider, bộ so sánh cũ, trạng thái Chưa đọc khi mở lại và vị trí bảng POS. Chạy lại 78 tệp trên bản cuối, gồm toàn bộ tệp từng lỗi, được 444 đạt, 0 thất bại và 1 bỏ qua. Ca SQL cần môi trường riêng đã chạy độc lập 11/11. Hai lượt có trùng ca. Không tính là đã chạy lại toàn bộ bộ tổng trên bản cuối.
- Kiểm tra trực tiếp 12 hành trình, 48 khung hình popup và chi tiết, 24 kích thước Settings, 72 tổ hợp kích thước và trạng thái dòng lịch, 29 ca bảng POS và 36 hồi quy liên quan. Mobile 320–430 và xoay ngang, tablet 768/820/1024 hai chiều, desktop 1280–1920, cửa sổ 900×650 và 900×600. Chỉ sửa hai selector CSS cho Waiting và Saved. Giữ cuộn bên trong ở màn hình ngang thấp.
- Bộ đo đầu tiên có lúc Chromium không còn trả được nội dung phản hồi đã tiêu thụ. Bộ đo mới đọc bản sao phản hồi trong trang thử, kiểm tra đúng ID và trạng thái, đối chiếu máy chủ, DOM và danh sách. Ghi nhận gốc vẫn giữ lỗi kiểm tra console. Phân loại riêng bằng bộ lọc có sẵn cho thấy 47 lần WebSocket tới fixture không có Realtime, 1 yêu cầu cố ý ngắt để thử Retry và 1 cảnh báo option Staff khớp mã gốc. Không có lỗi JavaScript của trang hoặc thông báo console chưa giải thích. 2.945 tệp nguồn khớp trước và sau, 91 đường dẫn khớp ở nguồn kiểm tra và bản build.
- Build tối ưu và TypeScript đạt. Có 585 tài nguyên offline. Kiểm tra gói Safari 16 đạt 435 action, 1.259 module và 0 action không hỗ trợ. Không biên dịch Swift bằng Xcode trên Windows. Lint 88 tệp thuộc phạm vi có 0 lỗi và 1 cảnh báo ảnh đã có. Lint toàn dự án còn 25 lỗi, 186 cảnh báo, khớp từng tệp, quy tắc và thông báo với mốc cũ.
- Dữ liệu kiểm thử và nhật ký nằm trong `artifacts/whole-app-performance-20261216`, `artifacts/app-performance-wave2-20261216` và `artifacts/whole-app-performance-wave4` của bản làm việc. Xem `functional-verified.json`, `after/real-clicks-summary.json`, `after/bundle-final.json`, `wave3/validation.json`, `lint-baseline-final.json`, `suite.log` và `retest1.log`.

## Khi ghép bản phát hành

Ghép sau `notification-retained-shell-20261215` và các phụ thuộc của nó. Áp dụng migration bổ sung `20261216060000_pos_receipt_atomic_completion.sql` trước server mới. Nếu thiếu migration, thao tác gửi trực tiếp mới không có RPC để hoàn tất. Các RPC cũ vẫn tồn tại. Kiểm tra lại trên nguồn phát hành đã ghép, build iOS, đo cold/warm trên iPhone thật, push từ nền, Realtime hai thiết bị, POS kết nối lại và đối chiếu với nhà cung cấp. Chưa kiểm chứng các điều kiện này trong môi trường thật.
