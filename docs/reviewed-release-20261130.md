# Rà soát và phát hành 30/11/2026

## Web đã phát hành

- Production ban đầu: `dpl_5ZzzfVeP8pEc4eGkGKXbkR1fWw5x`, bản Membership mới nhất. Tải lại archive từ Vercel, xác minh từng phần SHA1 và đủ 4.422 file SHA256; không dùng nguyên nhánh Portable cũ để ghi đè production.
- Bản tích hợp: `dpl_3BQTJ6uuPYNqp5AThkJ3s4bq9bGo`, code `19f297f2d26c6568d99707aa3901edfcd48faad6`. Đối chiếu đủ 4.439 file uploaded-source, không thiếu baseline, không sai hash hoặc thiếu overlay.
- Bản bổ sung nền đăng nhập toàn màn hình: `dpl_CyKpHX4Sb5sc8Zk12GPtBwivD9U4`, code `23ef8db`. Giữ đủ 4.439 file của bản tích hợp.
- Bản cuối hoàn tất nhánh điều hướng cũ: `dpl_GqDdycUcu1D5m3iGserocXb7e8fS`, code `6b3bf3c`. Giữ đủ 4.439 file. Source SHA256: `827e36695c4af3acbfcef719beb665cc912230519ba67138f2ca83f0cd020c6c`; overlay SHA256: `ad68873831fb87567ecbf610bd2a5de785fd26465f7dcdfd775282dbbc140eb6`.
- Đã kiểm tra live alias trước mỗi promotion và đọc lại sau promotion.

## Nội dung đã ghép

1. Portable browser trên Windows/iPad và màn hình khách: wallpaper, giao diện glass, Settings theo nhóm, services đồng kích thước, các trang và hộp thoại liên quan. Style chỉ hoạt động trên các route Portable/customer được chọn, viewport từ 768px, loại trừ native iOS và điện thoại. Không cần thay installer Windows vì đây là nguồn giao diện web mà Portable hiện tại tải.
2. Services/add-on/staff selection: sửa cột trống làm tên và giá bị bó hẹp; giữ avatar ở đúng biến thể.
3. Thứ tự category/service trong Services và Booking, ảnh đúng dịch vụ, mô tả mở độc lập với checkbox. Giữ category cards, xóa dịch vụ có xác nhận, tạo inline add-on, khóa upload ảnh, draft Booking và các chức năng đã live. Sắp xếp không chứa dịch vụ đã soft-delete.
4. Account phone OTP: kiểm tra số trùng trước khi tạo challenge/gửi hoặc sử dụng OTP; không tính lỗi hạ tầng thành lần nhập sai. Không gửi SMS thật trong QA.
5. Hoàn tất POS navigation/layout cũ: phần đổi ngày/query và Staff Settings đã có trong baseline và chạy lại đạt trên Chromium/WebKit; khôi phục phần tiêu đề và Back to More còn thiếu ở các trang con. Giữ frame mới hơn, không copy đè file cũ.

## Kiểm chứng

- Full production build, TypeScript và offline assets đạt cho bản tích hợp và bản sửa nền cuối.
- 16 kiểm tra OTP/focus/ordering/SQL đạt; Services reorder, drag, filter, cancel, retry/save và Booking browser flow đạt trên nguồn tích hợp.
- Kiểm tra mô tả/ảnh/checkbox độc lập đạt. Add-on/staff selection đạt trên Chromium và WebKit tại 18 độ rộng.
- Portable Windows/iPad/customer flow và phone/native exclusion đạt; bản sửa nền chạy lại hai regression cases đạt.
- Hai migration thêm cột/hàm tương thích dữ liệu được chạy thử trong transaction rồi rollback, sau đó áp dụng một lần bằng wrapper có preimage guard và xác minh ledger/ACL. Hash hàm lưu shared services và policy sở hữu phone giữ nguyên. Không xóa dữ liệu hoặc thay quyền anon.
- Lint: 0 lỗi; còn 6 cảnh báo trong PublicBookingClient, gồm biến cũ không còn dùng và ref cleanup.
- Kiểm tra HTTP live: trang chính, Explore, Membership, Market, Privacy, Portable, customer display, Services và Bookings đều trả 200. Explore APIs trả 405 với GET như hợp đồng POST; đây không phải kiểm chứng truy vấn tìm kiếm đã đăng nhập.
- Ảnh live và computed styles xác nhận login có wallpaper đủ viewport ở 1440/1024/768px; 390px không bật glass. Không có overflow hoặc pageerror trong smoke này.
- QA thao tác dùng dữ liệu giả và chặn server actions/network tại ranh giới; smoke live là anonymous. Không coi đó là nghiệm thu tài khoản vận hành thật, Safari/iPad vật lý hoặc Windows installer đã cài.

## Native

Native bắt đầu từ đúng nguồn đã upload của 1.0.1 (108), commit `8454055245ca9a42a315e8f2a37b3dab2a64b413`. Nguồn gửi workflow: `c4de0bfdcd5cb5df63442cc64531c0ee713590ae`, run `46550302370`.

Đã giữ nguyên nguồn Swift, signing, workflow, package và Print Check unavailable/billing defer; giữ ReceiptContext, native platform boundary và download-expiry mà web baseline không có. TypeScript, Safari16 bundle (405 actions, 1.117 modules, 0 unsupported), 8 focused cases và 2 Services/Booking browser flows đều đạt.

1.0.1 (109) đã upload accepted, Apple VALID, IN_BETA_TESTING và được cả hai nhóm đang có Reylumi Internal/Reylumi support truy cập. Đủ 280/280 tests trong 16 host invocations; xác minh 4.495 source files và 378 bundle files khớp commit/archive. Availability GET-only run `46553382232`, baseline 108; không tạo nhóm/tester, gửi lời mời hoặc thay Store metadata. Source SHA256 `53a69567d6102830dabdea56a7a697b5664ae3c5d2b5b8c77ad08b77a1bf1039`. Không phải App Store publication hoặc nghiệm thu thiết bị vật lý.

## Phần không được gộp mù

Đã kiểm kê 395 worktrees và 256 pending event rows ở đầu lượt; đây là inventory, không phải 256 thay đổi sản phẩm độc lập cần copy. Những snapshot cũ có file khác baseline không tự chứng minh chức năng còn thiếu; nhiều Services, SEO, navigation và layout đã được phát hành bằng revision mới hơn.

- Các nguồn working/blocked, gate account-erasure/retention/export, MFA/backend và khai báo/Store chưa hoàn tất vẫn giữ nguyên. Không chạy worker xóa/retention hoặc tự mở Print Check, billing, tracking hay quyền thiết bị.
- Payroll tax mobile layout thuộc shared tax component chưa có trong web baseline hiện tại. Không thêm một component không được sử dụng rồi gọi đó là đã triển khai; phần này còn cần ghép đầy đủ dependency Tax và kiểm chứng với nguồn web mới.
- Các revision lịch sử chỉ có source/local evidence, các thay đổi không thuộc Reylumi web và các nguồn không xác minh được vẫn được giữ trong pending. Lượt này không tuyên bố đã phát hành toàn bộ journal lịch sử.

Evidence chi tiết: `artifacts/reviewed-all-20261130/` trong worktree này; inventory gốc ở `C:/Reylumi-worktrees/portable-glass-ui-20261130/artifacts/reviewed-all-20261130/`. Native evidence ở `C:/Reylumi-worktrees/reviewed-all-native-20261130/artifacts/reviewed-all-native-20261130/`.
