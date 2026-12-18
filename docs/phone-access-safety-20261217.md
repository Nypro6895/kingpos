# Bảo vệ số điện thoại, tài khoản và lịch sử khách

Ngày 17 tháng 12 năm 2026 · Đã thực hiện cục bộ · Chờ tích hợp và nghiệm thu

Số đã nhập khi đăng ký nhưng chưa xác minh không còn giữ chỗ. Một số có thể xuất hiện trên nhiều hồ sơ khách của salon, nhưng chỉ một tài khoản được xác minh số đó tại một thời điểm. Nhập mã SMS trên tài khoản mới không cho phép đăng nhập hoặc lấy lịch sử của chủ cũ.

Bản này không tự gắn số của khách cụ thể, không sửa tài khoản thật, không chạy migration trên hệ thống đang hoạt động và chưa phát hành. Các kiểm thử dùng dữ liệu tổng hợp.

## Quy trình người dùng

1. **Thêm hoặc thay số** trong Profile hoặc khi hoàn tất đăng ký. Xác nhận lại hộp thư của tài khoản hiện tại, sau đó xác minh số qua Auth. Nếu đang đổi số, giữ số hiện tại cho tới khi xác nhận mới thành công. Khi lưu trường khác mà không gửi trường điện thoại, giữ nguyên số.
2. **Số đã được tài khoản A xác minh.** Tài khoản B xác minh email rồi dùng SMS riêng để gửi yêu cầu. A xem trong Settings → Login, devices & security → Account phone → Manage account phone → Phone safety & requests. Có cảnh báo trong ứng dụng và hàng đợi email. A có thể phản đối hoặc xác nhận qua email để gỡ. Yêu cầu chờ tối đa 7 ngày. Không tự động đồng ý khi A im lặng.
3. **Sau khi A gỡ thành công**, B có 24 giờ ưu tiên và phải xác minh lại cả email lẫn số. Hết hạn không tự gắn. Hủy không hoàn tác lần gỡ đã hoàn thành. Sau một lần chuyển thành công, yêu cầu chuyển tiếp trong 30 ngày cần hỗ trợ. Không gỡ nếu thiếu danh tính đăng nhập khác hoặc số đang là phương thức xác thực hai lớp đã xác minh.
4. **Mất SIM hoặc tranh chấp.** Từ thiết bị an toàn, báo mất hoặc phản đối, rà soát các phiên và thiết bị tin cậy. Có thể báo mất số thay thế dù còn hồ sơ số cũ trùng bốn số cuối. Màn hình cũ không báo mất thay cho số mới. Tạm dừng gửi thông tin nhạy cảm, vô hiệu hóa liên kết quản lý lịch liên quan, xử lý lời mời nhân viên còn hiệu lực theo quy tắc bảo vệ. Đường dẫn đặt lịch cũ cũng có thể hết hiệu lực trên email. Có thể xin cấp lại qua kênh đã lưu còn đủ điều kiện.
5. **Không vào được tài khoản.** Ưu tiên ứng dụng xác thực đã đăng ký và cho chọn phương thức hợp lệ khác. Mã khôi phục dùng một lần mở yêu cầu xét duyệt. Khi thiếu bằng chứng, hỗ trợ phải xác minh độc lập tài khoản gốc qua kênh an toàn. Liên hệ hỗ trợ không dừng hạn xóa, không bảo đảm cấp lại quyền và không đảo ngược xóa hoàn tất.
6. **Khách ở quầy.** Tiếp tục chọn đúng người trong danh sách hoặc tạo khách riêng, kể cả khi chỉ thấy một khách cũ chưa liên kết. Giữ mã khách, lượt ghé, lịch, phiếu đã đóng, cọc, điểm, thẻ quà tặng và quyền salon theo chủ gốc. Đổi số cá nhân không sửa hàng loạt số lưu tại salon. Quét QR tài khoản không nhận lịch sử dựa trên tên hay số. Mã nhận hồ sơ riêng chỉ có hiệu lực cho đúng hồ sơ đủ điều kiện.

## Các trường hợp mất tài khoản

[Bảng 88 trường hợp](phone-access-cases-20261217.md) đối chiếu từng mã nghiệp vụ. 64 tổ hợp dưới đây cụ thể hóa nhóm mất quyền truy cập trong bảng đó. Giả định tài khoản hoạt động, đã đăng xuất, biết địa chỉ đăng nhập, có tối đa một phương thức bước hai và SMS đang được phép nếu còn SIM.

| Điều kiện | Số tổ hợp | Xử lý |
| --- | ---: | --- |
| Nhớ mật khẩu và hoàn tất được bước hai nếu đã bật | 20 | Đăng nhập tài khoản gốc |
| Quên mật khẩu, còn hộp thư và hoàn tất được bước hai | 10 | Đặt lại qua email rồi đăng nhập với bước hai |
| Thiếu bước đầu hoặc bước hai, còn mã khôi phục | 17 | Dùng mã còn hiệu lực và hộp thư liên hệ an toàn để mở hồ sơ |
| Thiếu bước đầu hoặc bước hai, không còn mã khôi phục | 17 | Xác minh thủ công, giữ hạn chế nếu thiếu bằng chứng |

Đây là phân loại nghiệp vụ từ 2 trạng thái email × 2 mật khẩu × 2 SIM × 4 trạng thái bước hai × 2 mã khôi phục. Bốn trạng thái bước hai gồm chưa bật, SMS trên SIM đang xét, còn ứng dụng hoặc mất phương thức khác. Tài khoản bị hạn chế, mất nhiều phương thức, có phiên đang hoạt động, tranh chấp, đại diện doanh nghiệp và xóa tài khoản có quy tắc riêng. Số tổ hợp không phải số ca đăng nhập thật đã chạy.

## Điểm kiểm soát và ảnh hưởng

- Máy chủ bắt buộc phiên hợp lệ, email đã xác nhận và MFA nếu đã đăng ký. Mã cho từng yêu cầu gắn với chủ, phiên, mục đích, số đích và trạng thái trước đó. Mã do ứng dụng tạo hết hạn sau 10 phút và bị khóa sau 5 lần sai. Hạn chế gửi theo người và số. Phản hồi xác nhận điện thoại không thay cookie đăng nhập hay hạ phiên MFA. Nếu Auth tạo phiên OTP khác, máy chủ yêu cầu thu hồi cục bộ phiên tạm.
- Khóa theo số, kiểm tra lại chủ và phiên ở thời điểm ghi. Ghi Auth, số Profile và bằng chứng đang hiệu lực trong cùng giao dịch. Khi mất phản hồi, đọc lại trạng thái Auth. Bảo lưu dữ liệu khai cũ, không dùng nó để chặn chủ số mới. Xung đột với bằng chứng lịch sử, MFA hoặc lệnh giữ cần kiểm tra riêng.
- Quản trị viên có đủ quyền phải dùng MFA mới trong 10 phút, chọn đúng hồ sơ gốc đã xác minh độc lập và có lịch sử xử lý. Quyết định giữ hoặc đóng bảo vệ không chuyển số. Trường hợp đã xóa danh tính chủ cũ chỉ lộ mã hồ sơ để xét duyệt thủ công. Bảng riêng lưu giá trị băm để đối chiếu số đã thu hồi và ngăn tái sử dụng số đang tranh chấp. Đây là dữ liệu nhạy cảm, không công khai hay dùng để tìm ngược người dùng.
- Tác vụ gửi kiểm tra lại người nhận. SMS đã được nhà cung cấp tiếp nhận hoặc đang gửi không thể bảo đảm thu hồi. Không tự gửi lại khi chưa biết kết quả. Không phục hồi liên kết cũ, lời mời đã thu hồi hoặc bằng chứng điện thoại hết hiệu lực khi xử lý sự cố. Quyền salon, thiết bị ngoại tuyến và dữ liệu đã lưu trên máy bị mất cần được xử lý riêng.
- Xem thêm [lịch sử khách](phone-history-safety.md), [đặt lịch và thông báo](phone-contact-safety.md), [khôi phục](phone-recovery-safety.md) và [xét duyệt](phone-review-safety.md).

## Bằng chứng kiểm thử

| Kiểm tra | Kết quả cục bộ |
| --- | --- |
| Kiểm thử tập trung | 98/98 đạt. Gồm các nhánh xác minh, đổi số, bảo vệ phiên, phục hồi, quyền, lịch sử, gửi thông báo, đặt lịch và check-in |
| PostgreSQL, Auth và PostgREST cô lập | Nạp 547 migration, đối chiếu SHA-256 của cả 5 tệp mới. Thử số khai cũ, gỡ, gắn lại, phiên gốc, tranh chấp, 2 salon, lịch có cọc, liên kết quản lý và lời mời nhân viên. Dọn xong các container thử nghiệm |
| Giao diện | Mỗi nhóm 23 kích thước. Đăng ký/Profile 115 mẫu, check-in 23, xét duyệt 23, MFA và khôi phục 115. Đã kiểm tra lại cửa sổ 900 × 650 |
| Kiểm tra mã | ESLint trong phạm vi sửa, TypeScript, build Next.js 336 trang và 593 tài nguyên ngoại tuyến đều đạt. Bộ kiểm tra gói ứng dụng có 441 action, 1.294 module và 0 action không hỗ trợ |
| Toàn kho trong quá trình phát triển | 3.069 đạt, 65 báo lỗi, 28 bỏ qua. 15 kiểm tra bổ sung đạt. Tái hiện 58 lỗi trên nguồn gốc chưa sửa, 6 kiểm thử con còn lại đạt khi chạy lại sau đối chiếu và xử lý, 1 lỗi tổng hợp thuộc nhóm cha. Bộ toàn kho chưa được xác nhận đạt |
| Lint toàn kho | Cả hai nguồn đều báo 25 lỗi và 186 cảnh báo. Cần xử lý riêng trước khi đánh giá bản tích hợp |

Dải kích thước gồm điện thoại 320, 360, 375, 390, 414, 430 và máy tính bảng 768, 820, 1024 theo hai hướng. Máy tính dùng 1280, 1366, 1440, 1920 và cửa sổ tối thiểu mô phỏng 900 × 650. Kiểm tra thành phần thật trên Chromium và chọn lọc thêm WebKit cho luồng tại quầy. Chưa nghiệm thu thiết bị thật, bàn phím ảo, vùng an toàn, Safari, ứng dụng iOS, Electron hay dịch vụ gửi thật.

[Tóm tắt kiểm thử và mã băm](../qa-evidence/phone-access-safety-20261217/report.json) chỉ chứa số liệu và nhận dạng kỹ thuật. Có thể chạy lại kiểm thử tích hợp bằng `node --test tests/phone-access-safety.full-schema.test.mjs` với `REYLUMI_PHONE_FULL_SCHEMA=1` trong môi trường Docker cô lập có sẵn ảnh kiểm thử.

## Trước khi có lệnh phát hành

1. Giữ trạng thái chờ tích hợp. Đối chiếu nguồn đang chạy lúc ghép, các thay đổi song song ở Booking, POS, thông báo và tài khoản. Rà soát khả năng tương thích của ứng dụng cũ. Phiên bản thiếu bằng chứng mới có thể bị từ chối thao tác đổi số hoặc khôi phục.
2. Trước và sau lần triển khai được phép, dùng [truy vấn chỉ đọc](sql/phone-access-preflight-20261217.sql) đối chiếu chủ số, bằng chứng cũ, MFA, số chưa xác minh, mã đang chờ, khách, liên kết, cọc và phiếu. Kiểm tra riêng phần chênh do hoạt động đồng thời. Không sửa hàng loạt. Kiểm tra kế hoạch truy vấn chuẩn hóa số trong Auth, thời gian khóa và kích thước hàng đợi với tải phù hợp.
3. Kiểm tra cấu hình Auth trong môi trường nghiệm thu. Bộ thử cô lập cho phép chủ tài khoản gọi `unlinkIdentity` với danh tính điện thoại và còn danh tính khác. Chưa thay cấu hình thật. Nếu nhà cung cấp từ chối, giữ liên kết và hướng dẫn thay số đã xác minh hoặc liên hệ hỗ trợ. Không tự bật liên kết danh tính trên toàn dự án. Kiểm tra SMS hook, giới hạn gửi, email, MFA, thông báo nền và quyền hỗ trợ.
4. Khi được phép phát hành, phối hợp máy chủ, giao diện, tác vụ gửi và năm migration ngày 20261217 theo thứ tự 210000, 210100, 210200, 210300, 210400. Không cho dùng luồng mới khi cài dở. Bước 210000 chủ động chặn gỡ số tới khi 210300 cài đủ bảo vệ liên hệ. Bước 210400 thay dữ liệu nhận diện số đã thu hồi trong bảng bảo mật mới bằng giá trị băm. Kiểm tra lại quyền, xác minh, liên kết và phiên trước khi mở lại. Đánh giá nhu cầu cập nhật gói iOS và Windows lúc ghép.
5. Nếu xảy ra bất thường, dừng luồng thay số và gửi nhạy cảm bị ảnh hưởng, đối soát từ nhật ký rồi sửa tiếp với các ràng buộc bảo vệ đang giữ. Không chuyển tài khoản thủ công, không phục hồi khóa cũ và không chạy lại giao dịch tiền. Cần duyệt độc lập trước mọi thao tác có thể làm mất dữ liệu.
