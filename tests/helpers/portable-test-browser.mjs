import {existsSync} from 'node:fs';
import {chromium,webkit} from 'playwright-core';

export const portableTestBrowserEngine=process.env.TEST_BROWSER_ENGINE?.trim().toLowerCase()||'chromium';
if(!['chromium','webkit'].includes(portableTestBrowserEngine))throw Error('TEST_BROWSER_ENGINE must be chromium or webkit.');

/** Real browser engines; neither Chromium nor desktop WebKit certifies physical iPad/PWA behavior. */
export function launchPortableTestBrowser(){
 const engine=portableTestBrowserEngine==='webkit'?webkit:chromium;
 const executablePath=portableTestBrowserEngine==='webkit'
  ?process.env.TEST_WEBKIT_PATH||webkit.executablePath()
  :process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
 if(!existsSync(executablePath))throw Error(`The ${portableTestBrowserEngine} test browser is unavailable: ${executablePath}`);
 return engine.launch({executablePath,headless:true});
}
