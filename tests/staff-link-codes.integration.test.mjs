import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";

const container = process.env.REYLUMI_STAFF_LINK_TEST_CONTAINER;
const database = process.env.REYLUMI_STAFF_LINK_TEST_DATABASE;
const isolated = /^reylumi-staff-link-code-[a-z0-9-]+$/.test(container ?? "") &&
  /^staff_link_[a-z0-9_]+$/.test(database ?? "");
const uuid = number => "81818181-8181-4081-8181-" + String(number).padStart(12, "0");
const q = value => "'" + String(value).replaceAll("'", "''") + "'";

const dbArgs = [
  "exec", "-i", container,
  "psql", "-X", "-U", "supabase_admin", "-d", database, "-v", "ON_ERROR_STOP=1", "-qAt",
];

function query(sql) {
  const result = spawnSync("docker", dbArgs, { input: sql, encoding: "utf8", timeout: 12000 });
  if (result.status !== 0) throw new Error(result.stderr || "Isolated SQL execution failed");
  return result.stdout.trim();
}

function actorSql(actor, expression, delay = "") {
  return "begin; set local role authenticated; set local request.jwt.claim.sub=" + q(actor) +
    "; set local lock_timeout='6s'; select " + expression + "; " + delay + " commit;";
}

function as(actor, expression) {
  return query(actorSql(actor, expression));
}

function parallelActor(actor, expression, delay = "") {
  return new Promise((resolve, reject) => {
    const proc = spawn("docker", dbArgs, { timeout: 12000 });
    let stdout = "", stderr = "";
    proc.stdout.on("data", part => stdout += part);
    proc.stderr.on("data", part => stderr += part);
    proc.on("error", reject);
    proc.on("close", status => {
      if (status !== 0) return reject(new Error(stderr || "Concurrent scenario failed"));
      resolve(JSON.parse(stdout.trim()));
    });
    proc.stdin.end(actorSql(actor, expression, delay));
  });
}

function json(actor, expression) {
  return JSON.parse(as(actor, expression));
}

test("staff link codes use the existing request safely through discovery, rotation and acceptance", {
  skip: isolated ? false : "Requires an isolated PostgreSQL schema clone with the candidate migration",
}, async () => {
  assert.equal(query("select current_database()"), database);
  const ownerAuth = uuid(1), managerAuth = uuid(2), recipientAuth = uuid(3);
  const otherAuth = uuid(4), phoneAuth = uuid(5), newAuth = uuid(6);
  const owner = uuid(11), manager = uuid(12), recipient = uuid(13), other = uuid(14), phoneUser = uuid(15), newUser = uuid(16);
  const account = uuid(20), outsideAccount = uuid(21), salon = uuid(22), outsideSalon = uuid(23);
  const ownerRole = uuid(24), managerRole = uuid(25), permission = uuid(26);
  const target = uuid(30), noContact = uuid(31), outsideTarget = uuid(32), legacy = uuid(33);
  const phoneStaff = uuid(34), conflictStaff = uuid(35), inactiveStaff = uuid(36), lateStaff = uuid(37);
  const legacyRequest = uuid(40), application = uuid(41);
  const config = [
    [ownerAuth, owner, "owner@fixture.test", null, true],
    [managerAuth, manager, "manager@fixture.test", null, true],
    [recipientAuth, recipient, "recipient@fixture.test", null, true],
    [otherAuth, other, "other@fixture.test", null, false],
    [phoneAuth, phoneUser, "phone@fixture.test", "+14145550091", true],
  ];
  const tuple = (...values) => "(" + values.map(value => value === null ? "null" : q(value)).join(",") + ")";
  query([
    "begin; set local session_replication_role=replica;",
    // Vault data is intentionally absent from a schema-only clone.
    "do $$begin if public.staff_link_code_key() is null then perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'staff-link-code-key-v1'); end if; end$$;",
    "insert into auth.users(id,email,phone,email_confirmed_at,phone_confirmed_at) values " +
      config.map(([authId, , email, phone, emailReady]) => "(" + [
        q(authId), q(email), phone ? q(phone) : "null", emailReady ? "now()" : "null", phone ? "now()" : "null",
      ].join(",") + ")").join(",") + ";",
    "insert into public.users(id,auth_user_id,email,phone,status) values " +
      config.map(([authId, userId, email, phone]) => tuple(userId, authId, email, phone, "active")).join(",") + ";",
    "insert into public.accounts(id,name) values " + [tuple(account, "QA account"), tuple(outsideAccount, "QA outside")].join(",") + ";",
    "insert into public.locations(id,account_id,name) values " +
      [tuple(salon, account, "QA salon"), tuple(outsideSalon, outsideAccount, "Outside QA salon")].join(",") + ";",
    "insert into public.roles(id,account_id,name,code) values " +
      [tuple(ownerRole, account, "Owner", "OWNER"), tuple(managerRole, account, "Manager", "MANAGER")].join(",") + ";",
    "insert into public.permissions(id,code,name,category) values " + tuple(permission, "staff.manage", "Manage staff", "staff") + ";",
    "insert into public.role_permissions(role_id,permission_id) values " + tuple(managerRole, permission) + ";",
    "insert into public.account_memberships(account_id,user_id,role_id) values " +
      [tuple(account, owner, ownerRole), tuple(account, manager, managerRole)].join(",") + ";",
    "set local session_replication_role=origin;",
    "insert into public.staff(id,salon_id,display_name,email,phone,is_active) values " + [
      tuple(target,salon,"Target recipient","Recipient@fixture.test",null,true),
      tuple(noContact,salon,"Missing contact",null,null,true),
      tuple(outsideTarget,outsideSalon,"Same user other salon","recipient@fixture.test",null,true),
      tuple(legacy,salon,"Legacy staff","other@fixture.test",null,true),
      tuple(phoneStaff,salon,"Phone only",null,"(414) 555-0091",true),
      tuple(conflictStaff,salon,"Conflicting contacts","owner@fixture.test","+14145550091",false),
      tuple(inactiveStaff,salon,"Inactive","inactive@fixture.test",null,false),
      tuple(lateStaff,salon,"Signs up later","later@fixture.test",null,true),
    ].join(",") + ";",
    // The schema-only clone deliberately omits ACLs, so restore the original
    // callable legacy routes and table grants needed by this integration test.
    "grant usage on schema auth, public to authenticated, anon;",
    "grant select on public.users to authenticated;",
    "grant select,insert,update,delete on public.staff_salon_connection_requests to authenticated;",
    "grant execute on function public.accept_staff_connection_invite_by_request(uuid),public.decline_staff_connection_invite_by_request(uuid),public.resend_staff_connection_invite(uuid,text,timestamptz),public.revoke_staff_connection_invite(uuid),public.review_staff_salon_application(uuid,text,uuid,text,text,text,text) to authenticated;",
    "grant execute on function public.get_staff_connection_invite_by_token(text) to authenticated,anon;",
    "commit;",
  ].join("\n"));

  const issue = (staff, rotate = false) => json(ownerAuth, "public.staff_link_code_issue(" +
    [q(salon), q(staff), rotate].join(",") + ")");
  const view = (auth, request) => json(auth, "public.staff_link_code_view(" + [q(salon), q(request)].join(",") + ")");
  const accept = (auth, staff, code) => json(auth, "public.staff_link_code_accept(" + [q(staff), q(code)].join(",") + ")");
  const count = (auth, func) => Number(as(auth, "(select count(*) from public." + func + "())"));

  assert.throws(() => issue(noContact), /Add a valid email or phone/);
  assert.throws(() => issue(inactiveStaff), /active, unlinked/);
  assert.throws(() => issue(outsideTarget), /active, unlinked/);
  assert.throws(() => json(managerAuth, "public.staff_link_code_issue(" + [q(salon), q(target)].join(",") + ")"), /Only an owner/);
  assert.equal(Number(as(managerAuth, "public.user_has_salon_permission(" + q(salon) + ",array['staff.manage'])::int")), 1);
  assert.equal(count(recipientAuth, "list_my_staff_salon_connection_requests"), 0);
  assert.deepEqual(json(otherAuth, "public.staff_link_code_candidates()"), []);
  assert.equal(json(recipientAuth, "public.staff_link_code_candidates()").find(row => row.staffId === target).requestId, null);

  const issuing = "public.staff_link_code_issue(" + [q(salon), q(target)].join(",") + ")";
  const [first, concurrentIssue] = await Promise.all([
    parallelActor(ownerAuth, issuing, "select pg_sleep(0.15);"),
    parallelActor(ownerAuth, issuing),
  ]);
  assert.deepEqual(concurrentIssue, first);
  assert.equal(query("select count(*) from public.staff_salon_connection_requests where staff_id=" + q(target) + " and status='pending'"), "1");
  assert.match(first.code, /^[0-9]{6}$/);
  assert.ok(Math.abs(Date.parse(first.expiresAt) - Date.now() - 48 * 3600_000) < 20_000);
  assert.deepEqual(issue(target), first);
  assert.deepEqual(view(ownerAuth, first.requestId), first);
  assert.throws(() => view(managerAuth, first.requestId), /Only an owner/);
  assert.throws(() => view(recipientAuth, first.requestId), /Only an owner/);
  assert.equal(count(recipientAuth, "list_my_staff_salon_connection_requests"), 0);
  const feed = json(recipientAuth, "(select jsonb_agg(to_jsonb(r)) from public.list_my_staff_salon_connection_requests_v2() r)");
  assert.equal(feed.length, 1);
  assert.equal(feed[0].connection_method, "link_code");
  assert.equal(feed[0].id, first.requestId);
  assert.equal(feed[0].target_masked_email, null);
  assert.equal(Object.hasOwn(feed[0], "code"), false);
  assert.equal(json(recipientAuth, "public.staff_link_code_candidates()").find(row => row.staffId === target).requestId, first.requestId);
  assert.equal(accept(otherAuth,target,first.code).ok, false);
  assert.match(query("select has_table_privilege('authenticated','public.staff_link_code_secrets','SELECT')::text"), /false/);
  assert.match(query("select has_function_privilege('anon','public.staff_link_code_candidates()','execute')::text"), /false/);

  assert.throws(() => as(recipientAuth, "public.accept_staff_connection_invite_by_request(" + q(first.requestId) + ")"), /Enter the six-digit/);
  assert.throws(() => as(ownerAuth, "public.resend_staff_connection_invite(" + q(first.requestId) + ",'known-hash',now()+interval '1 day')"), /Invitation was not found/);
  assert.equal(json(recipientAuth, "public.get_staff_connection_invite_by_token(" + q(first.code) + ")").status, "invalid");
  assert.equal(query("select account_user_id is null from public.staff where id=" + q(target)), "t");
  for (let attempt = 0; attempt < 5; attempt++)
    assert.equal(accept(recipientAuth,target,"wrong").reason, "invalid");
  assert.equal(accept(recipientAuth,target,first.code).reason, "locked");
  assert.equal(query("select failed_attempts from public.staff_link_code_secrets where request_id=" + q(first.requestId)), "5");

  const rotated = issue(target, true);
  assert.equal(rotated.requestId, first.requestId);
  assert.notEqual(rotated.code, first.code);
  assert.equal(accept(recipientAuth,target,first.code).reason, "invalid");
  const accepting = "public.staff_link_code_accept(" + [q(target), q(rotated.code)].join(",") + ")";
  const [connected, concurrentAccept] = await Promise.all([
    parallelActor(recipientAuth, accepting, "select pg_sleep(0.15);"),
    parallelActor(recipientAuth, accepting),
  ]);
  assert.deepEqual(concurrentAccept, connected);
  assert.equal(connected.ok, true);
  assert.equal(connected.request_id, first.requestId);
  assert.equal(connected.staff_id, target);
  assert.equal(connected.salon_id, salon);
  const acceptedAt = query("select accepted_at from public.staff_salon_connection_requests where id=" + q(first.requestId));
  assert.deepEqual(accept(recipientAuth,target,rotated.code), connected);
  assert.equal(query("select accepted_at from public.staff_salon_connection_requests where id=" + q(first.requestId)), acceptedAt);
  assert.equal(query("select encrypted_code is null from public.staff_link_code_secrets where request_id=" + q(first.requestId)), "t");
  assert.throws(() => view(ownerAuth, first.requestId), /no longer available/);
  assert.equal(accept(otherAuth,target,rotated.code).ok, false);
  assert.throws(() => issue(target), /active, unlinked/);

  const phone = issue(phoneStaff);
  query("update public.staff_salon_connection_requests set expires_at=now()-interval '1 second' where id=" + q(phone.requestId));
  assert.throws(() => view(ownerAuth, phone.requestId), /no longer available/);
  assert.equal(accept(phoneAuth,phoneStaff,phone.code).reason, "expired");
  const replacement = issue(phoneStaff, true);
  assert.notEqual(replacement.requestId, phone.requestId);
  assert.notEqual(replacement.code, phone.code);
  assert.equal(query("select status from public.staff_salon_connection_requests where id=" + q(phone.requestId)), "expired");
  assert.equal(accept(phoneAuth,phoneStaff,phone.code).reason, "invalid");
  assert.equal(json(phoneAuth, "public.decline_staff_connection_invite_by_request(" + q(replacement.requestId) + ")").status, "declined");
  assert.throws(() => view(ownerAuth, replacement.requestId), /no longer available/);
  query("update public.staff set is_active=true where id=" + q(conflictStaff));
  assert.throws(() => issue(conflictStaff), /More than one staff profile/);
  query("update public.staff set is_active=false where id=" + q(phoneStaff));
  assert.throws(() => issue(conflictStaff), /match different accounts/);

  query("begin; set local request.jwt.claim.sub=" + q(ownerAuth) +
    "; insert into public.staff_salon_connection_requests(id,salon_id,staff_id,account_user_id,direction,status,initiated_by_user_id,token_hash,expires_at) values " +
    tuple(legacyRequest,salon,legacy,other,"salon_invite","pending",owner,"legacy-fixture-token").slice(0,-1) + ",now()+interval '1 day'); commit;");
  assert.throws(() => issue(legacy), /pending staff connection/);
  assert.equal(json(ownerAuth, "public.resend_staff_connection_invite(" + q(legacyRequest) + ",'legacy-new-hash',now()+interval '1 day')").status, "pending");
  assert.equal(count(otherAuth, "list_my_staff_salon_connection_requests"), 1);
  assert.equal(json(otherAuth, "public.accept_staff_connection_invite_by_request(" + q(legacyRequest) + ")").status, "accepted");
  query("begin; set local session_replication_role=replica; insert into public.staff_salon_connection_requests(id,salon_id,account_user_id,direction,status,initiated_by_user_id) values " +
    tuple(application,salon,phoneUser,"staff_application","pending",phoneUser) + "; commit;");
  assert.equal(json(ownerAuth, "public.review_staff_salon_application(" + q(application) + ",'accepted')").status, "accepted");
  const signup = issue(lateStaff);
  assert.deepEqual(json(newAuth, "public.staff_link_code_candidates()"), []);
  query("begin; set local session_replication_role=replica; insert into auth.users(id,email,email_confirmed_at) values (" +
    q(newAuth) + ",'later@fixture.test',now()); insert into public.users(id,auth_user_id,email,status) values " +
    tuple(newUser,newAuth,"later@fixture.test","active") + "; commit;");
  assert.equal(json(newAuth, "public.staff_link_code_candidates()").find(row => row.staffId === lateStaff).requestId,signup.requestId);
  assert.equal(accept(newAuth,lateStaff,signup.code).staff_id,lateStaff);
});
