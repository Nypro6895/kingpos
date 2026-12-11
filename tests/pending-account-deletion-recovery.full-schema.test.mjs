import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runPendingAccountDeletionE2E} from './helpers/pending-account-deletion-recovery.mjs';

test('pending deletion recovery preserves active-only admission and completes real Auth/Storage erasure', {
  skip: process.env.RUN_ISOLATED_SUPABASE !== '1', timeout: 900000,
}, async () => {
  const output=process.env.BOOKING_TEST_OUTPUT_DIR||fs.mkdtempSync(path.join(os.tmpdir(),'pending-account-recovery-'));
  await runPendingAccountDeletionE2E({root:process.cwd(),output});
});
