# Hoàn tất thông báo iPhone

Ngày kiểm tra: 09/12/2026. Chủ tài khoản xác nhận đang dùng TestFlight và chưa biết đã có khóa gửi thông báo Apple hay chưa.

## Trạng thái đã kiểm tra

- Web đang phục vụ deployment `dpl_EVpAL74jr1MV3RTUXqurVuAZMCL3`; metadata khai báo nguồn cố định `5d24e043278fb005a95feb6af69a3b580f55c037`. Các mô-đun gửi thông báo trong Git ref này khớp phiên bản đã kiểm tra. Lần chuẩn bị này không xác minh lại toàn bộ byte source upload; không lấy checkout canonical đang có thay đổi của các chat khác làm nguồn.
- Production chưa có bảy cấu hình APNs/worker liệt kê bên dưới. `CRON_SECRET` đã có. Chưa gửi thử đến Apple hoặc điện thoại.
- Kiểm tra database production bằng kết nối chỉ đọc: chưa có thiết bị nhận thông báo được đăng ký, không có hàng đợi gửi hay ngày Daily tồn đọng. `pg_net` đã có, nhưng cấu hình gọi worker sau giao dịch chưa được điền. Phải kiểm tra lại trước khi bật vì dữ liệu có thể thay đổi.
- Bằng chứng upload native gần nhất đã đối chiếu là 1.0.1 (113), nguồn `a65b13e22a5394c0a2d3a10b101faaa3082227f0`; upload và TestFlight đã xác nhận. Các lần thử build 114 sau đó không có bằng chứng upload thành công. Không gọi 114 là bản đã phát hành.
- Swift, bridge thông báo và entitlements của nguồn web hiện tại khớp phần thông báo trong bản 113. Chỉ cấu hình máy chủ không đòi hỏi build native mới. Vẫn phải xác nhận bản thực sự cài trên iPhone thử nghiệm.
- Công cụ máy Mac nhận biết iPhone đã ghép đôi nhưng chưa có kết nối điều khiển hoạt động. Có thể kiểm tra trực tiếp trên iPhone và ghi rõ kết quả do chủ tài khoản quan sát; không lấy Simulator thay cho chuông/rung/màn hình khóa thật.

## Phần chủ tài khoản thực hiện trên Apple

1. Mở <https://developer.apple.com/account/resources/authkeys/list> bằng tài khoản **Account Holder** hoặc **Admin**, chọn đúng team đang phát hành Reylumi: **Team ID `WJ4VQ4529Z`**, đã đối chiếu với bản 113 thực sự upload.
2. Kiểm tra khóa hiện có trước. Nếu đã có khóa có dịch vụ **Apple Push Notification service (APNs)** và còn giữ tệp `.p8`, không tạo hoặc thu hồi khóa khác chỉ để thử.
3. Nếu chưa có, nhấn **+**, đặt tên **Reylumi Notifications**, chọn **Apple Push Notification service (APNs)** rồi **Configure**.
4. Chọn **Production**; chọn **Topic Specific** và topic **com.reylumi.ios**. TestFlight dùng môi trường Production. Nếu không chọn được topic này, dừng lại để kiểm tra đúng team và App ID; không chọn app khác hoặc đổi chủ sở hữu/ký app.
5. Xác nhận cấu hình, **Register/Confirm**, rồi **Download**. Apple chỉ cho tải tệp `.p8` một lần. Giữ tệp trong nơi bảo mật ngoài repository, thư mục chia sẻ và thư mục đồng bộ công khai.
6. Ghi lại **Key ID** của khóa vừa tạo và **Team ID** tại Membership details của cùng team. Đây phải là khóa APNs, không phải khóa App Store Connect dùng để upload bản build.
7. Chỉ báo đã tạo xong và nơi lưu tệp trên máy để phối hợp cấu hình bằng kênh bảo mật. Không gửi nội dung khóa, mật khẩu, mã xác thực hoặc ảnh chứa khóa vào chat.

Nguồn Apple: <https://developer.apple.com/help/account/keys/create-a-private-key/>.

## Phần cấu hình máy chủ do người triển khai thực hiện

Không bật cờ gửi chung trước khi kiểm tra riêng một điện thoại. Đọc lại live alias và giữ khóa phát hành chung khi thay đổi cấu hình production; cấu hình Vercel mới phải có deployment thực sự sử dụng nó, không suy ra chỉ từ việc thêm tên biến.

| Tên cấu hình máy chủ | Giá trị/mục đích |
| --- | --- |
| `APNS_KEY_ID` | Key ID của khóa APNs đã xác nhận |
| `APNS_TEAM_ID` | Team ID khớp ứng dụng đã ký |
| `APNS_PRIVATE_KEY` | Nội dung `.p8`, nhập qua kênh bảo mật; không ghi trong receipt |
| `APNS_BUNDLE_ID` | `com.reylumi.ios` |
| `APNS_ENVIRONMENT` | `production` cho TestFlight |
| `REYLUMI_APNS_ENABLED` | Giữ tắt trong giai đoạn chuẩn bị/thử riêng; chỉ đặt `true` khi đã đạt điều kiện mở chung |
| `NOTIFICATION_WORKER_SECRET` | Bí mật ngẫu nhiên ít nhất 32 ký tự, do công cụ tạo và lưu bảo mật |

Không đặt khóa trong biến `NEXT_PUBLIC_*`, mã Swift, JS đóng gói, log, ảnh, Git hoặc file báo cáo. Giữ nguyên khóa cron và cấu hình gửi email/SMS hiện có.

Đối với thông báo tới lượt làm khách, cron mỗi phút chưa đủ vì lượt có thể hết hạn sau 60 giây. Phải kiểm tra `pg_net` và cấu hình singleton `notification_worker_configuration`: endpoint cố định `https://reylumi.com/api/internal/notification-delivery`, secret khớp worker. Cấu hình qua kết nối dịch vụ bảo mật, không qua browser/client. Không tạo giao dịch giả để thử wakeup.

### Tránh gửi dồn khi bật lần đầu

Worker hiện tại xử lý hàng đợi chung và tự chuẩn bị Daily/tóm tắt. `limit=1` hoặc gửi một body có user ID không biến nó thành thử riêng một người. Không gọi worker có xác thực, RPC claim/enqueue hoặc bật cờ chung như một phép kiểm tra trạng thái.

Trước khi mở chung, đọc số thiết bị đang hoạt động theo môi trường, trạng thái/thời hạn hàng đợi, ngày Daily còn chờ, cấu hình wakeup và quyền truy cập. Chỉ lấy số lượng, ngày và cờ có/không; không xuất token, nội dung khách hay secret.

Lần thử riêng cần một thao tác operator có đích chính xác: một tài khoản, một installation, một nội dung đã được xác minh. Xác minh lại session, quyền nhận, lựa chọn thông báo, thời gian yên lặng và hạn trước khi gửi. Không gọi claim chung, không ghi đã xem/Ignore, không sửa ticket/payroll, không bật gửi cho tài khoản khác. Không coi `apns-id` hoặc collapse ID là biên nhận chống gửi trùng. Nếu dùng một sự kiện đang có trong outbox, phải có xử lý biên nhận phù hợp trước khi mở chung; không tự gửi lại trạng thái mất kết quả.

## Chuẩn bị iPhone trước khi thử

1. Trong TestFlight, cập nhật Reylumi tới bản khả dụng mới nhất và ghi số phiên bản/build thực tế.
2. Mở Reylumi, đăng nhập tài khoản của chủ điện thoại. Vào **Cài đặt → Thông báo**, bật **Thông báo đẩy** và nhóm sẽ thử; nhấn **Cho phép** khi app hỏi quyền.
3. Trong **Cài đặt iPhone → Thông báo → Reylumi**, bật **Cho phép thông báo**, **Màn hình khóa**, **Trung tâm thông báo**, **Biểu ngữ** và **Âm thanh**. Quyền tạm thời/nhận yên lặng chưa đủ để xác nhận chuông.
4. **Hiển thị bản xem trước:** giữ **Khi được mở khóa** nếu muốn bảo vệ nội dung. Có thể chọn **Luôn luôn** trong lúc thử nếu chủ điện thoại muốn đọc nội dung khi khóa; đổi lại sau thử theo lựa chọn của họ.
5. Bật chế độ chuông, đặt âm lượng cảnh báo nghe được; trong **Âm thanh & Cảm ứng**, cho phép cảm ứng/rung. Tạm tắt Focus/Không làm phiền và tránh đưa Reylumi vào Bản tóm tắt theo lịch trong lúc kiểm tra tức thời. Không tự thay lựa chọn của người dùng.
6. Nếu có Apple Watch, ghi rõ thông báo được chuyển tới Watch hay iPhone; không gọi thông báo trên Watch là kết quả chuông/rung trên iPhone.

Nguồn Apple: <https://support.apple.com/guide/iphone/change-notification-settings-iph7c3d96bab/ios> và <https://support.apple.com/guide/iphone/change-sounds-and-vibrations-iph07c867f28/ios>.

## Các phép thử và kết quả phải lưu riêng

Mỗi lần chỉ gửi một thông báo đã phối hợp với chủ điện thoại; ghi thời gian, phiên bản/build, trạng thái màn hình/app, phản hồi Apple và kết quả quan sát. Không lưu key hoặc device token.

| Trường hợp | Kết quả cần xác nhận trên iPhone thật |
| --- | --- |
| App ở nền, màn hình đang khóa, chế độ chuông | Hiện đúng tên/nội dung đã cho phép xem trước, phát âm thanh và rung theo cài đặt iOS |
| Chế độ im lặng, đã cho phép rung | Vẫn hiển thị; không yêu cầu phát chuông vượt chế độ im lặng; rung theo lựa chọn của máy |
| Chạm thông báo từ màn hình khóa | Mở đúng tài khoản, đúng bản ghi và workspace được phép; giữ các giới hạn xác thực hiện có |
| App đang mở | Danh sách được cập nhật; Swift hiện chỉ cho badge khi app ở foreground để tránh chuông/banner trùng |
| Đã xem hàng thông báo | Hàng thực sự xuất hiện trong vùng nhìn được mới mất dấu mới và badge cập nhật; không làm ticket thành đã giải quyết |
| Đổi Personal/Staff/Owner của cùng người | Vẫn nhận theo tài khoản và mở workspace có quyền; không gửi cho người khác |
| Đăng xuất hoặc phiên bị thu hồi | Thiết bị không tiếp tục nhận dữ liệu tài khoản cũ; badge và cảnh báo cũ được dọn theo luồng đã có |
| Không làm phiền trong app | Hoãn nhóm phù hợp; hết giờ chỉ có tóm tắt còn giá trị, không gửi hàng loạt sự kiện đã xem/hết hạn |

Apple nhận yêu cầu không chứng minh điện thoại đã hiển thị. Chuông, rung, preview và điều hướng chỉ đánh dấu đạt sau khi quan sát thật. Không cam kết vượt Focus, chế độ im lặng hoặc quyết định giao nhận của iOS.

## Kiểm tra trạng thái an toàn

Chạy `node scripts/notification-activation-preflight.mjs` trong checkout này. Công cụ dùng Vercel CLI đã đăng nhập để đọc alias, metadata deployment và **tên** cấu hình production; chỉ gọi worker một lần **không có xác thực**, mong đợi 401. Không giải mã giá trị, không gọi database/Apple, không đăng ký thiết bị hoặc gửi thông báo. Tên cấu hình xuất hiện không có nghĩa khóa hợp lệ, worker đang bật hay iPhone đã nhận.

Các thay đổi trong lần chuẩn bị này là tài liệu và công cụ operator. Chưa thay đổi giao diện, nghiệp vụ, cấu hình Apple/production hoặc native binary.
