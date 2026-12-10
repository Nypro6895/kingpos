# Web Owner → Portable POS — 2026-12-10

## Kết quả và phạm vi

Đã sửa điều hướng ở server, chưa deploy. Source riêng:
`C:\Reylumi-worktrees\owner-web-portable-entry-20261210`, branch
`fix/owner-web-portable-entry-20261210`, baseline
`bbad1419d07c4d3f4dd18856a4da68c4a0da8a52`.
Baseline này là nguồn cục bộ, không được coi là bằng chứng production hiện tại.

Giữ menu dùng chung trỏ `/pos` vì app Owner và local app bundle cũng dùng
destination này. Proxy quyết định giao diện theo dấu nhận diện app thực tế,
không theo chiều rộng màn hình. Bản chuyển hướng ban đầu chỉ sửa `proxy.ts` và thêm helper
`lib/owner-pos-entry.ts`; không sửa component, CSS, API hay bundle POS.
Lượt rà lỗi bổ sung bên dưới có một sửa constraint của ô tạo ID trong Owner Settings.

| Request GET/HEAD trên trình duyệt | Destination |
| --- | --- |
| `/pos` | `/pos/portable` |
| `/pos/book` | `/pos/portable/book` |
| `/pos/check-in` | `/pos/portable/check-in` |
| `/pos/ticket` | `/pos/portable/ticket` |
| `/pos/report` | `/pos/portable/report` |
| `/pos/more` | `/more` |
| `/pos/ticket/:ticketId` | `/pos-tickets/:ticketId` |

Chi tiết ticket không có route tương ứng ở Portable; dùng lại trang chi tiết
Owner độc lập vốn được route cũ re-export. Query được giữ nguyên cùng origin;
Portable tiếp tục tự quyết định filter hỗ trợ (Reports của Portable vẫn là ngày
hiện tại). Không thay các route `/bookings`, `/reports`, `/pos-tickets` độc lập.

## Ảnh hưởng và an toàn

- App có token user-agent hợp lệ `ReylumiIOS/<version>` hoặc
  `ReylumiAndroid/<version>` giữ POS Owner. Safari/iPad browser dùng Portable.
  Đây chỉ là lựa chọn giao diện; user-agent không cấp quyền dữ liệu.
- Redirect 307 với `Cache-Control: private, no-store` và `Vary: User-Agent`.
  RSC/prefetch và truy cập trực tiếp đi qua cùng rule, trước khi đọc dữ liệu Owner.
- POST/Server Actions, API, `/pos/settings`, customer display, toàn bộ
  `/pos/portable/*` và trusted request-path header hiện có giữ nguyên.
- Không tạo cookie, cấp phiên Portable, đổi Pair ID, đổi salon, chuyển quyền,
  sửa dữ liệu, schema hoặc hợp đồng API. Portable vẫn yêu cầu phiên riêng;
  phiên Portable đã có vẫn thuộc salon của chính phiên đó.
- Không đòi bridge mới hoặc thay bundled JS/Swift/Android/Electron; patch này
  chỉ có kênh web. Coordinator vẫn phải tích hợp với đúng baseline khi phát hành.

## Điều kiện bắt buộc trước deploy

Owner POS và Portable có namespace lưu dữ liệu riêng. Cart cũ nằm tại
`kingpos:owner-cart:v1:owner:<salon>:<user>`, Saved tại
`kingpos:parked-tickets:v1:owner:<salon>:<user>`. Portable không tự đọc chúng.
Cart anonymous/amount-only vẫn nằm trên thiết bị, không có bản tương đương
trên server để tự lấy lại.

`OwnerQueueRuntime` vẫn chạy trên toàn workspace, nên pending có thể tiếp tục
đồng bộ khi Owner mở More/Settings. Mục `attention` cần thao tác review/retry
trong POS Owner cũ; tự đồng bộ nền không xử lý hết các mục này.

Trước khi bật redirect cho mỗi browser/profile/salon đã dùng POS Owner:

1. Trong bản cũ, hoàn tất hoặc xử lý cart đang mở và các Saved cục bộ theo ý chủ;
   không tự xóa hay đổi namespace.
2. Đợi pending đồng bộ, xử lý hết attention; xác nhận trạng thái sau đồng bộ.
3. Xác nhận Pair ID/phiên Portable thuộc đúng salon cần vận hành và các ticket
   dùng chung trên server vẫn mở được.
4. Sau khi ghép đúng production baseline, chạy lại kiểm tra route/menu và
   đăng nhập trên candidate. Chỉ phát hành khi các bước trên đã hoàn tất.

Không xóa dữ liệu browser để làm mới giao diện. Không tự nhập cart Owner vào
phiên Portable có quyền/salon khác. Bản sửa chưa giải quyết di chuyển tự động
dữ liệu cục bộ cũ; vì vậy journal ghi `needs-integration`, không xác nhận đã sẵn
sàng bật trên mọi thiết bị. Việc này chưa chạm production hoặc thiết bị thật.

Trang Owner đã mở hoặc cache và đang offline có thể còn hiện đến khi có request
mạng mới. Không thu hồi hoặc xóa offline storage trong patch này.

## Kiểm tra đã thực hiện

- `node scripts/test.mjs` với 10 file liên quan: **111/111 đạt**, gồm test mới
  dùng NextRequest/NextResponse thật, Owner draft submit, Portable session,
  role admission, native transport, offline reentry và session fences.
- `tsc --noEmit --incremental false`: đạt.
- Lint 4 file code/test/script thay đổi: đạt, không cảnh báo.
- Lint toàn repo: **25 lỗi, 203 cảnh báo có sẵn**. Hash/bytes của toàn bộ 68
  file có chẩn đoán và cấu hình lint khớp HEAD baseline. Không sửa lỗi ngoài
  phạm vi hoặc bỏ qua rule. Evidence: `lint-baseline-audit.json`.
- `npm run build` với output riêng và cả hai background-dispatch flags tắt:
  đạt; 556 offline assets tạo thành công. Next tự sinh type includes và
  `next-env.d.ts`; chỉ các thay đổi generated của task đã được phục hồi về base.
- `scripts/qa-owner-web-portable-entry.mjs --serve`: Next development server
  chạy đúng worktree; Supabase/Postgres/Auth dùng một lần, network Docker `none`,
  489 migrations chỉ trong DB thử. Không nạp `.env.local`/production credentials;
  các request trình duyệt ngoài loopback bị chặn.
- Chromium và WebKit: Owner fixture → More → POS → Portable ID/PIN thật;
  reload/Back/Forward; 14 GET/HEAD mappings; RSC/prefetch; giữ date/query; native
  iOS không bị chuyển sang Portable; Owner cookie không bỏ qua Portable login;
  ID/PIN sai tiếp tục bị từ chối.
- **92 lượt kiểm tra kích thước**: 23 viewport/hướng × More và Portable login
  × 2 engine. Mobile 320/360/375/390/414/430 dọc/ngang; tablet 768/820/1024
  dọc/ngang; desktop 1280/1366/1440/1920; Windows minimum hiện có 900×650.
  Không tràn ngang; control nằm trong màn hình; 20 screenshot, đã xem trực tiếp
  More desktop/tablet và Portable login 320px.
- Không có pageerror/runtime exception. Console có các WebSocket 404 tới backend
  thử vì fixture không chạy Realtime; đây là giới hạn fixture, chưa xác nhận
  Realtime/push live. Không phát hiện console error khác trong luồng kiểm tra.

## Giới hạn và bàn giao

- Chưa test iPhone/iPad thật, bàn phím ảo/safe-area thật, Windows binary hoặc
  máy in. WebKit desktop không phải nghiệm thu native iOS/Safari thiết bị thật.
- Nút Install của Portable hiện có là 40×40px, dưới chuẩn 44px; giữ nguyên theo
  phạm vi. Inputs/Connect 48px và nút chọn vai trò 74px. Không phát sinh UI mới.
- Các màn Portable đã đăng nhập không bị sửa; không coi kiểm tra màn login là
  nghiệm thu lại mọi nghiệp vụ thanh toán/in/offline của Portable.
- Đã thêm mục đầu `DEPLOY_QUEUE.md`. Không deploy, push, migration production,
  build/upload native hay thay bản Windows cài đặt.

Evidence cục bộ ở `artifacts/owner-web-portable-entry-20261210/`: `browser-qa.json`,
`console-audit.json`, `regression-tests.log`, `typecheck.log`, `build.log`,
`changed-files-lint.log`, `lint.log`, `lint-baseline-audit.json`, các screenshot
và metadata server. Live Preview đã đăng ký đúng source; không mở viewer.

## Lượt rà lỗi bổ sung theo yêu cầu chủ

Phát hiện một lỗi có sẵn tại `app/pos/settings/portable-pair-settings.tsx`:
HTML pattern `[a-zA-Z0-9._-]{3,48}` không hợp lệ khi trình duyệt biên dịch
bằng cờ `v`. Console báo `Invalid character in character class` và trình duyệt
bỏ qua constraint ký tự. Đây là lỗi thật trong component, tách khỏi các lỗi
WebSocket do fixture không chạy Realtime.

Đã sửa đúng một thuộc tính thành pattern có dấu gạch ngang được escape.
ID vẫn dùng 3–48 ký tự chữ/số/dấu chấm/gạch dưới/gạch ngang; server regex vốn
không dùng cờ `v` vẫn đúng và được giữ nguyên. Không sửa layout, quyền, API,
cookie, dữ liệu hoặc giao diện checkout của Owner/Portable.

Component được dùng ở hosted POS Settings, Settings panel và
`components/app-local-pos-settings.tsx`. Web có thể nhận bản sửa qua web;
bundle Owner iOS đã cài cần bản build/bundle mới khi được yêu cầu phát hành.
Vì vậy sửa validation có changeId riêng
`portable-pair-id-html-validation-20261210`, kênh web + iOS; bản chuyển hướng
server ban đầu vẫn chỉ thuộc kênh web. Chưa build/upload native hoặc deploy.

Kiểm tra bổ sung:

- Chạy lại bộ 111 test Owner/Portable/navigation: 111/111 đạt.
- File `tests/portable-pair-settings.browser.test.mjs`: 18/18 đạt, thêm một
  regression dùng constraint HTML thật, chặn space/slash/Unicode/ngắn/dài trước
  khi gọi action, nhận ID 3 và 48 ký tự cùng dấu `._-`, giữ PIN có số 0 đầu.
- 9/9 checks actual Next trên fixture hiện có: More popover desktop/mobile,
  Ctrl-click tab mới, filter/query và GET/HEAD route boundaries, Owner có
  đăng nhập với marker iOS/Android thấy checkout/keypad thật, tạo ID bằng
  Owner Settings và đăng nhập ID/PIN vào Portable editor thật.
- Regex HTML `v` biên dịch thành công; space/slash bị chặn; dot/underscore/
  hyphen hợp lệ; không còn pattern SyntaxError sau sửa.
- Native source audit: hosted/bundled WKWebView và hai HTTP client iOS đều
  thêm `ReylumiIOS/1.0`; không thấy đường Owner POS native bị chuyển nhầm.
  Đây vẫn là kiểm tra source và UA trong browser, không phải thiết bị thật.
- URL có slash thừa được Next chuẩn hóa; static path mã hóa sai trả 404;
  RSC cùng router-state chuyển đúng; không có open redirect khác origin.
- Sau sửa: type-check, lint file sửa và production build đạt. Không có
  runtime/pageerror. Console của fixture còn Realtime 404 và cảnh báo Next dev
  về blocking prerender khi probe HEAD các route/wrapper có sẵn; không kết luận
  toàn bộ console/server log đều sạch.

Evidence mới: `supplemental-before-pattern-fix.json` giữ bằng chứng lỗi cũ,
`supplemental-browser-qa.json` là lượt 9/9 đạt; `reaudit/` chứa hồi quy,
type-check, lint và build mới. Điều kiện xử lý dữ liệu Owner web cũ trước deploy
ở trên vẫn chưa được xác minh trên thiết bị thật và không được bỏ qua.
Log bộ ID Settings là `portable-pair-settings-regression.log`; tổng cộng
129/129 kiểm tra hồi quy và 9/9 luồng bổ sung đạt trong lượt rà này.
