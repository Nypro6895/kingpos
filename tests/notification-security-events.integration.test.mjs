import assert from'node:assert/strict';import test from'node:test';import{readFileSync}from'node:fs';import{PGlite}from'@electric-sql/pglite';
test('security notifications follow actual identity/protection changes and exclude secret values',async()=>{const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
 create table auth.users(id uuid primary key,encrypted_password text,email text,phone text,email_confirmed_at timestamptz,phone_confirmed_at timestamptz);
 create table users(id uuid primary key,auth_user_id uuid);create table account_login_activity(id uuid primary key,user_id uuid,activity_type text,metadata jsonb);
 create table app_notifications(id uuid default gen_random_uuid(),recipient_user_id uuid,recipient_kind text,notification_type text,title text,body text,href text,event_key text);create unique index on app_notifications(recipient_user_id,event_key) where event_key is not null;
 insert into users values('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002');
 insert into auth.users values('00000000-0000-4000-8000-000000000002','old-secret-hash','old@example.test','15550000000',now(),now());`);
 await db.exec(readFileSync('supabase/migrations/20261202070000_notification_security_events.sql','utf8'));
 await db.exec(`update auth.users set email='new@example.test',email_confirmed_at=null;`);assert.equal((await db.query('select count(*)::int as n from app_notifications')).rows[0].n,0,'unconfirmed identity is not announced');
 // Address is changed by the verified auth service in the real confirmation transaction.
 await db.exec(`update auth.users set email='verified@example.test',email_confirmed_at=now(),encrypted_password='new-secret-hash';`);
 const rows=(await db.query('select * from app_notifications')).rows;assert.equal(rows.length,1);assert.match(rows[0].body,/Password changed.*Email address changed/);
 assert.doesNotMatch(JSON.stringify(rows),/secret-hash|example.test|15550000000/);
 await db.exec(`insert into account_login_activity values(gen_random_uuid(),'00000000-0000-4000-8000-000000000001','password_changed','{"password":"never-copy"}'),(gen_random_uuid(),'00000000-0000-4000-8000-000000000001','two_factor_disabled','{"code":"never-copy"}');`);
 assert.equal((await db.query('select count(*)::int as n from app_notifications')).rows[0].n,2,'password audit does not duplicate the auth event');
 assert.doesNotMatch(JSON.stringify((await db.query('select * from app_notifications')).rows),/never-copy/);
 await db.exec('update auth.users set email=email,encrypted_password=encrypted_password');assert.equal((await db.query('select count(*)::int as n from app_notifications')).rows[0].n,2,'no change, no notification');
 }finally{await db.close();}});
