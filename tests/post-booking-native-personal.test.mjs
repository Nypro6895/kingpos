import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const id = '00000000-0000-4000-8000-000000000123';
const foreignId = '00000000-0000-4000-8000-000000000999';
const scope = 'personal:viewer-a';
const exact = { id, salon_timezone_snapshot: 'America/Chicago', start_at: '2099-10-03T14:00:00Z', salon: { displayName: 'Saved Salon' }, lines: [{ line_type: 'service', service_name_snapshot: 'Saved Manicure' }], status: 'confirmed' };
const state = {};
globalThis.postBookingNativeFixture = state;
const real = async file => ({ contents: await readFile(file, 'utf8'), loader: file.endsWith('tsx') ? 'tsx' : 'ts' });
async function compiled(entry, stubs, browser = false) {
  return build({ entryPoints: [entry], bundle: true, write: false, platform: browser ? 'browser' : 'node', format: 'esm', jsx: 'automatic', outdir: 'fixture', metafile: true, external: ['react', 'react/jsx-runtime'], plugins: [{ name: 'isolated', setup(b) {
    b.onResolve({ filter: /.*/ }, args => {
      if (browser && args.path === 'server-only') throw Error('Server-only code entered native Personal bundle');
      return args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined;
    });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ loader: 'js', resolveDir: process.cwd(), ...stubs[args.path] }));
  } }] });
}
const unexpected = 'export const GET=async()=>{throw Error("Unexpected HTTP/provider call")};export const POST=GET;export const DELETE=GET;';
const serverStubs = {
  'server-only': { contents: '' },
  '@/app/qr/actions': { contents: 'export const loadPersonalQr=async()=>{throw Error("Unexpected QR read")};' },
  './account-social': { contents: 'export const getAccountSavedPosts=async()=>[];' },
  './customer-reviews': { contents: 'export const getMyReviewsData=async()=>{throw Error("Unexpected reviews")};' },
  'next/headers': { contents: 'export const headers=async()=>({get:()=>null});' },
  './request-business-context': { contents: 'export const getRequestBusinessContext=async()=>({user:globalThis.postBookingNativeFixture.user});' },
  './experience-context': { contents: 'export const getExperienceContext=()=>({scope:globalThis.postBookingNativeFixture.scope});' },
  './beauty': { contents: 'export const getSelfBeautyProfilePage=async()=>({ok:true,data:{profile:{displayName:"Fixture"},timeline:{},visitCandidates:[]}});' },
  './post-comments': { contents: 'export const getPostCommentViewer=async()=>({id:"viewer-a"});' },
  './customer-bookings': { contents: 'export const getCustomerBookingDetail=async id=>{globalThis.postBookingNativeFixture.exactCalls.push(id);return {ok:true,data:id===globalThis.postBookingNativeFixture.exact?.id?globalThis.postBookingNativeFixture.exact:null};};export const listCustomerBookings=async()=>{globalThis.postBookingNativeFixture.nextCalls++;return{ok:true,data:globalThis.postBookingNativeFixture.upcoming?[globalThis.postBookingNativeFixture.upcoming]:[]}};' },
  './supabase/server': { contents: 'export const getSupabaseAuthUser=async()=>globalThis.postBookingNativeFixture.authUser;' },
  './notification-center': { contents: 'export const loadNotificationPage=async()=>{throw Error("Unexpected notifications")};export const loadNotificationDigest=loadNotificationPage;' },
  './workspace-pending': { contents: 'export const getWorkspacePendingSummary=async()=>{throw Error("Unexpected pending")};' },
  '@/app/api/notifications/route': { contents: unexpected },
  '@/app/api/notifications/preview/route': { contents: unexpected },
  '@/app/api/notifications/preferences/route': { contents: unexpected },
  '@/app/api/notifications/devices/route': { contents: unexpected },
  './app-local-personal-metadata': await real('lib/app-local-personal-metadata.ts'),
};
const serverBuild = await compiled('lib/app-local-personal-resources-server.ts', serverStubs);
const { readAppLocalPersonalResource } = await import('data:text/javascript;base64,' + Buffer.from(serverBuild.outputFiles.find(f => f.path.endsWith('.js')).text).toString('base64'));
function reset() { Object.assign(state, { scope, user: { id: 'viewer-a' }, exact, upcoming: { ...exact, id: 'earlier-booking', salon: { displayName: 'Earlier Salon' } }, exactCalls: [], nextCalls: 0, authUser: { user_metadata: { signup_context: 'post_booking' }, phone_confirmed_at: null }, reads: [] }); }
const read = args => readAppLocalPersonalResource('page.beauty', args, { scope });

test('native Personal resource owns exact saved selection and scoped fallback', async t => {
  await t.test('owned exact booking overrides earlier upcoming and returns optional-phone view data', async () => {
    reset(); const reply = await read({ booking: id, saved: '1' }); assert.equal(reply.data.booking.id, id); assert.equal(reply.data.bookingIsSaved, true); assert.equal(reply.data.showPhoneVerification, true); assert.deepEqual(state.exactCalls, [id]); assert.equal(state.nextCalls, 0); assert.equal(reply.scope, scope);
  });
  await t.test('foreign or missing booking falls back without relabeling it as the saved appointment', async () => {
    reset(); const reply = await read({ booking: foreignId, saved: '1' }); assert.equal(reply.data.booking.id, 'earlier-booking'); assert.equal(reply.data.bookingIsSaved, false); assert.equal(state.nextCalls, 1); assert.doesNotMatch(JSON.stringify(reply.data), new RegExp(foreignId));
  });
  await t.test('malformed/unknown query arguments fail before appointment reads', async () => {
    for (const args of [{ booking: 'bad' }, { booking: id, saved: '2' }, { saved: '1' }, { booking: id, accountId: 'another-account' }]) { reset(); await assert.rejects(read(args), error => error.status === 400); assert.equal(state.exactCalls.length, 0); assert.equal(state.nextCalls, 0); }
  });
  await t.test('scope and sign-in boundaries precede any selected booking read', async () => {
    reset(); state.scope = 'personal:viewer-b'; await assert.rejects(read({ booking: id }), error => error.status === 409); assert.equal(state.exactCalls.length, 0);
    reset(); state.user = null; await assert.rejects(read({ booking: id }), error => error.status === 401); assert.equal(state.exactCalls.length, 0);
  });
  await t.test('plain/library Beauty retains next booking and verified phones hide notice', async () => {
    reset(); state.authUser.phone_confirmed_at = '2099-01-01T00:00:00Z'; const reply = await read({}); assert.equal(reply.data.booking.id, 'earlier-booking'); assert.equal(reply.data.bookingIsSaved, false); assert.equal(reply.data.showPhoneVerification, false); assert.equal(state.exactCalls.length, 0);
  });
});

test('native Personal registry admits exact query and ships pure notice without server auth code', async () => {
  const registryStubs = {
    'next/link': { contents: 'import React from"react";export default function Link({children,...props}){return React.createElement("a",props,children);}' },
    'next/image': { contents: 'export default function Image(){return null;}' },
    '@/app/beauty/beauty-profile-client': { contents: 'import React from"react";export function BeautyProfileClient(props){globalThis.postBookingNativeFixture.screen={home:props.home,libraryPage:props.libraryPage};return React.createElement("section",null,props.appointment);}' },
    '@/app/notifications/notification-center-client': { contents: 'export const NotificationCenterClient=()=>null;export const NotificationCenterLoading=()=>null;' },
    './app-local-host': { contents: 'export const getAppLocalHost=()=>({openOnline:async path=>globalThis.postBookingNativeFixture.opened=path});' },
    './app-local-reward-wallet': { contents: 'export const AppLocalRewardWallet=()=>null;' },
    './app-local-resource': { contents: 'export const useAppLocalResource=(scope,name,args)=>{globalThis.postBookingNativeFixture.reads.push({scope,name,args});return{data:globalThis.postBookingNativeFixture.data}};' },
  };
  const built = await compiled('lib/app-local-personal-registry.tsx', registryStubs, true);
  assert.equal(Object.keys(built.metafile.inputs).some(file => /post-booking-phone-notice\.tsx|supabase\/server|resources-server|server-only/.test(file)), false);
  await mkdir('artifacts/post-booking-account', { recursive: true }); const file = 'artifacts/post-booking-account/native-personal-fixture.mjs'; await writeFile(file, built.outputFiles.find(f => f.path.endsWith('.js')).text);
  try {
    const { getAppLocalPersonalPage } = await import(pathToFileURL(resolve(file)).href);
    const path = `/beauty?booking=${id}&saved=1`;
    for (const invalid of [`/beauty?booking=bad`, `/beauty?booking=${id}&saved=0`, `/beauty?booking=${id}&other=1`, `/beauty?booking=${id}&booking=${foreignId}`, `/beauty?saved=1`, `/beauty?booking=${id}#other`, `/beauty?booking=${id}\n`]) assert.equal(getAppLocalPersonalPage(invalid), null, invalid);
    reset(); state.data = (await read({ booking: id, saved: '1' })).data;
    const selectedPage = getAppLocalPersonalPage(path); assert.ok(selectedPage);
    const html = renderToStaticMarkup(React.createElement(selectedPage.Component, { path, context: { context: { scope, authenticated: true, viewerId: 'viewer-a' } } }));
    assert.match(html, /Appointment saved to your account/); assert.match(html, /Saved Salon/); assert.match(html, /Saved Manicure/); assert.match(html, /Verify your phone for easier check-in/); assert.match(html, /welcome\/phone\?next=/);
    assert.deepEqual(state.reads[0], { scope, name: 'page.beauty', args: { booking: id, saved: '1' } });
    reset(); state.data = (await read({})).data; const libraryPage = getAppLocalPersonalPage('/beauty/library'); renderToStaticMarkup(React.createElement(libraryPage.Component, { path: '/beauty/library', context: { context: { scope, authenticated: true } } })); assert.deepEqual(state.reads[0].args, {}); assert.equal(state.screen.libraryPage, true);
  } finally { await unlink(file); delete globalThis.postBookingNativeFixture; }
});
