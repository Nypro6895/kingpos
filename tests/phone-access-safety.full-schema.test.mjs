import test from 'node:test';
import { startIsolatedSupabase } from './helpers/isolated-supabase-fixture.mjs';
import { runPhoneIntegration } from './helpers/phone-access-integration.mjs';

test('Phone ownership, release and fresh verification through isolated Auth and PostgREST', {
  skip: process.env.REYLUMI_PHONE_FULL_SCHEMA !== '1', timeout: 600000,
}, async () => {
  const fixture = await startIsolatedSupabase('phone-safety', {
    "db": "public.ecr.aws/supabase/postgres:17.11.0.006",
    "auth": "public.ecr.aws/supabase/gotrue:v2.197.0",
    "storage": "public.ecr.aws/supabase/storage-api:v1.84.19",
    "rest": "public.ecr.aws/supabase/postgrest:v16.5"
}, { phoneTest: true, allowConcurrentFixtureCleanup: true });
  try { await runPhoneIntegration(fixture); }
  finally { fixture.close(); }
});
