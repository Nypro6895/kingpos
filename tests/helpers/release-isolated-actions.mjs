import fs from 'node:fs';
export const releaseIsolatedActions={name:'release-isolated-server-actions',setup(b){
 b.onLoad({filter:/\.tsx?$/},({path})=>{const source=fs.readFileSync(path,'utf8');if(!/^\s*['"]use server['"]/.test(source))return;return{loader:'js',contents:[...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(m=>`export async function ${m[1]}(){throw Error('Unexpected server action in isolated release QA')}`).join('\n')};});
}};
