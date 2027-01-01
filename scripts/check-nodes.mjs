import {openStore} from '../src/store.mjs';
import {probeNode} from '../src/probe.mjs';
import {existsSync} from 'node:fs';
import {isCampus,reportFailures,operatorBinding,qqPrivateSender} from '../src/node-alerts.mjs';
import {recheckQueue} from '../src/campus.mjs';
import {mkdir,open,readFile,unlink} from 'node:fs/promises';
import path from 'node:path';
if(!process.env.DATA_DIR)throw Error('Explicit private DATA_DIR is required');
const dir=path.join(path.resolve(process.env.DATA_DIR),'node-checks');await mkdir(dir,{recursive:true,mode:0o700});const lock=path.join(dir,'process.lock');let handle;
try{handle=await open(lock,'wx',0o600);}catch(e){if(e.code!=='EEXIST')throw e;const pid=Number(await readFile(lock,'utf8'));if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Node checker lock is incomplete; inspect it before restarting');let alive=false;try{process.kill(pid,0);alive=true;}catch(error){if(error.code!=='ESRCH')throw error;}if(alive)throw Error('Node checker already running');await unlink(lock);handle=await open(lock,'wx',0o600);}
await handle.writeFile(String(process.pid));const store=openStore(process.env.DATA_DIR);let stopping=false;
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{stopping=true;});
const recheck=recheckQueue(store.db);
const qq=qqPrivateSender(()=>operatorBinding(process.env.DATA_DIR));
const exclusions=path.join(dir,'excluded.json');
const disabled=existsSync(exclusions)?JSON.parse(await readFile(exclusions,'utf8')):[];
if(!Array.isArray(disabled)||disabled.some(id=>typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id)))throw Error('Invalid checker exclusions');
const excluded=new Set(disabled);
async function check(campusOnly=false){
  const source=store.source(),ids=store.inventory().filter(n=>!excluded.has(n.id)),started=Date.now();let normal=0,checked=0;
  const proxies=source?.proxies||[],byName=new Map(proxies.map(proxy=>[proxy.name,proxy]));
  for(const {id,name} of ids){
   if(stopping)break;
   if(campusOnly&&!isCampus(name))continue;
   const proxy=byName.get(name);
   const front=byName.get(proxy['dialer-proxy']);
   const result=await probeNode(proxy,{directory:dir,front});
   store.health.record(id,proxy,result,front);
   checked++;
   if(result.status==='normal')normal++;
  }
  let alert;
  if(!stopping&&!campusOnly)store.health.completeRound(started);
  if(!stopping&&existsSync(path.join(process.env.DATA_DIR,'node-alerts.json'))){
   try{alert=await reportFailures(store.db,store.health.nodes(ids.map(n=>n.id),{forAlerts:!campusOnly}),qq,{started,campusOnly});}
   catch{alert={state:'unavailable'};}
  }
  console.log(JSON.stringify({checked,normal,cycleMs:Date.now()-started,alert,campusOnly}));
}
try{
 do{
  await check();
  if(process.argv.includes('--once'))break;
  const next=Date.now()+store.getSettings().healthCheckMinutes*60000;
  while(!stopping&&Date.now()<next){
   await new Promise(r=>setTimeout(r,3000));
   if(!stopping&&recheck())await check(true);
  }
 }while(!stopping);
}finally{store.close();await handle.close();await unlink(lock);}
