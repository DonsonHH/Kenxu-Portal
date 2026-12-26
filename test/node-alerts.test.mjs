import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {reportFailures,qqPrivateSender} from '../src/node-alerts.mjs';

const row=(id,status='failed',at=100)=>({id,name:id==='uk'?'UK@GUSecure2🇬🇧':'SG@Azure1🇸🇬',status,checkedAt:at});
test('one private incident per red transition including simultaneous failures, reset on recovery only',async()=>{
 const db=new DatabaseSync(':memory:'),sent=[];
 const cycle=(...nodes)=>reportFailures(db,nodes,async text=>{sent.push(text);});
 await cycle(row('sg','normal'),row('uk','pending'));
 await cycle(row('sg'),row('uk'));
 assert.equal(sent.length,1);assert.match(sent[0],/SG@Azure1/);assert.match(sent[0],/UK@GUSecure2/);
 assert.match(sent[0],/Kenxu 管理中心.*节点管理.*UK/);assert.doesNotMatch(sent[0],/https?:|cookie|已过期/i);
 await cycle(row('sg','failed',200),row('uk','stale'));
 await cycle(row('sg','unsupported'),row('uk','failed',300));
 assert.equal(sent.length,1);
 await cycle(row('sg','normal',400),row('uk','failed',400));
 await cycle(row('sg','failed',500),row('uk','failed',500));
 assert.equal(sent.length,2);assert.doesNotMatch(sent[1],/UK/);
 await cycle(row('sg','normal',600));await cycle(row('sg','normal',700),row('uk','failed',700));
 assert.equal(sent.length,3);
 db.close();
});
test('failed delivery is retried, with a recovery annotation when the incident has already ended',async()=>{
 const db=new DatabaseSync(':memory:');let count=0;
 const reject=()=>{count++;throw Error('private failure detail')};
 const result=await reportFailures(db,[row('sg')],reject);
 assert.equal(result.state,'retry');assert.doesNotMatch(JSON.stringify(result),/private failure/);
 await reportFailures(db,[row('sg','failed',200)],()=>count++);
 await reportFailures(db,[row('sg','failed',300)],reject);
 assert.equal(count,2);
 await reportFailures(db,[row('uk')],reject);
 const after=[];
 await reportFailures(db,[row('uk','normal',200)],text=>after.push(text));
 assert.equal(after.length,1);assert.match(after[0],/已恢复/);assert.doesNotMatch(after[0],/完成学校验证/);
 await reportFailures(db,[row('uk','normal',300)],reject);
 assert.equal(count,3);db.close();
});
test('a retry batched with a new incident preserves each first failure in Beijing time',async()=>{
 const db=new DatabaseSync(':memory:'),first=Date.UTC(2026,0,1,2),next=first+900000;
 try{
  await reportFailures(db,[row('sg','failed',first)],()=>{throw Error('offline');});
  const sent=[];
  await reportFailures(db,[row('sg','failed',next),row('uk','failed',next)],text=>sent.push(text));
  assert.equal(sent.length,1);
  assert.match(sent[0],/SG@Azure1.*10:00:00/);
  assert.match(sent[0],/UK@GUSecure2.*10:15:00/);
 }finally{db.close();}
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
