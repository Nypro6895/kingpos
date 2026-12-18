# Đối chiếu 88 tình huống bảo vệ tài khoản và lịch sử khách

Ngày 17 tháng 12 năm 2026 · Chỉ triển khai cục bộ

Bảng mô tả cách xử lý theo từng tình huống trong bản audit. Các hàng bao gồm quy tắc mới, cơ chế đang có được giữ lại và trường hợp bắt buộc xét duyệt thủ công. Đây là bảng đối chiếu nghiệp vụ. Số lượt kiểm thử tự động được ghi riêng trong báo cáo bàn giao.

Trong ví dụ chuyển số, A là tài khoản đã xác minh số, B là tài khoản đang yêu cầu dùng số. Thu hồi số chỉ ảnh hưởng phương thức liên lạc hoặc đăng nhập. Việc lấy lại A phải qua quy trình phục hồi tài khoản gốc.

## A. Đăng ký và số khai trước

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| A01 | Số mới chưa có tài khoản | Xác nhận email của phiên hiện tại rồi gửi mã tới số mới. Auth chỉ ghi khi mã đúng. |
| A02 | Chỉ có số khai từ đăng ký cũ | Bỏ qua số khai trong dữ liệu đăng ký và giữ nguyên dữ liệu đã lưu của người khai. |
| A03 | Người đăng ký bỏ dở hoặc nhập nhầm | Không giữ chỗ độc quyền trước xác minh. Sửa số tại bước hoàn tất đăng ký. |
| A04 | Một người nhập số của người khác | Giới hạn lần gửi theo tài khoản và số. Người nhập sai không nhận được quyền. |
| A05 | Cùng số nhưng cách viết khác nhau | Các dạng số Mỹ dùng cùng khóa. Kiểm thử số có mã nước, sai ký tự và độ dài. Chặn chuỗi quốc tế 10 chữ số dễ lẫn với định dạng nội địa. |
| A06 | Đăng ký sau khi đặt lịch | Giữ bước lưu đúng lịch bằng đường dẫn hợp lệ. Không dùng số đăng ký làm gợi ý đặt lịch sau khi gỡ. |
| A07 | Đăng ký qua lời mời nhân viên | Kiểm tra đúng lời mời và quyền nhân viên. Chặn khớp bằng số cũ đã thu hồi. |
| A08 | Quay lại sau khi bỏ dở xác minh | Cho đổi số, bắt đầu lại và mở hỗ trợ từ bước xác minh. |
| A09 | Hai tài khoản cùng muốn xác minh số do tài khoản thứ ba đã khai | Tài khoản đầu tiên hoàn tất cả hai bước được gắn số. Hai hồ sơ khách và tài khoản khai số trước đó vẫn riêng. |

## B. Thay đổi, gỡ và chuyển số

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| B01 | Thêm số đầu tiên khi Profile trống | Mọi lần thêm mới đều cần xác minh hộp thư đã xác nhận và số mới. |
| B02 | Xác minh lại cùng số của cùng tài khoản | Đối chiếu trực tiếp Auth và phiên. Cho thử lại an toàn khi đã ghi nhưng mất phản hồi. |
| B03 | Chủ tài khoản đổi từ số cũ sang số mới | Chỉ thay số tại giao dịch xác nhận mới. Chặn khi số cũ vẫn là một phương thức MFA. |
| B04 | Gỡ số khỏi Profile | Bỏ trống và lưu yêu cầu xác minh hộp thư rồi gỡ danh tính điện thoại của chính chủ qua Auth. Bỏ hẳn trường khi sửa nội dung khác sẽ giữ số hiện tại. |
| B05 | A và B cùng một người, còn truy cập cả hai | B xác minh email, nhập mã SMS yêu cầu. A đồng ý bằng email và gỡ số. B xác minh lại cả email và số trong thời gian ưu tiên. |
| B06 | B nhận OTP số đã xác minh cho A nhưng không vào được A | B có thể gửi yêu cầu hoặc liên hệ hỗ trợ. Không có quyền đăng nhập A. Phải khôi phục A riêng nếu chủ cũ không truy cập được. |
| B07 | Nhà mạng cấp lại số cũ của A cho B | Tạm ngừng gửi thông tin nhạy cảm khi có bằng chứng nhận SMS và chờ xét. Số đổi chủ không mang theo lịch sử. |
| B08 | Người nhà hoặc nhân viên dùng chung một SIM | Các hồ sơ khách có thể dùng chung số. Mỗi số chỉ có một chủ đã xác minh. |
| B09 | B đã có số khác trước khi nhận số của A | Cho biết phải xác minh lại. Số cũ của B vẫn còn nếu xác nhận mới chưa hoàn tất. |
| B10 | A và B liên tục xác minh qua lại | Sau một lần chuyển hoàn tất, yêu cầu chuyển tiếp trong 30 ngày được đưa về hỗ trợ. Có giới hạn tần suất và thời hạn. |
| B11 | A đã mất số nhưng vẫn dùng được tài khoản | Báo mất bằng email từ phiên an toàn, dừng liên hệ, rà soát phiên và MFA, xác minh số thay thế. Có thể báo mất riêng từng số dù trùng bốn chữ số cuối. |
| B12 | Số từng có xác minh qua QR hoặc hồ sơ cũ | Bằng chứng QR cũ không thay mã Auth. Xung đột bằng chứng được giữ lại để kiểm tra riêng. |

## C. Mất quyền truy cập

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| C01 | Quên mật khẩu, còn email | Dùng khôi phục mật khẩu qua hộp thư hiện có, vẫn áp dụng MFA. |
| C02 | Mất SIM, còn mật khẩu, không bật xác thực hai lớp | Đăng nhập bằng thông tin hiện có, báo mất số và thay qua email độc lập. |
| C03 | Mất SIM dùng để xác thực hai lớp | Chọn yếu tố khác đã đăng ký, dùng mã khôi phục mở hồ sơ xét duyệt hoặc liên hệ hỗ trợ. |
| C04 | Mất SIM nhưng đã bật cả ứng dụng xác thực và SMS | Ưu tiên ứng dụng xác thực. Người dùng được chọn yếu tố còn hoạt động. |
| C05 | Mất thiết bị chứa ứng dụng xác thực | Chỉ đề nghị SMS khi còn phương thức đã đăng ký và kênh này an toàn. |
| C06 | Mất quyền vào hộp thư, còn nhớ mật khẩu | Giữ phiên an toàn, khôi phục hộp thư hoặc yêu cầu hỗ trợ xác minh kênh mới. |
| C07 | Quên mật khẩu, mất email, chỉ còn số | Chỉ sở hữu SIM không đủ để đặt mật khẩu hay nhận tài khoản. |
| C08 | Quên cả địa chỉ email đăng nhập | Không hiện email từ số. Cho nhập mã khôi phục kèm thông tin nhận dạng hoặc gửi yêu cầu. |
| C09 | Mất cả email và SIM, còn mã khôi phục | Mã khôi phục còn hiệu lực chỉ dùng một lần để mở hồ sơ. Cần kênh liên hệ mới an toàn. |
| C10 | Mất email, SIM, mật khẩu và mã khôi phục | Chuyển hỗ trợ xác minh độc lập. Giữ khóa nếu thiếu bằng chứng. |
| C11 | Còn một phiên đăng nhập an toàn trên thiết bị khác | Dùng phiên tin cậy kiểm tra thiết bị, thu hồi phiên khác và bảo vệ tài khoản trước khi đăng xuất. |
| C12 | Mã khôi phục sai, đã dùng hoặc bị thu hồi | Mã sai, trùng bằng chứng, đã dùng hoặc bị thu hồi không cấp quyền. Trả lời chung để bảo mật. |
| C13 | Dùng số cũ, số đổi chủ hoặc số trùng để tìm lại tài khoản | Đối chiếu mã và thông tin trên toàn bộ ứng viên. Chỉ chấp nhận đúng một kết quả rồi khóa và kiểm tra lại. |
| C14 | Chỉ còn email hoặc số dự phòng trong cài đặt | Kênh dự phòng chỉ là thông tin liên hệ cho đến khi được chứng minh độc lập. |
| C15 | Email nhận liên kết khôi phục chậm, sai hoặc đã hết hạn | Dùng luồng gửi lại của nhà cung cấp. Liên kết sai hay quá hạn không thay phiên hợp lệ. |
| C16 | Không còn bất kỳ hộp thư nào để nhận trả lời | Khôi phục hoặc tạo một hộp thư liên lạc an toàn rồi cung cấp chứng cứ riêng. |
| C17 | Tạo B vì mất A, rồi muốn lấy lại dữ liệu A | Phải phục hồi tài khoản gốc. Tạo tài khoản khác không di chuyển tài sản. |

## D. Chiếm quyền và tranh chấp

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| D01 | SIM bị đổi trái phép, chuyển mạng hoặc chuyển tiếp SMS | Báo mất hoặc phản đối sẽ dừng chuyển, chặn SMS và vô hiệu hóa đường dẫn cũ trong phạm vi bảo vệ. |
| D02 | Điện thoại bị lấy khi đang mở khóa | Thu hồi phiên và thiết bị tin cậy từ thiết bị an toàn. Không thể xóa dữ liệu ngoại tuyến từ xa bằng việc đổi số. |
| D03 | Email bị chiếm nhưng người dùng còn SIM | Bảo vệ hộp thư, mở hồ sơ khẩn và kiểm tra các phiên. Báo cáo chưa xác minh không tự chuyển quyền. |
| D04 | Phiên bị chiếm rồi thêm số đầu tiên | Mã email có mục đích riêng cả ở lần đầu. Ràng buộc phiên, chủ tài khoản và số đích. |
| D05 | Kẻ gian biết tên, số, lịch hẹn hoặc mã nhân viên | Tên, số, thông tin salon và lịch hẹn không cấp quyền phục hồi. |
| D06 | Khôi phục qua nhân viên hỗ trợ | Hồ sơ đã duyệt, xác minh liên hệ, bằng chứng độc lập, quyền quản trị và MFA mới được xử lý lệnh giữ số. Có nhật ký. |
| D07 | Chủ cũ phản đối hoặc hai người cùng tự nhận là chủ | Phản đối dừng yêu cầu. Đóng lệnh giữ không chuyển số hay cấp quyền đăng nhập. |
| D08 | A không nhận được cảnh báo khi số bị gỡ | Ghi cảnh báo trong ứng dụng và hàng đợi email độc lập. Có thử lại, không tiết lộ hai bên. |

## E. Hồ sơ tại quầy

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| E01 | Khách lần đầu chỉ nhập tên và số | Tạo khách được phục vụ tại salon. Không tạo chủ số Auth từ tên và số. |
| E02 | Hai hồ sơ đã thuộc hai tài khoản riêng | Giữ riêng hai mã khách. Cho chọn tại quầy hoặc thêm khách mới. |
| E03 | Nhiều người chưa có tài khoản dùng chung số | Khi có nhiều kết quả, khách chọn rõ hồ sơ hoặc tiếp tục như người mới. |
| E04 | Một chủ đã xác lập và còn hồ sơ chưa liên kết | Xác minh số không nhận thêm hồ sơ chưa có chủ. |
| E05 | Nhiều chủ khác nhau và có thêm hồ sơ chưa liên kết | Không gom nhóm theo số. Trường hợp quá nhiều kết quả cần quầy kiểm tra. |
| E06 | Khách chưa liên kết nhưng lịch hẹn đã thuộc tài khoản | Chặn liên kết khi lịch hẹn hay bằng chứng đã thuộc tài khoản khác. |
| E07 | Người mới được cấp số trùng khách cũ chưa liên kết | Cho tạo hồ sơ riêng và giữ nguyên các phiếu trước ngày đổi chủ. |
| E08 | Đổi hoặc bỏ số với hồ sơ ở nhiều salon | Giữ số liên hệ từng salon. Không đồng loạt sửa dữ liệu khi đổi Profile. |
| E09 | Hai người cùng số đang được phục vụ | Giữ từng lượt và yêu cầu riêng, thử lại cùng yêu cầu không tạo thêm khách. |
| E10 | Check-in nhầm khách hoặc đã báo sai danh tính | Giữ quy trình báo sai danh tính và xác nhận tại quầy. Không tự sửa hàng loạt. |
| E11 | Quét QR cá nhân hoặc nhận lịch sử qua mã | QR cá nhân dùng hồ sơ đã liên kết hoặc tạo riêng. Mã nhận khách chỉ xử lý đúng bản ghi đủ điều kiện. |
| E12 | Khách không có số, số quốc tế hoặc số nhập sai | Giữ luồng khách không số. Từ chối số không hợp lệ khi dùng luồng cần số. |

## F. Lịch hẹn, tiền cọc và quyền lợi

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| F01 | Đặt lịch khi chưa đăng nhập, sau đó tạo tài khoản | Đường dẫn hợp lệ chỉ được lưu lịch được chỉ định. |
| F02 | SMS hẹn lịch hoặc liên kết quản lý còn chờ gửi | Kiểm tra lại người nhận khi xếp hàng và ngay trước khi gửi. Không gửi lại tự động nếu chưa biết kết quả. |
| F03 | Liên kết quản lý đã gửi trước khi đổi số | Thu hồi đường dẫn cũ trên các lịch liên quan. Cho cấp lại qua email đã lưu và đủ điều kiện. |
| F04 | Lịch sắp tới hoặc đã có cọc | Chỉ thay khóa đường dẫn, giữ cọc, lịch, phiên bản và bằng chứng đặt lại ngày. |
| F05 | Nhận hồ sơ có phiếu đã đóng | Giữ mã khách và chủ lịch sử đã đóng. Không cấp lịch sử bằng xác minh số. |
| F06 | Khách đang dùng điểm hoặc thanh toán | Không chạm sổ điểm hay phát sinh chuyển đổi khi chỉ đổi khóa liên kết. |
| F07 | Mất tài khoản có điểm hoặc thẻ quà tặng | Khôi phục tài khoản gốc. Số mới không mang theo điểm, quà tặng hay quyền sử dụng. |
| F08 | Số khách và số liên hệ đặt lịch của người khác trùng nhau | Khi chủ lịch khác chủ hồ sơ, dừng SMS nhạy cảm. |

## G. Quyền vận hành salon

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| G01 | Chủ duy nhất mất tài khoản | Khôi phục chính chủ riêng và đánh giá quyền salon độc lập. |
| G02 | Salon có đồng chủ, một người mất tài khoản | Giữ quyền hiện có của đồng chủ. Thay số không thêm hoặc xóa quyền. |
| G03 | Mất tài khoản quản trị hoặc người phụ trách thanh toán | Không thay thông tin thanh toán, tư cách quản trị hay quyền giải ngân. |
| G04 | Số cá nhân trùng số công khai của salon | Giữ số công khai của salon và quy trình xác minh kinh doanh độc lập. |
| G05 | Người mới nhận số của nhân viên cũ | Thu hồi lời mời nhắm số cũ và chặn tìm nhân viên bằng số đã thay chủ. Chấp nhận lời mời mới đủ điều kiện. |
| G06 | Mất máy POS, iPad dùng chung hoặc phiên đăng nhập trên thiết bị khác | Hướng dẫn thu hồi phiên và thiết bị tin cậy. Thiết bị quầy ghép nối vẫn cần xử lý riêng. |

## H. Vòng đời tài khoản

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| H01 | Tài khoản bị tạm ngưng hoặc vô hiệu | Không cho tài khoản bị hạn chế thực hiện thao tác nhạy cảm qua quy trình mới. |
| H02 | Đang chờ xóa nhưng chủ muốn hủy | Dùng luồng hủy trước hạn với xác thực hiện có. |
| H03 | Mất mật khẩu hoặc MFA trong thời gian chờ xóa | Ưu tiên hồ sơ khẩn trước hạn. Yêu cầu hỗ trợ không tự hoãn xóa hoặc bỏ qua MFA. |
| H04 | Đã bắt đầu xóa cuối hoặc đã ẩn danh | Không khôi phục dữ liệu đã ẩn danh. Giữ dấu đối chiếu riêng cho số tranh chấp mất chủ. |
| H05 | Chấm dứt việc làm, bán salon hoặc đổi người đại diện | Giữ quy trình thay đổi quyền salon và người đại diện tách biệt. |
| H06 | Chủ qua đời hoặc không thể tự thực hiện khôi phục | Hỗ trợ xét tư cách đại diện riêng, không tự trao tài khoản cá nhân. |

## I. Lỗi dịch vụ và truy cập đồng thời

| Mã | Trường hợp | Xử lý |
| --- | --- | --- |
| I01 | OTP sai, hết hạn, gửi lại hoặc nhập quá số lần | Mã hết hạn, sai mục đích hoặc quá số lần bị từ chối. Mã gửi lại thay thế yêu cầu cũ cùng loại. |
| I02 | Không gửi được mã, SMS tắt hoặc mạng gián đoạn | Tách lỗi dịch vụ khỏi xung đột. Giữ liên kết trước đó khi chưa xác nhận thành công. |
| I03 | Đăng xuất, đổi tài khoản hoặc hết phiên giữa hai bước | Kiểm tra phiên và trạng thái trước bước cuối. Không ghi cookie từ phản hồi mang tài khoản khác. |
| I04 | Hai tài khoản cùng xác minh hoặc mã tới không đúng thứ tự | Khóa giao dịch theo số, kiểm tra lại chủ số và thời điểm phát mã. Chỉ một bên được hoàn tất. |
| I05 | Auth thành công, cập nhật Profile hoặc liên kết khách thất bại | Auth, Profile và bằng chứng hiện hành ghi cùng giao dịch. Nếu mất phản hồi thì đọc lại Auth và hoàn tất phần còn thiếu. |
| I06 | Gỡ khỏi A xong nhưng gắn sang B thất bại | Nếu A đã chủ động gỡ, B có 24 giờ ưu tiên để xác minh lại. Hết hạn không tự gắn hoặc tự khôi phục liên kết. |
| I07 | Mã cũ, ảnh QR, mã từ mục đích khác hoặc yêu cầu gửi lặp | Mã yêu cầu tách khỏi OTP đăng nhập, mã email và QR. Thử lại không tự chuyển quyền. |
| I08 | Chỉ sửa trang Profile | Kiểm tra ở máy chủ, cơ sở dữ liệu và tác vụ nền. Phiên bản cũ thiếu bước xác minh sẽ bị chặn. |
| I09 | Yêu cầu đang chờ thì A đổi số, hủy, bị khóa hoặc báo mất | Kiểm tra lại yêu cầu và chủ số tại lúc ghi. Hủy, đổi số, khóa hoặc phản đối không cho hoàn tất yêu cầu cũ. |
| I10 | Thông báo bị lỗi hoặc gửi tới thiết bị không còn an toàn | Không ghi mã hay danh tính đối phương trong cảnh báo. Xem lại tại cài đặt và liên hệ hỗ trợ từ kênh khác. |

## Đọc kết quả theo từng nhóm

- Nhóm A, B và I dùng kiểm thử mã xác minh, phiên, Auth và PostgREST chạy trong môi trường cô lập.
- Nhóm C, D, G và H có cả nhánh tự phục hồi, nhánh chờ người có thẩm quyền và nhánh từ chối. Các tổ hợp mất kênh trong bảng audit được xử lý theo các điều kiện đó. Một SIM hoặc kênh mới tự khai không đủ chứng minh quyền.
- Nhóm E và F được kiểm tra trong PostgreSQL cô lập, trình duyệt và mô phỏng tác vụ gửi. Không giao dịch với nhà cung cấp thực.
- Cần nghiệm thu thiết bị và cài đặt dịch vụ thật trước khi phát hành. Các tình huống cần nhân viên xác minh danh tính không được tự động phê duyệt bằng kiểm thử.
