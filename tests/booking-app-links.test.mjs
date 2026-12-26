import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync("lib/booking-app-links.ts", "utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {exports,URL,URLSearchParams});
const {bookingAppPath,bookingAppLinks,bookingLinkPlatform} = exports;
const id = "00000000-0000-4000-8000-000000000200";
const path = `/book/${id}?serviceId=${id}&staffId=${id}&date=2026-12-10&startAt=2026-12-10T15%3A00%3A00Z&inspiration=${id}&source=post`;
test("booking link preserves the supported selections and strips credentials/redirects",()=>{
  const result = bookingAppPath(`https://www.reylumi.com${path}&token=private&next=%2Fadmin`);
  assert.equal(result,path);
  const links=bookingAppLinks(path);
  assert.equal(links.ios,`reylumi-booking://${path.slice(1)}`);
  assert.match(links.android,/package=com\.reylumi\.android;/);
  const fallback=decodeURIComponent(links.android.split('S.browser_fallback_url=')[1].split(';end')[0]);
  assert.equal(fallback,links.browser);
  assert.equal(new URL(fallback).searchParams.get('openIn'),'browser');
});
test("booking links cannot target other origins, native routes, invalid paths or ambiguous queries",()=>{
 for(const value of [`http://reylumi.com/book/${id}`,`https://evil.test/book/${id}`,`https://user@reylumi.com/book/${id}`,`/admin`,`/book/not-id`,`/book/${id}/more`,`/book/${id}#fragment`,`/book/${id}?date=a&date=b`,`/book/${id}?source=%00`]) assert.equal(bookingAppPath(value),null,value);
});
test("choice is limited to mobile browsers and hidden in native/installed apps",()=>{
 assert.equal(bookingLinkPlatform('iPhone Safari'),'ios');
 assert.equal(bookingLinkPlatform('Android Chrome'),'android');
 for(const ua of ['Windows Chrome','iPhone ReylumiIOS/1.0','Android ReylumiAndroid/1.0']) assert.equal(bookingLinkPlatform(ua),null);
 assert.equal(bookingLinkPlatform('iPhone Safari',true),null);
});
test("desktop-class iPad Safari needs multitouch and still respects native and standalone guards",()=>{
 const safari="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
 assert.equal(bookingLinkPlatform(safari,false,5),"ios");
 assert.equal(bookingLinkPlatform(safari,false,2),"ios");
 for(const points of [undefined,0,1]) assert.equal(bookingLinkPlatform(safari,false,points),null);
 assert.equal(bookingLinkPlatform("Windows Chrome",false,5),null);
 assert.equal(bookingLinkPlatform(safari,true,5),null);
 assert.equal(bookingLinkPlatform(safari+" ReylumiIOS/1.0",false,5),null);
 assert.equal(bookingLinkPlatform(safari+" ReylumiAndroid/1.0",false,5),null);
});
