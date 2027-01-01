import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHealth} from '../src/health.mjs';
import {reportFailures,qqPrivateSender} from '../src/node-alerts.mjs';

const row=(id,status='failed',at=100)=>({id,name:id==='uk'?'UK@GUSecure2🇬🇧':'SG@Azure1🇸🇬',status,checkedAt:at});
const interval=15*60_000,base=Date.UTC(2026,0,1,2);
function sample(id,series,at=base){
 const history=series.map((status,i)=>({status,at:at+i*interval}));
 return {...row(id,history.at(-1).status,history.at(-1).at),history,checkIntervalMinutes:15};
}
test('one or two failed rounds stay quiet, a third confirms the original time, then recovery resets',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const cycle=(...series)=>reportFailures(db,[sample('sg',series)],text=>sent.push(text));
 try{
  for(const n of [1,2]){
   const failures=Array(n).fill('failed');
   await cycle(...failures);await cycle(...failures,'normal');
  }
  assert.deepEqual(sent,[]);
  await cycle('failed','failed','failed');
  assert.equal(sent.length,1);assert.match(sent[0],/SG@Azure1.*10:00:00/);
  await cycle('failed','failed','failed','failed');
  await cycle('normal');await cycle('normal','failed','failed');
  assert.equal(sent.length,1);
  await cycle('normal','failed','failed','failed');
  assert.equal(sent.length,2);assert.match(sent[1],/10:15:00/);
 }finally{db.close();}
});
const confirmed=(id,first=base)=>sample(id,['failed','failed','failed'],first);
test('slow full scans count once each, while a real pause, skipped round or campus retry cannot confirm a failure',async()=>{
 const original=Date.now,proxy={name:'Exit','kenxu-route-id':'b'.repeat(24)},id=proxy['kenxu-route-id'];
 try{
  for(const mode of ['slow','pause','missing','quick','manual success']){
   const db=new DatabaseSync(':memory:'),sent=[];
   try{
    const health=createHealth({db,source:()=>({proxies:[proxy]}),getSettings:()=>({healthCheckMinutes:15})});
    const duration=3*interval;
    let started=base;
    for(let i=0;i<3;i++){
     if(mode==='pause'&&i===1)started+=4*interval;
     if(i===1&&mode==='quick'){
      Date.now=()=>started;
      health.record(id,proxy,{at:started-100,status:'failed',latency:null});
      await reportFailures(db,health.nodes(),()=>assert.fail('manual send'),{started:started-100,campusOnly:true});
      continue;
     }
     Date.now=()=>started+duration;
     if(i!==1||mode!=='missing')health.record(id,proxy,{at:started+100,status:'failed',latency:null});
     health.completeRound(started);
     if(i!==1||mode!=='missing')assert.equal(health.nodes()[0].status,'stale');
     await reportFailures(db,health.nodes(null,{forAlerts:true}),text=>sent.push(text),{started});
     if(i===1&&mode==='manual success')health.record(id,proxy,{at:started+duration+100,status:'normal',latency:10});
     started+=duration+interval;
    }
    assert.equal(sent.length,mode==='slow'?1:0,mode);
    if(sent.length)assert.match(sent[0],/10:00:00/);
    assert.doesNotMatch(JSON.stringify(health.nodes()),/round|signature|[a-f0-9]{64}/i);
   }finally{db.close();}
  }
 }finally{Date.now=original;}
});

test('confirmed outages are batched, rearmed on recovery and forgotten on retirement',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const cycle=(...nodes)=>reportFailures(db,[...nodes,row('other','normal')],async text=>{sent.push(text);});
 await cycle(row('sg','normal'),row('uk','pending'));
 await cycle(confirmed('sg'),confirmed('uk'));
 assert.equal(sent.length,1);assert.match(sent[0],/SG@Azure1/);assert.match(sent[0],/UK@GUSecure2/);
 assert.match(sent[0],/Kenxu 管理中心.*节点管理.*UK/);assert.doesNotMatch(sent[0],/https?:|cookie|已过期/i);
 await cycle(row('sg','failed',200),row('uk','stale'));
 await cycle(row('sg','unsupported'),row('uk','failed',300));
 assert.equal(sent.length,1);
 await cycle(row('sg','normal',400),row('uk','failed',400));
 await cycle(confirmed('sg',base+4*interval),row('uk','failed',500));
 assert.equal(sent.length,2);assert.doesNotMatch(sent[1],/UK/);
 await cycle(row('sg','normal',600));await cycle(row('sg','normal',700),confirmed('uk',base+8*interval));
 assert.equal(sent.length,3);
 db.close();
});
test('failed delivery is retried, with a recovery annotation when the incident has already ended',async()=>{
 const db=new DatabaseSync(':memory:');let count=0;
 const reject=()=>{count++;throw Error('private failure detail')};
 const result=await reportFailures(db,[confirmed('sg')],reject);
 assert.equal(result.state,'retry');assert.doesNotMatch(JSON.stringify(result),/private failure/);
 await reportFailures(db,[row('sg','failed',200)],()=>count++);
 await reportFailures(db,[row('sg','failed',300)],reject);
 assert.equal(count,2);
 await reportFailures(db,[confirmed('uk')],reject);
 const after=[];
 await reportFailures(db,[row('uk','normal',200)],text=>after.push(text));
 assert.equal(after.length,1);assert.match(after[0],/已恢复/);assert.doesNotMatch(after[0],/完成学校验证/);
 await reportFailures(db,[row('uk','normal',300)],reject);
 assert.equal(count,3);db.close();
});
test('a retry batched with a new incident preserves each first failure in Beijing time',async()=>{
 const db=new DatabaseSync(':memory:'),first=Date.UTC(2026,0,1,2),next=first+900000;
 try{
  await reportFailures(db,[confirmed('sg',first)],()=>{throw Error('offline');});
  const sent=[];
  await reportFailures(db,[confirmed('sg',next),confirmed('uk',next),row('other','normal')],text=>sent.push(text));
  assert.equal(sent.length,1);
  assert.match(sent[0],/SG@Azure1.*10:00:00/);
  assert.match(sent[0],/UK@GUSecure2.*10:15:00/);
 }finally{db.close();}
});
test('repeated whole-fleet failures yield one Jetson warning and no campus advice or duplicate',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const cycle=(...nodes)=>reportFailures(db,nodes,text=>sent.push(text));
 try{
  await cycle(confirmed('sg'),sample('uk',['failed','failed'],base+interval));
  assert.deepEqual(sent,[]);
  await cycle(confirmed('sg'),confirmed('uk',base+interval));
  await cycle(confirmed('sg'),confirmed('uk',base+interval));
  assert.equal(sent.length,1);assert.match(sent[0],/全线.*异常/);assert.match(sent[0],/Jetson/);
  assert.match(sent[0],/10:15:00/);assert.doesNotMatch(sent[0],/登录|UK|SG@|学校/);
  await cycle(row('sg','normal'),row('uk','normal'));
  assert.equal(sent.length,1);
 }finally{db.close();}
});
test('an undeliverable global outage is reported once on partial recovery, then residual failures must persist',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const reject=()=>{throw Error('offline');};
 const cycle=(...nodes)=>reportFailures(db,nodes,text=>sent.push(text));
 try{
  const all=[confirmed('sg'),confirmed('uk')];
  assert.equal((await reportFailures(db,all,reject)).state,'retry');
  await cycle(row('sg','stale'),row('uk','pending'));
  assert.deepEqual(sent,[]);
  const back=row('sg','normal',base+3*interval);
  const uk=n=>sample('uk',Array(n).fill('failed'));
  await cycle(back,uk(4));
  assert.equal(sent.length,1);assert.match(sent[0],/全线.*1\/2/s);assert.match(sent[0],/Jetson/);
  await cycle(back,uk(5));assert.equal(sent.length,1);
  await cycle(back,uk(6));assert.equal(sent.length,2);assert.match(sent[1],/UK@GUSecure2.*10:45:00/);
 }finally{db.close();}
});
test('stale gaps, unsupported samples and quick rechecks cannot confirm an outage',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const cycle=node=>reportFailures(db,[node],text=>sent.push(text));
 try{
  const quick=confirmed('uk');quick.history[1].at=base+15000;quick.history[2].at=quick.checkedAt=base+30000;
  const gap=confirmed('sg');gap.history[0].at-=3*interval;
  for(const node of [quick,quick,gap,sample('uk',['failed','unsupported','failed','failed']),row('sg','failed'),row('uk','pending')])await cycle(node);
  assert.deepEqual(sent,[]);
 }finally{db.close();}
});
test('an old failed delivery cannot relabel a new short blip as an active outage',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const reject=()=>{throw Error('offline');};
 try{
  await reportFailures(db,[confirmed('uk')],reject);
  await reportFailures(db,[row('uk','normal',base+3*interval)],reject);
  const uk=sample('uk',['failed','failed','failed','normal','failed']);
  await reportFailures(db,[uk],text=>sent.push(text));
  assert.equal(sent.length,1);assert.match(sent[0],/已恢复/);assert.doesNotMatch(sent[0],/重新登录/);
  await reportFailures(db,[uk],text=>sent.push(text));assert.equal(sent.length,1);
 }finally{db.close();}
});
test('an interrupted send, a full outage and partial recovery do not double notify',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const reject=()=>{throw Error('offline');};
 const sg=n=>sample('sg',Array(n).fill('failed'));
 try{
  await reportFailures(db,[sg(3),row('uk','normal')],reject);
  await reportFailures(db,[sg(6),confirmed('uk',base+3*interval)],reject);
  for(const n of [7,8,9]){
   await reportFailures(db,[sg(n),row('uk','normal',base+(n-1)*interval)],text=>sent.push(text));
   assert.equal(sent.length,n===9?2:1);
  }
  assert.match(sent[0],/全线/);assert.match(sent[1],/SG@Azure1.*11:30:00/);
 }finally{db.close();}
});
test('shrinking the inventory to one line releases whole-fleet suppression',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 try{
  const cycle=(...nodes)=>reportFailures(db,nodes,text=>sent.push(text));
  await cycle(confirmed('sg'),confirmed('uk'));
  for(const n of [4,5,6])await cycle(sample('sg',Array(n).fill('failed')));
  assert.equal(sent.length,2);assert.match(sent[1],/SG@Azure1.*10:45:00/);
 }finally{db.close();}
});
test('a second full outage cannot overwrite an unsent recovery',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const reject=()=>{throw Error('offline');};
 try{
  await reportFailures(db,[confirmed('sg'),confirmed('uk')],reject);
  await reportFailures(db,[row('sg','normal',base+3*interval),row('uk','normal',base+3*interval)],reject);
  const again=[confirmed('sg',base+4*interval),confirmed('uk',base+4*interval)];
  await reportFailures(db,again,text=>sent.push(text));
  assert.equal(sent.length,1);assert.match(sent[0],/10:00:00/);assert.match(sent[0],/11:00:00/);
  await reportFailures(db,again,text=>sent.push(text));assert.equal(sent.length,1);
 }finally{db.close();}
});
test('a changed upstream cannot inherit either a receipt or a failed send; the old warning is labelled separately',async()=>{
 const original=Date.now;
 try{
  for(const acknowledged of [true,false]){
   const db=new DatabaseSync(':memory:'),sent=[];
   try{
    const id='c'.repeat(24),proxy={name:'Exit','kenxu-route-id':id,'dialer-proxy':'Front'};
    const front={name:'Front',server:'old.example'};
    const health=createHealth({db,source:()=>({proxies:[front,proxy]}),getSettings:()=>({healthCheckMinutes:15})});
    for(let i=0;i<7;i++){
     if(i===3)front.server='new.example';
     const at=base+i*interval;
     Date.now=()=>at+1;
     health.record(id,proxy,{at,status:'failed',latency:null},front);
     health.completeRound(at);
     await reportFailures(db,health.nodes([id],{forAlerts:true}),text=>{
      if(i<3&&!acknowledged)throw Error('offline');
      sent.push({round:i+1,text});
     },{started:at});
    }
    assert.deepEqual(sent.map(s=>s.round),acknowledged?[3,6]:[6]);
    const message=sent.at(-1).text;
    assert.match(message,/Exit.*10:45:00/);
    if(!acknowledged)assert.match(message,/旧配置.*10:00:00/);
    assert.doesNotMatch(message,/example|[a-f0-9]{64}/);
   }finally{db.close();}
  }
 }finally{Date.now=original;}
});
test('a two-round fleet blip resets residual failures even across checker restarts',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'kenxu-fleet-blip-')),sent=[];
 try{
  for(let i=0;i<6;i++){
   const db=new DatabaseSync(path.join(dir,'alerts.sqlite'));
   try{
    const series=Array(i+1).fill('failed'),sg=sample('sg',series),uk=sample('uk',series.fill('normal',2));
    await reportFailures(db,[sg,uk],text=>sent.push({round:i+1,text}),{started:base+i*interval});
   }finally{db.close();}
  }
  assert.deepEqual(sent.map(s=>s.round),[5]);assert.match(sent[0].text,/SG@Azure1.*10:30:00/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('an acknowledged live batch does not strand a failed follow-up for an older configuration',async()=>{
 const db=new DatabaseSync(':memory:'),messages=[],ids=Array.from({length:20},(_,i)=>'line'+i);
 try{
  const routes=(sig,at)=>[...ids.map(id=>({...confirmed(id,at),probeSignature:sig})),row('healthy','normal',at+2*interval)];
  const offline=()=>{throw Error('offline');};
  await reportFailures(db,[routes('old',base)[0]],offline);
  const changed=routes('new',base+4*interval);
  await reportFailures(db,changed,text=>messages.length?offline():messages.push(text));
  await reportFailures(db,changed,text=>messages.push(text));
  await reportFailures(db,changed,text=>messages.push(text));
  assert.equal(messages.length,2);assert.match(messages[1],/旧配置.*10:00:00/);
  assert.doesNotMatch(messages[1],/11:00:00/);
 }finally{db.close();}
});
test('legacy observations bridge a release without re-sending a continuously failed acknowledged route',async()=>{
 const original=Date.now,id='a'.repeat(24),proxy={name:'Test','kenxu-route-id':id};
 try{
  for(const age of ['two rounds','expired','changed']){
   const db=new DatabaseSync(':memory:'),sent=[];
   try{
    const health=createHealth({db,source:()=>({proxies:[proxy]}),getSettings:()=>({healthCheckMinutes:15})});
    const fail=at=>{Date.now=()=>at+1;health.record(id,proxy,{at,status:'failed',latency:null});};
    db.exec('CREATE TABLE node_alerts(proxy_id TEXT PRIMARY KEY,started INTEGER NOT NULL,notified INTEGER)');
    if(age!=='two rounds'){
     const first=base-8*86400000;
     db.prepare('INSERT INTO node_alerts VALUES(?,?,?)').run(id,first,first+2*interval);
     for(let i=-7*96;i<-2;i++)fail(base+i*interval);
    }
    fail(base-2*interval);fail(base-interval);
    if(age==='changed')proxy.server='changed.example';
    for(let i=0;i<4;i++){
     const at=base+i*interval;fail(at);health.completeRound(at);
     await reportFailures(db,health.nodes(null,{forAlerts:true}),()=>sent.push(i+1),{started:at});
    }
    assert.deepEqual(sent,age==='expired'?[]:age==='changed'?[3]:[1],age);
   }finally{db.close();}
  }
 }finally{Date.now=original;}
});
test('legacy fleet receipts require matching history and old undelivered timestamps are migrated once',async()=>{
 for(const mode of ['same','different','unconfirmed']){
  const db=new DatabaseSync(':memory:'),sent=[];
  try{
   db.exec('CREATE TABLE node_fleet_alert(id INTEGER PRIMARY KEY,started INTEGER NOT NULL,notified INTEGER,ended INTEGER,previous INTEGER)');
   const old=base-4*interval;
   db.prepare('INSERT INTO node_fleet_alert VALUES(1,?,?,NULL,?)').run(old,mode==='unconfirmed'?null:old+2*interval,mode==='unconfirmed'?old-4*interval:null);
   for(let i=0;i<5;i++){
    const series=Array(i+1+(mode==='same'?4:0)).fill('failed');
    const nodes=['sg','uk'].map(id=>({...sample(id,series,mode==='same'?old:base),probeSignature:'current'}));
    await reportFailures(db,nodes,text=>sent.push({round:i+1,text}),{started:base+i*interval});
   }
   assert.deepEqual(sent.map(s=>s.round),mode==='same'?[]:[3],mode);
   if(mode==='unconfirmed')assert.match(sent[0].text,/10:00:00[\s\S]*09:00:00[\s\S]*08:00:00/);
  }finally{db.close();}
 }
});
test('a legacy writer after rollback can acknowledge a route before a second upgrade',async()=>{
 const db=new DatabaseSync(':memory:'),id='d'.repeat(24),proxy={name:'Route','kenxu-route-id':id},sent=[];
 try{
  const health=createHealth({db,source:()=>({proxies:[proxy]}),getSettings:()=>({healthCheckMinutes:15})});
  const first=Date.now()-3*interval;
  await reportFailures(db,health.nodes(),text=>sent.push(text),{started:first-interval});
  for(let i=0;i<4;i++)health.record(id,proxy,{at:first+i*interval,status:'failed',latency:null});
  db.prepare('INSERT INTO node_alerts(proxy_id,started,notified) VALUES(?,?,?)').run(id,first,first+2*interval);
  await reportFailures(db,health.nodes(),text=>sent.push(text),{started:first+3*interval});
  assert.deepEqual(sent,[]);
 }finally{db.close();}
});
test('excluding the entire inventory retires its outstanding fleet warning',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 try{
  await reportFailures(db,[confirmed('sg'),confirmed('uk')],()=>{throw Error('offline');});
  await reportFailures(db,[],text=>sent.push(text),{started:base+3*interval});
  await reportFailures(db,[row('first','normal',base+4*interval)],text=>sent.push(text));
  assert.deepEqual(sent,[]);
 }finally{db.close();}
});
test('a fleet receipt written during rollback supersedes only its own queued message',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 try{
  const pair=['sg','uk'].map(id=>confirmed(id));
  await reportFailures(db,pair,()=>{throw Error('offline');});
  db.prepare('UPDATE node_fleet_alert SET notified=? WHERE id=1').run(base+3*interval);
  await reportFailures(db,pair,text=>sent.push(text));
  assert.deepEqual(sent,[]);
 }finally{db.close();}
});
test('all undelivered fleet episodes survive restarts and only acknowledged batches are cleared',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'kenxu-fleet-retry-')),sent=[],failed=()=>{throw Error('offline');};
 try{
  const run=async(nodes,send)=>{
   const db=new DatabaseSync(path.join(dir,'alerts.sqlite'));
   try{return await reportFailures(db,nodes,send);}finally{db.close();}
  };
  const episodes=45,starts=[];
  for(let i=0;i<episodes;i++){
   const at=base+i*4*interval;
   starts.push(new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}));
   await run([confirmed('sg',at),confirmed('uk',at)],failed);
   if(i<episodes-1)await run(['sg','uk'].map(id=>row(id,'normal',at+3*interval)),failed);
  }
  const again=['sg','uk'].map(id=>confirmed(id,base+(episodes-1)*4*interval));
  const retry=await run(again,text=>sent.length?failed():sent.push(text));
  assert.equal(retry.state,'retry');
  await run(again,text=>sent.push(text));
  await run(again,text=>sent.push(text));
  assert.ok(sent.length>=2&&sent.every(text=>text.length<=1800));
  for(const time of starts)assert.equal(sent.join('\n').split(time).length,2,time);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('manual campus checks cannot trigger or retry a full scan notification',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 try{
  const pair=[confirmed('uk'),confirmed('sg')];
  await reportFailures(db,pair,text=>sent.push(text),{campusOnly:true});
  assert.equal(sent.length,0);
  await reportFailures(db,pair,text=>sent.push(text));assert.equal(sent.length,1);
  await reportFailures(db,[row('uk','normal'),confirmed('sg')],text=>sent.push(text),{campusOnly:true});
  await reportFailures(db,pair,text=>sent.push(text));assert.equal(sent.length,1);
 }finally{db.close();}
});
test('real health history survives restarts, isolates probe changes and honours the freshness boundary',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'kenxu-alert-')),file=path.join(dir,'check.sqlite');
 const proxy={name:'Test',server:'a.example'},id='a'.repeat(24),sent=[];
 proxy['kenxu-route-id']=id;
 const now=Date.now(),maxGap=2*interval+120000;
 async function check(at){
  const db=new DatabaseSync(file);
  try{
   const health=createHealth({db,source:()=>({proxies:[proxy]}),getSettings:()=>({healthCheckMinutes:15})});
   const reading={status:'failed',at,latency:null};
   health.record(id,proxy,reading);const nodes=health.nodes();
   await reportFailures(db,nodes,text=>sent.push(text),{started:at});
  }finally{db.close();}
 }
 try{
  await check(now-5*interval);await check(now-4*interval);
  proxy.server='b.example';
  await check(now-3*interval);await check(now-2*interval);
  assert.equal(sent.length,0);
  await check(now-interval);await check(now);assert.equal(sent.length,1);
  for(const excess of [0,1]){
   const db=new DatabaseSync(':memory:'),out=[];
   try{
    const s=confirmed('sg');s.history[0].at=s.history[1].at-maxGap-excess;
    await reportFailures(db,[s],text=>out.push(text));assert.equal(out.length,excess?0:1);
   }finally{db.close();}
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('QQ accepts only private C2C requests and requires an actual receipt ID',async()=>{
 const calls=[];let accepted=false;
 const send=qqPrivateSender(()=>({app_id:'12345678',app_secret:'fixture-credential-test',owner:'unit_test_owner'}),async(url,init)=>{
  calls.push({url,init});
  return Response.json(url.endsWith('getAppAccessToken')?{access_token:'fixture',expires_in:120}:accepted?{id:'receipt'}:{code:0});
 });
 await assert.rejects(()=>send('test'));accepted=true;await send('test');
 const message=calls.at(-1);
 assert.equal(message.url,'https://api.bot.qq.com/v2/users/unit_test_owner/messages');
 assert.equal(message.init.redirect,'error');
 assert.deepEqual(JSON.parse(message.init.body),{msg_type:0,content:'test'});
 assert.ok(calls.every(c=>!c.url.includes('groups')));
});
