import assert from 'node:assert/strict';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium, webkit} from 'playwright-core';
import {startPublicBookingFixture} from './public-booking-flow-fixture.mjs';

const token='00000000-0000-4000-8000-000000000abc';
const url='https://checkout.stripe.com/c/pay/cs_synthetic#fixture';
const payment={token, url, checkout:'hosted', account:'acct_fixture', amountCents:2000};
const open={ok:false,message:'Your appointment will be submitted after payment.',payment};
const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]];
const matrix=[...sizes,...sizes.map(([w,h])=>[h,w]),[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]];
const evidence=process.env.BOOKING_HANDOFF_QA_OUTPUT;
const chrome=process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const useWebKit=process.env.BOOKING_HANDOFF_WEBKIT==='1';
const engine=useWebKit?webkit:chromium;
const executablePath=useWebKit||!existsSync(chrome)?engine.executablePath():chrome;

async function manualScript(){
  const source=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {ManualBookingPayment} from './components/manual-booking-payment';
    createRoot(document.getElementById('root')).render(<ManualBookingPayment view={{
      token:'${token}',customerName:'Demo Customer',timezone:'America/Chicago',startAt:'2099-12-11T15:00:00Z',
      expiresAt:'2099-12-11T14:00:00Z',amountCents:2000,totalCents:4000,status:'pending',services:[{name:'Gel manicure',price:40}]
    }}/>);
  `},jsx:'automatic',bundle:true,write:false,platform:'browser',define:{'process.env.NEXT_PUBLIC_BOOKING_STRIPE_PUBLISHABLE_KEY':'""'}});
  return source.outputFiles[0].text;
}

test('public and manual appointment deposits resume the same hosted session on iOS', {skip:!existsSync(executablePath),timeout:150000},async t=>{
  const fixture=await startPublicBookingFixture();
  t.after(()=>fixture.close());
  const browser=await engine.launch({executablePath,headless:true});
  t.after(()=>browser.close());
  const manual=await manualScript();
  const records=[];
  for(const [kind,bridge] of [['public','ready'],['manual','missing'],['manual','throw'],['manual','invalid'],['manual','wrong-order']]){
    await t.test(kind+' / '+bridge,async()=>{
      const page=await browser.newPage({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 ReylumiIOS/1.0'});
      const errors=[],external=[],submits=[];
      page.setDefaultTimeout(9000);
      page.on('pageerror',error=>errors.push(error.message));
      page.on('response',r=>{if(r.status()>=400)errors.push(new URL(r.url()).pathname)});
      page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
      let status=open,reads=0;
      await page.addInitScript(mode=>{
        window.calls=[];
        if(mode==='missing')return;
        window.__reylumiNativePayments=1;
        Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{reylumi:{postMessage:body=>{
          window.calls.push(body);if(mode==='throw')throw Error('Synthetic bridge failure');
        }}}}});
      },bridge);
      await page.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url());
        if(u.origin!==fixture.origin){external.push(u.origin);return route.abort();}
        if(u.pathname==='/api/membership/salon-badges')return route.fulfill({json:{badges:[]}});
        if(u.pathname==='/manual')return route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><main class="mx-auto grid max-w-xl gap-4 p-6"><h1 class="text-2xl font-semibold">Booking payment</h1><div id="root"></div></main><script src="/manual.js"></script>'});
        if(u.pathname==='/manual.js')return route.fulfill({contentType:'text/javascript',body:manual});
        if(u.pathname==='/'){
          const response=await route.fetch();
          const body=(await response.text()).replace('<head>','<head><meta charset="utf-8">').replace('<script src="/fixture.js">','<script>window.fixtureData.bookingDeposit.checkout="hosted";window.fixtureData.bookingDeposit.testMode=false;</script><script src="/fixture.js">');
          return route.fulfill({response,body});
        }
        if(u.pathname==='/__fixture/create'||u.pathname==='/api/booking-payment/manual'){
          submits.push({method:req.method(),body:req.postDataJSON()});
          const patch=bridge==='invalid'?{url:'https://checkout.stripe.com.example.invalid/'}:bridge==='wrong-order'?{token:'other'}:{};
          return route.fulfill({json:{...open,payment:{...payment,...patch}}});
        }
        if(u.pathname==='/api/booking-payment/status'){
          reads++;assert.equal(u.searchParams.get('token'),token);assert.equal(req.method(),'GET');
          return route.fulfill({json:status});
        }
        return route.continue();
      });
      try{
        if(kind==='public'){
          await page.goto(fixture.origin+'/?session=hosted&scenario=payment&linked=1');
          await page.getByLabel('Full name').fill('Sam Park');
          await page.getByLabel('Phone',{exact:false}).fill('4145550182');
          await page.getByLabel('Email',{exact:false}).fill('sam@example.test');
          await page.getByTestId('public-booking-next').click();
        }else{
          await page.goto(fixture.origin+'/manual');
          await page.getByLabel('Email for your receipt').fill('sam@example.test');
          await page.getByRole('button',{name:'Continue to payment'}).click();
        }
        const resume=page.getByRole('link',{name:/Continue payment/});
        if(['invalid','wrong-order'].includes(bridge)){
          await page.getByRole('alert').waitFor();
          assert.equal(await resume.count(),0);assert.equal(reads,0);
        }else{
          await resume.waitFor();
          assert.equal(await resume.getAttribute('href'),url);
          assert.equal(await resume.getAttribute('referrerpolicy'),'no-referrer');
          if(kind==='public')assert.equal(submits[0].body.paymentCheckout,'hosted');
          if(bridge!=='throw')for(const [width,height] of matrix){
            await page.setViewportSize({width,height});
            await resume.scrollIntoViewIfNeeded();
            const result=await resume.evaluate(el=>{
              const rect=el.getBoundingClientRect(), range=document.createRange();
              range.selectNodeContents(el);
              const label=range.getBoundingClientRect();
              return {targetHeight:rect.height,left:rect.left,right:rect.right,overflow:document.documentElement.scrollWidth-innerWidth,
                labelFits:label.top>=rect.top&&label.bottom<=rect.bottom&&label.left>=rect.left&&label.right<=rect.right,
                reachable:el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))};
            });
            records.push({kind,width,height,...result});
            assert(result.targetHeight>=44&&result.overflow<=1&&result.left>=-1&&result.right<=width+1&&result.reachable&&result.labelFits,JSON.stringify(records.at(-1)));
            if(evidence&&[320,820,1366].includes(width)){
              mkdirSync(evidence,{recursive:true});
              await page.screenshot({path:path.join(evidence,kind+'-'+width+'x'+height+'.png')});
            }
          }
          // Observe the native tap target while preventing any actual Stripe navigation.
          await resume.evaluate(el=>{el.addEventListener('click',event=>{event.preventDefault();window.tapped=el.href},{once:true})});
          await resume.click();
          assert.equal(await page.evaluate(()=>window.tapped),url);
          status=bridge==='throw'?{ok:false,code:'expired',message:'This checkout expired.'}:{ok:true,manageToken:'synthetic',message:'Appointment paid.'};
          await page.evaluate(()=>window.dispatchEvent(new CustomEvent('reylumi:foreground')));
          await page.getByText(status.message,{exact:true}).waitFor();
          assert.equal(await resume.count(),0);
          if(status.ok)assert.equal(await page.getByText('Cancel unpaid hold').count(),0);
        }
        assert.equal(submits.length,1);assert.equal(submits[0].method,'POST');
        assert.deepEqual(await page.evaluate(()=>window.calls),['ready','throw'].includes(bridge)?[{action:'open-payment',url}]:[]);
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
      }finally{await page.close();}
    });
  }
  if(evidence){mkdirSync(evidence,{recursive:true});writeFileSync(path.join(evidence,'geometry.json'),JSON.stringify({engine:engine.name(),records},null,2));}
});
