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
