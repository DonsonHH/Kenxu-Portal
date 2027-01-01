import {createDecipheriv,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';

// Read the operator's existing sealed bot binding only when an incident needs it.
// Nothing from the bot is included in a browser response or passed to Xray.
export function operatorBinding(directory){
 const file=path.join(directory,'node-alerts.json');
 const {vault}=JSON.parse(readFileSync(file,'utf8'));
 if(!path.isAbsolute(vault))throw Error('Invalid QQ binding');
 const data=readFileSync(path.join(vault,'bot.sealed'));
 if(data.subarray(0,3).toString()!=='MW1')throw Error('Invalid QQ envelope');
 const key=readFileSync(path.join(vault,'dashboard.key'));
 try{
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(3,15));
  decipher.setAAD(Buffer.from('qq-private-inbox-v1'));
  decipher.setAuthTag(data.subarray(15,31));
  const clear=Buffer.concat([decipher.update(data.subarray(31)),decipher.final()]);
  try{
   const {owner,app_id,app_secret}=JSON.parse(clear.toString());
   return {owner,app_id,app_secret};
  }finally{clear.fill(0);}
 }finally{key.fill(0);}
}

export function qqPrivateSender(getBinding,request=fetch){
 async function post(pathname,payload,token){
  const headers={'Content-Type':'application/json'};
  if(token)headers.Authorization='QQBot '+token;
  const response=await request('https://api.bot.qq.com'+pathname,{
   method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(10000)
  });
  if(!response.ok)throw Error('QQ request rejected');
  const data=await response.json();
  if(!data||data.code)throw Error('QQ request rejected');
  return data;
 }
 return async text=>{
  const {app_id,app_secret,owner}=getBinding();
  if(!/^[0-9]{6,20}$/.test(app_id)||typeof owner!=='string'||!/^[a-zA-Z0-9_-]{6,160}$/.test(owner)||
    typeof app_secret!=='string'||app_secret.length<16||!text||text.length>1800)throw Error('Invalid QQ configuration');
  const {access_token}=await post('/app/getAppAccessToken',{appId:app_id,clientSecret:app_secret});
  if(typeof access_token!=='string'||!access_token)throw Error('QQ authorization failed');
  const receipt=await post('/v2/users/'+owner+'/messages',{msg_type:0,content:text},access_token);
  if(typeof receipt.id!=='string'||!receipt.id.trim())throw Error('QQ did not confirm delivery');
 };
}

export const isCampus=name=>/^UK@GUSecure2(?:🇬🇧)?$/u.test(name);
const beijing=at=>new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
function notice(nodes,recovered=false){
 const active=nodes.filter(n=>!n.kind);
 const title=recovered?'延迟提醒 · 上次故障已恢复':active.length?'节点连接异常':'延迟提醒 · 此前线路异常';
 const lines=['【Kenxu】'+title,'各线路首次异常（北京时间）'];
 for(const node of nodes){
  const name=node.name.replace(/[^\p{L}\p{N}@ _-]/gu,'').slice(0,48)||'未命名线路';
  const prefix=node.kind==='changed'?'旧配置 · ':node.kind==='prior'?'此前 · ':'';
  lines.push(prefix+name+' · '+beijing(node.started));
 }
 if(!active.length)return lines.join('\n');
 if(active.some(n=>isCampus(n.name)))lines.push('UK 校园会话可能需要重新登录。请在电脑打开「Kenxu 管理中心」→「节点管理」→「检查并登录 UK」，按提示完成学校验证。');
 else lines.push('请到 Kenxu 管理中心的「节点管理」查看。');
 return lines.join('\n');
}

// History is ordered and scoped to the current probe configuration. A quick
// manual recheck must not turn a few seconds of failures into three rounds.
function failureStart({history,checkedAt,checkIntervalMinutes},since){
 const interval=checkIntervalMinutes*60000;
 let first=checkedAt,count=0,newer;
 for(let i=(history?.length??0)-1;i>=0;i--){
  const sample=history[i];
  if(sample.at<since||sample.status!=='failed')break;
  if(sample.round===null)continue;
  if(newer&&sample.round&&sample.round.index!==newer.index+1)break;
  // The checker waits after the entire scan. Only idle time is a sampling gap.
  const gap=(newer?.started??first)-(sample.round?.finished??sample.at);
  if(gap>2*interval+120000)break;
  newer=sample.round;
  first=sample.at;
  count++;
 }
 return count>=3&&checkedAt-first>=2*interval?first:null;
}

function transaction(db,work){
 db.exec('BEGIN IMMEDIATE');
 try{const result=work();db.exec('COMMIT');return result;}
 catch(error){db.exec('ROLLBACK');throw error;}
}

function alertTables(db,intervalMinutes){
 db.exec(`CREATE TABLE IF NOT EXISTS node_alerts(proxy_id TEXT PRIMARY KEY,started INTEGER NOT NULL,notified INTEGER,signature TEXT,name TEXT);
 CREATE TABLE IF NOT EXISTS node_fleet_alert(id INTEGER PRIMARY KEY CHECK(id=1),started INTEGER NOT NULL,notified INTEGER,ended INTEGER,previous INTEGER);
 CREATE TABLE IF NOT EXISTS node_fleet_watch(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL,since INTEGER NOT NULL,observing INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS node_alert_pending(proxy_id TEXT NOT NULL,started INTEGER NOT NULL,kind TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(proxy_id,started));`);
 if(!db.prepare('PRAGMA table_info(node_alerts)').all().some(c=>c.name==='signature')){
  db.exec('ALTER TABLE node_alerts ADD COLUMN signature TEXT; ALTER TABLE node_alerts ADD COLUMN name TEXT');
 }
 // A rollback can insert legacy rows after the schema migration.
 if(db.prepare('SELECT 1 FROM node_alerts WHERE signature IS NULL LIMIT 1').get()&&
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='node_checks'").get()){
  const cutoff=Date.now()-7*86400000;
  db.prepare(`UPDATE node_alerts SET signature=(SELECT CASE WHEN c.status='failed' THEN c.signature END
   FROM node_checks c WHERE c.proxy_id=node_alerts.proxy_id AND c.at>=node_alerts.started
   AND (c.at=node_alerts.started OR (node_alerts.started<? AND c.at<=? AND node_alerts.notified IS NOT NULL))
   ORDER BY c.at LIMIT 1) WHERE signature IS NULL`).run(cutoff,cutoff+intervalMinutes*120000+120000);
 }
}

// Keep the old singleton for confirmed outages only. A one-round blip still
// establishes a new observation boundary when the first line comes back.
function observeFleet(db,nodes,started,queue){
 const event=db.prepare('SELECT * FROM node_fleet_alert WHERE id=1').get();
 const watch=db.prepare('SELECT * FROM node_fleet_watch WHERE id=1').get();
 let active=event?.ended===null?event.started:null;
 let since=watch?.since??event?.ended??0;
 if(event?.notified){
  // An older checker may have received the receipt while rolled back.
  db.prepare("DELETE FROM node_alert_pending WHERE proxy_id='' AND started IN (?,?)").run(event.started,event.previous);
 }else if(event){
  queue.run('',event.started,'fleet','');
  if(event.previous!==null)queue.run('',event.previous,'fleet','');
 }
 const normal=nodes.filter(n=>n.status==='normal'&&n.checkedAt>=started).length;
 const allFailed=nodes.length>1&&nodes.every(n=>n.status==='failed'&&n.checkedAt>=started);
 const scope=createHash('sha256').update(JSON.stringify(nodes.map(n=>[n.id,n.probeSignature]).sort())).digest('hex');
 const observing=watch?.observing||active!==null;
 const changed=watch?watch.scope!==scope:active!==null&&!nodes.every(n=>n.history?.some(s=>
  s.status==='failed'&&s.at<=active&&active-s.at<=n.checkIntervalMinutes*120000+120000));
 if(observing&&(normal||nodes.length<2||changed)){
  since=started;
  if(active!==null)db.prepare('UPDATE node_fleet_alert SET ended=? WHERE id=1').run(started);
  active=null;
 }else if(observing&&!allFailed)return {hold:true};
 if(allFailed||observing){
  if(watch?.scope!==scope||watch.since!==since||watch.observing!==Number(allFailed))
   db.prepare('INSERT OR REPLACE INTO node_fleet_watch VALUES(1,?,?,?)').run(scope,since,Number(allFailed));
 }
 if(allFailed&&active===null){
  const starts=nodes.map(n=>failureStart(n,since));
  if(starts.includes(null))return {hold:true};
  active=Math.max(...starts);
  db.prepare('INSERT OR REPLACE INTO node_fleet_alert(id,started) VALUES(1,?)').run(active);
  queue.run('',active,'fleet','');
  // The durable fleet message supersedes outstanding active route warnings.
  db.exec('DELETE FROM node_alerts WHERE notified IS NULL');
 }
 return {active,since,normal,total:nodes.length};
}

function fleetNotice(chunk,{active,normal,total}){
 const live=chunk.some(event=>event.started===active);
 const title=live?'全线探测异常':'延迟提醒 · 上次全线探测异常';
 const detail=live?'所有线路连续探测失败。请优先检查 Jetson 的网络、DNS 和检测服务。':
  `Jetson 当前已探通 ${normal}/${total} 条线路，请核查当时的网络。`;
 return [`【Kenxu】${title}`,'首次全线异常（北京时间）',...chunk.map(e=>beijing(e.started)),detail].join('\n');
}

function observe(db,nodes,started,campusOnly){
 alertTables(db,nodes[0]?.checkIntervalMinutes??0);
 if(!campusOnly&&!nodes.length){
  db.exec('DELETE FROM node_alerts; DELETE FROM node_fleet_alert; DELETE FROM node_fleet_watch; DELETE FROM node_alert_pending');
  return [];
 }
 const queue=db.prepare('INSERT OR IGNORE INTO node_alert_pending VALUES(?,?,?,?)');
 const states=new Map(db.prepare('SELECT * FROM node_alerts').all().map(row=>[row.proxy_id,row]));
 const current=new Map(nodes.map(n=>[n.id,n]));
 const clear=db.prepare('DELETE FROM node_alerts WHERE proxy_id=?');
 for(const [id,event] of states){
  const node=current.get(id);
  if(campusOnly&&(!node||!isCampus(node.name)||node.checkedAt<started))continue;
  const changed=node&&(event.signature??'')!==(node.probeSignature??'');
  const recovered=node&&(node.status==='normal'||node.history?.some(s=>s.status==='normal'&&s.at>event.started));
  if(!node||changed||recovered){
   if(node&&!event.notified)queue.run(id,event.started,changed?'changed':'recovered',event.name??(changed?'原线路':node.name));
   clear.run(id);states.delete(id);
  }
 }
 if(campusOnly)return [];
 const forget=db.prepare('DELETE FROM node_alert_pending WHERE proxy_id=?');
 for(const {proxy_id} of db.prepare("SELECT DISTINCT proxy_id FROM node_alert_pending WHERE proxy_id!=''").all())
  if(!current.has(proxy_id))forget.run(proxy_id);
 const fleet=observeFleet(db,nodes,started,queue);
 if(fleet.hold)return [];
 const batches=[[db.prepare("SELECT * FROM node_alert_pending WHERE kind='fleet' ORDER BY started DESC").all(),chunk=>fleetNotice(chunk,fleet)]];
 if(fleet.active!==null)return batches;
 const pending=[],recovered=[];
 const start=db.prepare('INSERT INTO node_alerts(proxy_id,started,signature,name) VALUES(?,?,?,?)');
 for(const node of nodes){
  let event=states.get(node.id);
  if(event&&!event.notified&&event.started<fleet.since){
   queue.run(node.id,event.started,'prior',event.name??node.name);
   clear.run(node.id);event=null;
  }
  if(node.status!=='failed'||event?.notified)continue;
  const first=event?.started??failureStart(node,fleet.since);
  if(first===null)continue;
  if(!event)start.run(node.id,first,node.probeSignature??'',node.name);
  pending.push({proxy_id:node.id,name:node.name,started:first});
 }
 for(const event of db.prepare("SELECT * FROM node_alert_pending WHERE kind!='fleet' ORDER BY started").all()){
  if(event.kind==='recovered')recovered.push(event);
  else if(current.get(event.proxy_id)?.status!=='failed'||states.get(event.proxy_id)?.notified||pending.some(n=>n.proxy_id===event.proxy_id))pending.push(event);
 }
 return [...batches,[pending,notice],[recovered,chunk=>notice(chunk,true)]];
}

// Only the singleton checker sends. Commit each batch after a receipt, never
// holding a database lock while waiting for QQ.
export async function reportFailures(db,nodes,send,{started=Math.min(...nodes.map(n=>n.checkedAt)),campusOnly=false}={}){
 const batches=transaction(db,()=>observe(db,nodes,started,campusOnly));
 let count=0,remaining=batches.reduce((sum,[rows])=>sum+rows.length,0);
 for(const [rows,format] of batches){
  for(let i=0;i<rows.length;i+=20){
   const chunk=rows.slice(i,i+20),text=format(chunk);
   try{await send(text);}catch{return {state:'retry',count:remaining};}
   transaction(db,()=>{
    for(const {proxy_id,started,kind} of chunk){
     if(kind)db.prepare('DELETE FROM node_alert_pending WHERE proxy_id=? AND started=?').run(proxy_id,started);
     if(kind==='fleet')db.prepare('UPDATE node_fleet_alert SET notified=?,previous=NULL WHERE started=?').run(Date.now(),started);
     if(!kind)db.prepare('UPDATE node_alerts SET notified=? WHERE proxy_id=? AND started=?').run(Date.now(),proxy_id,started);
    }
   });
   count+=chunk.length;remaining-=chunk.length;
  }
 }
 return {state:count?'accepted':'quiet',count};
}
