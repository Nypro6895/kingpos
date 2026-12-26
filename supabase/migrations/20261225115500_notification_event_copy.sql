begin;

-- Only use this for short, structured labels. Message bodies, notes, contact
-- fields, credentials and arbitrary notification titles are never labels.
create function public.notification_preview_label(p_value text, p_limit integer)
returns text language plpgsql immutable strict set search_path=pg_catalog as $$
declare
  label text;
begin
  if p_limit < 1 or char_length(p_value) > 512 then return null; end if;
  label := btrim(regexp_replace(translate(p_value,
    U&'\200B\200E\200F\202A\202B\202C\202D\202E\2066\2067\2068\2069\FEFF',''),
    '[[:cntrl:][:space:]]+', ' ', 'g'));
  -- Check the WHOLE value before truncation. Reject contact/URL, money,
  -- code-like and phone-like values even in a name entered by a guest.
  if label = '' or label ~* '[@$€£¥₫]|https?://|www[.]|[0-9][.,][0-9]{2}|\m(USD|VND|OTP|PIN)\M'
     or length(regexp_replace(label, '[^[:digit:]]', '', 'g')) >= 4 then
    return null;
  end if;
  return case when char_length(label) > p_limit then rtrim(left(label,p_limit-1))||'…' else label end;
end $$;
revoke all on function public.notification_preview_label(text,integer) from public,anon,authenticated,service_role;

-- Called after the delivery permission/relevance checks and recipient-specific
-- projection. Do not expose this helper as a client RPC. Unknown events and
-- unsupported preview modes are private by default, including older rows.
create function public.notification_event_copy(
  n public.app_notifications, p_vi boolean, p_mode text, p_amounts boolean
) returns jsonb language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare
  vi boolean := coalesce(p_vi,false);
  detailed boolean := p_mode='detail';
  amounts boolean := coalesce(p_amounts,false);
  notice_type text := n.notification_type;
  fallback jsonb := jsonb_build_object('title','Reylumi','body',
    case when vi then 'Bạn có thông báo mới.' else 'You have a new notification.' end);
  headline text;
  message text;
  salon text;
  customer_label text;
  service_label text;
  staff_label text;
  chair_label text;
  notice_source_id uuid;
  amount numeric;
  points bigint;
  work_day date;
  day_label text;
  day_format text := case when vi then 'DD/MM' else 'Mon DD' end;
  event_kind text;
  values_after jsonb;
  ticket text;
  figures text;
begin
  if p_mode is null or p_mode not in ('compact','detail') then return fallback; end if;
  if n.salon_id is not null then
    select public.notification_preview_label(l.name,32) into salon
    from public.locations l where l.id=n.salon_id;
  end if;
  -- Event sources use prefix:uuid[:...]. A malformed/old key may lose
  -- secondary detail, never block the worker or pull in an unrelated row.
  if split_part(n.event_key,':',2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    notice_source_id := split_part(n.event_key,':',2)::uuid;
  end if;

  case notice_type
  when 'salon_check_in' then
    if n.recipient_kind='customer' then
      headline := case when vi then 'Bạn đã check-in' else 'You’re checked in' end;
      message := case when vi then 'Tiệm đã ghi nhận bạn đến.' else 'Your arrival was recorded.' end;
    else
      -- Check-in assignments can change independently from the booking.
      -- Only an active assignee may see a name in a Staff arrival alert.
      if notice_source_id is not null and n.event_key in (
          'check-in:'||notice_source_id::text||':'||n.recipient_user_id::text,
          'check-in-manager:'||notice_source_id::text||':'||n.recipient_user_id::text) then
        select case when detailed then public.notification_preview_label(c.name,22) end,
          case when n.recipient_kind='owner_manager' then
            (select case count(*) when 0 then null when 1 then min(a.person)
                else count(*)::text||case when vi then ' thợ' else ' techs' end end
             from (select distinct al.staff_id, public.notification_preview_label(al.staff_name,18) person
               from public.appointment_visit_assignments(v.id) al where al.staff_id is not null) a)
          end
        into customer_label,staff_label
        from public.customer_visits v join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id
        where v.id=notice_source_id and v.salon_id=n.salon_id and v.status in ('waiting','in_service','checkout')
          and (n.recipient_kind='owner_manager' or (n.recipient_kind='staff' and exists(
            select 1 from public.appointment_visit_assignments(v.id) a
            where public.financial_input_staff_recipient(v.salon_id,a.staff_id)=n.recipient_user_id)));
      end if;
      headline := case when n.recipient_kind='staff' then case when vi then 'Khách của bạn đã đến' else 'Your client has arrived' end
                       else case when vi then 'Khách đã đến' else 'Client checked in' end end;
      message := nullif(concat_ws(' · ',customer_label,staff_label),'');
    end if;
  when 'check_in_identity_confirmation' then
    headline := case when vi then 'Bạn đang check-in?' else 'Are you checking in?' end;
    message := case when vi then 'Xác nhận hoặc từ chối yêu cầu.' else 'Confirm or decline this request.' end;
  when 'service_ready' then
    select case when r.chair ~ '^[[:alnum:]]{1,4}$' then public.notification_preview_label(r.chair,4) end,
           case when detailed then public.notification_preview_label(s.display_name,22) end
    into chair_label,staff_label
    from public.personal_qr_ready r
    join public.customer_visits v on v.id=r.visit_id and v.salon_id=r.salon_id
    join public.customers c on c.id=v.customer_id and c.location_id=r.salon_id and c.customer_user_id=n.recipient_user_id
    left join public.staff s on s.id=r.staff_id and s.salon_id=r.salon_id and s.is_active
    where r.request_id=notice_source_id and r.salon_id=n.salon_id and n.event_key='personal-ready:'||notice_source_id::text
      and n.recipient_kind='customer' and v.status in ('waiting','in_service');
    if not found then
      headline := case when vi then 'Cập nhật lượt đến tiệm' else 'Visit update' end;
    else
      headline := concat_ws(' · ',case when vi then 'Đến lượt bạn' else 'It’s your turn' end,
        case when chair_label is not null then (case when vi then 'Ghế ' else 'Chair ' end)||chair_label end);
      message := case when staff_label is not null then staff_label||case when vi then ' đang chờ bạn.' else ' is ready for you.' end end;
    end if;
  when 'service_relay_offer' then
    select case when detailed then public.notification_preview_label(c.name,22) end,
           case when detailed then public.notification_preview_label(sv.name,28) end,
           case when amounts then sv.base_price end
    into customer_label,service_label,amount
    from public.service_relay_offers o
    join public.customer_visits v on v.id=o.visit_id and v.salon_id=n.salon_id
    left join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id
    left join public.services sv on sv.id=o.requested_service_id and sv.salon_id=v.salon_id
    where o.id=notice_source_id and n.event_key='service-relay:'||notice_source_id::text
      and n.recipient_kind='staff' and o.status='offered' and o.expires_at>now()
      and public.financial_input_staff_recipient(v.salon_id,o.staff_id)=n.recipient_user_id;
    if not found then return fallback; end if;
    headline := case when vi then 'Có khách chờ bạn nhận' else 'New customer offer' end;
    message := nullif(concat_ws(' · ',customer_label,service_label,
      case when amount is not null then public.financial_notice_money(to_jsonb(amount)) end),'');
    message := coalesce(message,case when vi then 'Bạn có thể nhận hoặc từ chối.' else 'Accept or decline the offer.' end);

  when 'payment_receipt' then
    headline := case when vi then 'Đã có biên nhận' else 'Your receipt is ready' end;
    message := case when vi then 'Xem chi tiết thanh toán trong ứng dụng.' else 'Payment details are in the app.' end;
  when 'ticket_recorded','financial_input_updated','payroll_settings_configured' then
    -- Do not reuse the owner's ticket total in the employee projection,
    -- even when one person holds both roles or an old notice was re-routed.
    if n.recipient_kind='staff' and split_part(n.event_key,':',1) in ('financial-input','financial-input-owner') then
      select es.kind,es.business_date,es.after_values into event_kind,work_day,values_after
      from public.financial_input_event_staff es
      where es.event_id=notice_source_id and es.salon_id=n.salon_id
        and public.financial_input_staff_recipient(es.salon_id,es.staff_id)=n.recipient_user_id
        and (split_part(n.event_key,':',1)='financial-input-owner' or split_part(n.event_key,':',3)=es.staff_id::text)
      order by es.staff_id limit 1;
    elsif n.recipient_kind='owner_manager' and n.event_key='financial-input-owner:'||notice_source_id::text||':'||n.recipient_user_id::text then
      select e.kind,e.business_date,e.after_values into event_kind,work_day,values_after
      from public.financial_input_events e
      where e.id=notice_source_id and e.salon_id=n.salon_id and e.kind='ticket'
        and exists(select 1 from public.financial_input_ticket_owners(e.salon_id) o where o.user_id=n.recipient_user_id);
    end if;
    ticket := case when values_after->>'ticket_number' ~ '^[0-9]{1,8}$' then ' #'||(values_after->>'ticket_number') else '' end;
    headline := case
      when notice_type='ticket_recorded' then case when vi then 'Đã ghi nhận ticket'||ticket else 'Ticket'||ticket||' recorded' end
      when notice_type='payroll_settings_configured' then case when vi then 'Đã lưu cách tính lương' else 'Pay settings saved' end
      when event_kind='ticket' then case when vi then 'Đã sửa ticket'||ticket else 'Ticket'||ticket||' updated' end
      when event_kind='staff_day' then case when vi then 'Thu nhập ngày đã đổi' else 'Daily income updated' end
      when event_kind='daily_report' then case when vi then 'Báo cáo ngày đã đổi' else 'Daily report updated' end
      when event_kind='payroll_settings' then case when vi then 'Đã đổi cách tính lương' else 'Pay settings updated' end
      else case when vi then 'Thu nhập đã cập nhật' else 'Income updated' end end;
    if amounts and event_kind in ('ticket','staff_day') then
      figures := nullif(concat_ws(' · ',
        case when jsonb_typeof(values_after->'service_total')='number' then
          (case when vi then 'Dịch vụ ' else 'Services ' end)||public.financial_notice_money(values_after->'service_total') end,
        case when jsonb_typeof(values_after->'tip_amount')='number' then
          (case when vi then 'Tip ' else 'Tips ' end)||public.financial_notice_money(values_after->'tip_amount') end),'');
    end if;
    message := nullif(concat_ws(' · ',to_char(work_day,day_format),figures),'');
  when 'daily_report_difference' then
    -- The relevance guard has already checked the owner's access and exact
    -- snapshot. Re-use canonical totals instead of parsing a stored title.
    if n.recipient_kind='owner_manager' and notice_source_id=n.salon_id
       and split_part(n.event_key,':',3) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and split_part(n.event_key,':',5)=n.recipient_user_id::text
       and public.lifecycle_user_is_salon_owner(n.salon_id,n.recipient_user_id,false) then
      begin
        work_day := split_part(n.event_key,':',3)::date;
        amount := (public.notification_daily_difference_facts(n.salon_id,work_day)->>'serviceDifference')::numeric;
      exception when invalid_datetime_format or datetime_field_overflow then work_day:=null;
      end;
    end if;
    headline := case when amount<0 then case when vi then 'Thu thiếu' else 'Daily report short' end
                     when amount>0 then case when vi then 'Thu dư' else 'Daily report over' end
                     else case when vi then 'Chênh lệch cuối ngày' else 'Daily report difference' end end;
    headline := concat_ws(' · ',headline,to_char(work_day,day_format));
    message := case when amounts and amount<>0 then public.financial_notice_money(to_jsonb(abs(amount)))
                  else case when vi then 'Cần đối chiếu báo cáo.' else 'Review the daily closing.' end end;
  when 'payroll_updated','payroll_adjusted' then
    if n.recipient_kind='staff' and notice_type='payroll_adjusted' and n.event_key='payroll-adjustment:'||notice_source_id::text then
      select b.period_start,case when amounts then a.delta_amount end into work_day,amount
      from public.payroll_owner_adjustments a join public.payroll_period_bases b on b.id=a.base_id and b.salon_id=a.salon_id
      where a.id=notice_source_id and a.salon_id=n.salon_id and public.financial_input_staff_recipient(a.salon_id,a.staff_id)=n.recipient_user_id;
    elsif n.recipient_kind='staff' and notice_type='payroll_updated' and n.event_key='payroll-live:'||notice_source_id::text then
      select h.period_start into work_day from public.payroll_live_change_history h
      where h.id=notice_source_id and h.salon_id=n.salon_id and public.financial_input_staff_recipient(h.salon_id,h.staff_id)=n.recipient_user_id;
    end if;
    headline := case when notice_type='payroll_adjusted' then case when vi then 'Lương đã điều chỉnh' else 'Pay adjusted' end
                     else case when vi then 'Kỳ lương đã cập nhật' else 'Pay period updated' end end;
    day_label := case when work_day is not null then (case when vi then 'Kỳ từ ' else 'Period from ' end)||to_char(work_day,day_format) end;
    message := nullif(concat_ws(' · ',day_label,case when amount is not null then
       case when amount>0 then '+' else '' end||public.financial_notice_money(to_jsonb(amount)) end),'');

  when 'reward_confirmation_requested' then
    headline := case when vi then 'Xác nhận dùng ưu đãi?' else 'Use your reward?' end;
    message := case when vi then 'Bạn có thể đồng ý hoặc từ chối.' else 'Review the offer before confirming.' end;
  when 'reward_suggested' then
    headline := case when vi then 'Bạn có ưu đãi mới' else 'Reward available' end;
    message := case when vi then 'Ưu đãi có thể áp dụng cho lượt này.' else 'This visit may qualify.' end;
  when 'reward_confirmed' then
    headline := case when vi then 'Đã xác nhận ưu đãi' else 'Reward confirmed' end;
    message := case when vi then 'Chỉ áp dụng khi thanh toán đủ điều kiện.' else 'Applies only to a qualifying payment.' end;
  when 'reward_points_earned','reward_redeemed' then
    if detailed and n.recipient_kind='customer' and n.event_key=notice_type||':'||notice_source_id::text then
      select abs(l.delta::bigint) into points from public.reward_ledger l
      where l.id=notice_source_id and l.salon_id=n.salon_id and l.user_id=n.recipient_user_id
        and l.ticket_id is not null and ((notice_type='reward_points_earned' and l.delta>0) or (notice_type='reward_redeemed' and l.delta<0));
    end if;
    headline := case when notice_type='reward_points_earned' then case when vi then 'Đã cộng điểm' else 'Points earned' end
                     else case when vi then 'Đã dùng điểm' else 'Points redeemed' end end;
    message := case when points is not null then points::text||case when vi then ' điểm' when points=1 then ' point' else ' points' end
                    else case when vi then 'Đã cập nhật ví điểm.' else 'Your rewards activity was updated.' end end;
  when 'gift_claimed','gift_received' then
    headline := case when notice_type='gift_claimed' then case when vi then 'Đã thêm thẻ vào ví' else 'Gift card added to wallet' end
                     else case when vi then 'Bạn có thẻ quà tặng' else 'Gift card received' end end;
    if amounts and n.recipient_kind='customer' then
      select g.balance::numeric/100 into amount from public.gift_cards g
      where g.id=notice_source_id and g.salon_id=n.salon_id and g.status='active' and g.owner_id=n.recipient_user_id
        and n.event_key=notice_type||':'||g.id::text||':'||g.generation::text||':'||g.owner_id::text;
    end if;
    message := case when amount is not null then (case when vi then 'Số dư ' else 'Balance ' end)||public.financial_notice_money(to_jsonb(amount))
                    else case when vi then 'Xem thẻ quà tặng trong ví.' else 'View the card in your wallet.' end end;

  when 'owner_transfer_invite' then
    headline := case when vi then 'Lời mời làm chủ tiệm' else 'Salon ownership invitation' end;
    message := case when vi then 'Lời mời đang chờ bạn xem xét.' else 'An invitation is waiting for review.' end;
  when 'owner_transfer_accepted' then
    headline := case when vi then 'Đã có người nhận quyền chủ tiệm' else 'Ownership invitation accepted' end;
  when 'beauty_salon_publication_request' then
    headline := case when vi then 'Ảnh chờ tiệm duyệt' else 'Post awaiting approval' end;
    message := case when vi then 'Tiệm được gắn thẻ trong bài trước và sau.' else 'Your salon was tagged in a before-and-after post.' end;
  when 'post_comment_created' then
    headline := case when n.title='New reply to your comment' then case when vi then 'Có trả lời bình luận' else 'New reply to your comment' end
                     else case when vi then 'Có bình luận mới' else 'New comment' end end;
    message := case when vi then 'Xem cuộc trò chuyện trong bài viết.' else 'View the conversation on the post.' end;
  when 'forum_reply' then
    headline := case when vi then 'Diễn đàn có phản hồi mới' else 'New discussion reply' end;
    message := case when vi then 'Chủ đề bạn theo dõi có phản hồi.' else 'Someone replied to a topic you follow.' end;
  when 'followed_post_digest' then
    headline := case when vi then 'Bài viết mới' else 'New posts' end;
    message := case when vi then 'Từ hồ sơ bạn đang theo dõi.' else 'From a profile you follow.' end;
  when 'profile_followed' then
    headline := case when vi then 'Có người theo dõi mới' else 'New follower' end;
    message := case when vi then 'Hồ sơ công khai có thêm người theo dõi.' else 'Someone followed your public profile.' end;
  when 'visit_experience_reply' then
    headline := case when split_part(n.event_key,':',1)='visit-identity-resolution'
                  then case when vi then 'Đã xem xét báo cáo lượt' else 'Visit report reviewed' end
                  else case when vi then 'Tiệm đã phản hồi' else 'The salon responded' end end;
    message := case when vi then 'Bạn có cập nhật về lượt đến tiệm.' else 'Your visit feedback has an update.' end;
  when 'visit_experience_issue' then
    headline := case when split_part(n.event_key,':',1)='visit-identity-report'
                     then case when vi then 'Cần kiểm tra lượt đến' else 'Unrecognized visit reported' end
                     when n.title='A customer shared a good experience'
                     then case when vi then 'Khách khen dịch vụ' else 'Positive customer feedback' end
                     else case when vi then 'Khách gửi góp ý' else 'New customer feedback' end end;
    message := case when vi then 'Có phản hồi mới cần xem xét.' else 'A customer shared feedback for review.' end;

  when 'support_reply' then
    headline := case when vi then 'Hỗ trợ đã trả lời' else 'Support replied' end;
    message := case when vi then 'Bạn có phản hồi mới trong yêu cầu hỗ trợ.' else 'Your support request has a new reply.' end;
  when 'support_case' then
    headline := case when n.title='Support needs more information'
                     then case when vi then 'Hỗ trợ cần thêm thông tin' else 'Support needs more information' end
                     else case when vi then 'Yêu cầu hỗ trợ đã cập nhật' else 'Support request updated' end end;
    message := case when vi then 'Xem trạng thái yêu cầu trong ứng dụng.' else 'View your request status in the app.' end;
  when 'review_receipt' then
    headline := case when vi then 'Đã nhận yêu cầu' else 'Request received' end;
    message := case when vi then 'Hồ sơ đang chờ xem xét.' else 'Your request is awaiting review.' end;
  when 'review_decision' then
    headline := case when vi then 'Đã có kết quả xem xét' else 'Review completed' end;
    message := case when vi then 'Đã có cập nhật trong hồ sơ.' else 'Your case has an update.' end;
  when 'review_information' then
    headline := case when vi then 'Cần bổ sung thông tin' else 'More information needed' end;
    message := case when vi then 'Hỗ trợ Reylumi đang chờ phản hồi.' else 'Reylumi support is waiting for your reply.' end;
  when 'admin_message' then
    headline := case when vi then 'Tin mới từ Reylumi' else 'Message from Reylumi' end;
    message := case when vi then 'Bạn có tin nhắn mới trong ứng dụng.' else 'You have a message in your inbox.' end;

  when 'login_alert','security_account_changed','security_two_factor_changed','security_password_changed' then
    if notice_type='login_alert' then
      headline := case when vi then 'Có đăng nhập mới' else 'New sign-in' end;
    elsif notice_type='security_two_factor_changed' then
      headline := case n.title
        when 'Two-step verification was turned on' then case when vi then 'Đã bật xác minh 2 bước' else 'Two-step verification on' end
        when 'Two-step verification was turned off' then case when vi then 'Đã tắt xác minh 2 bước' else 'Two-step verification off' end
        when 'Phone verification was turned on' then case when vi then 'Đã bật xác minh điện thoại' else 'Phone verification on' end
        when 'New recovery codes were created' then case when vi then 'Đã tạo mã khôi phục mới' else 'Recovery codes updated' end
        else case when vi then 'Xác minh 2 bước đã đổi' else 'Two-step verification changed' end end;
    else
      -- Match only the producer's known codes and constant copy. Never echo
      -- phone/email, recovery codes or a free-form support response.
      headline := case n.title
        when 'Password changed' then case when vi then 'Mật khẩu đã thay đổi' else 'Password changed' end
        when 'Email address changed' then case when vi then 'Đã đổi email' else 'Email address changed' end
        when 'Phone number changed' then case when vi then 'Đã đổi số điện thoại' else 'Phone number changed' end
        when 'Account phone removed' then case when vi then 'Đã gỡ số điện thoại' else 'Account phone removed' end
        when 'Account phone replaced' then case when vi then 'Đã đổi số điện thoại' else 'Account phone replaced' end
        when 'Account phone verified' then case when vi then 'Đã xác minh số điện thoại' else 'Account phone verified' end
        when 'A phone release was requested' then case when vi then 'Có yêu cầu gỡ số điện thoại' else 'Phone release requested' end
        when 'Phone ready for fresh verification' then case when vi then 'Cần xác minh lại số điện thoại' else 'Phone ready for verification' end
        else case when split_part(n.event_key,':',1)='phone-security' then case when vi then 'Cập nhật bảo mật điện thoại' else 'Phone security update' end
                  else case when vi then 'Bảo mật tài khoản đã đổi' else 'Account security changed' end end end;
    end if;
    message := case when vi then 'Nếu không phải bạn, hãy kiểm tra bảo mật.' else 'If this wasn’t you, review your security settings.' end;
  when 'support_account_secured' then
    headline := case when vi then 'Đã bảo vệ tài khoản' else 'Account secured' end;
    message := case when vi then 'Có cập nhật từ bộ phận hỗ trợ.' else 'Support updated your account security.' end;
  when 'support_account_status_updated' then
    headline := case when vi then 'Tài khoản có thay đổi' else 'Account status changed' end;
    message := case when vi then 'Xem trạng thái trong ứng dụng.' else 'Review your account status in the app.' end;
  when 'security_portable_pair_temporary_lock' then
    headline := case when vi then 'POS bị khóa 15 phút' else 'POS locked for 15 minutes' end;
    message := case when vi then 'Tạm khóa đăng nhập mới.' else 'New sign-ins are temporarily blocked.' end;
  when 'security_portable_pair_permanent_lock' then
    headline := case when vi then 'Mã POS đã bị khóa' else 'POS ID permanently locked' end;
    message := case when vi then 'Khóa vĩnh viễn. Đã đăng xuất các phiên.' else 'Both sessions were signed out.' end;
  when 'campaign_credits' then
    headline := case split_part(n.event_key,':',2)
      when 'low' then case when vi then 'Sắp hết tín dụng' else 'Ad credits running low' end
      when 'ad-low' then case when vi then 'Sắp chạm hạn mức' else 'Ad nearing its credit limit' end
      when 'paid' then case when vi then 'Đã nạp tín dụng tự động' else 'Ad credits added automatically' end
      when 'failed' then case when vi then 'Cần kiểm tra thanh toán' else 'Automatic purchase needs attention' end
      when 'monthly' then case when vi then 'Đã đạt hạn mức tháng' else 'Monthly credit limit reached' end
      else case when vi then 'Tín dụng quảng cáo đã đổi' else 'Ad credits updated' end end;
    message := case when vi then 'Xem tín dụng trong Chiến dịch.' else 'Review credits in Campaigns.' end;
  when 'campaign_pause_reminder' then
    headline := case split_part(n.event_key,':',4)
      when '24' then case when vi then 'Đã tạm dừng 24 giờ' else 'Ad paused for 24 hours' end
      when '168' then case when vi then 'Đã tạm dừng 7 ngày' else 'Ad paused for 7 days' end
      else case when vi then 'Quảng cáo đang tạm dừng' else 'Campaign still paused' end end;
    message := case when vi then 'Quảng cáo chưa chạy lại.' else 'Your ad stays paused until you resume it.' end;
  else return fallback;
  end case;

  return jsonb_build_object('title',left(headline,160),'body',left(coalesce(
    nullif(concat_ws(' · ',message,salon),''),fallback->>'body'),500));
end $$;
revoke all on function public.notification_event_copy(public.app_notifications,boolean,text,boolean)
  from public,anon,authenticated,service_role;
commit;
