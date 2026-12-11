# POS: lưu ticket rõ ràng và đối chiếu khách trên receipt

Ngày báo cáo: **2026-12-10, America/Chicago**. Worktree: `C:\Reylumi-worktrees\pos-ticket-save-flow-20261210`, baseline `fb6ce9b`. Đây là bản sửa local để ghép vào đợt deploy chung; chưa deploy, chưa chạy migration hoặc ghi giao dịch trên production.

## Phát hiện và giới hạn bằng chứng

- Danh sách cũ gộp `active` và `saved` vào nhãn/count “Saved tickets”. Việc chọn khách hoặc bắt đầu ticket có thể tạo checkpoint `active` để đồng bộ/khôi phục, dù người dùng chưa bấm Save. Khi mở ticket khác, controls còn tự park ticket hiện tại; sau idle + countdown cũng tự park và reset. Desktop POS cũ có thêm một nhánh tự reset sau 3 phút.
- Đã tái hiện chính xác lỗi **“Receipt and shared customer do not match”** qua chuỗi RPC receipt thật trên PostgreSQL/Supabase cô lập: một saved draft còn giữ UUID hồ sơ Walk-in vô danh cũ, trong khi receipt core hiện tại chuẩn hóa giao dịch vô danh không gắn visit/booking thành `customer_id = NULL`. Binder so sánh hai cách biểu diễn và rollback.
- Đây là nguyên nhân đã chứng minh cho **legacy anonymous draft**. Chưa chứng minh đó là nguyên nhân của đúng ticket mang tên **Drako** trong ảnh: dữ liệu liên quan đã thay đổi trước khi đối chiếu, nên không suy diễn hồ sơ có tên thật là vô danh. Không chỉnh hoặc xóa ticket/customer thật để tái hiện.

## Luồng sau khi sửa

1. Nhập dịch vụ, chọn khách và đồng bộ khôi phục vẫn giữ ticket đang mở. Checkpoint nằm trong nhóm **In progress**, có nhãn **Synced**; không tăng badge **Saved tickets**. Nhóm **Saved for later** chỉ chứa ticket đã chủ động lưu; cả hai nhóm vẫn mở được để khôi phục.
2. **Save for later** lưu ticket dùng chung, đợi xác nhận thành công rồi mới làm trống receipt. Lỗi lưu giữ nguyên receipt; không thay bằng một bản local khác khi shared save thất bại.
3. Mở ticket khác khi đang nhập phải chọn **Save and open** hoặc **Keep editing**. Hủy/Escape không lưu, không reset, không load ticket đích. Không còn idle countdown, tự park hay tự reset; settings bỏ hai trường idle và mô tả đúng luồng mới.
4. Mở lại chính ticket hiện tại chỉ đọc/khôi phục; không tự đổi thành `saved`. Nếu revision chưa đổi thì giữ các dịch vụ chưa gửi và rebase metadata booking hợp lệ; nếu revision đổi thì cất bản sửa cũ read-only trước khi mở bản mới. Kết quả đọc trễ không được ghi đè cart hoặc thay đổi tài chính mới phát sinh.
5. Callback lưu luôn dùng dữ liệu mới nhất sau khi người dùng xác nhận. Chặn nhấn lặp, đợi acknowledgement, giữ bản đã xác nhận khi load tiếp thất bại; trả lời trễ sau unmount không được reset màn hình khác. Giữ các guard gift/reward, submit/reset đang chạy và conflict revision.
6. Hai menu Waiting/Saved dùng chiều cao 56 design px, giữ mục tiêu chạm từ 44px sau kiosk scale hiện tại. Modal có focus/Escape và vừa các viewport đã kiểm.

`Reset` tiếp tục làm trống receipt hiện tại và giữ bản shared đã có để khôi phục; nó không xóa ticket đã lưu hoặc tự biến checkpoint thành `saved`. Muốn bỏ bản dùng chung phải chọn Remove và xác nhận trong danh sách. `Submit` giữ luồng chốt receipt/tiền hiện có; Save không hoàn tất bán hàng.

## Backend và an toàn

Migration mới: `supabase/migrations/20261211233000_portable_saved_walkin_receipt_identity.sql`.

- Chỉ chuẩn hóa recovery payload tại thời điểm bind receipt khi receipt thật đã có `customer_id = NULL`, draft không gắn visit/booking/held journey và profile cũ thuộc đúng salon, được các helper Walk-in hiện có xác nhận là vô danh. Không quét/xóa/gộp customer lịch sử.
- Wrapper đọc lại đúng shared row sau bind để cập nhật cuối transaction không khôi phục UUID vô danh cũ. Giữ chữ ký, function grants, outer day/replay/reward rules và transaction receipt hiện có.
- Migration chạy trong transaction, có marker chống áp lặp và kiểm tra đúng một anchor/adapter; dừng để review nếu installed function khác cấu trúc dự kiến. Không thay bảng hoặc hợp đồng RPC. Không áp vào production trong task này.
- Khách có tên thật hoặc thông tin liên hệ vẫn phải khớp UUID chính xác; visit lịch sử có liên kết vẫn hoàn tất đúng visit. Sai salon/session/quyền, sai khách, stale revision và pending gift/reward tiếp tục bị chặn; retry không nhân đôi receipt/payment.
- Thông báo thân thiện cho lỗi bind giữ ticket mở, hướng dẫn chọn lại khách; không bỏ qua kiểm tra danh tính để hoàn tất thanh toán.

## Phạm vi mã và nền tảng

- POS: `app/pos/pos-desk-client.tsx`, `app/pos/owner-pos-client.tsx`, `app/pos/portable/portable-draft-controls.tsx`, `app/pos/portable/shared-draft-picker.tsx`.
- Layout/settings/thông báo: `app/globals.css`, `app/settings/pos-settings-panel.tsx`, `lib/pos-user-messages.ts`.
- Backend: migration nêu trên; regression mới và cập nhật trong các test controls, picker, actual desk/wrapper và full-schema receipt.
- Tác động: chủ/nhân viên dùng POS web, Portable, Windows hosted và iPhone/iPad. Không sửa Swift/native bridge, quyền người dùng, giá hoặc công thức tiền. Dữ liệu cũ giữ nguyên ngoài chuẩn hóa hẹp của chính draft vô danh đang hoàn tất. `app/local-app/entry.tsx` nhập `OwnerPosClient` và dùng controls đã đổi: khi phát hành iOS cần tái tạo LocalAppBundle và build/upload binary mới để giao diện nhúng nhận luồng mới. Web/Windows hosted nhận qua web; chưa build Xcode hoặc upload trong task này.

## Kiểm tra và phần đang chốt

| Nhóm | Trạng thái tại thời điểm viết |
| --- | --- |
| Picker phân biệt saved/active, thao tác và lỗi | 4/4 đạt |
| Actual responsive wrapper | 29/29 đạt |
| Controls explicit-save | 10/10 đạt |
| Footer Save hiện có | 4/4 đạt |
| Submit đang chạy/guard takeover với harness cập nhật prompt | 13/13 đạt, giữ mọi assertion về tiền/nhấn lặp/stale handler |
| Receipt thật/Supabase cô lập | 6 TAP tests/5 ca con đạt qua 529 migrations; source hash trước/sau giống nhau; `productionWrites: false` |
| Actual desk regression cuối | 19/19 đạt; 1 ca chụp ảnh opt-in không chạy trong nhóm này, ảnh/layout đã kiểm riêng |
| Thông báo đối chiếu khách | 2/2 đạt |
| Scoped lint toàn bộ file thay đổi | Đạt, 0 lỗi/cảnh báo |
| Lint toàn repo | 25 lỗi, 186 cảnh báo baseline; không tuyên bố lint toàn repo đạt |
| Production build cuối | Đạt; tạo 574 offline assets, hash `5dbbce158414720b470866c3c2fc022b3abf552ae6b7497f77f2ceb4a7ade697` |
| Type-check riêng | `npx tsc --noEmit` đạt; TypeScript trong build cũng đạt |
| Kiểm tra bundle iOS không ghi asset | `build-app-local-bundle.mjs --verify-only` đạt, Safari16 target, 435 actions/1.254 modules, 0 unsupported actions; không tạo binary |
| Driver và strict permission sau sửa dependency link | 3/3 và 15/15 đạt; giữ nguyên source/permission args, cùng file TypeScript/hash |
| `npm test` lượt tổng đầu | Ordinary: 2.620 tests, 2.585 đạt, 11 lỗi, 24 skip; strict runner dừng trước 15 ca vì dependency junction. Giữ nguyên log lỗi; không gắn nhãn toàn bộ lượt tổng đạt |

Viewport controls đã kiểm: 320, 360, 375, 390, 414, 430px dọc; 568×320 và 844×390 ngang; tablet 768×1024, 820×1180, 1024×1366 và các chiều ngang; desktop 1280, 1366, 1440, 1920px. Wrapper chạy ma trận riêng gồm các kích thước yêu cầu. Kiểm tra modal nằm trong màn hình, không cuộn ngang, focus và mục tiêu chạm; không có page error mới trong các lượt đã đạt. Đây là Chromium emulation, chưa phải Safari/native-iOS hoặc máy/printer thật.

UI regression dùng component/state machine và CSS nguồn thật với transport/native bridge cô lập; không chứng minh hosted end-to-end. Không có viewer Live Preview đang chạy nên không khởi động viewer hoặc đăng ký trang fixture như trang sản phẩm. Ca SQL dùng Auth/PostgREST và receipt chain thật trong Docker network=none. Test `portable-booking-payment.browser.test.mjs` timeout trong lượt tổng nhưng chạy lại riêng đạt 8/8; file test, fixture và các component Book không đổi và không nhập controls POS đã sửa. Không tăng timeout hoặc sửa hành vi booking để làm xanh lượt kiểm tra đó.

11 lỗi lượt tổng gồm 6 assertion của harness Submit cũ (harness không truyền callback ref mới và chưa bấm xác nhận; đã sửa harness, giữ nguyên assertion tiền/guard, chạy lại 13/13 đạt), 3 timeout Book + 1 test cha (chạy lại 8/8 đạt), và 1 bài kiểm tra driver không đi qua được dependency junction. Strict runner riêng cũng gặp cùng lỗi đường dẫn trước khi chạy ca test. Đã chuyển riêng junction của worktree này sang đích dependency cuối, giữ nguyên bytes TypeScript; driver 3/3 và strict 15/15 chạy lại đạt. Không mở rộng quyền Node, xóa dependency hoặc bỏ permission guard. Toàn bộ nhóm thất bại quan sát được đã chạy lại đạt; không gọi lượt tổng đầu là xanh và không chạy lại cả bộ một lần nữa khi không còn lỗi chưa giải quyết.

Bằng chứng được giữ trong `qa-evidence/pos-ticket-save-flow-20261210/` (validation, log tổng đầu, các lượt chạy lại, proof lint baseline, ảnh phone/desktop) và `qa-evidence/saved-walkin-receipt-current/` (receipt chain, 529 migration hashes, SHA256 source trước/sau, log exact-source). Ảnh và log chi tiết bổ sung ở `artifacts/pos-ticket-save-flow-20261210/`.

## Bàn giao deploy

Đã thêm mục mới trên cùng `DEPLOY_QUEUE.md`. Source được commit/đóng băng và đăng ký completion journal **needs-integration**; commit và đường dẫn snapshot chính xác nằm trong journal. Đợt deploy chung cần ghép patch với đúng production baseline, kiểm tra nguồn đã ghép, áp riêng migration mới theo thứ tự, phát hành web và tạo binary iOS mới có bundle cập nhật. Không chạy lại migration cũ hoặc xem kiểm tra local là production/device acceptance. Lint toàn repo còn lỗi baseline nên không gắn nhãn tất cả gate đã xanh.
