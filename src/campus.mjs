import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {isCampus} from './node-alerts.mjs';

const busy=new Set(['checking','login','verifying']);
const results=new Set(['healthy','restored','ssh','cancelled','failed','gateway','uncertain','setup','timeout','local']);
const same=(a,b)=>a.length===b.length&&timingSafeEqual(a,b);
const init=db=>db.exec('CREATE TABLE IF NOT EXISTS campus_check(id INTEGER PRIMARY KEY CHECK(id=1),at INTEGER NOT NULL)');
export function recheckQueue(db){
 init(db);
 const pending=db.prepare('SELECT at FROM campus_check WHERE id=1');
 const remove=db.prepare('DELETE FROM campus_check WHERE id=1 AND at=?');
 return (now=Date.now())=>{
  const entry=pending.get();
  return !!entry&&remove.run(entry.at).changes===1&&now-entry.at<120000;
 };
}
export function campusForServer(store,dir){
 try{return createCampus(store,readFileSync(path.join(dir,'uk-worker.key'),'utf8').trim());}
 catch(e){if(e.code!=='ENOENT')console.warn('UK desktop pairing unavailable');return null;}
}
// One paired desktop can wait for a fixed action. A browser can neither supply a
// command nor receive a job ID, machine key, school credential or VPN session.
export function createCampus(store,key,clock=Date.now){
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid worker pairing');
 init(store.db);
 const expected=Buffer.from('Bearer '+key);
 let waiting=null,job=null;
 function expire(){
  if(job&&busy.has(job.status)&&clock()-job.started>=720000){
   job.status='timeout';job.updated=clock();
  }
 }
 function available(){return store.inventory().some(n=>isCampus(n.name));}
 function snapshot(){
  expire();
  return {available:available(),online:!!waiting||!!job&&busy.has(job.status),
   status:job?.status||'idle',updated:job?.updated||null};
 }
 function request(req,res){
  if(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length)return res.sendStatus(400);
  expire();
  if(!available())return res.status(409).json({error:'当前没有 UK 校园线路'});
  if(job&&(busy.has(job.status)||clock()-job.started<20000))return res.status(409).json({error:'上一次检查尚未结束或刚刚完成，请稍后再试'});
  if(!waiting||waiting.destroyed)return res.status(409).json({error:'请先双击电脑桌面的「Kenxu 管理中心」，再试一次。'});
  store.audit(req.user.username,'uk-relay-check','UK');
  job={id:randomBytes(16).toString('hex'),status:'checking',started:clock(),updated:clock()};
  const desktop=waiting;waiting=null;
  desktop.json({id:job.id});
  res.status(202).json(snapshot());
 }
 function worker(req,res){
  if(!same(Buffer.from(req.headers.authorization||''),expected))return res.sendStatus(403);
  const data=req.body||{};
  if(data.action==='claim'&&Object.keys(data).length===1){
   expire();
   // Keep one long poll even if a previous worker disconnected mid-job.
   // Only a new admin request can dispatch work, after completion or expiry.
   if(waiting)return res.sendStatus(409);
   waiting=res;
   const timer=setTimeout(()=>{if(waiting===res){waiting=null;res.json({id:null});}},25000);
   res.once('close',()=>{clearTimeout(timer);if(waiting===res)waiting=null;});
   return;
  }
  if(data.action!=='report'||Object.keys(data).length!==3||(!results.has(data.status)&&!['login','verifying'].includes(data.status)))return res.sendStatus(400);
  expire();
  if(!job||!busy.has(job.status)||data.id!==job.id)return res.sendStatus(409);
  job.status=data.status;job.updated=clock();
  if(results.has(job.status)){
   if(['healthy','restored','local'].includes(job.status))
    store.db.prepare('INSERT OR REPLACE INTO campus_check(id,at) VALUES(1,?)').run(clock());
   store.audit('desktop','uk-relay-result','UK',{status:job.status});
  }
  res.json({ok:true});
 }
 function close(){if(waiting){waiting.json({id:null});waiting=null;}}
 return {worker,request,snapshot,close};
}
