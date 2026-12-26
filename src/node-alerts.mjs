import {createDecipheriv} from 'node:crypto';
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
function notice(nodes,recovered=false){
 const names=nodes.map(n=>n.name.replace(/[^\p{L}\p{N}@ _-]/gu,'').slice(0,48)||'未命名线路');
 const time=new Date(Math.max(...nodes.map(n=>n.checkedAt))).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
 const items=names.join('、');
 const lines=[recovered?'【Kenxu】延迟提醒 · 节点已恢复':'【Kenxu】节点连接异常',items,'首次异常 '+time+'（北京时间）'];
 if(recovered)return lines.join('\n');
 if(nodes.some(n=>isCampus(n.name)))lines.push('UK 校园会话可能需要重新登录。请在电脑打开「Kenxu 管理中心」→「节点管理」→「检查并登录 UK」，按提示完成学校验证。');
 else lines.push('请到 Kenxu 管理中心的「节点管理」查看。');
 return lines.join('\n');
}

// Only the singleton checker writes this table. No DB lock is held over HTTP.
// A missing or stale sample is not a recovery. A retired route is forgotten.
export async function reportFailures(db,nodes,send){
 db.exec('CREATE TABLE IF NOT EXISTS node_alerts(proxy_id TEXT PRIMARY KEY,started INTEGER NOT NULL,notified INTEGER)');
 const states=new Map(db.prepare('SELECT * FROM node_alerts').all().map(row=>[row.proxy_id,row]));
 const current=new Map(nodes.map(n=>[n.id,n]));
 const clear=db.prepare('DELETE FROM node_alerts WHERE proxy_id=?');
 const recovered=[];
 for(const [id,event] of states){
  const node=current.get(id);
  if(!node||node.status==='normal'&&event.notified)clear.run(id);
  else if(node.status==='normal')recovered.push({...node,checkedAt:event.started});
 }
 const pending=nodes.filter(n=>n.status==='failed'&&!states.get(n.id)?.notified);
 if(!pending.length&&!recovered.length)return {state:'quiet',count:0};
 const start=db.prepare('INSERT OR IGNORE INTO node_alerts(proxy_id,started) VALUES(?,?)');
 for(const n of pending)start.run(n.id,n.checkedAt);
 const done=db.prepare('UPDATE node_alerts SET notified=? WHERE proxy_id=?');
 let count=0;
 for(const batch of [pending,recovered]){
  for(let i=0;i<batch.length;i+=20){
   const chunk=batch.slice(i,i+20).map(n=>({...n,checkedAt:states.get(n.id)?.started??n.checkedAt}));
   try{await send(notice(chunk,batch===recovered));}
   catch{return {state:'retry',count:pending.length+recovered.length-count};}
   for(const n of chunk)batch===recovered?clear.run(n.id):done.run(Date.now(),n.id);
   count+=chunk.length;
  }
 }
 return {state:'accepted',count};
}
