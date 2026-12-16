# iPhone/iPad: thu hồi liên hệ đã tải và mở lại app — 2026-12-15

Đã hoàn tất kiểm tra native bằng Xcode trên **iPhone và iPad Simulator**. Nguồn kiểm tra: `8f540b66d4e9fe3fe8203eb0c0cadd19c98b0917`, dựa trên `5c551cc`. Chưa deploy, push, chạy migration production hoặc upload Apple.

## Kết quả và lỗi đã sửa

1. **Liên hệ còn hiệu lực trong lúc app vừa trở lại:** broker cũ đợi scheduler 100ms và chỉ dựa vào visibility của document. Nay thu hồi đồng bộ khi native background/foreground, giữ trạng thái đang nghỉ để poll hoặc phản hồi muộn không cấp lại quyền, và xử lý thêm reset quyền từ native.
2. **Khung hình cũ có thể hiện trước khi WebKit xử lý:** native che document Staff ngay khi app mất active. Chỉ mở sau ACK đúng token/WebView/document, sau khi JS đã thu hồi và commit hai frame. Cover giữ qua chuyển trang chưa commit, chặn tương tác/VoiceOver bên dưới và trả lại trạng thái cũ khi an toàn. Dùng màn chờ/Retry hiện có; không reload hoặc bỏ bản nháp khi Retry. Client hosted cũ chưa có ACK sẽ giữ trạng thái che và có Retry sau 8 giây.
3. **Mất lịch khi mở lại offline:** kiểm tra iPad thực sự bắt được cache nil. Contact-withdraw trước đây gọi native `remove`, xóa cả snapshot Staff dù nội dung đã được làm sạch. Thay bằng `redact-staff-contacts`: giữ lịch/tên/dịch vụ/tiền, chỉ làm sạch liên hệ; vẫn vô hiệu hóa permit của request cũ trước khi nó ghi hoặc trả dữ liệu. Chỉ binary cũ trả unsupported 400 mới fallback về remove. Lỗi quyền/scope/hủy/mạng không kích hoạt fallback.
4. **Crash phát sinh trong bản sửa cache:** smoke native bắt được Swift overlapping access ở phép đọc/ghi `state.rows` trong cùng biểu thức. Đã tách đọc vào biến local, tạo mảng mới rồi gán. Hai family đã chạy lại đầy đủ, không giữ kết quả crash làm kết quả đạt.

Cache đã sạch không bị mã hóa/ghi lại toàn bộ mỗi lần thu hồi. Nếu đang có lần ghi coalesced, redaction flush dữ liệu an toàn trước ACK. Không nhận payload từ caller và không cấp thêm quyền đọc.

## Kiểm tra native đã thực hiện

Mac ARM64, Xcode 27.1 (27A9275), iOS 27.0 Simulator; hai thiết bị riêng của task: iPhone 17 Pro và iPad A16. Cửa sổ kiểm thử dùng đúng bounds của UIWindowScene; ảnh fixture iPad 390pt cũ được giữ riêng, không dùng để chứng minh bố cục iPad.

| Kiểm tra | iPhone | iPad |
|---|---:|---:|
| Smoke quyền/cache/WKWebView mới | 7/7 | 7/7 |
| Toàn bộ XCTest canonical | 295/295 | 295/295 |
| Test host thành công | 17/17 | 17/17 |
| Lỗi / bỏ qua / thiếu / lặp ca | 0 | 0 |
| Archive local unsigned + kiểm byte bundle | Đạt | Đạt |
| Background → kill tiến trình → cold reopen | Đạt | Đạt |

Full gate giữ nguyên assertions, timing budgets và toàn bộ inventory. Bao gồm Owner Today/Payroll, viewport/scroll/keyboard, cookie/session, offline, POS/Portable, hosted return, Staff và network isolation. Source không đổi trước/sau; 4.540 source input có SHA256 `60d58757e1c246e87cc8b24cb3ffbcf3eec351b48d6b329815718475c9b42e57`. Bundle build ID `e811f50f3babdcf2117d66df184a0555e9b6f0489c67960dd77b7577abb054cb` được đối chiếu cả app Simulator và archive.

### Bằng chứng tắt hẳn app và mở lại

- Phase 1 mở Staff Details bằng bundle thật, thấy số đã tải; fixture server tắt quyền mà không broadcast vào JS. Dữ liệu cache nằm trong file AES/Keychain native thật.
- Driver đưa app xuống nền bằng Settings, xác minh app state background, native cover, chặn accessibility/tương tác; sau đó `simctl terminate` đúng app trên Simulator riêng.
- Phase 2 là **PID khác**, dùng lại generation và sentinel nguyên byte. iPhone `7731 → 7958`, iPad `7732 → 7965`; Xcode có đổi UUID thư mục container nhưng dữ liệu cũ được giữ và xác minh.
- Cold offline giữ tên, dịch vụ, ghi chú và giá 45; không có contact DOM trong giai đoạn quyền Off. Reconnect khi vẫn Off tiếp tục ẩn. Bật lại revision mới phải phát sinh cả policy HTTP và Staff schedule HTTP mới rồi mới hiện số.
- Không gửi business command hoặc provider message trong các fixture. Lần phase 1 bị ngắt do kill có exit 65 được ghi rõ là chủ động ngắt, tách khỏi full gate xanh.

## Phạm vi, ảnh hưởng và an toàn

- Giữ giao diện Booking đã duyệt ở task trước: không sửa lại List/Professional, vị trí filter hoặc menu ba chấm.
- JS bootstrap không tạo UI; Store/provider dùng scope và salon hiện có. Web giữ visibility/offline/revision guards, native thêm lifecycle/cover và redaction cache.
- Native operation chỉ nhận đúng resource Staff Schedule/My Work, scope và generation được phép; không nhận dữ liệu ghi tùy ý. Unit kiểm cả write-before-redact, late write, pending save, cold load và dữ liệu Owner/scope khác.
- Xóa cache khi logout, mất quyền Staff hoặc reset toàn phần giữ quy tắc cũ. Không đổi ACL/RPC server, tiền/thanh toán, dữ liệu customer hoặc schema DB trong follow-up này.
- Tên, lịch, ghi chú tự do, dịch vụ, tiền và liên hệ của chính nhân viên giữ phạm vi cũ. Chỉ các trường liên hệ khách hàng có cấu trúc được làm sạch.
- Thêm tùy chọn `REYLUMI_SIMULATOR_ID` có kiểm UUID/family/availability để dùng thiết bị riêng; mặc định chọn Simulator và release gate không bị nới lỏng.

## Bằng chứng khác và giới hạn

`artifacts/booking-ios-privacy-restart-20261215/` chứa `verified-native-summary.json`, `native-acceptance-summary.json`, hai thư mục `native-iphone/`, `native-ipad/`, ảnh `native-visuals/`, log các lần lỗi và các lần ngắt có lý do.

Chromium/WebKit policy/cache đã đạt; phần cache mới 7/7 mỗi engine, native lifecycle policy/cache trước đó 13/13 mỗi engine. TypeScript sau web build đạt; lint 11 file JS/TS sửa đạt 0 lỗi/cảnh báo. Lint toàn repo vẫn 25 lỗi/186 cảnh báo baseline. Production/offline web build đạt trên đúng byte của 7 file web hiện tại; các commit sau chỉ đổi Swift/test native, có receipt đối chiếu riêng. Bundle verify-only target Safari 16 đạt, 435 pinned actions, 0 unsupported.

**Không gọi đây là nghiệm thu máy thật.** iPhone vật lý hiện có app 1.0.1 (117) được giữ nguyên; iPad vật lý không available. Chưa kiểm pixel ảnh app-switcher hoặc VoiceOver đọc thành tiếng. Native cold-flow riêng kiểm Schedule/Details; Daily/My Work có browser/SQL/cache/transport coverage, chưa có ca native cold DOM riêng. Test host dựng controller thật với authority/server tổng hợp, không đăng nhập tài khoản production hoặc thao tác owner UI thật trên Simulator.

Hai Simulator riêng đã shutdown, không còn job riêng. Giữ source/build evidence ở thư mục Mac của task; không xóa/sửa project, device hay app của người dùng.

Snapshot `artifacts/booking-ios-privacy-restart-20261215/frozen-source/` được đối chiếu đủ 4.540 input với byte đã chạy trên Mac. Các file iOS có khác biệt line ending trong Git archive được đổi LF/CRLF đúng hash checkout đã kiểm tra, không đổi nội dung logic; manifest ghi từng trường hợp. Receipt bundle/ảnh/log giữ riêng; cần prepare bundle mới khi dựng nguồn release. Báo cáo/hàng chờ là metadata bàn giao riêng với commit runtime đã kiểm tra.

## Khi deploy sau này

Trạng thái **chờ deploy / needs-integration**. Tích hợp sau dependency `booking-inline-privacy-20261215` và các dependency của task đó; giữ source production/native đã upload mới nhất. Follow-up không thêm migration/env server, nhưng migration policy của task trước vẫn cần đúng thứ tự. Phát hành web bootstrap/API tương thích trước native mới; rebuild bundle và binary từ nguồn phát hành đã ghép.

Artifact QA dùng cấu hình public tổng hợp, Simulator ký ad-hoc và archive device unsigned; **không dùng làm binary phát hành**. Cần rebuild bằng cấu hình release thực, chạy gate trên nguồn ghép, chọn version/build theo bản Apple thực tế rồi mới ký/phân phối khi chủ dự án yêu cầu deploy. Nghiệm thu máy thật còn ghi riêng, không suy ra từ Simulator hoặc archive.
