# Reylumi 1.0.1 · Chuẩn bị bản sau 119

Ngày 17/12/2026 theo giờ Chicago. Nhánh fix/store-preflight-20261217 tách từ a9d8a3a của bản phát hành chung. Cần ghép vào nguồn web và iOS mới nhất trước khi phát hành. Chưa triển khai hoặc thay đổi hồ sơ trên Apple.

## Thay đổi và phạm vi

- Chủ dự án xác nhận không tracking theo định nghĩa ghép dữ liệu quảng cáo chéo hay chuyển cho bên môi giới. PrivacyInfo.xcprivacy liệt kê 23 loại có liên kết, gồm vị trí chính xác và thời gian xử lý. Giữ CA92.1 và 35F9.1. Đã sửa tên biên nhận mà workflow lấy từ script kiểm tra archive. Bảng trả lời và tệp bằng chứng ở thư mục kiểm tra cục bộ. Việc khai báo trong binary và công bố trên App Store Connect là hai bước riêng.
- Campaigns trên iPhone và iPad giữ báo cáo, số dư, kiểm soát thanh toán và khả năng ngừng chi tiêu. Không tạo giao dịch mới, thêm thẻ, bật tự nạp hay bắt đầu, cấp vốn, tiếp tục hoặc chạy lại quảng cáo qua iOS. Chỉnh hạn mức chuyển sang web vì chưa có cập nhật nguyên tử chỉ cho giảm. Không tự hủy thiết lập có trước. Các thao tác web vẫn kiểm tra quyền Owner và salon. Cờ nhận diện kênh iOS không cấp quyền.
- Cầu nối chỉ nhận yêu cầu kiểm tra và mở. StoreKit xác minh USA khi hiển thị và khi chạm. Chỉ mở https://reylumi.com/campaigns, không mang danh tính hay phiên thanh toán. Chưa có kết quả khả dụng thì ẩn liên kết. Đường dẫn phụ có tham số không thuộc luồng này. Đối chiếu [hướng dẫn Apple 3.1.1(a) và 3.1.3(g)](https://developer.apple.com/app-store/review/guidelines/) khi thay đổi thị trường.
- Market hiển thị đúng mua bằng thẻ, thử miễn phí, quyền thành viên và gia hạn. Đọc trạng thái dùng thử không xóa cache. Kích hoạt vẫn làm mới. Tiền cọc dịch vụ tại salon dùng riêng luồng Stripe Checkout, kiểm tra máy chủ và trình duyệt, giữ phiên khi ra Safari, cho phép tiếp tục hoặc kiểm lại biên nhận.
- Không thay đổi giá, dữ liệu cũ, số tiền, bí mật, quyền mua đã cấp, schema hoặc cài đặt production. Có thay đổi hành vi của app cũ sau khi máy chủ được cập nhật. Bản cũ có thể còn nút mua quảng cáo nhưng thao tác bị từ chối. Cần phối hợp bản web và iOS. Không dùng hồ sơ Store đang chọn build 118 để xác nhận mã mới.

## Kiểm thử và bàn giao

Đã xây dựng web và tài nguyên ngoại tuyến, kiểm tra TypeScript và ESLint theo tệp. Có lỗi lint của bản gốc ở ngoài các tệp sửa. Bộ tổng chạy trong khi chuẩn bị nguồn. Tám tệp từng lỗi được chạy lại sau khi bổ sung phụ thuộc kiểm thử, chờ đúng phản hồi lịch và cập nhật mô hình cache. Không bỏ điều kiện kiểm tra. Các ca thanh toán bên cung cấp dùng dữ liệu giả lập. WebKit và Simulator không chứng minh thiết bị thật, StoreKit thật hoặc Stripe thật.

Thư mục bàn giao là [store-preflight-20261217](C:/Reylumi/artifacts/store-preflight-20261217/checklist.vi.md). Đối chiếu bảng App Privacy, thiết bị, ảnh, giao dịch, quyền truy cập, Digital Goods, xếp hạng tuổi, các thỏa thuận và xuất khẩu mã hóa trước khi gửi. Khi có lệnh phát hành, kiểm lại nguồn đang chạy, ghép đồng thời các thay đổi liên quan, tạo lại app-local bundle, chạy kiểm tra native, đối chiếu manifest trong archive lẫn IPA và chọn đúng bản đã thử. Không có migration hoặc biến môi trường mới. Chưa có lệnh nộp Apple.
