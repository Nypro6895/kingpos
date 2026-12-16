# Portable — giao diện đã duyệt ngày 15/12/2026

Nguồn riêng: `C:/Reylumi-worktrees/portable-approved-ui-20261215`, từ `9f3c6f5c1091dfb9c1243180f02cde8e8ccd7c9a` của bốn đợt Portable trước. Không thay đổi worktree, server hoặc phiên Windows mà chủ app đang test trước đó.

Snapshot bàn giao: `C:/Reylumi-worktrees/portable-approved-ui-20261215-frozen`. Commit và hash đầy đủ được ghi trong completion event của `portable-approved-ui-20261215`; trạng thái `needs-integration` để coordinator ghép với đúng live baseline, không chép đè cả snapshot lên production.

## Phạm vi giao diện

- Current Portable trên Windows và trình duyệt giữ bố cục ba cột từ 768 px: receipt hẹp; staff/service ở giữa; keypad ở phải. Bàn phím số dùng chiều cao cố định 52 px hoặc 44 px, thay cho kéo giãn để lấp cả cột. Reset/Submit nằm ở đáy bên phải. Khung cao 401–450 px bỏ các hàng trống và giảm khoảng cách, giữ nguyên 44 px cho phím/nút; fallback hai cột xếp receipt trên keypad đã bỏ vì gây cắt thanh toán ở khung ngang thấp. Khung 768 px vẫn đủ hai service và bốn staff mỗi hàng.
- Receipt hiển thị staff đậm trên, service nhỏ dưới; giá và thao tác xóa giữ từng dòng cũ. Save là thao tác nhỏ trong hàng Total, không có ô hoặc footer riêng.
- Khách đã chọn và tìm kiếm dùng cùng một vị trí 44 px. Bút chỉ mở tìm kiếm tạm thời; gõ/hủy không thay dữ liệu khách/visit/booking của vé. Thay khách tiếp tục qua confirmation và kiểm tra cart/revision hiện có. Chọn lại cùng khách giữ liên kết visit/appointment.
- `Use as walk-in` trong phần sửa khách giữ đường tách liên kết cũ mà không mất dịch vụ. Guard held-ticket của fallback vẫn giữ; thao tác thất bại không xóa vé. Cảnh báo lịch không còn khả dụng hướng dẫn đúng đường này.
- Gift dùng một thẻ hình 84 px với Sell/Use là chữ bấm trực tiếp: không nền, viền hoặc bo góc riêng; vùng bấm 44 px. Rewards dùng thẻ nền mặc định. Trong chế độ gọn, cùng các controller đó trở thành menu ngang dưới vùng dịch vụ, không remount khi resize; dòng số tiền Gift nằm trong hộp chi tiết, tránh đẩy menu Rewards ra ngoài cột hẹp.
- Sau khi chọn số tiền mua Gift, POS giữ bước review Cash/Card/Other trong chính hộp Gift; màn hình Customer vẫn đóng theo luồng cũ. Review gắn với đúng session, hỗ trợ yêu cầu từ Customer và khôi phục; Close không bị các lượt đọc nền mở lại. Cancel/hết hạn/hoàn tất/đổi phiên dọn đúng trạng thái. Xác nhận Cash/Card/Other gắn với đúng session và số tiền mua: đổi số tiền phải xác nhận lại, polling cùng số tiền giữ lựa chọn. Kiểm tra này cũng bảo vệ callback Gift dùng chung; không đổi giá, API hoặc giao dịch server. Submit và delivery giữ các guard còn lại.
- Tip/Discount dùng hai nút cùng kiểu ngay dưới keypad; hiển thị giá trị đã áp dụng. Dialog, validation, phép tính và callback lưu tiền giữ nguyên.
- Thông báo và Saved dùng danh sách phẳng, ngắn, giữ View khác Confirm/Mark viewed và giữ Retry/Review/Sign in cần thiết. Scope Saved xuất hiện một lần. Những đường phục hồi/xóa vé cần xác nhận vẫn còn.

## Ảnh hưởng và an toàn

CSS mới chỉ chọn Current Portable, giữ bố cục Standard/Owner/Two-pane và workspace riêng trên điện thoại. Gift/Rewards và Saved dùng prop trình bày tùy chọn; consumer mặc định giữ kiểu cũ. Popup Rewards Portable dùng `DetailsPortal` sẵn có để tránh bị cắt bởi vùng POS; danh sách dài cuộn trong popup và vẫn đóng bằng Escape/bấm ngoài.

Không thay endpoint, schema, migration, quyền, pairing/Transfer, callback ACK hoặc phép tính receipt/Gift/Rewards. Kiểm tra production phát hiện lỗi Logout có sẵn ở baseline: cờ `busy` biểu thị vé còn nội dung, nhưng nút thoát hiểu nhầm thành thao tác đang chạy. Bản sửa cho vé dịch vụ thông thường Logout sau xác nhận lưu thành công; lỗi lưu, thao tác đang chạy, editor chưa trả lời và Customer role còn bận vẫn bị chặn. Gift/Rewards đang chờ phải hoàn tất hoặc remove trước khi thoát: logout đổi token và luồng cũ không tự nối staged Gift sang token mới. Cờ checkpoint riêng `financialPending` bảo vệ riêng nút thoát; reply cũ chưa biết cờ này vẫn bị chặn khi còn vé. Các guard tự động thu hồi phiên, Transfer, đóng trang, day rollover và update giữ nguyên.

Các mã nguồn JS/CSS dùng chung vẫn cần coordinator đánh giá bundle iOS khi phát hành; task này không build/upload iOS, không cài hoặc publish Windows installer.

Dependency phát hành: `portable-windows-browser-completion-20261215`, completed event `b16530e7-b67b-4dcd-b791-5d6ae669d932`. Bản này là UI overlay, không thay thế toàn bộ bốn đợt trước và không có SQL mới.

## Kiểm tra

Đã build production từ đúng nguồn đang bàn giao: 2.798 file sản phẩm khớp hash trước/sau build, 580 offline assets (12.744.099 bytes), TypeScript đạt. Trình duyệt và Electron dùng DB/Auth tổng hợp riêng; không nạp production credentials, không gửi provider và không deploy.

Đã đạt kiểm tra thành phần và hồi quy:

- Gift/Rewards:14/14, gồm danh sách40 rewards, popup ở320/900/1440, trạng thái buy thực tế có `dismissed:true`, review Cash/Card và vòng đời session; đổi tiền/hủy/re-add/đổi session và final-sync race phải xác nhận thanh toán lại. Reviewer độc lập chạy lại2/2 ca số tiền và race đạt cùng hash nguồn.
- Explicit logout:20/20 Chromium và20/20 WebKit; dirty draft thông thường được lưu, pending Gift/Rewards bị chặn, editor cũ chưa có cờ tài chính giữ guard bảo thủ. Guard tự động/pagehide vẫn chặn công việc chưa xong.
- Notifications/Saved:18; dịch EN/VI:6; Save/footer/search/panel:17; phiên/customer ACK/benefits/desktop:26; Current/Two/layout-switch:5.
- Đối chiếu TypeScript AST với baseline:12/12 hàm receipt/tip/Gift/giá và sửa dòng giữ nguyên nội dung. Đây là kiểm tra đúng12 hàm được liệt kê trong evidence, không phải khẳng định mọi handler đều không thay đổi.
- Lint toàn project còn 25 lỗi trong 7 file không đổi và 186 cảnh báo baseline; phạm vi 16 file sửa: 0 lỗi/0 cảnh báo, không phát sinh finding mới. Lượt cuối sau guard số tiền được lưu tại `lint-final-source/audit.json`. Type-check toàn project và TypeScript trong production build đạt.

Kiểm tra trên bản production cục bộ:

- Chromium: 81 khung POS trống/có vé và Customer; WebKit: 27 khung đại diện. Bao gồm mobile 320/360/375/390/414/430 px và ngang, tablet 768/820/1024 hai chiều, desktop 1280/1366/1440/1920, 900×500 và client Windows 884×611. Kiểm tra hình học đạt; raw suite vẫn giữ trạng thái strict-network failed ở các phản hồi có sẵn được giải thích bên dưới.
- Biên khung thấp: 32 khung nguồn production thật, không inject CSS; 768/820/844/896 × 401/414/430/450 px, trống và có Gift đang chờ/Rewards. 32 menu thực tế (16 Gift, 16 Rewards) đạt kiểm tra vùng bấm 44 px, không bị cắt và hit-test chính giữa.
- Chức năng: 15 bước Saved/khôi phục/Submit/Tip/Discount/đổi khách/Logout/PIN/Transfer từng role đạt các assertion nghiệp vụ; Saved khôi phục tip 8, discount 5, total 43, Submit đúng một ticket. Thông báo production đạt 4 bước, gồm Confirm lưu DB khác với Mark viewed, và khung 320/884/1440.
- Gift: 14 assertion, ba giao dịch tổng hợp Cash25/Card25/Customer đổi cùng session25→50; một card/ledger/ticket mỗi lần, đúng owner/collected và wallet delivery, không gọi provider. Khách chưa liên kết có ba ca bearer delivery riêng, đồng thời ghi nhận đúng lỗi điều kiện Rewards cũ.
- Continuity WebKit độc lập: 5/5 đạt, Customer nhận 40 trước Logout, PIN phục hồi vé 40 rồi POS và cùng Customer đều nhận 5; không đăng nhập lại Customer, không lỗi JS hoặc HTTP5xx trong lượt này.
- Electron Windows thật: 9 bước đạt và 5 cửa sổ ngoài 900×650, 1280×720, 1366×768, 1440×900, 1920×1080; client nhỏ nhất 884×611. Customer tự mở trên màn hình phụ 1920×1080, partition hạn chế và không PIN riêng; local receipt/Tip, chặn logout khi Gift chờ, bỏ Gift, logout/PIN giữ đúng cùng cửa sổ Customer đều đạt; không lỗi JS/HTTP5xx.
- Native warmboot/offline đạt: POS và Customer đều mở lại khi cả renderer và main fetch bị chặn; warmboot 300 ms, Tip 1.25 vẫn tồn tại; kiểm tra vault/scope, khóa POS và phục hồi cùng ID giữ byte dữ liệu đã lưu.
- Tiếng Việt production: 3 kiểm tra, 5 ảnh màn hình đạt; đã phục hồi cờ plugin thử sau kiểm tra. Bộ demo bàn giao vẫn bật Gift/Rewards, ID dành cho người dùng chưa bị automation sử dụng.

Bằng chứng tổng hợp và giới hạn network được lưu trong `qa-evidence/portable-approved-ui-20261215/final-acceptance.json`; có raw report và hash nguồn, không thay các lượt strict failed thành passed.

## Bản thử cục bộ

- Trình duyệt: http://127.0.0.1:60661/pos/portable. Chọn POS hoặc Customer screen; mỗi bên đăng nhập riêng bằng bộ thông tin thử trong launcher.
- Windows: mở `qa-evidence/portable-approved-ui-20261215/Open-Windows-Preview.cmd`. Launcher kiểm tra server đúng PID/cổng, exact-source hashes và backend tổng hợp trước khi mở Electron bằng profile riêng trong `qa/runtime/portable-approved-ui-user-preview`. Không dùng profile của bản đã cài, không tự cập nhật app; không mở cửa sổ trước khi người dùng chạy file. Đã kiểm tra chế độ `-CheckOnly` thành công.
- Đây là dữ liệu tổng hợp, không gửi provider; runtime/fixture phải còn chạy trên máy này. Không dùng cấu hình thử này cho bản phát hành.

## Giới hạn và phản hồi API có sẵn

Khách chưa liên kết tài khoản cá nhân vẫn bị chặn dùng Rewards đúng guard hiện hành và không phát sinh sử dụng điểm. API cũ bọc lỗi điều kiện này thành503; Customer hiển thị lỗi an toàn và Retry, thay vì hướng dẫn liên kết tài khoản như dự định. Đã xác minh ba file adapter/route/client giống nguyên byte với baseline và giữ bằng chứng ở `baseline-rewards-eligibility.json`. Ba ca mua Gift cho khách chưa liên kết vẫn phát hành đúng thẻ và bearer delivery; phản hồi Rewards được ghi riêng, không được coi là lỗi thanh toán hoặc bị giấu khỏi kết quả.

Trong giai đoạn đổi token/thu hồi role có phản hồi503 từ các đường đọc Gift (`Display unavailable`), Waiting và Workspace cũ. API/SQL liên quan giống baseline; các request cũ bị từ chối, role mới hoạt động và Customer nhận số tiền mới sau PIN. Các raw suite có phản hồi này vẫn giữ strict-network failed; `baseline-network-classification.json` liệt kê nguyên nhân/hash và tách 79 phản hồi429 của CSP report-throttle khỏi API nghiệp vụ. Không sửa API/SQL, bỏ bằng chứng lỗi hoặc nới guard để làm kiểm tra đạt.

Chưa nghiệm thu thao tác chạm, mixed-DPI/rút cắm màn hình, máy in hoặc provider thanh toán thật; chưa cài/ký/publish Windows installer và chưa build/upload iOS. Chromium/WebKit không thay nghiệm thu Safari/iOS hoặc thiết bị thật.
