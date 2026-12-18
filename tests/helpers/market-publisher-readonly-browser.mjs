import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

export const readonlyFixtureIds = {
  salon: "11111111-1111-4111-8111-111111111111",
  otherSalon: "22222222-2222-4222-8222-222222222222",
  app: "33333333-3333-4333-8333-333333333333",
  publisher: "44444444-4444-4444-8444-444444444444",
  currentVersion: "55555555-5555-4555-8555-555555555555",
  olderVersion: "66666666-6666-4666-8666-666666666666",
};

const read = filename => fs.readFileSync(filename, "utf8");
const dictionaries = Object.assign({}, ...[
  "lib/vietnamese-developer-market.json",
  "lib/vietnamese-market-publishers.json",
].map(filename => JSON.parse(read(filename))));

export const readonlyFixtureCopy = (text, language) => language === "vi" ? dictionaries[text] ?? text : text;

function browserBoundaries({ allowServerStubs = false } = {}) {
  return {
    name: "readonly-publisher-browser-boundaries",
    setup(b) {
      b.onResolve({ filter: /^next\/(link|image|navigation)$/ }, args => ({ path: args.path, namespace: "publisher-fixture" }));
      b.onResolve({ filter: /^@\/components\/workspace-language$/ }, args => ({ path: args.path, namespace: "publisher-fixture" }));
      b.onResolve({ filter: /^server-only$/ }, args => ({ path: args.path, namespace: "publisher-fixture" }));
      b.onLoad({ filter: /.*/, namespace: "publisher-fixture" }, args => {
        const source = args.path === "next/link"
          ? "export default function Link({children,prefetch,...props}){return <a {...props}>{children}</a>}"
          : args.path === "next/image"
            ? "export default function Image({priority,unoptimized,fill,...props}){return <img {...props}/>}"
            : args.path === "next/navigation"
              ? "export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({refresh(){window.__publisherQa.navigation.push('refresh')},push(href){location.assign(href)},replace(href){location.replace(href)},prefetch(){},back(){history.back()}});"
              : args.path === "server-only"
                ? "throw Error('Unexpected server-only module executed in read-only browser fixture');"
                : `const copy=${JSON.stringify(dictionaries)};export const useWorkspaceLocale=()=>(new URLSearchParams(location.search).get('lang')??sessionStorage.getItem('publisher-fixture-language'))==='vi'?'vi-VN':'en-US';export const translate=text=>useWorkspaceLocale()==='vi-VN'?(copy[text]??text):text;export const WorkspaceText=({text})=>translate(text);export const useWorkspaceTranslation=()=>translate;`;
        return { contents: source, loader: "tsx", resolveDir: process.cwd() };
      });
      b.onLoad({ filter: /\.tsx?$/ }, ({ path: filename }) => {
        const source = read(filename);
        if (!/^\s*["']use server["']/.test(source)) return;
        if (!allowServerStubs) throw new Error(`Read-only import graph includes server action: ${filename}`);
        const names = [...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(match => match[1]);
        return {
          loader: "js",
          contents: names.map(name => `export async function ${name}(...args){window.__publisherQa.actionCalls.push({name:${JSON.stringify(name)},argumentCount:args.length});throw Error('Forbidden server action called: ${name}')}`).join("\n"),
        };
      });
    },
  };
}

const buildOptions = {
  bundle: true, write: false, outdir: "publisher-readonly-fixture", jsx: "automatic",
  format: "iife", platform: "browser", metafile: true,
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  loader: { ".svg": "dataurl" },
};

export async function buildReadonlyPublisherGraph() {
  return build({
    ...buildOptions,
    stdin: { contents: "export {DeveloperAppDetails,developerMarketForSalon,developerAppCount} from './app/market/developer-app-details';export {PublisherProfile} from './app/market/publisher-profile';", resolveDir: process.cwd(), loader: "tsx" },
    plugins: [browserBoundaries()],
  });
}

export async function readonlyPublisherBrowserServer() {
  const ids = readonlyFixtureIds;
  const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{DeveloperAppDetails,developerMarketForSalon,developerAppCount}from'./app/market/developer-app-details';
import{PublisherProfile}from'./app/market/publisher-profile';
import{MarketClient}from'./app/market/market-client';
import{marketProductHref}from'./lib/market-product-link';
import{marketTargetHref}from'./lib/market-target-url';
import{CHECK_WRITER_UNAVAILABLE_MESSAGE}from'./lib/check-writer-availability';
import{sampleApps}from'./app/market/sample-apps';
import styles from './app/market/market.module.css';
const ids=${JSON.stringify(ids)};
const manifest=(version,amount,scopes)=>({schemaVersion:1,type:'hosted-app',version,name:'Synthetic Public Menu',description:'Synthetic fixture only: a reviewed public service menu. No real salon or customer data.',launchUrl:'https://synthetic.invalid/menu',privacyUrl:'https://synthetic.invalid/privacy',supportUrl:'https://synthetic.invalid/support',scopes,price:{currency:'usd',amountCents:amount,billing:'one-time-version'}});
const version=(id,number,amount,scopes)=>({id,app_id:ids.app,version:number,sha256:'a'.repeat(64),canonical:JSON.stringify(manifest(number,amount,scopes)),manifest:manifest(number,amount,scopes),publisher:'Synthetic Studio',publisherId:ids.publisher,entitled:true,connectionReady:true});
const catalog=[version(ids.currentVersion,'2.0.0',1500,['salon:identity:read','salon:services:read']),version(ids.olderVersion,'1.0.0',0,['salon:identity:read'])];
const state={status:'ready',data:{observedAt:'2026-12-02T00:00:00.000Z',salonId:ids.salon,salonName:'Synthetic QA Salon',testPaymentsEnabled:false,catalog,installations:[{id:'77777777-7777-4777-8777-777777777777',appId:ids.app,versionId:ids.olderVersion,state:'active',scopes:['salon:identity:read'],usable:true,connectionReady:true}]}};
const external={id:'developer-'+ids.publisher,name:'Synthetic Studio',official:false,description:'Synthetic publisher fixture for component QA.',website:'https://synthetic.invalid',plugins:[{id:ids.app,name:'Synthetic Public Menu',summary:'Synthetic public menu fixture.',price:'Free',href:marketProductHref('external',ids.app)}]};
const print=sampleApps.find(app=>app.id==='print-check');
const official={id:'reylumi',name:'Reylumi',official:true,description:'We build tools that help salon owners manage their business, support their teams and care for their customers. Our plugins add features directly to your Reylumi workspace.',website:'https://reylumi.com',supportHref:'/contact-support',privacyHref:'/privacy',plugins:[{...print,href:marketProductHref('internal','print-check'),availabilityNote:CHECK_WRITER_UNAVAILABLE_MESSAGE}]};
window.__publisherQa={actionCalls:[],navigation:[],helpers:{matching:developerMarketForSalon(state,ids.salon),foreign:developerMarketForSalon(state,ids.otherSalon),foreignCount:developerAppCount(developerMarketForSalon(state,ids.otherSalon)),productHref:marketTargetHref(marketProductHref('external',ids.app),ids.salon)}};
const url=new URL(location.href),salon=url.searchParams.get('salon')??ids.salon,lang=url.searchParams.get('lang')??sessionStorage.getItem('publisher-fixture-language')??'en';
document.documentElement.lang=lang;
let content;
if(url.pathname.startsWith('/market/publishers/'))content=<PublisherProfile publisher={url.pathname.endsWith('/reylumi')?official:external} salonId={salon}/>;
else if(url.pathname==='/market')content=<MarketClient marketSalonId={salon} marketSalonName="Synthetic QA Salon" developerMarket={state} paymentsAvailable={false} initialBrowse={{query:'',category:'All features',plugin:url.searchParams.get('plugin')??undefined}}/>;
else content=<main className={styles.page}><h1>Synthetic developer catalog</h1><div className={styles.grid}><DeveloperAppDetails state={developerMarketForSalon(state,salon)} query="" category="All features" view={url.searchParams.get('view')==='my-apps'?'my-apps':'discover'} initialAppId={url.searchParams.get('open')==='true'?ids.app:undefined}/></div></main>;
createRoot(document.getElementById('root')).render(<><aside data-fixture-label style={{padding:'10px 16px',background:'#fff3bf',font:'12px Arial'}}>SYNTHETIC LOCAL COMPONENT QA · no production data · all writes blocked</aside>{content}</>);
`;
  const built = await build({ ...buildOptions, stdin: { contents: fixture, resolveDir: process.cwd(), loader: "tsx" }, plugins: [browserBoundaries({ allowServerStubs: true })] });
  const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
  const globalCss = (await postcss([tailwind()]).process(read("app/globals.css"), { from: path.resolve("app/globals.css") })).css;
  const css = globalCss + "\n" + built.outputFiles.filter(file => file.path.endsWith(".css")).map(file => file.text).join("\n");
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    requests.push({ method: req.method, pathname: url.pathname });
    if (req.method !== "GET") { res.writeHead(405).end("Read-only fixture"); return; }
    if (url.pathname === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); res.end(js); return; }
    if (url.pathname === "/fixture.css") { res.setHeader("Content-Type", "text/css"); res.end(css); return; }
    if (url.pathname.startsWith("/api/")) { res.writeHead(503, { "Content-Type": "application/json" }).end('{"error":"No backend in synthetic fixture"}'); return; }
    const asset = path.resolve("public", "." + url.pathname);
    if (asset.startsWith(path.resolve("public") + path.sep) && fs.existsSync(asset) && fs.statSync(asset).isFile()) {
      const type = asset.endsWith(".png") ? "image/png" : asset.endsWith(".svg") ? "image/svg+xml" : asset.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
      res.writeHead(200, { "Content-Type": type }); res.end(fs.readFileSync(asset)); return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;font-family:Arial,sans-serif}*{box-sizing:border-box}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const inputs = Object.keys(built.metafile.inputs).filter(file => !file.includes(":") && fs.existsSync(file));
  return {
    origin: "http://127.0.0.1:" + server.address().port, requests,
    sourceHashes: Object.fromEntries(inputs.map(file => [file.replaceAll("\\", "/"), createHash("sha256").update(fs.readFileSync(file)).digest("hex")])),
    metafile: built.metafile,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
