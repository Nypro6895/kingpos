import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {build} from "esbuild";

test("new plugin settings use the runtime Vietnamese translator without changing entered content",async()=>{
  const dictionary=JSON.parse(readFileSync("lib/vietnamese-settings-copy.json","utf8"));
  const result=await build({entryPoints:["lib/vietnamese-dictionary.ts"],bundle:true,write:false,format:"esm",platform:"node"});
  const {translateVietnamese}=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
  for(const text of ["Manage plugin","Paper width","Show customer name","Receipt message","Test print","Phone Checkin settings","Invalid receipt settings.","Sample receipt · not a real check-in","Activate Check-in Receipt in Market before turning printing on.","Removing Phone Checkin keeps existing tickets available to settle at POS. Adding it again restores access."]){
    assert.ok(dictionary[text],`missing UI copy: ${text}`);
    assert.notEqual(translateVietnamese(text,true),text,`runtime dictionary missing ${text}`);
    assert.equal(translateVietnamese(text,false),text);
  }
  const source=readFileSync("lib/vietnamese-settings-copy.json","utf8"),keys=[...source.matchAll(/^\s*"([^"\\]+)"\s*:/gm)].map(match=>match[1]);
  assert.equal(new Set(keys).size,keys.length,"settings copy must not contain duplicate keys");
  assert.equal(translateVietnamese("Print checks",true),"In check","keep existing Check Writer terminology");
  assert.equal(translateVietnamese("Kim Nguyen — salon receipt message",true),"Kim Nguyen — salon receipt message");
});
