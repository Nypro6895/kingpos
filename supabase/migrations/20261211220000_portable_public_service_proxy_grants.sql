-- Explicitly retain the existing enrolled-device server proxy contract.
-- Production has no public-schema default service_role function grant; the
-- full-schema fixture's broader defaults must not supply this implicitly.
-- These are the two public wrappers that still validate device signatures,
-- enrollment/generation, salon scope, payload and durable replay authority.
-- Do not grant any renamed implementation, private helper or context table.
grant execute on function public.replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb) to service_role;
grant execute on function public.submit_pos_portable_receipt(uuid,text,jsonb,date) to service_role;
