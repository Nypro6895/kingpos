import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyAppLocalNotices} from './app-local-notices.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.resolve(process.argv[2]??path.join(root,'ios/Reylumi/LocalAppBundle'));
const manifest=JSON.parse(await fs.readFile(path.join(output,'manifest.json'),'utf8'));
const notices=await verifyAppLocalNotices(root,output,manifest);
console.log(JSON.stringify({verified:true,output,notices}));
