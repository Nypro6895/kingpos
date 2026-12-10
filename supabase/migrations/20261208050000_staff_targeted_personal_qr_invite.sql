-- A targeted QR invitation may select only the requested existing staff record.
-- Reuse the canonical verified-contact, permissions and pending-request checks.
CREATE FUNCTION public.personal_qr_staff_send_to(p_salon uuid, p_token uuid, p_staff uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.personal_qr_staff_preview(p_salon, p_token);
  PERFORM pg_advisory_xact_lock(hashtextextended('personal-staff:' || p_salon::text, 0));

  IF NOT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = p_staff AND salon_id = p_salon AND is_active
      AND account_user_id IS NULL AND user_id IS NULL
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'This staff profile cannot receive an invitation. Return to Staff and check whether it is active and unlinked.';
  END IF;

  result := public.personal_qr_staff_send(p_salon, p_token);
  IF NOT EXISTS (
    SELECT 1 FROM public.staff_salon_connection_requests
    WHERE id = (result->>'requestId')::uuid AND salon_id = p_salon
      AND staff_id = p_staff AND direction = 'salon_invite'
  ) THEN
    -- Abort the complete transaction, including any insert by the automatic matcher.
    RAISE EXCEPTION 'This QR code does not match the selected staff profile. Use email or phone to send the invitation.';
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.personal_qr_staff_send_to(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personal_qr_staff_send_to(uuid, uuid, uuid) TO authenticated;
