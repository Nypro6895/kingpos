import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { startIsolatedSupabase } from "./helpers/isolated-supabase-fixture.mjs";

// Opt-in. All SQL, identities and provider receipts are confined to the
// network-isolated Supabase fixture. No email service is contacted.
test("listing review with the complete migration chain and real support RPCs", {
  skip: process.env.RUN_ADMIN_LISTING_INTEGRATION !== "1", timeout: 600000,
}, async () => {
  const f = await startIsolatedSupabase("admin-listing-review", {
    db: "public.ecr.aws/supabase/postgres:17.11.0.006", auth: "public.ecr.aws/supabase/gotrue:v2.197.0",
    storage: "public.ecr.aws/supabase/storage-api:v1.84.19", rest: "public.ecr.aws/supabase/postgrest:v16.5",
  }, { allowConcurrentFixtureCleanup: true });
  try {
    const admin = f.person("listingadmin");
    const visitor = f.person("visitor");
    const service = { token: f.serviceToken };
    const salon = randomUUID(), account = randomUUID(), inbox = randomUUID();
    const email = "request@example.invalid";
    const stmt = `insert into platform_admin_memberships(user_id,role_id,status)
      select '${admin.profileId}',id,'active' from platform_admin_roles where slug='platform_owner';
      insert into accounts(id,name,status) values('${account}','Fixture business','active');
      insert into locations(id,account_id,name,status,phone,city,state,address_line1)
        values('${salon}','${account}','Listing QA Studio','active','555-234-6789','Madison','WI','170 Test Lane');
      insert into salon_settings(salon_id,business_name,public_discovery_enabled)
        values('${salon}','Listing QA Studio',true);
      insert into salon_directory_listings(listing_id,salon_id,source_url,source_type,collected_on)
        values('fixture-${salon}','${salon}','https://example.invalid','directory',current_date);
      insert into platform_reports(category,summary,description,source,subject_location_id,support_context)
        select 'salon_report','Salon report: Listing QA Studio','Salon is closed or does not exist',
          'guest_salon_report','${salon}',jsonb_build_object('reason','closed')
        from generate_series(1,2);`;
    f.sql(stmt);
    f.rpc(service, "submit_support_contact", { p_request_id: inbox, p_name: "Test visitor", p_email: email,
      p_message: `Please review https://reylumi.com/explore/salons/${salon}. Thank you.`, p_network_hash: "a".repeat(64) });
    const read = (actor = admin, source = "thread", id = inbox) =>
      f.rpc(actor, "get_admin_listing_review", { p_source: source, p_source_id: id, p_page: 1 });
    assert.throws(() => read(visitor));
    const initial = read();
    assert.equal(initial.salon.id, salon);
    assert.equal(initial.salon.is_public, true);
    assert.equal(initial.total, 3);
    const decision = (action, version) => f.rpc(admin, "set_admin_listing_visibility", {
      p_source: "thread", p_source_id: inbox, p_salon_id: salon, p_expected_version: version,
      p_action: action, p_reason: "Checked the submitted evidence",
    });
    const publicPage = () => f.rpc(visitor, "get_public_salon_profile", { target_salon_id: salon });
    assert.equal(publicPage().length, 1);
    decision("hide", initial.salon.version);
    assert.equal(publicPage().length, 0);
    assert.equal(f.sql(`select status from locations where id='${salon}'`), "active");
    assert.equal(f.sql(`select reason from salon_directory_suppressions where listing_id='fixture-${salon}'`), "hidden");
    const hidden = read();
    assert.equal(hidden.history[0].action, "hide");
    assert.equal(hidden.salon.can_restore, true);
    const cases = hidden.items.filter(row => row.kind === "report");
    assert.equal(read(admin, "report", cases[0].id).total, 3);
    const operation = { p_salon_id: salon, p_version: hidden.salon.version, p_request_id: randomUUID(),
      p_thread_id: inbox, p_expected_at: hidden.source_item.updated_at, p_recipient: email,
      p_body: "The listing has been hidden.", p_resolution: "Listing hidden after review.",
      p_reason: "Verified the listing identity", p_reports: cases.map(({ id, updated_at }) => ({ id, updated_at })) };
    const resolve = phase => f.rpc(admin, "admin_resolve_listing", { ...operation, p_phase: phase });
    assert.equal(resolve("prepare").should_send, true);
    assert.equal(resolve("prepare").should_send, false);
    assert.equal(resolve("finish").status, "sending");
    f.rpc(service, "finish_support_reply", { p_message_id: operation.p_request_id,
      p_actor_id: admin.profileId, p_status: "sent", p_provider_id: "isolated-receipt", p_failure_reason: null });
    assert.equal(resolve("finish").status, "resolved");
    assert.equal(resolve("finish").status, "resolved");
    assert.ok(read().items.every(row => row.status === "resolved"));
    assert.equal(f.sql(`select count(*) from support_inbox_messages where thread_id='${inbox}' and kind='email_reply'`), "1");
    assert.throws(() => decision("restore", initial.salon.version));
    decision("restore", hidden.salon.version);
    assert.equal(publicPage().length, 1);
    assert.equal(read(admin, "location", salon).history[0].action, "restore");
    f.save("listing-results.json", { migrations: f.evidence.migrationHashes.length, related: initial.total,
      hideAndRestore: true, oneEmailReservation: true, providerSimulated: true, resolutionVerified: true });
  } finally { f.close(); }
});
