"use client";
import { useScopedMarketActions } from "./scoped-market-client";
import {openMarketPayment} from "@/lib/open-market-payment";
import { ActionFeedback } from "@/components/action-feedback";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import type { VietnamesePluginState } from "@/types/vietnamese-plugin";
import styles from "./market.module.css";

export function VietnamesePluginPanel({ initialState, onChange, paymentsAvailable = true, bankCheckout = false, monthlyPrice = "$3.99 / tháng", membershipActive = false }: { initialState: VietnamesePluginState; onChange: (state: VietnamesePluginState) => void; paymentsAvailable?: boolean; bankCheckout?: boolean; monthlyPrice?: string; membershipActive?: boolean }) {
 const { setVietnamesePlugin, vietnamesePaymentAction } = useScopedMarketActions();

  const router = useRouter();
  const [state, setState] = useState(initialState);
  const [staff, setStaff] = useState(state.staff_enabled);
  const [portable, setPortable] = useState(state.portable_enabled);
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();
  const [operation, setOperation] = useState<"save" | "remove" | "payment" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  function save(installed: boolean) {
    setOperation(installed ? "save" : "remove");
    setMessage("");
    startTransition(async () => {
      try {
        const result = await setVietnamesePlugin(installed, staff, portable);
        if (result.error) setMessage(result.error);
        else if (result.state) { setState(result.state); onChange(result.state); setMessage(installed ? "Đã lưu tùy chọn tiếng Việt." : "Đã gỡ plugin. Thuê bao sẽ dừng gia hạn vào cuối kỳ nếu có."); router.refresh(); }
      } catch { setMessage("Chưa xác nhận được thay đổi. Các tùy chọn vẫn được giữ. Kiểm tra lại trước khi thử lại."); }
      finally { setOperation(null); }
    });
  }
  function payment() {
    setOperation("payment");
    setMessage("");
    startTransition(async () => {
      try {
        const result = await vietnamesePaymentAction(state.has_subscription);
        if (result.url) openMarketPayment(result.url);
        else setMessage(result.error ?? "Không thể mở thanh toán.");
      } catch { setMessage("Không thể xác nhận thanh toán. Kiểm tra thuê bao trước khi thử lại."); }
      finally { setOperation(null); }
    });
  }
  const trial = state.trial_ends_at && Date.parse(state.trial_ends_at) > now;
  const prepaid = state.active && !trial && !state.has_subscription;
  return <section lang="vi" aria-label="Tùy chọn plugin tiếng Việt">
    <h3>Tiếng Việt cho tiệm của bạn</h3>
    <p>{membershipActive ? "Đã kích hoạt tự động theo membership của tiệm. Không cần mua riêng." : `${monthlyPrice} USD / tiệm · Dùng thử 5 ngày. Tùy chọn nhân viên và Portable đã bao gồm trong giá.`}</p>
    <p>Giao diện chủ tiệm: điều hướng, lịch hẹn, nhân viên, dịch vụ, khách hàng, bán hàng, lương và báo cáo. Tên, ghi chú và nội dung do người dùng nhập được giữ nguyên.</p>
    <p>Kích hoạt gói không tự đổi ngôn ngữ. Bạn chọn trong Settings → Language; nhân viên được mời chuyển khi mở app và có thể đổi trực tiếp từ thông báo.</p>
    <fieldset disabled={busy} className={styles.languageOptions}>
      <label><input type="checkbox" checked={staff} onChange={event => setStaff(event.target.checked)} />Cho phép nhân viên chọn Tiếng Việt cho lịch hẹn, lịch làm việc, lương và các yêu cầu với chủ tiệm.</label>
      <label><input type="checkbox" checked={portable} onChange={event => setPortable(event.target.checked)} />Áp dụng cho Portable (ứng dụng POS trên máy tính của tiệm).</label>
    </fieldset>
    {state.installed && <p>{state.paid ? "Quyền truy cập trả phí đang hoạt động." : state.active ? trial ? `Dùng thử đến ${new Date(state.trial_ends_at!).toLocaleString("vi-VN")}.` : "Plugin đang hoạt động." : "Dùng thử đã kết thúc. Đăng ký để tiếp tục sử dụng."}</p>}
    {state.installed && state.paid && trial && <p>Dùng thử đến {new Date(state.trial_ends_at!).toLocaleString("vi-VN")}.</p>}
    <p role="status">{message}</p>
    {!bankCheckout && !paymentsAvailable && !state.has_subscription && <p>Thanh toán thuê bao hiện chưa sẵn sàng. Chuyển khoản ngân hàng chưa được hỗ trợ.</p>}
    {prepaid && state.paid && <p>Bạn vẫn có quyền sử dụng đến hết kỳ đã thanh toán. Có thể đăng ký lại khi kỳ này kết thúc.</p>}
    <div className={styles.languageActions}>
      <button className={styles.primary} disabled={busy} aria-busy={busy && operation === "save"} onClick={() => save(true)}><ActionFeedback pending={busy && operation === "save"} pendingLabel="Đang lưu…">{state.installed ? "Lưu tùy chọn" : state.trial_ends_at ? "Thêm lại plugin" : "Dùng thử miễn phí 5 ngày"}</ActionFeedback></button>
      {state.installed && !membershipActive && <button className={styles.secondary} disabled={busy} aria-busy={busy && operation === "remove"} onClick={() => save(false)}><ActionFeedback pending={busy && operation === "remove"} pendingLabel="Đang gỡ…">Gỡ plugin</ActionFeedback></button>}
      {(state.has_subscription || (!bankCheckout && state.installed && !trial)) && <button className={styles.secondary} disabled={busy || (!state.has_subscription && (!paymentsAvailable || prepaid))} aria-busy={busy && operation === "payment"} onClick={payment}><ActionFeedback pending={busy && operation === "payment"} pendingLabel="Đang mở…">{state.has_subscription ? "Quản lý thuê bao" : "Đăng ký $3.99 / tháng"}</ActionFeedback></button>}
    </div>
    {!bankCheckout && !state.has_subscription && <p>Không cần thẻ để dùng thử. Hết 5 ngày, bạn có thể đăng ký thanh toán hàng tháng. Không tự động thu tiền trong thời gian dùng thử.</p>}
  </section>;
}
