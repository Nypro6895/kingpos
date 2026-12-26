import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

test("the initial Explore feed is scoped to viewer, region, viewport and its original freshness interval", async () => {
  const { outputFiles } = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { ExploreInitialEditorialProvider } from "./app/explore/explore-initial-editorial";
      import { useExploreEditorialFeed, freshEditorialSeed } from "./app/explore/use-explore-editorial-feed";
      const seed={items:[],sessionCursor:"salon-seed"}, root=createRoot(document.getElementById("root"));
      window.boundaries=[-1,0,29999,30000].map(ms=>!!freshEditorialSeed({page:seed,checkedAt:100},100+ms));
      window.reads=[];
      function Reader({viewer,location,surface}){
        const page=useExploreEditorialFeed({category:"All",location},viewer,surface);
        return <div id={surface}>{page?.sessionCursor??"waiting"}</div>;
      }
      window.show=(key,viewer="a",location="Madison",age=0)=>{
        root.render(<ExploreInitialEditorialProvider key={key} viewerId="a" page={seed} checkedAt={Date.now()-age} discovery={{location:"Madison"}}>
          <Reader viewer={viewer} location={location} surface="mobile"/>
          <Reader viewer={viewer} location={location} surface="desktop"/>
        </ExploreInitialEditorialProvider>);
      };
      window.show(1);
    ` },
    bundle: true, write: false, format: "iife", jsx: "automatic",
    plugins: [{ name: "in-memory-feed", setup(builder) {
      builder.onResolve({filter:/explore-feed-client$/}, () => ({path:"reader",namespace:"fixture"}));
      builder.onLoad({filter:/.*/,namespace:"fixture"}, () => ({contents:`
        export async function requestExploreFeed(){return {error:true}}
        export async function fetchExploreFeedPage(_,filters){
          window.reads.push(filters.location);
          return {sessionCursor:"read-"+window.reads.length,items:[]};
        }
      `}));
    }}],
  });
  const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
  const browser = await chromium.launch({executablePath: process.env.TEST_BROWSER_PATH || (existsSync(edge) ? edge : undefined)});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.abort());
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:outputFiles[0].text});
    await page.locator("#mobile").getByText("salon-seed").waitFor();
    assert.deepEqual(await page.evaluate(()=>window.boundaries),[false,true,true,false]);
    assert.deepEqual(await page.evaluate(()=>window.reads),[]);
    await page.evaluate(()=>window.show(2,"b"));
    await page.locator("#mobile").getByText("read-1").waitFor();
    await page.evaluate(()=>window.show(3,"a","Chicago"));
    await page.locator("#mobile").getByText("read-2").waitFor();
    await page.evaluate(()=>window.show(4,"a","Madison",30_000));
    await page.locator("#mobile").getByText("read-3").waitFor();
    await page.setViewportSize({width:1440,height:960});
    await page.locator("#desktop").getByText("read-4").waitFor();
    assert.deepEqual(await page.evaluate(()=>window.reads),["Madison","Chicago","Madison","Madison"]);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
