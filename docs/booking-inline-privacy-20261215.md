# Booking inline actions và thu hồi liên hệ Staff — 2026-12-15

Đã triển khai cục bộ theo minh họa được chủ dự án duyệt. Chưa deploy, push, áp migration production, gửi thông báo qua provider hoặc upload Apple.

## Phạm vi và hành vi

- Owner/manager `/bookings`: giữ bảng Time / Staff / Services / Customer và lưới Professional 15 phút hiện có. Filter chuyển sang ô cuối ngay sau Customer; ở Professional nằm trong header cột nhân viên cuối.
- Thay `>` bằng menu ba chấm có Details, Quick edit và các hành động được phép. Details dùng dữ liệu đã tải; mở/đóng không thay URL, thêm `bookingId` hoặc đọc lại toàn workspace. Liên kết sâu cũ vẫn hoạt động.
- Quick edit tái sử dụng trình sửa dịch vụ hiện có, lưu vào đúng booking và giữ bản nháp khi xung đột. Khóa điều hướng trong lúc sửa, giữ editor nếu lịch bị chuyển khỏi ngày/bộ lọc bởi một cập nhật khác, và loại bỏ editor khi đổi scope/quyền.
- Confirm, Cancel và No-show giữ guard phân quyền, phiên bản, thời gian, lịch sử No-show, đặt cọc và ticket. Có chống nhấn lặp, xem lại dữ liệu mới khi conflict và giữ lý do đã nhập khi lỗi. Mở menu/Details không đọc lại workspace; refresh sau ghi hoặc khi chủ động chọn xem lại dữ liệu mới, cùng cơ chế live refresh hiện có.
- Giữ Book again, Visit history, Send booking link, lịch sử appointment, ghi chú và thông tin tài chính đã có; các phần phụ chỉ tải khi người dùng yêu cầu.
- Staff Schedule/My Work: liên hệ có cấu trúc (phone/email/link) cần quyền mới được xác minh đúng salon và scope. Không đổi bố cục Staff, tên khách, dịch vụ, ghi chú tự do, thu nhập hoặc thông tin liên hệ của chính nhân viên.

## Cơ chế thu hồi và lưu trữ

`StaffCustomerContactPrivacy` dùng chung một policy store cho các màn hình giữ sẵn trong cùng scope/salon. Store bắt đầu ở trạng thái ẩn, kiểm tra revision tăng dần và generation của request; phản hồi cho phép cũ không thể mở lại quyền sau khi đã thu hồi.

Hint Settings thu hồi trước rồi xác minh lại. Offline, ẩn ứng dụng, đổi scope/reset, lỗi API và hết hạn cũng thu hồi. Khi mất hint, poll mỗi 10 giây; lease hiển thị tối đa 15 giây tính từ lúc bắt đầu request, không phải lúc phản hồi về. Đây là giới hạn trong ứng dụng; chưa xác nhận hành vi của WebKit khi hệ điều hành treo tiến trình trên máy thật.

Các bản Staff trong memory, phản hồi đang tải, IndexedDB và snapshot native cũ/mới được làm sạch trường liên hệ. ETag/hash phần dữ liệu đã làm sạch bị bỏ để khi bật lại quyền phải lấy projection đầy đủ. Số điện thoại được tự điền từ hồ sơ bị xóa khi thu hồi; số do nhân viên tự gõ và phép tra cứu bằng số đầy đủ giữ quy tắc sẵn có. Không tự sửa nội dung ghi chú tự do hoặc suy đoán các trường DTO tương lai.

API policy mới chỉ trả salon/scope/visible/revision, có xác thực và `no-store`; lỗi trả trạng thái ẩn. Named native read `http.staff.customer-contact-policy` không cache. Query dùng `expectedScope` vì `scope` là khóa dành riêng của native envelope.

Migration `20261216011000_staff_contact_policy_revocation.sql` chỉ thêm revision và trigger hint không chứa liên hệ; giữ setter chỉ dành cho owner và ACL hiện có. Giá trị mặc định khi chưa có Settings row vẫn là visible/revision 1; lần insert hidden đầu tiên tăng revision và phát hint. Không sửa customer, booking, payroll, payment hoặc dữ liệu cũ.

## Thay đổi logic và ảnh hưởng

Menu/trình sửa được tách từ row thành helper dùng chung cho List và Professional để cùng dùng một bộ guard. Key row chuyển sang booking ID ổn định để không mất bản nháp khi `updated_at` thay đổi. ACK lưu theo scope và phiên bản, không đè dữ liệu server mới hơn.

Full workspace read được chuyển vào async child trong Suspense. Preview, quyền và redirect Settings giữ nguyên; parent render bị hủy trước khi child chạy không còn tạo promise đọc dữ liệu riêng tư không được theo dõi.

Create appointment của Staff từng đặt modal bên trong Calendar có thể đóng. Sau khi chọn gợi ý khách hàng, React xóa option trước khi document xử lý click; dismissal coi target đã tách khỏi DOM là click ngoài, đóng Calendar và ẩn form con. Modal được chuyển vào overlay portal sẵn có, giữ trigger và Staff token/context; không sửa dismissal dùng chung hoặc quy tắc tạo lịch.

Phạm vi cache dùng chung được giới hạn vào `staff.schedule` / `staff.my-work` và domain tương ứng; các loại dữ liệu Owner/Portable/Customer giữ hợp đồng cũ. API và migration tương thích với app cũ, nhưng binary/bundle cũ chưa có cơ chế thu hồi mới nên cần cập nhật native.

## Kiểm tra và bằng chứng

Thư mục bằng chứng: `artifacts/booking-inline-privacy-20261215/`. Test dùng dữ liệu tổng hợp và Auth/PostgREST/SQL dùng một lần; không nạp khóa production, background dispatch tắt.

- Bộ 40 file liên quan: log gốc 253 ca, 252 đạt và 1 lỗi fixture thiếu `process`; giữ log gốc. Fixture được sửa đúng boundary mới, chạy lại cùng Staff sharing/history đạt 12/12. Không bỏ assertion hoặc tăng timeout để cho qua lỗi sản phẩm.
- Privacy/Staff chuyên biệt: 36/36; WebKit privacy/cache: 8/8. Bao phủ revoke/reallow, nhiều provider, phản hồi muộn, hết lease, offline, autofill, IndexedDB/native hydration, conditional read, scope và quyền SQL.
- Form Create sau sửa portal: 32/32 kiểm tra ảnh hưởng và 8/8 creation/recovery trên WebKit đạt, gồm save đang chờ, Escape, retry mạng, payment handoff và các màn hình Staff dùng chung. Regression Calendar/dismissal mới đạt 2/2 trên Chromium và 2/2 trên WebKit, kiểm đủ 24 kích thước cho theme, vùng chạm, bounds và giữ bản nháp.
- Streaming: 5/5, gồm parent render bị bỏ, preview song song, một full read, denied và redirect Settings.
- Next app thực tế: menu, filter và local Details ở List/Professional; Confirm nhấn lặp chỉ một event; Cancel/No-show ghi DB và giữ lý do; Quick edit lưu giờ 12:00 → 12:15 vào cùng booking, lỗi 409 thực giữ bản nháp, reset quyền loại editor.
- Staff My Work/Daily thực tế: liên hệ đã mở bị ẩn khi owner tắt quyền; tên/dịch vụ/trạng thái/tiền được so sánh trước/sau và giữ nguyên. Bật lại quyền nhận HTTP 200 không có If-None-Match, `sections={}`, đủ projection Daily đang dùng và số điện thoại được phép; phần Tickets không hoạt động có giá trị undefined nên không nằm trong JSON. Owner cùng salon vẫn thấy liên hệ được phép. Fixture chỉ tạo ticket tổng hợp đang mở, không có payment. Receipt `daily-contact-browser-qa.json`.
- Staff Next app thực tế: 6 nhóm kiểm tra đạt trên source sau sửa portal, gồm hai tab đã tải liên hệ, Details đang mở, offline/resume sau revoke, phản hồi cho phép về muộn, xóa số tự điền/gợi ý và giữ số nhân viên tự gõ để tra cứu đầy đủ. Receipt `privacy-browser-qa.json`.
- Điều hướng Booking bị hủy sau 50/500/2000ms không còn phát sinh lỗi `headers()` trong after hoặc unhandled rejection; hash page không đổi. Receipt `aborted-booking-navigation.json` và log riêng.
- Kiểm 24 kích thước cho bảng/menu/filter/editor: mobile 320/360/375/390/414/430 dọc và ngang; tablet 768/820/1024 dọc và ngang; desktop 1280/1366/1440/1920; cửa sổ 900×600 và 900×650. Kiểm tràn, vùng chạm 44px, bounds, Back/Keep và khóa điều hướng.
- TypeScript (`tsc --noEmit --incremental false`) đạt sau build cuối. Production build + offline assets đạt; receipt kiểm hash 26 file runtime/SQL/native trước/sau build và đối chiếu lại trước đóng băng. Native bundle verify-only target Safari 16: 435 pinned actions, 0 unsupported actions, không ghi bundle assets.
- Lint 35 file trong phạm vi đạt 0 lỗi/0 cảnh báo. Lint toàn repo giữ nguyên 25 lỗi và 186 cảnh báo baseline; so sánh message sau chuẩn hóa đường dẫn khớp hoàn toàn. Không tuyên bố toàn repo lint xanh.

Các log khám phá có lỗi hạ tầng/HMR được giữ để đối chiếu. Receipt nghiệm thu cuối và hash source là bằng chứng cho kết quả sau sửa, không đổi nhãn các lần chạy cũ thành đạt. WebSocket 404 của fixture không có Realtime và request offline chủ động được phân loại riêng; không dùng để che lỗi JavaScript sản phẩm.

## Khi tích hợp/phát hành sau này

1. Ghép với source production và native đã upload gần nhất theo release policy; giữ dependency `app-booking-view-filter-20261215`, áp patch này sau patch filter cũ để dùng vị trí sau Customer.
2. Áp migration additive trước server API/client mới; không có biến môi trường mới. API chưa có revision hoặc không truy cập được sẽ ẩn liên hệ.
3. Tạo lại native bundle từ đúng source đóng băng, chạy đầy đủ gate iPhone/iPad trên Mac, kiểm archive/signature rồi mới làm các bước phân phối được chủ dự án cho phép.
4. Nghiệm thu iPhone/iPad thật: foreground/background, tiến trình bị treo/khởi động lại, mất mạng, thu hồi/bật lại quyền, bàn phím và safe area. Windows hiện chỉ kiểm bằng viewport Chromium; chưa nghiệm thu binary Windows trên máy thật.

Windows hiện tại không có Xcode/Swift Simulator nên chưa chạy XCTest, archive hoặc máy iPhone/iPad thật. Chưa xác nhận provider delivery. Trạng thái bàn giao: **chờ deploy / needs-integration**, không phải đã phát hành.
