## 2026-12-18 — Đọc lại lịch Staff sau khi quyền xem liên hệ được xác minh
- Phạm vi: lịch hẹn và My Work của Staff trong gói iOS cho iPhone và iPad, kế thừa bản sửa quay lại màn hình đăng nhập.
- File chính: lib/app-local-resource.ts, tests/app-local-staff-contact-recheck.test.mjs.
- Thay đổi & lý do: khi quyền đã được xác minh, bỏ ETag của lịch đã che liên hệ và loại kết quả đang chờ từ trước đó. Gộp các yêu cầu đọc lại theo từng lịch trong cùng phạm vi phiên. Lịch ẩn đợi tới khi mở lại.
- Ảnh hưởng / rủi ro: giữ tên, dịch vụ, ghi chú và số tiền. Việc thu quyền, mất mạng, ẩn trang hoặc đổi phiên chặn lượt đọc lại chỉ dành cho liên hệ. Lượt cập nhật do thao tác nghiệp vụ vẫn được giữ. Không đổi xác thực, quyền truy cập, API, cơ sở dữ liệu hoặc thanh toán.
- Cần làm khi deploy: ghép sau ios-guest-signin-return-20261218, dựng lại gói iOS và tạo bản native mới. Kiểm tra quyền bật, tắt và chuyển lịch trên TestFlight. Không cần migration hoặc cấu hình mới.
- Đã kiểm tra: 123/123 ca hồi quy, 17/17 ca WebKit riêng và 36/36 tình huống dùng JavaScript đã đóng gói trên WebKit và Chromium với dữ liệu giả lập. TypeScript và lint hai tệp sửa đạt. ESLint toàn dự án còn nguyên 18 lỗi và 186 cảnh báo ở 56 tệp khác. Xác minh 381 tệp của gói QA. Không đổi bố cục. Chưa thử trên thiết bị thật.
- Trạng thái: chờ deploy

## 2026-12-18 — Cho phép thử đăng nhập lại sau khi quay về Explore với phiên khách
- Phạm vi: giao diện iOS đóng gói trên iPhone và iPad, sau bản sửa Explore của build 122.
- File chính: components/app-local-session-expiry-prompt.tsx, components/app-local-shell.tsx, tests/app-local-signin-return.test.mjs, tests/app-local-signin-return.browser.test.mjs, tests/app-local-shell-auxiliary.test.mjs.
- Thay đổi & lý do: giữ trạng thái mở trang đăng nhập khi ứng dụng nhận phạm vi khách và dựng lại hộp thoại. Khi trở về với phiên khách đã xác minh, nút Sign in cho phép thử lại với đúng địa chỉ ban đầu. Vẫn có lựa chọn Continue as guest.
- Ảnh hưởng / rủi ro: chỉ giữ trạng thái trình bày trong bộ nhớ. Chặn bấm đúp, bỏ qua phản hồi cũ và không tự mở lại khi đổi phạm vi. Giữ nguyên kiểm tra quyền, cookie, MFA, CAPTCHA, API và dữ liệu. Không thay đổi web hoặc Windows.
- Cần làm khi deploy: tích hợp trên nguồn iOS mới nhất có bản sửa Explore của 122, dựng lại tài nguyên đóng gói rồi tạo bản native mới. Xác minh quay về, thử lại và chọn khách trên TestFlight bằng tài khoản kiểm thử. Không cần migration hoặc cấu hình mới.
- Đã kiểm tra: TypeScript, lint cho các tệp sửa, 33 kiểm thử hồi quy và 100 tình huống Chromium với 23 kích thước từ 320 px đến 1920 px, cả hai hướng điện thoại và máy tính bảng cùng cửa sổ 900 × 650. Xác minh 381 tệp của gói QA. Trình mô phỏng iPhone iOS 27 đã mở lại đúng đích và tiếp tục với tư cách khách. ESLint toàn dự án còn 18 lỗi và 186 cảnh báo ngoài các tệp sửa. Chưa thử trên thiết bị thật.
- Trạng thái: chờ deploy

## 2026-12-18 — Khôi phục Explore khi iPhone dừng ở Loading
- Phạm vi: iOS 1.0.1, ứng dụng đóng gói cho iPhone và iPad.
- File chính: app/local-app/entry.tsx, tests/app-local-explore-denial.browser.test.mjs, vercel.json.
- Thay đổi & lý do: khi máy chủ từ chối xác thực ngay tại Explore, dừng điều hướng về chính trang đang mở. Dùng lại hai nút đăng nhập và tiếp tục với tư cách khách. Ẩn khung tải Explore khi phiên bị từ chối.
- Ảnh hưởng / rủi ro: thu hồi quyền cũ trước khi hiển thị. Giữ địa chỉ quay về của trang riêng, không xóa cookie, không tự cấp phiên khách, không gửi lại lệnh ghi hay thanh toán. Nếu máy chủ tiếp tục từ chối, người dùng vẫn có thể đăng nhập qua HTTPS. Giữ bản sửa WebKit cho iPad.
- Cần làm khi deploy: dựng lại tài nguyên cục bộ bằng quy trình iOS, đối chiếu ứng dụng đã ký và kiểm tra TestFlight nội bộ trên hai máy. Tắt tự triển khai web cho riêng nhánh CI. Không gửi App Review.
- Đã kiểm tra: iPhone thật bản 120 hiển thị Loading cùng phần tìm kiếm trong WebView, không có nút khôi phục. Tái hiện bằng 401 giả lập, chưa xác nhận HTTP của máy thật. Gói mới đạt lint, TypeScript, 14 kiểm thử và 52 trường hợp trên Chromium ở 23 kích thước. Kiểm thử đầy đủ iOS và nghiệm thu máy thật được ghi riêng sau khi hoàn tất.
- Trạng thái: chờ deploy

## 2026-12-18 — Sửa lỗi văng khi WebKit thiếu yêu cầu trang nguồn trên iPad
- Phạm vi: iOS 1.0.1, iPad và iPhone, TestFlight nội bộ.
- File chính: WebFrameRequest.swift, WebFrameRequestTests.swift, hai WebView controller, CampaignWebsiteBridge, ReylumiNotifications, ReylumiPortableBridge, vercel.json.
- Thay đổi & lý do: đọc request Objective-C tùy chọn ở WKFrameInfo. Hai crash trên iPadOS 17.7.11 bản 120 trùng lệnh ép kiểu với giá trị nil.
- Ảnh hưởng / rủi ro: giữ nguyên yêu cầu đích, kiểm tra nguồn, màn che Staff và phiên. Khi thiếu nguồn, không cấp quyền cho thông điệp web. Không sửa tài khoản, DB, web hay thanh toán.
- Cần làm khi deploy: kiểm tra cả hai họ máy, chỉ tải TestFlight nội bộ sau khi đạt. Tắt tự phát hành web ở riêng nhánh CI của bản sửa. Không gửi App Review.
- Đã kiểm tra: đối chiếu UUID, hai báo cáo crash, thanh ghi và mã máy. Kiểm thử bổ sung cho nguồn nil, nguồn thay đổi, thông điệp WebKit và quyền Portable. Cần kiểm tra lại trên iPad thật sau cập nhật.
- Trạng thái: chờ deploy

## 2026-12-17 — Phát hành chung tám nhóm thay đổi sau bản 16/12
- Phạm vi: web, backend, DB, Windows Online và iOS TestFlight cho iPhone và iPad.
- File chính: app/pos, desktop, app/bookings, app/account, lib/booking-notifications.ts, app/campaigns, app/market, ios/Reylumi, supabase/migrations và vercel.json.
- Thay đổi & lý do: cập nhật Portable, Customer check-in, Waiting, lịch hẹn, an toàn tài khoản và các luồng thanh toán đã rà soát. Tắt phát hành Git tự động trên đúng hai nhánh tích hợp để chỉ chuyển tên miền một lần.
- Ảnh hưởng / rủi ro: giữ dữ liệu cũ và giá. Máy cũ có thể cần cập nhật. Auth có thể từ chối gỡ số. Kiểm duyệt bảo mật yêu cầu MFA.
- Cần làm khi deploy: kiểm tra bản dựng cố định, chuyển sáu migration trong một giao dịch, đồng bộ bộ cài Windows, xác minh web và TestFlight. Chưa gửi App Store.
- Đã kiểm tra: đối chiếu nguồn với bản đang chạy, kiểm thử schema cô lập và Electron. Xem hồ sơ combined-20261217-2055.
- Trạng thái: chờ deploy

## 2026-12-17 — App Privacy, quảng cáo iOS tại Mỹ và thanh toán trước App Review
- Phạm vi: web / iOS iPhone và iPad / backend, không đổi schema.
- File chính: ios/Reylumi/PrivacyInfo.xcprivacy, CampaignWebsiteBridge.swift, hai WebView controller, .github/workflows/reylumi-ios-testflight.yml, app/campaigns, app/market, app/book, components/booking-*, lib/campaign-*, lib/booking-deposit.ts, scripts/build-app-local-bundle.mjs, tests và docs/store-preflight-20261217.md. Danh sách đầy đủ có trong event store-preflight-20261217.
- Thay đổi & lý do: khai 23 loại có liên kết và không tracking theo xác nhận của chủ dự án, sửa tên biên nhận privacy. Chuyển mua credit và chạy quảng cáo sang web, chỉ cho liên kết sau khi xác minh StoreKit USA. Rõ hóa gia hạn, ngăn lặp tải trạng thái dùng thử, giữ phiên đặt cọc khi mở Safari.
- Ảnh hưởng / rủi ro: iOS giữ số dư, lịch sử, quản lý và quyền dừng chi. Hạn mức chỉ xem. Web giữ giá và cách tính. Ứng dụng cũ có thể còn giao diện mua nhưng máy chủ sẽ từ chối kênh iOS. Không tạo giao dịch thật, sửa dữ liệu hay quyền đang có.
- Cần làm khi deploy: xác minh lại nguồn web và native đang chạy, ghép đồng thời máy chủ và bundle mới, kiểm tra archive và IPA mới hơn 119. Không migration hay biến môi trường mới. Đối chiếu nhãn Apple và bản cài thật, kiểm StoreKit, Stripe thử và APNs. Chưa có lệnh gửi duyệt.
- Đã kiểm tra: build 336 trang, 596 tài nguyên, TypeScript, lint 43 tệp không lỗi mới. 269 ca tập trung, 16 kiểm tra manifest, 57 ca chạy lại từ 8 tệp từng lỗi. Chromium và WebKit 320–1920 px, dọc và ngang. Simulator iPhone và iPad 131/131 mỗi máy cộng kiểm tra khởi động lại. Nhật ký lint toàn kho còn lỗi cũ. Xem hồ sơ C:/Reylumi/artifacts/store-preflight-20261217/checklist.vi.md.
- Trạng thái: chờ deploy. Cần ghép và nghiệm thu, chưa gửi Apple.

## 2026-12-17 — Bảo vệ số xác minh, khôi phục tài khoản và lịch sử khách
- Phạm vi: web, backend, DB, thông báo nền, POS và Portable, Windows Online, iPhone và iPad dùng chung luồng tài khoản.
- File chính: app/account, app/signup/phone, app/account-recovery, app/pos, app/(app)/admin, lib/account-phone-change.ts, lib/phone-otp.ts, lib/booking-notifications.ts, 5 migration 20261217210000–20261217210400 và docs/phone-access-safety-20261217.md.
- Thay đổi & lý do: bỏ chặn do số đăng ký chưa xác minh. Xác nhận email và số, bảo vệ phiên, xét yêu cầu gỡ và tranh chấp, bổ sung phục hồi khi mất kênh. Tách khách cùng số tại quầy và bảo vệ liên kết lịch, cọc và lời mời nhân viên.
- Ảnh hưởng / rủi ro: không tự gắn số, chuyển lịch sử, ví, quyền hoặc đồng bộ hàng loạt. Liên kết quản lý cũ có thể cần cấp lại. Máy khách cũ thiếu xác minh có thể bị chặn. Gỡ số phụ thuộc cấu hình Auth và MFA.
- Cần làm khi deploy: ghép lại trên nguồn live, đối chiếu docs/sql/phone-access-preflight-20261217.sql trước và sau. Nghiệm thu Auth, SMS, email, thiết bị, truy vấn và quyền. Phối hợp 5 migration theo thứ tự với máy chủ, giao diện và tác vụ gửi. Đánh giá lại gói iOS và Windows.
- Đã kiểm tra: 98/98 kiểm thử tập trung, 547 migration với Auth và PostgREST cô lập, 23 kích thước mỗi nhóm, ESLint phạm vi sửa, TypeScript, build và kiểm tra gói đạt. Toàn kho còn lỗi test/lint, xem docs/phone-access-safety-20261217.md và qa-evidence/phone-access-safety-20261217/report.json. Chưa kiểm tra dịch vụ hay thiết bị thật.
- Trạng thái: chờ deploy (needs-integration). Chưa phát hành hoặc chạy migration thật.

## 2026-12-17 — Tăng nhẹ ô nhân viên trong Portable Current
- Phạm vi: web Portable POS, Windows hosted, iPad/iOS dùng giao diện đóng gói.
- File chính: app/pos/pos-approved-layout.css và tests/portable-completion-keyboard-layout.browser.test.mjs.
- Thay đổi & lý do: tăng chiều cao ô thường từ 52–56 lên 60–64 px, tên từ 12 lên 14 px. Viền chọn thay dấu tròn từng che tên. Hàng tự cao thêm nếu cần hiển thị Working hoặc Holding. Danh sách dài vẫn cuộn riêng, trong giới hạn 35% vùng làm việc.
- Ảnh hưởng / rủi ro: chỉ CSS cho ô nhân viên Current. Giữ phím số, số cột dịch vụ và ít nhất số ô nhân viên cũ trên 18 khung đối chiếu. Giữ nguyên các thao tác chọn, giữ để điều chỉnh lượt, tính tiền, quyền và dữ liệu. Chưa nghiệm thu trên iPad hoặc POS cảm ứng thật.
- Cần làm khi deploy: dùng bản mới nhất của portable-keypad-tablet-20261217 đã gồm mục bàn phím bên dưới. Ghép web, cập nhật bundle và build iOS khi phát hành chung. Không cần migration, biến môi trường hay bộ cài Windows mới.
- Đã kiểm tra: 59 kiểm tra liên quan đạt, TypeScript, build 336 trang, kiểm tra bundle Safari 16. Chromium và WebKit mỗi bên 38 kích thước × 3 trạng thái dùng CSS đã build, thêm 18 ca Working/Holding. Kiểm tra mobile 320–430 cả hai chiều, tablet 768/820/1024 hai chiều, Windows 884 × 611, desktop 1280–1920. Lint toàn dự án còn 25 lỗi và 186 cảnh báo khớp nguồn gốc, không có lỗi mới. Ảnh và kết quả tại C:/Reylumi/artifacts/portable-staff-tiles-20261217/.
- Trạng thái: chờ deploy

## 2026-12-17 — Cân đối bàn phím số Portable Current trên iPad và cửa sổ vừa
- Phạm vi: web Portable POS, Windows dùng giao diện web, iPad/iOS dùng chung giao diện trong bundle.
- File chính: app/pos/pos-approved-layout.css và tests/portable-completion-keyboard-layout.browser.test.mjs.
- Thay đổi & lý do: khi đủ chiều cao, phím số cao 52–72 px và chữ số lớn theo phím. Back và Clear nằm dưới dãy số. Màn hình thấp vẫn dùng hàng phím 44 px. Cột phím có giới hạn chiều rộng để giữ bốn ô dịch vụ mỗi hàng ở 1024 × 768.
- Ảnh hưởng / rủi ro: chỉ CSS của Current. Ở 834 × 1194, một hàng hiện bốn nhân viên thay vì năm. Không đổi Two, bàn phím chữ, điện thoại dùng giao diện riêng, tính tiền, lưu nháp, API, quyền hoặc dữ liệu. Chưa thử trên iPad và máy POS cảm ứng thật.
- Cần làm khi deploy: ghép thay đổi portable-keypad-tablet-20261217 vào nguồn web mới nhất, cập nhật bundle và build iOS cho giao diện đóng gói. Windows hosted không cần bộ cài mới. Không migration hoặc biến môi trường mới.
- Đã kiểm tra: 72 kiểm tra liên quan đạt, TypeScript, build 336 trang, kiểm tra bundle Safari 16. Chromium và WebKit mỗi bên 38 kích thước × 3 trạng thái với CSS Next đã build. Đã thử mobile 320/360/375/390/414/430 và ngang, tablet 768/820/1024 hai chiều, Windows 884 × 611, desktop 1280/1366/1440/1920. Ảnh 1440 × 900 và 1920 × 1080 trùng bản gốc. Lint tệp sửa đạt, toàn dự án còn 25 lỗi và 186 cảnh báo giống mã gốc. Ảnh và kết quả tại C:/Reylumi/artifacts/portable-keypad-tablet-20261217/.
- Trạng thái: chờ deploy

## 2026-12-17 — Giữ nguyên bảng bốn cột khi mở Book
- Phạm vi: web / iOS và iPadOS dùng giao diện đóng gói / Windows dùng web. Màn Bookings của Owner và bảng lịch dùng chung trong POS.
- File chính: app/(app)/bookings/{loading,page}.tsx, app/bookings/{booking-glance,booking-workspace-client,owner-booking-read,owner-agenda-row,owner-agenda-layout,owner-schedule-header}.tsx, app/bookings/owner-agenda-date.ts, app/bookings/booking-workspace.css, tests/booking-stable-agenda.browser.test.mjs và các kiểm thử liên quan.
- Thay đổi & lý do: khung chờ, lịch xem trước và từng cuộc hẹn đầy đủ dùng chung tiêu đề và bốn cột Time, Staff, Services, Customer. Giữ chỗ cho giá, thời lượng và thao tác. Chặn bản tóm tắt đến trễ thay thế lịch đã tải xong, kể cả ngày trống. Giữ hàng đang mở và bản nháp khi làm mới cùng ngày.
- Ảnh hưởng / rủi ro: chỉ lịch đầy đủ được thao tác. Giữ kiểm tra phiên, quyền, tiệm, múi giờ và ngày, bộ lọc, lịch theo thợ, quy tắc đặt lịch và tiền. Không đổi API hoặc DB. Tải lại toàn bộ web có thể tạm ẩn ứng dụng trong lúc kiểm tra phiên.
- Cần làm khi deploy: ghép sau booking-details-compact-20261216 (c2b5846) vào đợt chung. Build web và gói giao diện iOS mới. Không cần migration, biến môi trường hay thay đổi shell Windows. Đổi tên kiểm thử booking-new-calendar-date.test.cjs thành .test.mjs để bộ kiểm thử mặc định tự nhận.
- Đã kiểm tra: 106/106 kiểm thử, TypeScript, ESLint phạm vi thay đổi, build 336 trang, 593 tài nguyên offline, kiểm tra bundle Safari 16. Web cục bộ với dữ liệu thử riêng giữ vị trí và kích thước 120/120 hàng qua 48 lượt trên 24 khung hình, gồm điện thoại 320–430 và tablet 768–1024 hai hướng, desktop 1280–1920, Windows 900×600/650. Khách và Staff không thấy lịch Owner. Chromium và WebKit cục bộ, chưa nghiệm thu thiết bị thật. Lint toàn kho còn 18 lỗi và 186 cảnh báo ở 56 tệp giữ nguyên so với bản gốc. Xem qa-evidence/book-stable-agenda-20261217/verification.json.
- Trạng thái: chờ deploy

## 2026-12-16 — Details lịch hẹn gọn; thao tác phụ trong menu ⋯
- Phạm vi: web / iOS bundle / Windows hosted.
- File chính: app/bookings/{owner-agenda-row.tsx,booking-workspace-client.tsx,booking-workspace.css,appointment-row-menu.tsx,appointment-row-menu.module.css,owner-day-calendar.tsx,owner-book-again.tsx,owner-booking-shortcuts.module.css,appointment-related-panel.tsx,owner-appointment-history.tsx}; app/activity/history-link-control.tsx; components/{compact-filters.tsx,booking-ui/resend-booking-link.tsx}.
- Thay đổi & lý do: thực hiện phương án đã duyệt; ngày giờ và trạng thái ở đầu, dịch vụ–thợ–giá trên một dòng, điện thoại/email và Book again ở cuối. Visit history, Send booking link và Appointment history chuyển vào menu ⋯ sẵn có của danh sách và lịch theo thợ.
- Ảnh hưởng / rủi ro: giữ quyền quản lý, trạng thái/phiên bản lịch hẹn, ghi chú, cọc, payment link, ticket và lý do khóa Book again. Giữ hai lịch sử riêng; gửi link vẫn chọn kênh rồi xác nhận, giữ request ID khi thử lại và chặn phản hồi cũ sau đổi quyền/tài khoản. Nội dung dài tự tăng chiều cao, không cắt dữ liệu.
- Cần làm khi deploy: ghép patch vào baseline của đợt chung, build web và bundle iOS mới theo kênh hiện có; không migration hoặc biến môi trường mới. Windows hosted nhận giao diện web; không đổi shell Windows hoặc Swift.
- Đã kiểm tra: ESLint 0 lỗi/cảnh báo; TypeScript; build 336 trang và 593 offline assets; 37/37 regression tests, không bỏ qua. App local với Auth/PostgREST riêng đã đạt 24 khung hình; details/menu/điện thoại/email và luồng mở history/gửi link đạt, không phát sinh lỗi console sản phẩm. Mẫu hai dịch vụ, một số điện thoại ở 393px: toàn khối mở rộng 162px. Xem qa-evidence/booking-details-compact/report.md.
- Trạng thái: chờ deploy

## 2026-12-16 — Customer check-in co giãn theo khung Windows, bàn phím gọn hơn
- Phạm vi: web / Windows hosted Customer UI / iOS bundle dùng chung.
- File chính: app/pos/customer-display/customer-idle-screen.css, app/pos/customer-display/customer-display-responsive.css, app/pos/portable/touch-keyboard.tsx, app/pos/portable/touch-keyboard.module.css, components/portable-glass.css; docs/customer-checkin-responsive-20261216.md.
- Thay đổi & lý do: giới hạn form384px, phím số44–64px theo chiều cao panel thực tế; bỏ scrollbar dư và Continue bị cắt. Giới hạn hàng bàn phím tên768px, bỏ phần chừa footer lặp khi keyboard mở; màn hình ngang thấp cuộn toàn bước chọn dịch vụ để tránh list cao0px.
- Ảnh hưởng / rủi ro: chỉ layout và data attribute định scope; giữ nguyên nhập/validation/API/lưu khách/lịch/Waiting/tiền/quyền. Keyboard nhân viên không đổi; màn hình nhỏ vẫn cuộn khi thật sự thiếu chỗ. Kiểm tra các màn Customer dùng chung trên browser/iPad/native; chưa nghiệm thu monitor/DPI/touch thật.
- Cần làm khi deploy: web theo release được cho phép; Windows nhận UI qua hosted/guarded web-generation update. Riêng bản sửa Origin phía dưới vẫn cần bộ cài Windows mới. Với route iOS đóng gói, cập nhật bundle/build native trong lần phát hành chung. Không migration/env/API mới.
- Đã kiểm tra: trước1366×768 cuộn dư44px, sau0; phím1920×1080 từ242×89 xuống123×64px. Matrix mobile320–430 và ngang, tablet768/820/1024 hai chiều, desktop1280–1920, Windows900×600/650 và1100×800; kiểm tra đổi kích thước cùng form, nhập tên, chọn dịch vụ, dài/loading/error và mật độ1.25/1.5/2. Kết quả cuối lint/type-check/test/build và giới hạn trong releases/evidence/customer-checkin-responsive-20261216/verification.json.
- Trạng thái: chờ deploy; chưa publish/upload/thay app đang cài. Change ID: customer-checkin-responsive-20261216.

## 2026-12-16 — Sửa Customer check-in Windows báo Unable to connect
- Phạm vi: Windows POS/Portable và màn hình Customer.
- File chính: desktop/main.cjs, desktop/policy.cjs, desktop/tests/renderer-session-request.test.cjs, desktop/tests/customer-origin.electron.cjs; docs/customer-checkin-unavailable-20261216.md.
- Thay đổi & lý do: Electron làm mất HTTP Origin khi chuyển tiếp POST từ màn hình Customer; máy chủ từ chối 403 trước khi lưu check-in. Dùng chung helper chuyển tiếp cho Customer và Staff, chỉ khôi phục Origin bị thiếu từ Chromium initiator chính xác.
- Ảnh hưởng / rủi ro: giữ cookie Customer/Staff riêng, body và request-id; không đổi UI, logic khách/lịch/dịch vụ/Waiting, tiền, schema hay API. Giữ nguyên origin guard và phân quyền máy chủ; Origin null/khác nguồn, initiator thiếu/khác nguồn và URL ngoài không được nâng quyền. Chỉ mã Electron, cần bộ cài Windows mới.
- Cần làm khi deploy: tích hợp vào Windows baseline mới nhất; tăng version mới hơn bản đã phát hành, build/kiểm tra và phát hành Online installer/feed qua quy trình hiện có. Không migration/env/web API/iOS build mới. Web HMR hoặc POS web-generation update không sửa được host 0.7.11 đang cài. Giữ nguyên vé lưu và outbox khi cập nhật; nghiệm thu lại trên máy tiệm sau cài.
- Đã kiểm tra: Electron 44.4.5 sandbox thực với profile riêng/localhost: Customer trước sửa403/403, sau sửa200/200, Staff200/200; body Unicode và cookie riêng đúng. Desktop46/46; lint phạm vi, Node syntax, TypeScript đạt. Kết quả web build, Windows installer/package và hồi quy check-in/security cuối trong artifacts/customer-checkin-unavailable-20261216/verification.json. Không đổi layout nên không có ma trận viewport mới; chưa nghiệm thu trên máy tiệm/thiết bị khách thật.
- Trạng thái: chờ deploy; chưa publish, upload, migration hoặc thay app đang cài. Change ID: customer-checkin-unavailable-20261216.

## 2026-12-16 — Check-in mới vào Waiting; ưu tiên lịch hẹn và giữ đúng thợ
- Phạm vi: web / backend / DB / iOS bundle / Windows hosted.
- File chính: supabase/migrations/20261216120000_appointment_checkin_assignment.sql; app/pos/{appointment-staff-dialog,owner-waiting-queue,pos-desk-client}.tsx; app/pos/{actions,portable/actions}.ts; app/service-relay/actions.ts; lib/{appointment-waiting-selection,customer-visits,held-pos-ticket,pos-waiting-clock}.ts; types/{customer-visit,service-relay}.ts; app-local command policy/registry và bản dịch.
- Thay đổi & lý do: bỏ cả hai đường tự đưa lịch tới giờ vào Waiting; check-in thật gắn một visit với lịch hẹn, ưu tiên trước walk-in và giữ thợ từng dịch vụ. Decline/timeout không tự chuyển thợ. Thêm Change staff theo quyền/revision; sửa prefill POS/paired và phục vụ nhiều dịch vụ liên tiếp; bỏ qua cache Waiting tự xếp lịch cũ.
- Ảnh hưởng / rủi ro: khách / thợ / chủ, POS Owner/Portable, Today/Scan, QR/customer display. Giữ công việc đã bắt đầu, giá/tiền/receipt và dữ liệu cũ; không xoá/merge visit. Work cũ không rõ thợ/dòng dịch vụ sẽ chặn migration để review. Chi tiết: docs/appointment-checkin-assignment-20261216.md.
- Cần làm khi deploy: ghép trên baseline live mới nhất; chạy SQL preflight chỉ đọc trong docs/sql/, ambiguous_work_groups phải bằng 0. Apply migration bổ sung trước server/UI tương ứng; cập nhật registry và build iOS bundle/binary qua kênh hiện có. Không cần biến môi trường mới; Windows hosted nhận web mới, không đổi native installer.
- Đã kiểm tra: 543 migrations với PostgreSQL/Auth/PostgREST thật cục bộ, 21/21 tests không skip; frontend/action/protocol/prefill và các regression check-in/Save/Submit liên quan; 24 kích thước Owner Waiting và Change staff, ảnh main POS desktop/mobile. Changed-source lint, TypeScript, production/offline build và Safari 16 bundle verify đạt. Lint toàn repo có 25 lỗi/186 cảnh báo ở 57 file không đổi so baseline; chưa test máy thật/provider/two-device.
- Trạng thái: chờ deploy

## 2026-12-16 — Phát hành chung 13 nhóm thay đổi từ sau bản 11/12
- Phạm vi: web, backend, DB, Windows Online, iPhone và iPad qua TestFlight.
- File chính: app/bookings, app/notifications, app/staff, app/settings, app/pos, lib/app-local-online-routes.json, desktop, ios, supabase/migrations và các tệp ghi trong 13 mục dưới đây.
- Thay đổi & lý do: ghép thông báo, Confirm, hiệu năng, thiết lập salon, đặt lịch, quyền xem liên hệ và Portable. Khôi phục tài khoản sau yêu cầu xóa tiếp tục dùng HTTPS có kiểm tra phiên.
- Ảnh hưởng / rủi ro: giữ kiểm tra quyền, bản nháp và trạng thái thanh toán. Không tạo giao dịch thật, không đổi phí, không gửi lời mời. Chưa nghiệm thu bản này trên thiết bị thật hoặc máy in.
- Cần làm khi deploy: đã áp dụng 12 migration trong một giao dịch và xác minh 533 bản ghi, không chạy lại. Đã ghim nguồn cập nhật Windows 0.7.11. Không tự hạ schema khi khôi phục web.
- Đã kiểm tra: build 336 trang, kiểm tra kiểu, lint 0 lỗi và 3 cảnh báo, 21 kiểm tra DB, 43 kiểm tra Booking/quyền, 24 kích thước ở ba trạng thái lịch, 29 tình huống Portable, 40 kiểm tra desktop, 15 kiểm tra HTTP trước và 15 sau phát hành. WebKit đặt lịch đã đạt 3 lần chạy lại và bộ 46 bài. 185 kiểm tra mở rộng và 6 kiểm tra lịch sử Saved trên cơ sở dữ liệu cô lập đều đạt.
- Nguồn web: 1a38954bad94c67e7028ef8caadf087272a1f0ac trên dpl_Di35TfReikV2ArWcavrcFPAyB2C8. Mã biên nhận 0df299a4-9024-4685-ad7b-6f505013fc1c.
- Nguồn iOS: effc3441466bab60b8cc5410eef1951faa1dd252. Mã biên nhận 087f68a4-cd88-430d-8a51-ba7d40b72739.
- Trạng thái: web, DB và Windows Online đã phát hành. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có. Chưa gửi duyệt App Store hoặc phát hành Google Play.

## 2026-12-16 — Năm đợt tối ưu tốc độ, thông báo, Confirm và POS
- Phạm vi: web / backend / DB / iOS cài đặt và hosted / Windows hosted
- File chính: components/session-expiry-prompt.tsx, app/notifications/, app/api/notifications/route.ts, app/bookings/, app/settings/, lib/staff-appointments.ts, lib/notification-center.ts, app/pos/, app/local-app/entry.tsx, ios/Reylumi/ReylumiLocalAppViewController.swift, supabase/migrations/20261216060000_pos_receipt_atomic_completion.sql. Danh mục đủ trong sự kiện whole-app-performance-20261216.
- Thay đổi & lý do: giữ khung, giảm đọc và kiểm tra trùng, cập nhật đúng phiên bản sau Confirm, chống hiện lại thông báo đã đọc, giảm tải nền Gift/Reward, ghi và đóng nháp trực tiếp cùng giao dịch, sửa bảng Waiting/Saved bị che trên mobile. Tải trình sửa Settings khi cần, tối ưu lịch, Today, báo cáo, khách hàng, lương, Explore, Campaigns, Market, Admin và Support.
- Ảnh hưởng / rủi ro: giữ quyền theo phiên, tài khoản, salon, assignment, RLS, kiểm tra ghi và công thức tiền. Không mở rộng quyền theo vai trò đang hiển thị. Khi Gift/Reward bị ẩn nhịp dự phòng là 15 giây, kiểm tra mới lúc hiện và checkout. Đối chiếu lại push, Realtime và POS trên môi trường ghép. Xem docs/whole-app-performance-20261216.md.
- Cần làm khi deploy: ghép sau notification-retained-shell-20261215 và phụ thuộc. Áp dụng migration bổ sung 20261216060000 trước server mới, giữ RPC cũ. Build lại web và iOS gồm Swift cùng bundle mới. Chưa chạy migration production, chưa đẩy hoặc phát hành.
- Đã kiểm tra: build, TypeScript, Safari 16 verify, SQL riêng 11/11. Bộ tổng 2.831 ca có 21 lỗi ban đầu trong 8 tệp và 27 bỏ qua. Chạy lại 78 tệp gồm đủ tệp lỗi, 444 đạt, 0 lỗi, 1 bỏ qua đã chạy SQL riêng. App thật cục bộ 12 luồng và 48 khung hình, 24 khung Settings, 72 trạng thái lịch, 65 ca POS. Lint không phát sinh lỗi hoặc cảnh báo mới. Chưa xác nhận Xcode, máy thật, Realtime hai thiết bị và nhà cung cấp.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Giữ khung app khi mở thông báo; Confirm cập nhật đúng booking
- Phạm vi: web / backend / DB / iOS bundle / Windows hosted
- File chính: app/notifications/{notification-list,notification-preview,actions}.tsx/ts; app/api/notifications/{route.ts,preview/route.ts}; lib/{notification-preview-client,notification-preview-server,notification-presentation,notification-booking-commit-client,pos-workspace-sync,use-live-experience-refresh,experience-mutations}.ts; components/session-expiry-prompt.tsx; app/bookings/{booking-workspace-client,owner-live-booking-workspace}.tsx; app/staff/appointments/staff-schedule-view.tsx; lib/app-local-personal-{http-client,metadata,resources-server}.ts; scripts/build-app-local-bundle.mjs; supabase/migrations/20261216031000_notification_booking_response.sql và 20261216040000_notification_booking_hint_revision.sql.
- Thay đổi & lý do: bấm thông báo booking/popup thông thường mở overlay tại chỗ, giữ URL/workspace/DOM/nháp; v2 lấy phiên và quyền đúng thông báo/salon trong request gọn, không dựng lại workspace. Chỉ dùng lại nội dung cache sau phản hồi200/304 được server kiểm quyền mới. Confirm/Cancel dùng gateway gọi canonical SQL, không đổi cookie hoặc refresh layout; receipt đúng phiên bản cập nhật dòng đã có và bộ lọc. Native in-app thêm named preview read giữ proof200/304, bỏ handoff/invalidate toàn cục cho đúng command thông báo. Phản hồi đánh dấu đã xem chỉ invalidate dữ liệu thông báo, không kích hoạt kiểm lại toàn bộ vai trò; auth401/scope/mutation khác giữ nguyên.
- Ảnh hưởng / rủi ro: giữ người nhận gốc, quyền hiện tại, booking.manage/Staff assignment, RLS, CAS/row lock, no-show, điều kiện hủy, tiền/POS và audit/outbox. Không lấy quyền từ vai trò đang hiển thị, origin scope, nonce hay preview. Chỉ bỏ realtime hint đúng revision đã ACK; thay đổi từ người khác, hint cũ, poll/focus/reconnect vẫn đồng bộ. Dòng cache lệch revision được đánh dấu cần kiểm tra, không ghép dữ liệu giả hoặc ghi đè dữ liệu mới hơn. Details đầy đủ/Service Relay/OS push giữ ranh giới hiện hữu như tài liệu.
- Cần làm khi deploy: phụ thuộc notification-booking-read-latency-20261215 và notification-confirm-recovery-20261215; ghép đúng source vào baseline live mới nhất. Áp31000 rồi40000 sau bốn migration của hai mục dưới, trước web/native. Không thêm biến môi trường, không backfill/xóa dữ liệu hoặc đổi table grants/RLS. Cần bundle/build iOS mới; Windows hosted không cần installer mới. Chưa deploy/push/upload hay chạy migration production.
- Đã kiểm tra: hồi quy351/351; delta/realtime/compiler16/16 có trùng; app Next/Supabase cục bộ12luồng +48khung hình popup/detail (mobile320–430 và ngang, tablet768/820/1024 hai chiều, desktop1280–1920, Windows900x650/600); 3Confirm commit/đóng popup/cập nhật dòng đúng và0reload. Build579offlineassets và TypeScript; Safari16 verify435actions/1257modules/0unsupported, không ghi native assets. Scopedlint48file0lỗi/1warningcũ; full lint25lỗi/186warnings cũ, file lỗi khớp73e45af. Controlled cùng dữ liệu:2.098→0.968s vàStaff→Owner4.977→0.952s; mã cuối đo riêng0.848/0.875s (mỗi luồng3lượt; lịch sử thông báo đã tăng), Confirm1.353–1.466s ở3ca khác nhau. Không pageerror/console lỗi chưa giải thích; fixtureRealtime404 và warningStaffoption cũ có evidence riêng. Xem docs/notification-retained-shell-20261215.md và receipt cuối; chưa thay nghiệm thu hosted/máy thật/provider.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Tối ưu luồng bấm thông báo và tải đầy đủ booking
- Phạm vi: web / backend / DB / iOS bundle / Windows hosted
- File chính: app/(app)/notifications/open/[notificationId]/route.ts; app/api/notifications/preview/route.ts; app/notifications/{notification-list,notification-preview}.tsx; lib/{bookings,beauty-relationship,workspace-selection,notification-read-sync,booking-month-counts-client}.ts; app/api/bookings/month-counts/route.ts; components/{notification-read-receipt,booking-ui/schedule-picker}.tsx; app/bookings/booking-workspace-client.tsx; supabase/migrations/2026121602*.sql.
- Thay đổi & lý do: bỏ HTTP hop và layout reset thừa khi mở cùng workspace; điều hướng document khi đổi workspace; sửa notification marker còn sót trong Next search params gây mở lại popup. Sắp truy vấn booking theo phụ thuộc thực, batch Beauty theo tối đa100 khách/lượt. Calendar đóng không đọc markers; web dùng GET có kiểm scope thay Server Action để không xếp hàng trước Confirm.
- Ảnh hưởng / rủi ro: giữ người nhận gốc, quyền hiện tại, Staff assignment, RLS và lớp reset khi đổi tài khoản/quyền. Không đổi full/calendar DTO, tiền, trạng thái, phiên bản booking, dữ liệu cũ hoặc quyền của Staff. Batch gọi resolver cũ cho từng khách; index chỉ thêm cấu trúc tra cứu, không đổi dữ liệu/grants/policies. Glance vẫn chỉ đọc, không cho phép thao tác thay full workspace.
- Cần làm khi deploy: phụ thuộc mục notification/Confirm bên dưới; ghép source cố định vào baseline live mới nhất. Áp 20261216020000_booking_beauty_profile_batch.sql và 20261216021000_booking_line_lookup_index.sql sau hai migration của mục đó, trước web/native. Với bảng lớn, coordinator prebuild đúng index concurrently rồi áp migration có lock timeout3s; không nới timeout mù. Không thêm biến môi trường. Cần bundle/build iOS mới; Windows hosted không cần installer mới.
- Đã kiểm tra: hồi quy266/266; backend25/25 và DB19/19 (có trùng); type-check/build578offlineassets; Safari16 bundle435actions/1255modules/0unsupported; scopedlint0lỗi/1warningcũ. App Next/Supabase cục bộ8luồng+48khung hình popup/detail (mobile320–430 và ngang, tablet768/820/1024 hai chiều, desktop1280–1920, Windows900x650/600), cachedStaffhint2/2, không pageerror. Đo3lượt warm cùng dữ liệu: popup4.071→1.847s, bookingrow4.986→3.418s; Staff→Owner3/3ổn định nhưng còn5.540s local, không có baseline so sánh hợp lệ cho luồng này. Full lint còn25lỗi/186warnings cũ, mọi file lỗi khớp baseline. Xem docs/notification-booking-read-latency-20261215.md và receipt cuối; số đo không thay tốc độ hosted/nghiệm thu máy thật.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Sửa ngữ cảnh thông báo và Confirm booking; tự về danh sách
- Phạm vi: web / backend / DB / iOS bundle / Windows hosted
- File chính: app/notifications/{notification-list,notification-preview,actions}.tsx/ts; app/api/notifications/preview/route.ts; lib/{notification-preview-server,notification-presentation,app-notifications,app-local-command-client}.ts; app/bookings/{actions,appointment-detail-dialog,booking-workspace-client}.tsx/ts; app/staff/appointments/actions.ts; supabase/migrations/20261215020000_owner_booking_atomic_response.sql; supabase/migrations/20261215223000_notification_booking_workspace_access.sql.
- Thay đổi & lý do: mở notification bằng đường authorize hiện hữu, phục hồi đúng Owner workspace khi đang Staff và còn quyền tại đúng salon; bỏ lượt kiểm tra context trùng trước preview; loading/action lỗi có đường thử lại hữu hạn. Owner Confirm giảm 8 xuống 1 RPC sau auth/context, lưu booking + audit + notification/outbox cùng transaction, không báo save thất bại vì cache lỗi sau commit. Xác nhận thành công đóng detail/popup, về danh sách giữ ngày/view/filter/scroll; cập nhật từ revision đã được server xác nhận.
- Ảnh hưởng / rủi ro: giữ booking.manage kể cả ủy quyền, Staff assignment, RLS, người nhận gốc, quyền hiện tại của salon, version/row lock, no-show review, chống double-click và account/scope reset. Không đổi tiền, deposit, POS ticket creation khi Confirm, dữ liệu cũ hoặc quyền của Staff thường. Migration thêm wrapper và đồng bộ read-ACK, không backfill/xóa dữ liệu.
- Cần làm khi deploy: ghép patch cố định vào baseline production mới nhất; áp 20261215020000 rồi 20261215223000 trước web (RPC mới; migration có reload PostgREST schema). Không thêm biến môi trường. Cần bundle/build iOS mới cho UI/command adapter; chưa upload TestFlight/App Store, không cần Windows installer mới cho hosted UI. Không chạy migration hoặc publish riêng trong task này.
- Đã kiểm tra: affected-area 146/146 và notification regression mở rộng 251/251; SQL rollback/permission/no-show/stale/ACK, native transport, type-check, production build/offline assets, Safari16 bundle verify 435 actions/1254 modules/0 unsupported. Owner và popup: mỗi phần 24 kích thước từ mobile320–430, ngang, tablet768/820/1024, desktop1280–1920 và Windows900x650/900x600; kiểm loading/error/pending/success, vùng chạm44px, tràn ngang và callback quay về. Scoped lint không có lỗi mới; lint tổng còn25 lỗi cũ ở7 file khớp baseline (evidence riêng). QA app thật + Supabase cục bộ và receipt cuối xem docs/notification-confirm-recovery-20261215.md; không thay nghiệm thu máy thật/provider.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — iPhone/iPad: thu hồi liên hệ qua background và mở lại app
- Phạm vi: iOS Swift + bundled JS, JS privacy dùng chung web/Windows hosted; không đổi installer hoặc DB/server API trong follow-up.
- File chính: `ReylumiStaffContactPrivacyCover.swift`, hai native view controller, `ReylumiLocalReadStore.swift`, `ReylumiLocalAppTransport.swift`; `staff-contact-native-lifecycle.ts`, `staff-customer-contact-policy-store.ts`, `app-local-host.ts`, `app-local-resource.ts`, bootstrap/entry; các test native/browser và selector Simulator. Chi tiết: `docs/booking-ios-privacy-restart-20261215.md`.
- Thay đổi & lý do: thu hồi đồng bộ khi background/foreground, che Staff trước khi WebKit kịp xử lý, chỉ mở sau ACK đúng document/token. Sửa lỗi xóa cả lịch cache lúc ẩn contact bằng redaction nguyên tử giữ tên/dịch vụ/tiền và chặn late write; sửa crash Swift phát sinh và đã chạy lại. Giữ giao diện List/Professional và menu đã duyệt.
- Ảnh hưởng / rủi ro: giữ ACL/scope/generation và xóa toàn phần khi mất quyền/logout; không nhận payload cache tùy ý hoặc mở thêm quyền đọc. Native cũ chỉ fallback remove khi unsupported 400. Không ghi lại toàn bộ cache đã sạch; giữ pending-save durability. Không sửa customer/payment/payroll/DB hoặc gửi provider.
- Cần làm khi deploy: tích hợp sau `booking-inline-privacy-20261215` trên baseline web/native mới nhất; giữ migration policy của dependency. Web bootstrap/API trước native bundle+Swift mới; không env/migration mới cho follow-up. QA archive dùng cấu hình tổng hợp, unsigned, không phải binary release. Rebuild/gate/ký theo release policy khi có lệnh deploy; nghiệm thu máy thật còn riêng.
- Đã kiểm tra: nguồn `8f540b66d4e9fe3fe8203eb0c0cadd19c98b0917`; iPhone 17 Pro và iPad A16 Simulator thực bằng Xcode 27.1: **295/295 mỗi loại, 17/17 host, 0 fail/skip/missing/duplicate**, archive local unsigned và byte bundle đạt. Smoke mới 7/7 mỗi loại; background thật → kill PID → PID mới, sentinel nguyên byte, offline Off không contact nhưng còn dữ liệu, On cần policy/lịch mới. Ảnh native đúng bounds đã soát. Chromium/WebKit cache/lifecycle đạt, TypeScript/web build đạt, lint phạm vi 0; repo vẫn 25 lỗi/186 warning cũ. Bằng chứng `artifacts/booking-ios-privacy-restart-20261215/`.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Booking thao tác tại list và thu hồi liên hệ Staff đã tải
- Phạm vi: web `/bookings`, Staff Schedule/My Work, iOS bundled JS + Swift cache, backend/DB; Windows hosted dùng cùng web, không đổi installer.
- File chính: `app/bookings/appointment-row-menu.tsx`, `owner-agenda-row.tsx`, `owner-day-calendar.tsx`, `booking-workspace-client.tsx`, `app/(app)/bookings/page.tsx`; `components/staff-customer-contact-privacy.tsx`, `lib/staff-customer-contact-policy-store.ts`, các lớp cache/readmodel và màn hình Staff; `ios/Reylumi/ReylumiLocalReadStore.swift`; migration `20261216011000_staff_contact_policy_revocation.sql`. Danh sách đầy đủ/hash nằm trong journal và source manifest của task.
- Thay đổi & lý do: giữ bố cục cũ, đưa filter sau Customer, thay `>` bằng ba chấm có Details/Quick edit/Confirm/Cancel/No-show theo quyền. Details và Quick edit mở tại chỗ, giữ bản nháp và guard cũ; không điều hướng đọc lại toàn trang khi chỉ xem lịch. Staff thu hồi cả liên hệ đã tải/tự điền và snapshot cũ; giữ tên, ghi chú tự do, lịch làm và thu nhập. Sửa request Booking bị bỏ khi hủy render và form Create Staff bị ẩn bởi Calendar đóng.
- Ảnh hưởng / rủi ro: giữ ACL owner-only, kiểm scope/salon/revision, chống phản hồi muộn/nhấn lặp và conflict. Hint thu hồi ngay trước xác minh; nếu mất hint dùng poll 10 giây, lease tối đa 15 giây; offline/background/lỗi ẩn liên hệ. Chỉ cache Staff contact được làm sạch; không sửa customer/booking/payroll/payment cũ, không gửi provider. Binary cũ chưa nhận được cơ chế thu hồi mới cho tới khi cập nhật.
- Cần làm khi deploy: ghép với baseline phát hành mới nhất, giữ dependency `app-booking-view-filter-20261215` và áp patch này sau patch filter cũ. Migration additive trước server API/client mới; không biến môi trường mới. Tạo lại native bundle từ source đóng băng, chạy đầy đủ iPhone/iPad gate trên Mac trước archive/upload; nghiệm thu máy thật, foreground/process recovery, bàn phím/safe area. Không chạy migration hay phát hành trong task này.
- Đã kiểm tra: bộ 40 file/253 ca liên quan đã xử lý lỗi fixture duy nhất bằng chạy lại riêng; privacy/Staff 36/36, WebKit privacy/cache 8/8, sharing/history 12/12, streaming 5/5. Next app + Auth/PostgREST/DB cô lập kiểm thao tác ghi thật, Details không đổi URL/đọc workspace, Quick edit save/conflict/draft/scope. Soát 24 kích thước mobile/tablet/desktop/Windows nhỏ. Production + offline-assets build và native bundle verify-only Safari 16 đạt (435 actions, 0 unsupported). Lint toàn repo còn 25 lỗi/186 cảnh báo baseline, không coi là toàn repo xanh; chi tiết và receipt cuối tại `docs/booking-inline-privacy-20261215.md` và `artifacts/booking-inline-privacy-20261215/`.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Booking app: bộ chọn chế độ xem cạnh ngày
- Phạm vi: web `/bookings` và giao diện đóng gói iOS; không sửa Booking Portable.
- File chính: `app/bookings/booking-workspace-client.tsx`, `app/bookings/booking-workspace.css`, `app/bookings/owner-book-again.tsx`, `app/bookings/owner-booking-shortcuts.module.css`; kiểm tra tại `tests/owner-booking-shortcuts.browser.test.mjs`, `scripts/qa-app-booking-view-filter.mjs`.
- Thay đổi & lý do: bỏ hàng List / Day by professional phía trên danh sách; chuyển nguyên bộ chọn sang icon filter cạnh ngày. Tái sử dụng CompactFilters, đóng menu sau khi chọn, giữ trạng thái đang chọn, Escape/chạm ngoài và chế độ dự phòng cho trình duyệt chưa hỗ trợ Popover API. Vùng chạm mới tối thiểu 44px.
- Ảnh hưởng / rủi ro: chỉ thay bố cục/bộ chọn của owner/manager tại `/bookings`; giữ callback chuyển ngày/chế độ, lịch hẹn, tạo/sửa hẹn, bộ lọc, phân quyền, tài chính và dữ liệu cũ. Không thay API, DB hay component Portable. Menu không hiển thị trong các tab setup hoặc route `/pos/book`.
- Cần làm khi deploy: tích hợp patch vào nguồn phát hành mới nhất; không migration/biến môi trường mới. iOS dùng bundle local nên cần tạo lại bundle, build/upload theo quy trình release chung; chưa phát hành trong task này.
- Đã kiểm tra: lint phạm vi, TypeScript, production build đạt; 9/9 kiểm tra component/logic, menu native và fallback đạt. Soát 24 kích thước: mobile 320/360/375/390/414/430 dọc và ngang; tablet 768/820/1024 dọc và ngang; desktop 1280/1366/1440/1920; cửa sổ 900x600 và 900x650. App bundle verify-only target Safari 16 đạt, 0 unsupported actions, không ghi assets. Trang Next thực tế dùng Supabase/Auth dùng một lần đạt: 24 kích thước cho menu, thêm 72 lượt kiểm tra header Today/Tomorrow/khoảng nhiều ngày, chuyển List/Day, Escape/chạm ngoài/chuyển ngày và ranh giới Pair ID của Portable; bằng chứng `artifacts/app-booking-view-filter-20261215/`. Chưa kiểm trên iPhone/iPad/Windows app thật.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Thu gọn bước chọn dịch vụ khi khách đặt lịch
- Phạm vi: Trang đặt lịch trực tiếp và Quick Booking trên web, iOS app-local và Windows dùng web.
- File chính: app/book/[salonId]/booking-wizard.module.css và tests/booking-compact-services-ui.test.mjs.
- Thay đổi & lý do: Đặt mô tả sát tên dịch vụ, căn giá với ô chọn, thu gọn tiêu đề và thanh tổng tiền trên điện thoại. Dòng có mô tả ngắn và ẩn thời lượng giảm từ 101 xuống 65 px. Tên dài, ảnh, thời lượng và mô tả mở rộng tự tăng chiều cao theo nội dung, kể cả khi xoay màn hình.
- Ảnh hưởng / rủi ro: Chỉ thay CSS ở bước dịch vụ. Giữ tách biệt thao tác chọn và xem mô tả, giữ nguyên bộ lọc, tùy chọn, giá, thời lượng, giới hạn đặt, lịch trống, nhân viên, thông tin khách, cọc, thanh toán và gửi lịch. Không sửa mã xử lý, API, quyền hay dữ liệu.
- Cần làm khi deploy: Ghép sau salon-booking-options-20261215, cập nhật web và gói giao diện iOS. Không có migration hoặc biến môi trường mới cho thay đổi này. Kiểm tra lại trên iPhone thật sau khi tích hợp.
- Đã kiểm tra: 252/252 kiểm thử hồi quy và 9/9 kiểm thử bổ sung. Chạy lại nhóm giao diện sau khi sửa lỗi xoay màn hình. WebKit và Chromium với 23 kích thước 320–1920 px trên trang đặt lịch, gồm dọc/ngang, tablet và Windows 900×600. Kiểm tra cả hai lối vào trên 21 kích thước. TypeScript, build web, gói Safari 16 và lint phạm vi sửa đạt. Lint toàn dự án còn nguyên 25 lỗi và 186 cảnh báo như trước. Chưa thử máy iPhone thật hoặc production.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Ca nhận hẹn trên điện thoại, thời lượng dịch vụ và giới hạn đặt online
- Phạm vi: Wizard tạo salon, Settings, dịch vụ, trang khách đặt và đổi lịch, hồ sơ công khai, web, iOS app-local, Windows dùng web, backend và DB.
- File chính: app/salon-setup/, app/services/services-manager.tsx, app/settings/salon-settings-panels.tsx, components/online-booking-window-fields.tsx, app/bookings/actions.ts, lib/public-booking.ts, app/book/[salonId]/, lib/services.ts, lib/salon-profile.ts, supabase/migrations/20261215161000_online_booking_window.sql và 20261215161100_service_booking_duration.sql.
- Thay đổi & lý do: Trên điện thoại, chỉnh ca theo tuần giống giờ mở cửa, giữ ca riêng và giờ nghỉ, bỏ thẻ giải thích. Cho phép ẩn số phút theo dịch vụ. Chủ salon có thể bật thời gian báo trước 0–7 ngày và giới hạn xa nhất 1–730 ngày trong wizard hoặc Settings. Một ngày là 24 giờ. Áp dụng cho giờ bắt đầu khi khách đặt hoặc đổi lịch online.
- Ảnh hưởng / rủi ro: Dịch vụ cũ mặc định hiện thời lượng. Giới hạn mặc định tắt, giữ nguyên giá trị lịch sử. Thời lượng tính lịch, giá, POS, lịch đã tạo và đặt cọc đã giữ chỗ hợp lệ được bảo toàn. Đã kiểm tra quyền, liên kết khách, dữ liệu nhập dở, đổi ca, múi giờ, lưu lại và đọc lịch bận ngoài 45 ngày.
- Cần làm khi deploy: Ghép sau salon-setup-unified-20261215. Kiểm tra lại định nghĩa hàm SQL trên nguồn tích hợp. Áp dụng hai migration theo thứ tự 20261215161000 rồi 20261215161100 trước web, sau đó cập nhật gói iOS. Kiểm tra salon cũ, trang công khai, khách đổi lịch và thanh toán cọc trên môi trường đích.
- Đã kiểm tra: 249/249 kiểm thử liên quan, 11/11 trên schema đầy đủ cục bộ, TypeScript, build web, gói Safari 16 và lint phạm vi sửa. Chromium và WebKit với 8 màn hình × 23 kích thước mỗi engine, gồm điện thoại 320–430 dọc/ngang, tablet 768/820/1024 hai chiều, Windows 900×600 và desktop 1280–1920. Lint toàn dự án còn 25 lỗi và 186 cảnh báo trùng bản gốc. Chưa thử iPhone thật, dịch vụ thanh toán thật hay production.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Tạo salon theo một luồng và mở lại tiến độ từ Settings
- Phạm vi: Web desktop, giao diện di động, iOS app-local và cửa sổ Windows dùng web. Không thay đổi native Windows hay schema DB.
- File chính: app/salon-setup/, app/settings/settings-hub-client.tsx, app/(app)/salons/new/page.tsx, app/my-place/, app/claim/, app/booking-setup/actions.ts (tái sử dụng), lib/salon-setup-hours.ts, lib/salon-setup-readiness.ts, lib/app-local-command-policy.json và bộ điều phối lệnh được sinh lại. Danh sách đầy đủ theo sự kiện salon-setup-unified-20261215.
- Thay đổi & lý do: Một wizard cho các điểm tạo salon. Lưu thông tin, kiểm tra hồ sơ trùng và claim, chọn nhân viên, dịch vụ, giờ mở cửa, ca làm, Booking và xác nhận công khai Explore. Setup status nằm đầu trang sau khi chọn tên salon và dẫn về bước còn thiếu hoặc các lối tắt trang khách, POS Portable, Payroll và Market.
- Ảnh hưởng / rủi ro: Dùng quyền và thao tác lưu hiện có theo đúng salon. Bản nháp gắn với tài khoản, giữ khóa tạo khi mất phản hồi. Chỉ hiện hoàn tất khi cấu hình đã lưu và cả hai đường dẫn công khai đạt điều kiện. Giữ lịch ngoại lệ, quyền POS, cọc, SMS và thanh toán. Không tự mua plugin hay thay đổi lịch đã đặt. Salon chỉ chọn lưu riêng tư có thể tiếp tục từ Setup status.
- Cần làm khi deploy: Ghép với nguồn phát hành mới nhất. Xác nhận web hỗ trợ các lệnh được phê duyệt trước khi đưa gói iOS mới vào sử dụng. Không cần migration hoặc biến môi trường mới. Kiểm tra tài khoản thử có nhiều salon, claim bằng số đã lưu, chọn ảnh, Explore và đặt lịch thật trong môi trường QA trước khi phát hành.
- Đã kiểm tra: TypeScript, build web, kiểm tra gói Safari 16 với 441 lệnh và 0 lệnh không hỗ trợ, lint phạm vi sửa, kiểm tra định tuyến và 153/153 test mục tiêu. Chromium kiểm tra 184 trường hợp gồm 8 màn hình trên 23 kích thước, từ 320 đến 1920 px, cả hai chiều điện thoại và tablet, cửa sổ 900×600. Kiểm tra giao diện với dữ liệu mô phỏng và lịch SQL cô lập. Chưa xác nhận trên iPhone, dịch vụ OTP hay cơ sở dữ liệu hosted. Lint toàn dự án trùng 25 lỗi và 186 cảnh báo của mã gốc. Bộ kiểm tra toàn dự án còn 9 ca ngăn vé POS Portable cũng lỗi trên d7c9a8d. Đã sửa fixture Settings Hub và chạy lại đạt.
- Trạng thái: đã phát hành web ngày 16/12/2026. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Portable: giao diện gọn đã duyệt cho Windows và trình duyệt
- Phạm vi: web / Windows hosted và shell cục bộ; đánh giá bundle iOS cho JS/CSS dùng chung.
- File chính: app/pos/{pos-desk-client.tsx,pos-approved-layout.css,compact-checkout-adjustments.tsx}; app/pos/portable/{portable-draft-controls,portable-booking-notifications,portable-sync-indicator,shared-draft-picker,portable-browser-pin-gate,use-portable-draft}; components/gift-card/pos-gift-card.tsx; components/rewardlumi/visit-rewards.tsx; components/pos-benefits-portable.module.css; lib/{portable-session-lifecycle.ts,vietnamese-context-copy.json}; tests và docs/portable-approved-ui-20261215.md.
- Thay đổi & lý do: Current Portable giữ receipt hẹp, staff chính/service phụ; tìm khách và khách đã chọn dùng cùng vị trí; bút mở tìm kiếm tạm, Use as walk-in giữ đường tách liên kết cũ. Ba cột gọn từ768px, bỏ fallback xếp receipt trên keypad gây cắt ở khung ngang thấp; phím cố định52/44px, Reset/Submit ở đáy phải. Một Gift card với Sell/Use chỉ chữ, không khung/nền/bo riêng; Gift/Rewards thành menu ngang khi nhỏ. Thông báo/Saved phẳng, ngắn và có EN/VI đầy đủ cho các trạng thái liên quan.
- Ảnh hưởng / rủi ro: giữ guard xác nhận/cart/revision/customer-ACK, phép tính tiền và retry/recovery; không đổi API/quyền/DB. Vé dịch vụ đã lưu được Logout sau checkpoint ACK; vẫn chặn operation/storage/editor chưa sẵn sàng và pending Gift/Rewards bằng cờ financialPending riêng, không sửa guard Transfer/update/thu hồi tự động. Gift giữ review Cash/Card sau Buy; xác nhận phương thức thanh toán gắn đúng session+số tiền, đổi số tiền phải xác nhận lại, kể cả consumer dùng chung. CSS/prop trình bày giới hạn ở Current Portable; Two/Standard/Owner giữ bố cục cũ. Popup Rewards dùng DetailsPortal có sẵn để tránh vùng bị cắt. Không có SQL hoặc quyền thiết bị mới.
- Cần làm khi deploy: ghép UI overlay sau dependency portable-windows-browser-completion-20261215 (completed event b16530e7-b67b-4dcd-b791-5d6ae669d932) trên đúng live baseline mới nhất; dependency có migration riêng, bản UI này không có migration. Build/cập nhật web và cache/shell Windows theo quy trình, đánh giá bundle iOS mới. Không publish artifact localhost hoặc dùng fixture QA làm cấu hình release.
- Đã kiểm tra: production build/TypeScript đạt,580 offline assets và2.798 product hashes khớp; scoped lint16file0lỗi/0cảnhbáo/không phát sinh mới (toàn repo còn25lỗi trong7file không đổi và186cảnh báo baseline). Gift/Rewards14, role-entry20Chromium+20WebKit, Notifications/Saved18, dịch6, Save/footer/search17, phiên/customer-ACK/benefits/desktop26, Current/Two5,12hàm tiền nguyên văn. Actual Chromium81+WebKit27khung,32khung thấp+32menu,15assertion nghiệp vụ,4thông báo,3Gift sales/14assertion, WebKit continuity5, VI3checks/5screens; Electron9checks/5cửa sổ, Customer phụ khôngPIN, offline/warmboot300ms+Tip1.25/vault/recovery đạt. Các raw strict-network failed được giữ:503 API cũ cho Rewards chưa liên kết hoặc đọc token/role đã thu hồi,79CSP-report429; UI/nghiệp vụ đạt, không nới guard. Chi tiết/hạn chế ở docs/portable-approved-ui-20261215.md và qa-evidence/portable-approved-ui-20261215/final-acceptance.json.
- Trạng thái: đã phát hành web ngày 16/12/2026, Windows 0.7.11 đã xác minh. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-15 — Hoàn thiện Portable Windows/browser/Customer theo bốn đợt
- Phạm vi: Windows host 0.7.11 / web browser / Customer display / backend / DB; có file JS/CSS dùng chung với bundled iOS.
- File chính: desktop/{main,customer-session,preload,display-preload,offline-shell}.cjs; app/pos/portable/actions.ts; app/pos/portable/{portable-browser-pin-gate,portable-booking-notifications,portable-sync-indicator,portable-workspace-state,touch-keyboard,keyboard-settings}.tsx; app/pos/{pos-desk-client,pos-fixed-keypad.css}; lib/portable-{desktop-receipt,workstation-client,workstation-server,operations,workspace-read,workspace-response,render-data}; API attention/native-customer/workspace/workstation; hai migration 20261215010000 và 20261215110000; tests và báo cáo qa-evidence/portable-completion-20261215/report.md.
- Thay đổi & lý do: Windows tự mở Customer ở màn hình phụ không cần PIN riêng; logout chỉ khóa POS, giữ Customer và recovery; sửa browser role admission/Transfer và input trước hydration. Gộp chuông lịch/đồng bộ, tách viewed khỏi confirmed, giữ lỗi thao tác và chặn race read/write. Tách bàn phím POS/Customer, bổ sung nhập tên, keypad cố định, thanh Gift/Rewards/Tip/Discount thích ứng và menu Waiting/Saved thống nhất. Giảm đọc trùng và payload tham chiếu; shell Windows mở từ máy theo đúng quyền/phiên.
- Ảnh hưởng / rủi ro: giữ phép tính tiền, callback trước ACK, version/idempotency, payload ghi và phê duyệt recovery; không xóa nháp/queue hoặc đổi scope dữ liệu cũ. Native bridge mới chỉ bật trên host hỗ trợ; browser/iOS/Windows cũ giữ fallback. Customer partition không có cookie/bridge/vault nhân viên. Hai migration bổ sung, không xóa dữ liệu nghiệp vụ; quyền đọc/ghi và service-only RPC được kiểm tra. Có thay đổi CSS dùng chung đã kiểm hồi quy Standard/Owner/Current/Two.
- Cần làm khi deploy: coordinator ghép patch từ snapshot cố định với đúng baseline live mới nhất; áp hai migration trước web; build Windows production từ clean locked dependencies, ký/đóng gói theo kênh hiện hành và kiểm closure/hash/feed. Không publish installer QA localhost chưa ký. Nghiệm thu khởi động bản cài trên máy QA cách ly, touch/mixed-DPI/rút-cắm màn hình và printer/provider thật khi thuộc phạm vi phát hành. Đánh giá/build lại bundle iOS theo release-policy cho JS/CSS dùng chung; task này không upload iOS. Không có env mới bắt buộc ngoài cấu hình hiện hành.
- Đã kiểm tra: production Next build 580 assets, typecheck, source/build 2.713 file khớp; native desktop40/40, thông báo38/38 (component12/12), quyền native/ACK/privacy/recovery; Chromium và WebKit với mobile320–430+xoay ngang, tablet768/820/1024 hai chiều, desktop1280/1366/1440/1920, thiếu chiều cao900x500 và Windows minimum outer900x650/client884x611, DPR1.25/1.5/2. Actual Next11 checks+46frames và hai ETag reads; Electron R4c tự sang màn hình phụ vật lý, logout/PIN/recovery, offline cả2partition+main mở lại392ms và tip1.25/total26.25. Scoped lint0 lỗi/0 phát hiện mới; toàn repo còn25 lỗi baseline trong7 file không đổi. Tổng test và giới hạn xem báo cáo chốt.
- Trạng thái: đã phát hành web ngày 16/12/2026, Windows 0.7.11 đã xác minh. TestFlight 1.0.1 (119) đã xác minh ở cả hai nhóm hiện có.

## 2026-12-11 — POS: ticket mới không dùng lại mã của ticket đã Submit
- Phạm vi: web / Windows renderer / iPad Safari và Home Screen.
- File chính: app/pos/pos-desk-client.tsx; tests/portable-waiting-current-ticket.browser.test.mjs; docs/pos-ticket-next-cycle-20261211.md.
- Thay đổi & lý do: thống nhất bước kết thúc sau Submit đã xác nhận hoặc receipt offline đã lưu bền vững: checkpoint recovery, cập nhật các ref tức thời, cấp cart ID mới, bỏ request ID và tip tạm của ticket trước. Giữ nguyên ID khi còn pending/thất bại/mất phản hồi để thử lại không ghi trùng. Sửa fixture hồi quy dùng khung Adaptive thật.
- Ảnh hưởng / rủi ro: chỉ vòng đời phía client. Dữ liệu cũ, công thức tiền/thuế/discount/tip, Gift/Rewards, staff turns, quyền, API, schema và chốt chặn ticket đã đóng giữ nguyên; 12 file nền và receipt input đã đối chiếu không đổi. Kiểm thử dùng dữ liệu giả, không giao dịch/provider/dữ liệu thật.
- Cần làm khi deploy: ghép patch trên baseline production mới nhất, giữ các thay đổi đã phát hành; xác minh web assets/cache cùng phiên bản. Không migration, biến môi trường hoặc xóa storage. Windows binary/Swift/bridge không đổi; đánh giá lại bundle iOS nếu ghép vào bản native tương lai theo release policy.
- Đã kiểm tra: build Next; type-check; lint 0 lỗi/0 cảnh báo; 67 hồi quy liên quan; Chromium/WebKit 20 luồng đạt mỗi engine (1 screenshot-only tùy chọn bỏ qua mỗi engine); Hai vùng 1184x613 và 1024x768 trên hai engine; Windows Electron riêng 4/4; iPad6/iPadOS17.7.11 Safari và QA Home Screen A65→B25→Save/mở lại→Submit với mã riêng. Biên bản và ranh giới nghiệm thu: docs/pos-ticket-next-cycle-20261211.md; evidence artifacts/pos-ticket-next-cycle-20261211.
- Trạng thái: đã phát hành web ngày 16/12/2026.

## 2026-12-11 — Store draft: bốn ảnh mới và chọn118 đã xác minh
- Phạm vi: iOS Store metadata / tài liệu QA; không đổi app, web, DB hoặc Windows binary.
- File chính: DEPLOY_QUEUE.md; docs/store-followup-release-20261210.md; releases/history/2026-12-11T08-13-42-824Z-b93d0632-8a3a-49a5-a509-dbdef0ee6764.json.
- Thay đổi & lý do: thay đúng hai slot02Booking/04POS của mỗi family, giữ tám ảnh còn lại; chọn1.0.1(118) đã VALID thay116, đọc lại đúng build và version attributes. Tổng6 ảnh iPhone +6 ảnh iPad. Chuẩn hóa danh sách deploy và10ca máy thật còn thiếu.
- Ảnh hưởng / rủi ro: chỉ marketing assets/relationship.build. Không đổi quyền, giá, thanh toán, API, dữ liệu người dùng hoặc chạy migration. Chỉ dọn hai reservation thử zero-PUT của chính lượt QA. Bảo toàn ID/thứ tự/pixel/profile/payload hình ảnh của tám ảnh không thay; chỉ so sánh token TIFF/XML không hiển thị, không viết lại ảnh đọc về.
- Cần làm khi deploy: không upload binary, thay ảnh hoặc chọn118 lại. Còn Privacy/provider facts, sandbox/hardware, reviewer demo và nghiệm thu máy thật; lần gửi Store đầu tiên chưa thực hiện.
- Đã kiểm tra:17token +13cleanup +13transaction +50transport guards; actual workflow48741866302 SUCCESS với4ảnh COMPLETE/checksum/pixel,2reorder/4exact oldslot deletes và6+6readback; workflow48742224234 SUCCESS với đúng1buildPATCH116→118 và GETreadback, không submission/attestation. Hàng chờ190revision giống byte hoàn toàn, không có runtime mới. Web alias W được kiểm lại; source/native118 receipts giữ nguyên.
- Trạng thái: ĐÃ CẬP NHẬT VÀ ĐỌC LẠI STORE DRAFT; CHƯA GỬI APP STORE; CHƯA STORE-READY. Receipt bổ sungb93d0632-8a3a-49a5-a509-dbdef0ee6764 không đóng READY event nào.
- Bằng chứng: C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/store-final-consolidation-r8/proof.json; các checklist/current pointers ở cùng thư mục followup. iPad118 chỉ xác nhận guest/rotation giới hạn; iPhone lần đọc gần nhất117. Gói Windows trên đĩa đã0.7.10 ngoài thao tác QA này; chưa nghiệm thu UI/ngoại vi thật.

## 2026-12-11 — Help Print Check đúng trạng thái hiện tại; vùng chạm 44 px
- Phạm vi: web / iOS bundle / Windows hosted
- File chính: lib/help-expanded.json; app/help/help-expanded-copy.json; app/help/help.module.css; tests/check-writer-help.browser.test.mjs; docs/check-writer-help-availability-20261211.md
- Thay đổi & lý do: bỏ lời hướng dẫn tạo/in séc đã không còn khả dụng; giữ hướng dẫn History có điều kiện quyền và các cảnh báo an toàn; bổ sung 19 bản dịch VI. Sửa vùng chạm độc lập của chọn ngôn ngữ, Tasks và Contact support lên mức 44 px sẵn có.
- Ảnh hưởng / rủi ro: chỉ nội dung Help và CSS của Help dùng chung hosted/local; không đổi flag khả dụng, quyền Owner/salon, API, tiền, dữ liệu, hay migration. Nội dung các guide khác và TSX giữ nguyên.
- Cần làm khi deploy: không publish/build/upload hoặc chạy migration lại cho bản W đã có receipt. Chọn build Store và thay bốn ảnh theo gate riêng; giữ AppPrivacy/provider và nghiệm thu thiết bị riêng. Không có Windows installer mới hoặc migration.
- Đã kiểm tra: shared hosted/local EN/VI 368 phép đo, 8 luồng đổi ngôn ngữ/tìm lại bài; actual production Next EN/VI 92 phép đo, 23 khung hình × Chromium/WebKit, không lỗi nội dung/tràn/vùng chạm/JS. Build 576 asset, typecheck, scoped lint 0 lỗi/0 cảnh báo, diff check PASS. 40 POST CSP-report bị fence QA chặn được đối chiếu chính xác; report-only CSP cũ giữ nguyên. Browser không thay máy thật.
- Trạng thái: WEB W ĐÃ DEPLOY lúc 2026-12-11T06:21:18.759Z, deployment `dpl_49LngYvScUwunouzJUY5qMm3EswV`, source `90cb82aaa45c63930d642fd9a2a70468b9e0957f`. iOS 1.0.1(118) nguồn W đã accepted/Apple VALID và có trong cả hai nhóm TestFlight hiện hữu; release `97380320-0c5d-4453-a0e9-a1fdefbbafc7` lúc 2026-12-11T06:39:06.741Z. Windows hosted nhận W, installer0.7.10 giữ nguyên, không có EXE mới. Không tuyên bố App Store publication hoặc nghiệm thu chức năng trên máy thật.
- Bằng chứng web: READY `28dffb82-68d2-412d-82e2-a2c0b22c4b36`; `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/release/web-help-final/independent-live-alias-source-verification.json` (candidate/live mỗi 19 GET, root và www đúng W).
- Bằng chứng iOS: `releases/history/2026-12-11T06-39-06-741Z-97380320-0c5d-4453-a0e9-a1fdefbbafc7.json`; cả hai family chạy mới287/287 test,16host,1cold-POSpreflight và archive;4545source/95native/381bundle đúng hash. Apple118/e53fa054-1124-497c-9874-5c729e19d8a4 VALID, GET xác nhận cả hai nhóm hiện hữu; không đổi tester/nhóm. `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/native-help-evidence-r17-iphone/apple-existing-group-verification.json`.

## 2026-12-11 — Native V 1.0.1 (117) đã có trên TestFlight
- Phạm vi: iOS iPhone / iPad; không phải App Store publication hay nghiệm thu máy thật.
- File chính: source `73744c749b66da9b1eb98ff620b7c53eda012ebe`; receipt `releases/history/2026-12-11T05-26-45-088Z-8fdf7480-aedc-4546-b768-0b1b49a0f63b.json`.
- Thay đổi & lý do: đóng đúng ba READY Save/Two-pane/Booking44 theo source V; giữ mọi thay đổi native T đã ship. Native vẫn Current/Rapid theo gate cũ; bundled Two-pane không tự bật surface chưa hỗ trợ.
- Ảnh hưởng / rủi ro: giữ quyền/API/Swift, callback tài chính và migration đã áp; chỉ Save đổi hành vi như mục dưới. Help copy và manifest collection đầy đủ tiếp theo chưa có trong 117.
- Cần làm khi deploy: không upload hoặc chạy migration lại cho117. Store vẫn cần Help/Privacy/provider, bốn ảnh hiện hành, chọn build cuối và nghiệm thu thiết bị.
- Đã kiểm tra: cả hai family chạy mới287/287 test,16host,1cold-POSpreflight và archive;4543source/95native/381bundle khớp. Signed upload accepted; Apple VALID117/baa0bba2-6e96-4676-9f0e-5361f35f22eb; GET độc lập xác nhận IN_BETA_TESTING và gắn với cả hai nhóm hiện hữu. Đã đo archive/export Mach-O/UUID/linker inputs và wholeIPA SHA256ec1e6b…; không tuyên bố reproducible build hay provider tracking attestation.
- Trạng thái: iOS1.0.1(117) TESTFLIGHT AVAILABLE; APP STORE CHƯA GỬI; máy thật phải đọc lại build đã cài. Không mời tester hoặc đổi nhóm.

## 2026-12-11 — Web V: Save, Two-pane, Booking44 và migration receipt đã deploy
- Phạm vi: web / backend DB / Windows hosted; iOS theo receipt riêng.
- File chính: source `73744c749b66da9b1eb98ff620b7c53eda012ebe`; controls/picker/POS/settings/VI, Two-pane styles, Booking stylesheet, migration `20261211233000`.
- Thay đổi & lý do: ba READY157bb809/d44aff0e/eff917a9 đã ghép trên đúng liveT; tách In progress/Saved, chỉ clear sau Save acknowledgement, xác nhận chuyển ticket, bỏ idle auto-save/reset; narrow legacy anonymous receipt fix; bố cục Two và vùng bấm Booking44.
- Ảnh hưởng / rủi ro: hành vi Save thay đổi có chủ đích; giữ revision/financial/cancel/retry guards, quyền/API/Swift/native eligibility. Two-pane chỉ trên surface được hỗ trợ, native vẫn Current/Rapid. Không backfill hoặc xóa/gộp dữ liệu lịch sử, không đổi phép tính tiền.
- Cần làm khi deploy: KHÔNG áp lại SQL233000/Recovery230000; ledger521. Binary iOS V 1.0.1(117) đã qua full gate/upload/Apple/nhóm hiện hữu theo receipt riêng; Store/thiết bị thật và Help/Privacy tiếp theo là gate riêng.
- Đã kiểm tra: actual uploaded5425files/raw archive, build576/types, QA530migrations/22+6TAP và16Auth/Storage/worker groups, EN/VI276 views, Current/Two save-error/retry hai engine; scoped0errors/1baselinewarning/0new. Candidate15/live15 đạt;393financial/51unknown,1748unaffected+Recovery7+schema/grants giữ nguyên sau migration và promotion.
- Trạng thái: WEB/DB ĐÃ DEPLOY, deployment `dpl_A3Fj7Rm3pHpx4iNTiEJCuNsEDVqD`, receipt `releases/history/2026-12-11T04-37-12-746Z-6e9097af-2e47-44f9-8d0b-c03f292b8ed1.json`. iOS 1.0.1(117) đã có trên TestFlight theo receipt riêng; chưa đóng Store/physical.
- Windows: hosted nhận V; installer0.7.10 giữ nguyên, freshstream111796592bytes/SHA256/SHA512feed khớp; không EXE mới hoặc cài đặt trên máy local.

## 2026-12-11 — Two-pane ghép với explicit Save, giữ guard và Current
- Phạm vi: web / iOS bundle / Windows hosted
- File chính: app/pos/portable/portable-draft-controls.tsx; app/pos/pos-desk-client.tsx; app/pos/pos-rapid-mobile-bridge.tsx; app/pos/pos-rapid-mobile.module.css; app/pos/pos-two-pane.css; app/pos/service-catalog.tsx; docs/portable-two-pane-save-integration-20261211.md
- Thay đổi & lý do: ghép READY c0e32f9d lên business base Save f166; giữ active/Saved, xác nhận Save and open, menu 56 px; áp quiet links, cùng Save action trong drawer và layout Two đã duyệt.
- Ảnh hưởng / rủi ro: không đổi API/quyền/tiền/Swift; 93 callback, 13 handler tài chính, 8 domain và toàn bộ state/park/restore Save giữ nguyên. Current/native unsupported vẫn theo gate cũ.
- Cần làm khi deploy: ghép cùng Save flow trong snapshot cuối; web/Windows hosted và bundle iOS mới, không có installer Windows mới. DB chỉ migration Save ở mục kế tiếp.
- Đã kiểm tra: Chromium 19 PASS; WebKit 5 layout cases từ file đã hoàn tất +14 final-file rerun PASS sạch (giữ raw cleanup-timeout cũ); 26 khung hình mỗi engine +actual Next CSS; EN/VI 276 layout checks; guard suite 49 PASS/1 screenshot-only skip; build/type/scoped lint/bundle verify PASS. Browser không thay máy thật.
- Trạng thái: WEB/DB/Windows hosted đã deploy nguồn V `73744c749b66da9b1eb98ff620b7c53eda012ebe` lúc `2026-12-11T04:32:00.663Z`; receipt `6e9097af-2e47-44f9-8d0b-c03f292b8ed1`. iOS 1.0.1(117) nguồn V đã accepted/Apple VALID và có trong cả hai nhóm TestFlight hiện hữu; receipt 8fdf7480-aedc-4546-b768-0b1b49a0f63b. Chưa nghiệm thu máy thật hoặc gửi App Store.

## 2026-12-11 — POS: Save rõ ràng, recovery riêng và receipt Walk-in cũ
- Phạm vi: web / iOS / Windows hosted / backend DB
- File chính: app/pos/portable/{portable-draft-controls,shared-draft-picker}.tsx; app/pos/{owner-pos-client,pos-desk-client}.tsx; app/globals.css; app/settings/pos-settings-panel.tsx; lib/pos-user-messages.ts; lib/vietnamese-context-copy.json; supabase/migrations/20261211233000_portable_saved_walkin_receipt_identity.sql
- Thay đổi & lý do: ghép completed event 198f9672 lên U; phân biệt In progress với Saved, chỉ clear sau Save acknowledgement, xác nhận khi chuyển ticket và bỏ tự lưu/reset do idle; xử lý đúng legacy anonymous receipt; bổ sung VI cho copy mới.
- Ảnh hưởng / rủi ro: giữ toàn bộ U/recovery, quyền và phép tính tiền; migration không quét/xóa dữ liệu, chỉ chuẩn hóa draft vô danh đang bind; row có tên/liên hệ/journey vẫn bắt buộc UUID chính xác. Không chạm bản ghi production.
- Cần làm khi deploy: sau full union 530 migration QA, coordinator áp riêng migration mới; giữ Recovery230000; publish web và rebuild bundled iOS. Không có Windows installer mới.
- Đã kiểm tra: audit 36 frozen files/hash; full 530 SQL Saved/day/recovery 22 PASS/0 skip và catalog 6 PASS; focused 70 PASS/1 screenshot-only skip, financial 24 PASS; final union EN/VI 276 layout checks, build 576/type/scoped lint/bundle verify PASS.
- Trạng thái: WEB/DB/Windows hosted đã deploy nguồn V `73744c749b66da9b1eb98ff620b7c53eda012ebe` lúc `2026-12-11T04:32:00.663Z`; receipt `6e9097af-2e47-44f9-8d0b-c03f292b8ed1`. iOS 1.0.1(117) nguồn V đã accepted/Apple VALID và có trong cả hai nhóm TestFlight hiện hữu; receipt 8fdf7480-aedc-4546-b768-0b1b49a0f63b. Chưa nghiệm thu máy thật hoặc gửi App Store.

## 2026-12-11 — Booking account Edit/Done: đủ vùng chạm 44 × 44
- Phạm vi: web / iOS
- File chính: app/book/[salonId]/booking-wizard.module.css; tests/booking-embedded-saved-contact.test.mjs; docs/booking-review-account-edit-touch-20261211.md
- Thay đổi & lý do: nút Edit/Done độc lập trong review booking nhúng đang rộng khoảng 23 px; bổ sung min-width 44 px riêng cho nút trong account summary, dùng mức chạm sẵn có.
- Ảnh hưởng / rủi ro: chỉ presentation của một nút; không đổi JSX/handler, dữ liệu, API, quyền, logic booking hay tiền. Kiểm nội dung account wrap trên khung nhỏ.
- Cần làm khi deploy: ghép đúng baseline live; build lại bundled iOS vì stylesheet thuộc app; không migration hoặc biến môi trường.
- Đã kiểm tra: 35 test liên quan PASS/0 skip; 23 khung hình × Chromium/WebKit, 276 trạng thái các bước, cộng 50 review/readiness cases và 4 flows với native marker; mọi Edit/Done 44 × 44, không tràn/lỗi mới. Production Next/offline build 576 assets, typecheck và scoped ESLint PASS/0 warning. Browser không thay máy thật.
- Trạng thái: WEB/DB/Windows hosted đã deploy nguồn V `73744c749b66da9b1eb98ff620b7c53eda012ebe` lúc `2026-12-11T04:32:00.663Z`; receipt `6e9097af-2e47-44f9-8d0b-c03f292b8ed1`. iOS 1.0.1(117) nguồn V đã accepted/Apple VALID và có trong cả hai nhóm TestFlight hiện hữu; receipt 8fdf7480-aedc-4546-b768-0b1b49a0f63b. Chưa nghiệm thu máy thật hoặc gửi App Store.

## 2026-12-10 — Store follow-up: native T 1.0.1 (116) đã có trên TestFlight
- Phạm vi: iOS iPhone / iPad; không phải App Store publication hay nghiệm thu máy thật.
- File chính: source `bebb822b6ba5095f95f7571c07c2e08a02384d2a`; receipt `releases/history/2026-12-11T02-51-42-741Z-8fa0bd9e-4a53-4282-9f22-afa5224a787c.json`.
- Thay đổi & lý do: phát hành bundled UI cuối cho vùng chạm shared/auth/Explore/legal và cuộn Signup; giữ toàn bộ nguồn native đã phát hành, câu Privacy GPS và hợp đồng recovery tương thích.
- Ảnh hưởng / rủi ro: không đổi quyền thiết bị, API, tiền hoặc dữ liệu; hai READY iOS đóng chính xác theo receipt. GPS đã đóng riêng ở115; các revision chưa hoàn tất khác không bị đánh dấu phát hành.
- Cần làm khi deploy: không build/upload hoặc áp migration lại cho bản116 này. Chọn đúng build Store, nghiệm thu máy thật, screenshot hiện hành và AppPrivacy/provider vẫn là gate riêng.
- Đã kiểm tra: cả hai family chạy MỚI đầy đủ287/287 test,16host,1cold-POSpreflight, archive;4531source/95native/381bundle đúng hash. Signed upload accepted, AppleVALID build `c73d5597-6ec9-43da-8218-98d7396b021e`; GET độc lập xác nhận IN_BETA_TESTING và gắn với cả hai nhóm nội bộ hiện có, không mời tester/đổi nhóm.
- Trạng thái: iOS1.0.1(116) TESTFLIGHT AVAILABLE; APP STORE CHƯA GỬI. iPhone/iPad thật phải đọc lại build đã cài; không suy từ kết quả CI/TestFlight. Bằng chứng `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/native-final-evidence-r13-iphone/apple-existing-group-verification.json`.

## 2026-12-10 — Store follow-up: web T và recovery DB đã deploy
- Phạm vi: web / backend / DB / Windows hosted; iOS ghi nhận riêng theo binary thực tế.
- File chính: source `bebb822b6ba5095f95f7571c07c2e08a02384d2a`; Privacy GPS, pending-account-deletion recovery, shared header/footer, auth/Explore/legal touch targets.
- Thay đổi & lý do: công bố câu GPS đã duyệt; sửa đường lấy receipt/hủy yêu cầu xóa trong grace bằng đăng nhập/MFA mới; hoàn tất vùng bấm 44px, cuộn Signup desktop và thao tác Explore compact.
- Ảnh hưởng / rủi ro: chỉ recovery đổi logic với phạm vi riêng của người yêu cầu; giữ admission active-only, RLS/Storage, thu hồi session, quyền và dữ liệu tài chính. Các thay đổi UI chỉ trình bày, không đổi API/tiền. App114/115 tương thích; UI đóng gói mới vẫn cần native mới và nghiệm thu máy thật.
- Cần làm khi deploy: KHÔNG chạy lại migration `20261211230000`; đã áp một lần, ledger520. Native cuối116 đã xác minh riêng theo receipt ở mục trên; chưa App Store submission.
- Đã kiểm tra: exact uploaded5408files/build/types,1932 browser layout/state checks trên23khung hình Chromium/WebKit,80 focusedtests,16isolated recoverygroups,9actualNextHTTPcookiechecks; scopedlint0diagnosticmới. Candidate15/15 và live15/15 đạt. Sau deploy12catalogfields giữ nguyên,1743functions không đổi,387financial/51unknown giữ nguyên.
- Trạng thái: WEB/BACKEND ĐÃ DEPLOY lúc `2026-12-11T02:31:23.718Z`, deployment `dpl_B4vwws6aMz2iVdZECB2WpDNbrhHn`, source aggregate `cc55a111dcaa979abe6305f0d33f030a1f845e896f67aa93411c7b0c407e9b51`. Đóng đúng4READYweb, không suy ra iOS. Bằng chứng `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/release/web-final/web-release-verified.json`.
- Windows: hosted theo webT, installer0.7.10 giữ nguyên; stream sau promotion111796592byte/SHA256/SHA512feed khớp. Không có EXE mới; máy đang cài0.7.8 chưa nghiệm thu0.7.10.
- Hạn chế còn tách riêng: máy thật đang106, chưa test release này; provider/tracking/AppPrivacy toàn app, payment/printer và Store submission chưa đóng. Log SDKWebGL context-limit cũ được giữ, không gọi là đã sửa.

## 2026-12-10 — Store: vùng chạm auth, Privacy và Explore
- Phạm vi: web / iOS / giao diện Windows dùng chung
- File chính: 24 file trong manifest `auth-explore-touch/r4/product-files.json`; báo cáo `docs/store-public-auth-touch-targets-20261211.md`.
- Thay đổi & lý do: tăng các thao tác đã xác nhận lên 44 × 44 px; cho cuộn panel Signup desktop; bố trí thao tác bài Explore compact thành hai cột để không tràn ở ô rộng 138 px.
- Ảnh hưởng / rủi ro: chỉ lớp trình bày; giữ nguyên xác thực, phân quyền, API, tiền và nội dung chính sách. Các form dùng chung ở Tax và lời mời nhân viên được bao phủ. Chưa xác nhận máy thật.
- Cần làm khi deploy: coordinator tích hợp lên nguồn mới nhất, build web và native mới theo đánh giá bundled source; không có migration hay biến môi trường mới.
- Đã kiểm tra: build, typecheck, 80 test liên quan; lint đối chiếu đúng baseline không có lỗi/cảnh báo mới; Chromium/WebKit trên 23 khung hình, trạng thái MFA/prompt/menu và cuộn bàn phím mô phỏng. Số liệu cuối và hash trong proof R4.
- Trạng thái: QA hoàn tất, chờ coordinator tích hợp / deploy; READY ghi bằng snapshot cố định sau commit.

## 2026-12-10 — Shared guest/header và legal footer đủ vùng bấm44px
- Phạm vi: web / iOS
- File chính: app/guest-navigation-shell.tsx; components/legal-footer.tsx; docs/shared-guest-legal-touch-targets-20261211.md
- Thay đổi & lý do: Search/Login/Create account dùng min-h-11;6link footer dùng inline-flex/min-h-11/min-w-11, đóng9control nhỏ tìm thấy ở trang recovery thật.
- Ảnh hưởng / rủi ro: chỉ class layout, giữ nhãn/href/focus/search/auth; header tăng4px và footer có thể xuống hàng. Chia sẻ legal/login/signup/Explore/Settings/AppLocalShell; cần kiểm nhiều khung. Không đổi quyền/API/dữ liệu/tiền.
- Cần làm khi deploy: tích hợp web và native116 do shared bundled UI/CSS; không migration/biến môi trường/Windows binary.
- Đã kiểm tra: build576assets/12918916bytes, tsc, scopedlint0,39tests0skip; recovery46frames/4actual links0finding; sibling184frames/1284shared-target observations>=44,8flows. Raw sibling vẫn có lỗi control auth/Explore ngoài2file, coordinator/Store xử lý riêng; không gọi là toàn trang đạt. Máy thật chưa kiểm.
- Trạng thái: chờ deploy

## 2026-12-10 — Privacy GPS: đã duyệt đúng phạm vi, sẵn sàng ghép P
- Phạm vi: web / iOS; app source P `46fedee6ebaa05cae20ac654fabb4c409bbdcfd4` cố định, metadata approval được ghi riêng.
- File chính: `lib/legal-policies.ts`; bằng chứng mới `docs/store-privacy-clarification-approved-20261210.md`.
- Thay đổi & lý do: người dùng ủy quyền quyết định; coordinator duyệt đúng câu GPS đã kiểm tra và đề xuất Precise Location collected=YES / linked=YES dựa trên source thực tế. Không sửa thêm câu, ngày policy hay nội dung khác.
- Ảnh hưởng / rủi ro: chỉ copy cho hành vi có sẵn; không quyền/collection/retention mới, không xác nhận tracking/provider toàn app. Các record chờ duyệt trước đây được giữ làm lịch sử.
- Cần làm khi deploy: coordinator ghép đúng source P, chạy full native 115 và các release gates; không Store submission/attestation bởi agent này. Không migration hoặc biến môi trường cho câu copy.
- Đã kiểm tra: source product SHA256 `c5587d5bd7da270c01d6029b08060381b9509a30f1e3f30533a4c5476c55ec4d` không đổi; 13/13 legal/render, 46/46 viewport checks, scoped lint 0/0 từ patch đã kiểm tra.
- Trạng thái: đã duyệt phạm vi trên; READY để coordinator tích hợp, chưa deploy/attest bởi agent này.

## 2026-12-10 — Privacy: làm rõ GPS lưu trong phiên tìm kiếm, chờ duyệt pháp lý
- Phạm vi: web / iOS; Windows dùng nội dung hosted sau bản web được duyệt.
- File chính: `lib/legal-policies.ts`, `docs/store-privacy-clarification-20261210.md`.
- Thay đổi & lý do: thêm đúng một câu tiếng Anh đã chuẩn bị để nói rõ tọa độ GPS, kể cả tọa độ chính xác, có thể được lưu cùng phiên và mã tài khoản/người xem nhằm giữ nhất quán khoảng cách, kết quả, sắp xếp và phân trang.
- Ảnh hưởng / rủi ro: chỉ copy pháp lý cho hành vi đang có; không đổi ngày policy, pháp nhân, quyền, collection/tracking, retention, bảo mật, thanh toán hay dữ liệu cũ. Policy hiện không có bản VN; không tạo bản dịch giả trong sản phẩm.
- Cần làm khi deploy: chủ app duyệt đúng câu/khai báo pháp lý trước; sau đó coordinator ghép theo baseline và đánh giá bundle/native. Không migration, không biến môi trường; tuyệt đối chưa publish/attest từ worktree này.
- Đã kiểm tra: 13/13 legal/render/approved-retention PASS; scoped lint 0; actual Next route đúng source HTTP 200; 23 khung hình × 2 browser locale = 46 PASS, no new errors ngoài cảnh báo Next dev connection() có sẵn ở source base; chưa physical acceptance. Báo cáo và hash ở `docs/store-privacy-clarification-20261210.md`.
- Trạng thái: chờ chủ app duyệt nội dung pháp lý; chưa deploy.
## 2026-12-10 — Khôi phục receipt/hủy yêu cầu xóa tài khoản qua đường riêng
- Phạm vi: web / backend / DB; đường HTTPS tương thích app đã cài, cần coordinator xác minh native metadata riêng.
- File chính: `supabase/migrations/20261211230000_pending_account_deletion_recovery.sql`, `lib/pending-account-deletion-recovery.ts`, `lib/account-deletion.ts`, `lib/post-auth-routing.ts`, `app/account/actions.ts`, `app/api/app-local/command/route.ts`, `app/(app)/api/auth/mfa/verify/route.ts`, `app/(legal)/account-deletion/recovery/page.tsx`, `app/account-deletion/recovery/recovery-panel.tsx`, `app/api/account-deletion/recovery/route.ts`, `next.config.ts`, online-only route generator và các test recovery.
- Thay đổi & lý do: sửa lỗi thực request xóa làm thu hồi toàn bộ Auth session, khiến receipt và hủy trong grace bị chặn. Wrapper lưu receipt cùng transaction; trang HTTPS riêng yêu cầu đăng nhập/MFA mới để chỉ quản lý yêu cầu của chính người đó.
- Ảnh hưởng / rủi ro: giữ nguyên toàn bộ body/ACL admission active-only, RLS/Storage, RPC request cũ và trigger thu hồi tất cả phiên; giữ OID/ACL/signature receipt/cancel. Chặn due/attempted/processing/lease, không phục hồi người dùng đã xóa một phần. Cookie chỉ là quyền đọc receipt ngắn hạn, bị ẩn sau đổi tài khoản; không cấp quyền hủy.
- Cần làm khi deploy: chỉ áp dụng forward migration mới sau preflight đúng hash; deploy hosted source tương ứng, không replay migration cũ, không chạy worker xóa thật để QA. Giữ native/client/registry đã đóng gói; đối chiếu riêng metadata/bundle trước quyết định build mới.
- Đã kiểm tra: real full-schema 529 migration + Auth/Storage/PostgREST, 16 nhóm E2E và 2 thứ tự race; 51 scoped tests, lint 0/0, typecheck; UI 23 khung hình × Chromium/WebKit × 8 trạng thái (368) và 14 flows; actual Next HTTP cookie/redirect 9/9. Production build cuối đạt (576 offline assets); không tuyên bố nghiệm thu máy thật hoặc email/provider.
- Trạng thái: chờ deploy; coordinator giữ quyền deploy, không có production mutation trong task này.

## 2026-12-10 — Đã phát hành TestFlight H cùng web G/backend
- Phạm vi: iOS TestFlight / web / backend / Windows hosted; không phải App Store publication.
- File chính: `releases/history/2026-12-10T23-46-15-339Z-65c941cf-f44a-4dfd-be9e-b3fa58524f78.json`; source H `2fb26145087852e5c307707a3b4315627390ea7a`; source web G `9e81c1a0922d18525cb14681a6548be7e4642a4f`.
- Thay đổi & lý do: chốt 46 READY event iOS (44 producer và 2 native QA), gồm 24 revision IOSONLY mới và 22 READY giữ nguyên; web giữ nguyên 54 READY và receipt fdbcbd9b-3e9a-40fc-891a-5b1a09d595ca.
- Ảnh hưởng / rủi ro: tái dùng rõ ràng preflight + full gate R6 trên cùng source H (iPhone/iPad mỗi loại 287/287, 16 host), xác minh fresh bundle/archive ký, upload accepted, Apple VALID và nhóm TestFlight hiện có. Không mời tester, đổi metadata Store hoặc ghi giao dịch thật.
- Cần làm khi deploy: chỉ đóng đúng 46 UUID/kênh trong receipt H; giữ nguyên mọi mục lịch sử/chưa hoàn tất bên dưới. Máy thật/provider, xóa tài khoản E2E và Store vẫn còn riêng. Không chạy lại 37 migration.
- Đã kiểm tra: iOS 1.0.1 (114), Apple build `cd5f32a9-22b9-4477-af4e-784ae96681b2`, TestFlight IN_BETA_TESTING chưa hết hạn và nhóm cũ được đối chiếu. Windows giữ shell/installer 0.7.10, web hosted G; không có EXE mới.
- Trạng thái: WEB/BACKEND ĐÃ DEPLOY; iOS 1.0.1 (114) TESTFLIGHT AVAILABLE; APP STORE CHƯA ĐƯỢC TUYÊN BỐ PHÁT HÀNH.

## 2026-12-10 — Đã phát hành web G/backend; native H chưa upload
- Phạm vi: web / backend / DB / Windows hosted; iOS giữ trạng thái chờ ký/upload/Apple.
- File chính: `releases/history/2026-12-10T22-45-51-606Z-fdbcbd9b-3e9a-40fc-891a-5b1a09d595ca.json`; source G `9e81c1a0922d18525cb14681a6548be7e4642a4f`; deployment `dpl_J2swu79XYmi4yvUaR3osbyycMhLr`.
- Thay đổi & lý do: 54 exact READY event web đã được normal release-journal ghi nhận; 17 coordinator revision WEBONLY ánh xạ producer gốc, 37 READY giữ nguyên. Không sửa producer hoặc suy ra native đã phát hành.
- Ảnh hưởng / rủi ro: backend 37 migration/519 ledger, 11/11 postflight đạt và resetcron hoạt động. Fresh 23:03 UTC: 387 dòng tài chính cũ không đổi, 0 dòng tài chính mới; 50 unknown cũ không đổi/không requeue. Tổng outbox hiện 51 unknown và 84 skipped, không khẳng định tổng vẫn 50. Không gửi thông báo thủ công. Một unknown tăng thêm là email reminder/attempt 1 từ trước promotion G, bị giữ bởi interrupted_send_lock; không retry và chưa xác nhận delivery, không phải blocker release. Bằng chứng: `new-unknown-metadata-audit.json`.
- Cần làm khi deploy: web/backend đã xong, không áp lại 37 migration. Hoàn tất recovery lấy dữ liệu ký, ký/export/upload và Apple cho H; chỉ đánh dấu iOS READY/publication theo gate thực. Giữ 44 producer iOS và 2 native QA chưa đóng bằng receipt iOS.
- Đã kiểm tra: source G 5.340 file/aggregate `b74f...`,18 HTTP live và AASA root/www đạt. Windows giữ installer 0.7.10, 111.796.592 byte thực/SHA256 + SHA512 feed khớp, không có installer mới. H iPhone + iPad mỗi loại đạt preflight + 287/287/16 host và archive unsigned; chưa upload. Bộ tổng 2572/2597, hai lỗi hạ tầng đã sửa/chạy lại riêng đạt, 23 skip; lint 25 lỗi baseline/0 lỗi mới phạm vi sửa.
- Trạng thái: WEB/BACKEND ĐÃ DEPLOY; WINDOWS HOSTED ĐÃ CẬP NHẬT, BINARY GIỮ 0.7.10; iOS H CHƯA UPLOAD. Các hướng dẫn deploy ở mục dưới là lịch sử bước đã thực hiện theo receipt, không phải lệnh chạy lại.

## 2026-12-10 — Kiểm tra quote POS native và preflight lỗi sớm
- Phạm vi: iOS / kiểm tra và CI; không đổi code runtime, quyền hoặc DB.
- File chính: `ios/ReylumiTests/LocalAppWebViewTests.swift`, `ios/scripts/check-build.sh`.
- Thay đổi & lý do: fixture chỉ nhận thêm trường customerVisitId bắt buộc null trong quote khách chưa liên kết, đúng DTO hiện tại. Preflight opt-in dùng cùng build/Simulator/DerivedData/signature để chạy sớm đúng bài cold POS; log riêng, xác minh đúng một start/pass rồi đóng host riêng trước toàn bộ suite gốc.
- Ảnh hưởng / rủi ro: giữ mọi guard scope, customer, amount, field lạ, crypto, tiền 44.25, outbox/checkpoint, cold restore và no replay. Không tăng timeout, không giảm/lọc hoặc bỏ test của full suite, không xóa dữ liệu. Setup/full gate/archive byte-identical khi bỏ block opt-in; chỉ CI mới bật REYLUMI_COLD_POS_PREFLIGHT=1.
- Cần làm khi deploy: CI source-pinned chạy preflight rồi toàn bộ iPhone và iPad, thu log/receipt riêng; chỉ sign/upload sau full gate. Không cần triển khai web lại cho patch QA này.
- Đã kiểm tra: actual Owner receipt AST → OwnerCartBenefits → VisitRewards → rewardTransport → native role HTTP: DTO empty/44.25 đúng, 5 negative scope/field/visit/money/late reply đạt; 26/26 regression, 0 skip; bash syntax; validator log 1 ca hợp lệ và 7 ca âm đều đúng, full gate gốc nguyên vẹn. Windows không chạy được Xcode; native CI/máy thật còn phải xác minh.
- Trạng thái: iPhone và iPad H đã đạt preflight + 287/287 test mỗi loại/16 host và archive unsigned; bước lấy dữ liệu ký bằng GET lỗi trước upload, đang phục hồi. Chưa ký/upload/Apple/TestFlight; giữ nguyên phần iOS chờ.
## 2026-12-10 — Chạy đúng quyền Node và trạng thái idle trong regression
- Phạm vi: CI / QA web; không đổi hành vi sản phẩm.
- File chính: scripts/test.mjs, tests/test-driver-permission-isolation.test.mjs, tests/portable-connection-compact.browser.test.mjs.
- Thay đổi & lý do: My Place chạy trong Node với quyền đọc tối thiểu, không cấp child/write/worker/addon; ca điều hướng idle đợi action thực sự hết pending trước khi điều hướng.
- Ảnh hưởng / rủi ro: giữ nguyên mọi assertion và timeout, giữ nhánh pending/recovery; driver vẫn tìm đủ test và trả lỗi nếu một runner thất bại.
- Cần làm khi deploy: đồng bộ source QA/CI cùng bản release; không DB/env/permission thiết bị.
- Đã kiểm tra: driver 3/3; npm test actual 9 ordinary + 15 strict, strict-only 15; Chromium 17/17 và WebKit 17/17; lint 0. Bộ tổng 2572/2597 đạt, hai ca hạ tầng đã sửa và chạy lại riêng; 23 skip theo cấu hình, không gắn nhãn lại log cũ.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.
## 2026-12-10 — Khôi phục quyền RPC công khai cho proxy Portable đã xác minh
- Phạm vi: backend / DB; tương thích web, iOS và Windows hiện có, không đổi runtime app.
- File chính: `supabase/migrations/20261211220000_portable_public_service_proxy_grants.sql`, `tests/portable-public-service-proxy-grants.full-schema.test.mjs`, `tests/helpers/portable-service-grants-isolated-fixture.mjs`.
- Thay đổi & lý do: cấp EXECUTE tường minh cho service_role trên đúng hai wrapper receipt/replay công khai. Production không có default grant như ảnh fixture; proxy server đã xác minh thiết bị cần giữ quyền gọi RPC hiện có.
- Ảnh hưởng / rủi ro: giữ nguyên quyền anon/authenticated, function body/OID, helper/context riêng, signature, salon, enrollment/generation, capability, ngày offline, idempotency và giao dịch tiền nguyên tử. Không đổi bảng/dữ liệu, không gửi thông báo hay giao dịch thật.
- Cần làm khi deploy: chỉ migration mới 20261211220000 sau 36 migration đã kiểm tra; hai GRANT idempotent, không replay hoặc sửa ledger/SQL cũ. Xác minh public service EXECUTE true, private denied, ledger hash và financial/unknown-message preservation độc lập. Không cần build native mới chỉ vì quyền DB này.
- Đã kiểm tra: full 528 migration cô lập, Auth/PostgREST thật, 7/7 test (6 luồng), 0 skip; tái hiện default-ACL production/HTTP 42501 trước rồi sửa bằng đúng migration; receipt 45, tip 5, replay 45 ngày, retry không trùng; sai signature/salon/capability/enrollment/tiền bị chặn; private HTTP403 và 0 bản ghi. Lint file test/helper 0. Không đổi UI.
- Trạng thái: backend/DB đã deploy, đủ 37 migration và 519 ledger; 11/11 postflight đạt, resetcron đã kích hoạt sau kiểm chứng. Phần iOS/binary H vẫn chưa upload; không chạy lại migration đã áp dụng.
## 2026-12-10 — Khép các lỗi fixture QA của bản ghép D
- Phạm vi: test/CI web, iOS và Windows hosted; không đổi runtime sản phẩm.
- File chính: 19 file test/helper: admin/report, Library/Services, Payroll tax, Staff booking/share và Portable; danh sách/hash đầy đủ trong qa-fixture-reconciliation-handoff.json.
- Thay đổi & lý do: cập nhật đúng ranh giới Next/React/server-action và export hiện hành; dùng component CustomerName thật, route/SQL enrolled ID+PIN và role-transfer thật; kiểm Services chuyển tới Settings tập trung. Giữ assertion quyền, stale account/session, receipt, tiền, retry, layout và ký transport; không giả lập thanh toán thành công.
- Ảnh hưởng / rủi ro: chỉ sửa bộ kiểm thử cô lập; không đổi app/lib/components/DB/native/config/package, không gửi email/SMS, ghi tiền hoặc thay dữ liệu production. Không thay thế kiểm máy thật hoặc Store acceptance.
- Cần làm khi deploy: commit riêng bản sửa QA; không cần deploy lại runtime D vì mục này, không migration/env. Bản phát hành dùng đúng source/hash riêng do coordinator xác minh.
- Đã kiểm tra: sáu file ngoài Portable đạt25/25;14 suite Portable đạt hiệu lực78, lỗi còn lại0, giữ1 screenshot-only opt-in skip. Log tổng Portable77 đạt/1 lỗi/1 skip được giữ nguyên; ca snapshot transport duy nhất đã sửa được chạy lại1/1 đạt và vẫn chặn stale authority401. Lint phạm vi0 lỗi/cảnh báo; diff whitespace đạt. Cả127 problem record ban đầu (126 fail+1 cancelled) có disposition/proof riêng; không tuyên bố đã chạy lại toàn bộ2504 test xanh.
- Trạng thái: đã ghép source G và ghi nhận trong54 READY event web đã phát hành; sửa QA không đổi runtime. Native H đã kiểm tra nhưng chưa upload.

## 2026-12-10 — Kiểm tra POS native dùng khóa giỏ theo ngày salon
- Phạm vi: iOS / kiểm tra native; không đổi code chạy app.
- File chính: `ios/ReylumiTests/LocalAppWebViewTests.swift`.
- Thay đổi & lý do: sửa bài kiểm tra cold WebView còn đọc khóa v1 sau khi sản phẩm đã chuyển v2 theo ngày salon; đồng bộ ngày America/Chicago giữa HTTP fixture và đồng hồ synthetic, chờ khóa mới được ghi và tách thông báo lỗi crypto/ngày/lưu trữ.
- Ảnh hưởng / rủi ro: giữ nguyên kiểm chứng UUID/WebCrypto thật, tiền 44.25, giỏ, IndexedDB/outbox/checkpoint, WebView được hủy, scoped benefit quote và không tự replay/thanh toán. Không đổi runtime, bridge, quyền, dữ liệu hoặc DB; không tăng timeout hay bỏ test.
- Cần làm khi deploy: chạy lại đầy đủ native suite từ source đóng băng trước archive/upload; không migration hoặc biến môi trường mới.
- Đã kiểm tra: 26/26 kiểm tra thật cart/day-boundary/submit-race/native bridge, 0 skip. JS warm/cold thực lấy từ Swift biên dịch và chạy với helper sản phẩm thật; tái hiện lỗi v1, v2 đúng, UUID bootstrap và ranh giới nửa đêm. Windows không chạy được Xcode; chưa xác nhận native simulator hoặc máy thật. Không đổi giao diện.
- Trạng thái: iPhone và iPad H đã đạt preflight + 287/287 test mỗi loại/16 host và archive unsigned; bước lấy dữ liệu ký bằng GET lỗi trước upload, đang phục hồi. Chưa ký/upload/Apple/TestFlight; giữ nguyên phần iOS chờ.
## 2026-12-10 — Vá dependency công cụ theo advisory mới
- Phạm vi: lockfile / công cụ dev và CI web/iOS/Windows.
- File chính: `package-lock.json`.
- Thay đổi & lý do: cập nhật đúng hai dependency dev tương thích range sẵn có: `cross-spawn` 7.0.6→7.1.2 và minimatch lồng trong TypeScript ESLint 11.0.9→11.0.12; xử lý ba advisory Windows argument/command injection và advisory matcher-cache. Giữ mọi dependency khác và `package.json` nguyên vẹn.
- Ảnh hưởng / rủi ro: thay đổi xử lý argv của công cụ Windows và cache glob của parser/lint; không đổi code app, quyền, dữ liệu, thanh toán hay DB. Không sửa `node_modules` dùng chung.
- Cần làm khi deploy: dùng lock mới trong clean `npm ci` và đóng gói native từ source C; không migration hoặc biến môi trường mới.
- Đã kiểm tra: npm audit mới có 0 vulnerability; diff chỉ 6 dòng version/resolved/integrity của hai entry. Clean install cô lập và smoke test thư viện/công cụ được ghi tại `security-lock-installed-proof.json` trong release artifacts.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.

## 2026-12-10 — Owner web mở Portable theo phê duyệt
- Phạm vi: web; giữ tuyến Owner trong native iOS/Android.
- File chính: proxy.ts, lib/owner-pos-entry.ts, tests/owner-pos-browser-entry.test.mjs.
- Thay đổi & lý do: GET/HEAD các bookmark POS cũ chuyển sang Portable; ticket detail giữ trang bảo vệ riêng; POST/API vẫn dùng quyền và tuyến gốc.
- Ảnh hưởng / rủi ro: Portable xác thực Pair ID riêng; không tự chuyển quyền/tiệm. Chủ xác nhận dữ liệu giỏ/Saved/pending cũ chỉ dùng testing nên không cần giữ đường vào cũ. Không xóa dữ liệu.
- Cần làm khi deploy: phát hành cùng source và các migration Portable đã kiểm tra.
- Đã kiểm tra: source gốc 111 ca, 92 viewport Chromium/WebKit; bản ghép chạy lại redirect và privacy regression.
- Trạng thái: web G đã live; không cần binary Windows hoặc iOS riêng cho redirect web này. Native H tổng thể vẫn chờ ký/upload/Apple.
## 2026-12-10 — Sửa khung xem bài viết và đồng bộ Follow theo tài khoản
- Phạm vi: web / iOS / Windows hosted; Explore, hồ sơ salon và các trang dùng ContentViewer.
- File chính: `components/content-viewer.tsx`, `components/explore-social.tsx`, `tests/ipad-explore-two-fixes.test.mjs`.
- Thay đổi & lý do: giữ đủ chiều cao visual viewport khi bàn phím iPad dịch trang, chỉ giới hạn theo thanh điều hướng đang hiển thị; khôi phục logic đưa ô đang nhập vào vùng cuộn của viewer từ nguồn đã duyệt `739f036`. Đồng bộ Follow sau xác nhận server giữa Profile/Explore, chống phản hồi cũ theo revision từng trường; tải mới khi quay lại Activity, hủy read/timer khi ẩn, giữ Loved/Saved/Hidden và scope tài khoản.
- Ảnh hưởng / rủi ro: không cuộn feed nền, giữ body lock, focus, đóng bằng điều hướng và accessibility; không đổi quyền, ghi tiền hoặc thêm provider. Các read mới vẫn dùng API xác thực hiện có và tối đa 60 salon/lượt.
- Cần làm khi deploy: build web và tái tạo bundle iOS đúng freezeD; không migration/env mới.
- Đã kiểm tra: TypeScript noEmit đạt; lint phạm vi đạt 0 lỗi/cảnh báo; actual browser test đạt với 23 viewport, no-nav pan, nav clamp, đóng bàn phím, focus/body/feed; ba composer/touch case và Follow hai chiều chỉ sau ACK, lỗi ghi, stale read, Activity resume, actor fence đều đạt. Chưa thay physical-device acceptance.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.

## 2026-12-10 — Khôi phục kiểm tra bảo mật CI đã được rà soát
- Phạm vi: công cụ/CI web và native source; không thay đổi runtime app.
- File chính: `.github/workflows/security-checks.yml`, `scripts/security-audit.mjs`, `scripts/security-checks.mjs` và năm test pure còn thiếu: abuse-signals, abuse-prevention.integration, staff-tickets-security, market-safari-checkout, recovery-completion-runtime.
- Thay đổi & lý do: khôi phục đúng byte nguồn đã duyệt từ security-hardening/MFA follow-up; package đang gọi helper không có trong retained deployment archive. Giữ nguyên driver chặn thiếu test và audit chặn báo cáo lỗi/high/critical, thêm lại workflow readonly Node 22 theo đúng nguồn đã duyệt.
- Ảnh hưởng / rủi ro: chỉ bổ sung kiểm tra CI, không thay quyền/dữ liệu/tiền/provider hoặc workflow phát hành. Đã đối chiếu 96 file event gốc: không thiếu runtime/security source; không chép đè 45 file runtime đã có revision mới.
- Cần làm khi deploy: đưa 8 file CI/test vào freezeC cùng lockfile đã vá của coordinator; không migration/env; không bật provider fixture.
- Đã kiểm tra: `npm run security:test` đạt 220, lỗi 0, giữ 2 test Auth/Storage opt-in ở trạng thái skip; `npm run security:audit` trên lock cuối trả tổng 0 vulnerability, blocked 0. Không gửi email/SMS hoặc gọi provider thực.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.

## 2026-12-10 — Đồng nhất giải thích xóa tài khoản với Privacy
- Phạm vi: web / iOS / Windows hosted copy; tiếng Anh và tiếng Việt.
- File chính: `app/(legal)/deletion-status/[token]/page.tsx`, `app/account/account-deletion-panel.tsx`, `lib/vietnamese-context-copy.json`; hai test legal/Personal Settings liên quan.
- Thay đổi & lý do: thay câu dự đoán hoàn tất trong 24 giờ bằng nội dung Privacy đã duyệt: sau ngày hẹn hệ thống xử lý, thử lại bước lỗi, biên nhận riêng tư cho biết tiến độ/hoàn tất; email phụ thuộc địa chỉ và dịch vụ gửi.
- Ảnh hưởng / rủi ro: chỉ sửa lời giải thích tại hai nơi hiển thị và bản dịch; thời gian chờ, quyền hủy, lưu giữ dữ liệu, xác thực và worker giữ nguyên.
- Cần làm khi deploy: build web và bundle app từ source chung; không migration hoặc biến môi trường.
- Đã kiểm tra: 20/20 kiểm tra legal/render pendingreceipt/export/Personal security-deletion đạt; thêm 46 kiểm tra bố cục EN+VI ở 23 viewport mobile, xoay ngang, tablet, desktop và 900x600 đạt, không tràn/cắt; lint đạt; không còn câu hứa 24 giờ về xóa tài khoản trong app/lib. Không chạy xóa tài khoản thật hoặc gửi email.
- Trạng thái: web/Windows hosted đã deploy đúng source G; iOS bundled H chưa upload. Không đóng gate xóa tài khoản E2E thật trước Store.

## 2026-12-10 — Bảo vệ reset ngày: không gửi hủy giả, không lưu lịch sử việc chưa gửi
- Phạm vi: DB / backend; áp dụng dữ liệu chung cho web, iOS và Windows.
- File chính: `supabase/migrations/20261209235500_unsubmitted_day_reset.sql`, `supabase/migrations/20261211190000_day_reset_notification_guards.sql`, `supabase/migrations/20261211210000_day_reset_read_visibility.sql`, `tests/day-reset-notification-guards.full-schema.test.mjs`.
- Thay đổi & lý do: cài cron ở trạng thái tắt trong cùng transaction; chặn email/SMS/app/push kể cả claim đang chờ và link trước gửi; ngăn người dùng giả mạo marker reset; giữ tiền cọc/thanh toán một phần/gift/reward/earnings và hóa đơn đã gửi; không gộp khách do reset; ẩn việc reset khỏi lịch sử Owner/Staff/khách và guest manage. Hủy thật của người dùng vẫn hiện và vẫn gửi thông báo.
- Ảnh hưởng / rủi ro: chỉ việc chưa gửi từ ngày cũ bị reset; không xóa dữ liệu tài chính, không giảm quyền ghi của tiệm. Tiệm không hoạt động được bỏ qua để không làm hỏng toàn lượt cron. Read policy chỉ thu hẹp dữ liệu có marker, không cấp thêm quyền. Không đổi giao diện hoặc permission thiết bị.
- Cần làm khi deploy: áp dụng đủ chain gồm migration Portable `20261211200000`; xác minh guards, RLS, grants và source cuối rồi coordinator mới bật đúng cron đã cài. Không bật cron giữa các migration; không gọi reset thử trên production.
- Đã kiểm tra: toàn bộ527 migration, gồm1120 cuối, và 8 kiểm tra DB/Auth/PostgREST thực đạt ở `day-reset-full-schema-r8`; kiểm tra spoof403, queue/claim/in-flight push, lịch sử mọi vai trò, tiền/reward, hủy thật, tiệm tắt và cron tắt khi cài. ESLint test đạt. Môi trường Docker không mạng/host port/provider và tự dọn đúng container của test; không thay đổi UI nên không phát sinh kiểm tra viewport riêng.
- Trạng thái: backend/DB đã deploy, đủ 37 migration và 519 ledger; 11/11 postflight đạt, resetcron đã kích hoạt sau kiểm chứng. Phần iOS/binary H vẫn chưa upload; không chạy lại migration đã áp dụng.

## 2026-12-10 — Saved hết ngày, giữ nguyên receipt offline đã Submit
- Phạm vi: DB / backend; Portable web, iOS và Windows dùng chung RPC.
- File chính: `supabase/migrations/20261211200000_portable_shared_draft_day_boundary.sql`, `supabase/migrations/20261210011000_portable_shared_drafts_waiting.sql`, `tests/portable-shared-draft-day-reset.full-schema.test.mjs`.
- Thay đổi & lý do: chặn đọc/Save/restore và Gift collect mới từ shared Saved ngày cũ ngay cả trước cron; giữ receipt đã Submit bền vững của cả shared và legacy qua reset bằng evidence riêng, fingerprint nguồn và context chỉ trong transaction. Giữ replay không giới hạn tuổi đã có, operation identity, booking/customer version, capability và enrollment fences; sửa anchor matcher lịch hẹn để tương thích đúng migration due-booking đã ghép.
- Ảnh hưởng / rủi ro: không phục hồi ticket bị người dùng xoá hoặc nguồn đã được sửa sau reset; không mở quyền, đổi giá hay tuyến thanh toán. Core receipt/Gift vẫn ghi tiền và earnings nguyên transaction; evidence chỉ giữ metadata tối thiểu, không sao chép tên/liên hệ/ghi chú và được xoá cùng nguồn. Không dùng GUC làm quyền bỏ qua. Guard Phone Checkin thông thường vẫn chặn thu trùng.
- Cần làm khi deploy: áp đúng SQL/hash sau `20261211190000`; giữ cron reset inactive trong vòng apply, chỉ coordinator kích hoạt sau kiểm chứng DB/candidate và backlog. Không chạy claim/send hoặc giao dịch thật để test; không replay SQL lịch sử chỉ vì ledger khác encoding.
- Đã kiểm tra: toàn chuỗi 527 migration thực với Postgres/Auth/PostgREST cô lập, network=none/cron off; 15/15 test, 0 skip. Đã thử đủ tiền/dòng/tip/earnings/ngày gốc, retry không trùng, shared/legacy liên kết visit-booking-relay và receipt 45 ngày, quyền/device/service proxy, sửa nguồn sau reset, quick-add rollback, xoá evidence và Gift collect/retry thật. Backend-only; không đổi layout trong mục này.
- Trạng thái: backend/DB đã deploy, đủ 37 migration và 519 ledger; 11/11 postflight đạt, resetcron đã kích hoạt sau kiểm chứng. Phần iOS/binary H vẫn chưa upload; không chạy lại migration đã áp dụng.

## 2026-12-10 — Khớp manifest route/native command với bản ghép cuối
- Phạm vi: web server / iOS bundle metadata / Windows hosted; không ghi assets ký hoặc phát hành trong bước này.
- File chính: `scripts/generate-app-local-routes.mjs`, `lib/app-local-route-inventory.generated.json`, `lib/app-local-online-routes.json`, `lib/app-local-command-policy.json`, `lib/app-local-commands-server.generated.ts`, `app/staff/appointments/staff-schedule-view.tsx`, `tests/app-local-private-route-policy.test.mjs`.
- Thay đổi & lý do: sinh đủ 180 route thực thay cho inventory cũ 150; giữ nguyên 150 policy đã duyệt, bổ sung phạm vi HTTPS riêng cho tài liệu thuế, token phục hồi, portal Tax/developer và các trang chưa có renderer native; khớp renderer Beauty library/Rewards/Owner Attention đã có. Pin adapter `saveBookingEditAction` đang được UI mới gọi; thay import StaffBookingSettings đã bị xoá bởi link Settings sẵn có.
- Ảnh hưởng / rủi ro: không mở quyền đọc/ghi, không tạo cache tài liệu riêng, không đổi RLS/provider/native permission; Owner Attention giữ read metadata retention:none. Các API/action tiếp tục kiểm phiên/quyền/tiệm mới tại server. Portable allowlist 34 ID cũ vẫn khớp action thực, không mở thêm Owner action cho Portable.
- Cần làm khi deploy: build toàn bộ nguồn đã ghép và đóng gói native qua kênh hiện có; giữ HTTPS-only routes ngoài local renderer, dùng đúng source manifest. Không migration hoặc biến môi trường mới cho mục này.
- Đã kiểm tra: generator full và --check đạt; 435 pinned action exports hợp lệ; Safari16 verify-only qua 1254 module, 0 unsupported action, assetsWritten:false; 51 test route/quyền/command đạt, không skip; lint file sửa không lỗi/cảnh báo. TypeScript cuối và build chung được ghi ở release receipt của coordinator.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.

## 2026-12-10 — Integrate completed Portable workspace, drafts and receipt controls
- Phạm vi: web / iOS bundled client / backend / DB; Windows uses the existing 0.7.10 host.
- File chính: app/pos/pos-desk-client.tsx; app/pos/portable/*; app/pos/pos-rapid-mobile-bridge.tsx; components/receipt-print*; lib/portable-shared-draft.ts; app-local command policy/maps; supabase/migrations/20261210011000_portable_shared_drafts_waiting.sql; supabase/migrations/20261210021000_shared_draft_gift_completion.sql.
- Thay đổi & lý do: preserve exact live source and completed session fixes; integrate single-writer admission, optional two-pane layout, universal shared drafts/Waiting, customer lookup/recovery, Save beside Total, valid Portable ID pattern, receipt action icons. Receipt icon targets are 44px. Superseded header/drawer test expectations now exercise approved menus and footer Save.
- Ảnh hưởng / rủi ro: Owner/POS shared desk, Portable browser/iPad/Windows and installed app-local renderer; authorization, version/replay, customer/booking identity, Gift transactions and acknowledgement-before-reset are preserved. New DB tables/functions and receipt wrappers require combined migration-chain QA and exact-ledger preflight. No native bridge/desktop CJS change in this cluster.
- Cần làm khi deploy: apply exact reviewed migrations after their booking/arrival prerequisites; Portable versions11000/21000 replace colliding never-applied10000/20000 filenames without changing SQL bytes; regenerate app-local command maps after all clusters, build final web and iOS local bundle; live/provider/device acceptance by coordinator.
- Đã kiểm tra: TypeScript passed; scoped ESLint 0 errors with 5 inherited warnings;56 core draft/Gift/protocol/acknowledgement tests and8 receipt tests passed; actual Chromium browser suites cover admission, lookup, menu contrast, footer and two-pane keyboard/durable recovery. All originally failing integration-fixture expectations were corrected and rerun passed; mobile/tablet/desktop viewport coverage comes from these real-component suites. Full combined Next/build and physical Safari/iOS/Windows/printer acceptance remain coordinator gates.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.

## 2026-12-10 — Tích hợp thông báo, Staff Book và sửa lịch hẹn đầy đủ
- Phạm vi: web / iOS bundled UI / backend / DB; Windows dùng giao diện hosted, không đổi mã shell.
- File chính: app/bookings/*; app/staff/appointments/*; app/notifications/*; app/navigation-shell.tsx; lib/notification-*; lib/booking-edit-*; lib/app-local-*; supabase/migrations/20261210010000–20261211100000 trong manifest cụm.
- Thay đổi & lý do: ghép 20 event đã hoàn tất vào đúng baseline live `90552fc`, giữ hướng Staff history đã phát hành; Detail/Edit riêng, lưu nguyên kế hoạch lịch hẹn bằng version/hash, Staff confirm/cancel và notification mở đúng đối tượng/đọc đồng bộ. Chỉnh điểm chèn trigger cuối để giữ nguyên guard chờ manual deposit từ migration trước.
- Ảnh hưởng / rủi ro: Owner, Staff, khách/guest; inbox, lịch hẹn, gift/reward/comment focus và command registry dùng chung. Giữ phân quyền/recipient scope, idempotent retry, private notes và suppression thanh toán. Cần QA toàn chuỗi migration/bản tích hợp; không gửi thư/SMS/push hay giao dịch thật trong QA.
- Cần làm khi deploy: root ghép dependencies Owner booking/priority/continuity; kiểm toàn chuỗi DB additive theo hash; refresh native bundled assets/policy nếu build iOS; build/test bản tích hợp; xác minh alias/source trước promotion. Không đổi Windows binary chỉ vì UI hosted đổi.
- Đã kiểm tra: full TypeScript; lint 0 lỗi, 2 cảnh báo có sẵn; 47 file focused với các lỗi closure/browser đã sửa và recheck; regression manual-deposit 11/11, calendar/exact 12/12, các file UI/Staff lỗi cũ 26/26. Chromium 19 viewport 320–1920 ×7states, Detail pixel equality, 44px controls, console checks trong fixture. PostgreSQL multi-session chưa chạy trong cụm; root kiểm bản ghép cuối. Chưa nghiệm thu native/thiết bị thật.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.

## 2026-12-10 — Tích hợp Settings, Staff, Services, mã liên kết và đóng cửa tạm thời
- Phạm vi: web / iOS bundled UI / Windows hosted / backend / DB.
- File chính: `app/settings/`, `app/services/`, `app/staff/`, `app/my-place/`, `app/salon-profile/salon-status-editor*`, các helper điều hướng/quyền, bốn migration `20261204050000`, `20261208050000`, `20261210180000`, `20261211180000`.
- Thay đổi & lý do: ghép các thay đổi đã hoàn tất lên nguồn live cố định `90552fc`: gom Staff/Services/Hours trong All Settings; áp dụng thiết kế đã duyệt; sửa ghi Booking/quyền và thứ tự add-on; liên kết hồ sơ nhân viên bằng mã một lần; đưa popup đóng cửa tạm thời gọn đã hoàn tất từ 02/12 vào bản chung.
- Ảnh hưởng / rủi ro: Owner, Staff và khách nhận mã; giữ API/auth/RLS/luồng mời và Apply hiện có. Đường Opening hours mới, `fromSettings` và trạng thái theo dõi salon của baseline được giữ khi giải quyết ba xung đột popup. Không chạy migration production, gửi thông báo hay phát sinh giao dịch trong task tích hợp.
- Cần làm khi deploy: coordinator ghép với các patch booking/Portable và tái tạo bảng native command từ hợp đồng hợp nhất; áp dụng bốn migration theo thứ tự sau khi kiểm tra trên schema tích hợp; build web và bundle/native iOS mới, xác minh provider/máy thật theo release policy. Windows hosted nhận web mới; đánh giá binary riêng.
- Đã kiểm tra: TypeScript trước bổ sung popup đạt; 31 kiểm tra logic/SQL cô lập đạt, 1 PostgreSQL integration opt-in chưa chạy; 26 browser checks đạt; kiểm tra popup gọn đạt; lint không lỗi, 4 cảnh báo kế thừa; ma trận viewport của các browser suite giữ theo source và bằng chứng cục bộ. TypeScript cuối, build và kiểm tra schema tổng hợp do coordinator xác nhận trên bản ghép cuối.
- Trạng thái: phạm vi web/backend/Windows hosted của mục này đã deploy trong source G và 54 READY event; iOS bundled H đã kiểm tra nhưng còn chờ ký/upload/Apple.
