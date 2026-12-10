import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';

const bin=process.env.POSTGRES_BIN_DIR??'C:/Reylumi/kingpos/work/explore-load-runtime/pgsql/bin';
const executable=name=>path.join(bin,name+(process.platform==='win32'?'.exe':''));
export const postgresAvailable=fs.existsSync(executable('postgres'));

function run(command,args,input='') {
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});let output='',error='';
  child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>error+=chunk);child.on('error',reject);
  const starting=path.basename(command).startsWith('pg_ctl')&&args.includes('start');
  child.on(starting?'exit':'close',code=>{
   if(starting){child.stdout.destroy();child.stderr.destroy();}
   if (code===0) resolve(output.trim());
   else reject(new Error(`${path.basename(command)} exited ${code}: ${error.slice(-3500)}`));
  });
  child.stdin.end(input);
 });
}

/** A new loopback-only cluster containing synthetic fixtures; no supplied URL. */
export async function withIsolatedPostgres(callback,{label='booking'}={}) {
 if(!postgresAvailable)throw new Error('Local PostgreSQL binaries are unavailable. Set POSTGRES_BIN_DIR.');
 if(!/^[a-z0-9-]+$/.test(label))throw new Error('Invalid test cluster label.');
 const runtime=fs.mkdtempSync(path.join(os.tmpdir(),`reylumi-${label}-pg-`));
 const data=path.join(runtime,'data');let started=false;
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
 const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const sql=statement=>run(executable('psql'),['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','booking_qa','-d','postgres'],statement);
 const scalar=async statement=>JSON.parse(await sql(`select json_agg(result) from (${statement}) result;`));
 try{
  await run(executable('initdb'),['-D',data,'-U','booking_qa','-A','trust','-E','UTF8','--locale=C']);
  await run(executable('pg_ctl'),['-D',data,'-l',path.join(runtime,'server.log'),'-o',`-h 127.0.0.1 -p ${port} -c fsync=off`,'-w','start']);started=true;
  return await callback({sql,scalar,port,runtime});
 }finally{
  if(started)await run(executable('pg_ctl'),['-D',data,'-m','fast','-w','stop']);
 }
}
