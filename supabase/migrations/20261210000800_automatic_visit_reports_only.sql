begin;

-- A report only arms the existing salon-specific confirmation. Keep the
-- evidence and cooldown, but stop creating a task or notification for staff.
do $patch$
declare
  definition text := pg_get_functiondef('public.report_my_visit_identity(text,uuid,uuid)'::regprocedure);
  notice_start integer;
  notice_end integer;
  report_return text := 'return jsonb_build_object(''report'',public.visit_identity_report_view(r),''idempotent'',false);';
begin
  notice_start := strpos(definition, '  -- Reuse the existing in-app concern audience');
  notice_end := strpos(definition, report_return);
  if notice_start = 0 or notice_end <= notice_start
    or strpos(substring(definition from notice_start for notice_end - notice_start), '''visit-identity-report:''') = 0 then
    raise exception 'Review report notification migration before removing salon messages';
  end if;
  definition := substring(definition for notice_start - 1) || '  ' || substring(definition from notice_end);
  execute definition;
end $patch$;

-- An older client cannot write a review or trigger the former reply. Keep
-- historical data and the shared salon experience notification types intact.
revoke all on function public.resolve_salon_visit_identity_report(uuid,uuid,text,text,uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.get_salon_visit_identity_reports(uuid,uuid)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
