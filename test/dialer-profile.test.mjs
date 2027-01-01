import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import {openStore} from '../src/store.mjs';
import {createApp} from '../src/app.mjs';
import {applyDialerProfile} from '../src/dialer-profile.mjs';

const names=['Relay SG3','Ordinary US3','Residential US3','Other US'];
const fixture={proxies:names.map((name,i)=>({name,type:'vless',server:'192.0.2.'+(i+1),port:443,uuid:'fixture-shared-'+i,tls:true})),
 'proxy-groups':[{name:'AI Policy',type:'select',proxies:names}],
 rules:['DOMAIN-SUFFIX,example.com,AI Policy','MATCH,AI Policy']};
const policy={front:names[0],exits:[names[1],names[2]]};
const scopeKey=id=>'user_dialer_profile:'+id;

test('only a chained residential IPv6 exit shows x2, including every client reference',()=>{
 const home='US@AetherIPv6🇺🇸',label='US@AetherIPv6🇺🇸 x2',front='SG@Azure3🇸🇬',ordinary='US@Aether🇺🇸';
 const input={proxies:[front,ordinary,home].map(name=>({name,type:'vless'})),
  'proxy-groups':[{name:'AI Policy',proxies:[home,front]},{name:'Donson - Proxy',proxies:[ordinary,home]}],
  rules:[`IP-CIDR,192.0.2.0/24,${home},no-resolve`,`PROCESS-NAME,${home},AI Policy`,`MATCH,${home}`]};
 input.proxies.push({name:'Dependent',type:'vless','dialer-proxy':home});
 const raw=YAML.stringify(input),profile=JSON.stringify({front,exits:[home]});
 const metered=new Map([[front,'direct'],[home,'residential-ipv6']]);
 const result=YAML.parse(applyDialerProfile(raw,profile,metered));
 assert.deepEqual(result.proxies,[input.proxies[0],input.proxies[1],{name:label,type:'vless','dialer-proxy':front},
  {name:'Dependent',type:'vless','dialer-proxy':label}]);
 assert.deepEqual(result['proxy-groups'].map(g=>g.proxies),[[label,front],[ordinary,label]]);
 assert.deepEqual(result.rules,[`IP-CIDR,192.0.2.0/24,${label},no-resolve`,`PROCESS-NAME,${home},AI Policy`,`MATCH,${label}`]);
 assert.equal(applyDialerProfile(raw,undefined),raw);
 assert.equal(applyDialerProfile(raw,JSON.stringify({front:'Revoked',exits:[home]})),raw);
 input['proxy-groups'].push({name:label,proxies:[front]});
 const collision=YAML.parse(applyDialerProfile(YAML.stringify(input),profile,metered));
 assert.deepEqual(collision.proxies[2],{name:home,type:'vless','dialer-proxy':front});
 assert.deepEqual(collision['proxy-groups'],input['proxy-groups']);
});

test('x2 follows both delivered meters and the residential outbound, even after a rename',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kenxu-meter-label-')),store=openStore(dir);
 try{
  const [front,,home]=names,label=home+' x2';
  store.importSource(YAML.stringify({...fixture,rules:[`MATCH,${home}`]}));
  const grants=store.inventory().map(n=>n.id);
  const id=await store.createUser('friend','fixture-label-password',grants);
  store.db.prepare('INSERT INTO settings VALUES(?,?)').run(scopeKey(id),JSON.stringify({front,exits:[home]}));
  const config=format=>YAML.parse(store.config(store.getUser(id),format));
  const check=name=>{
   const out=config();
   assert.deepEqual(out.rules,[`MATCH,${name}`]);
   assert.equal(out.proxies.find(p=>p.name===name)['dialer-proxy'],front);
   assert.ok(out['proxy-groups'][0].proxies.includes(name));
  };
  const exit=store.meter.register(grants[2],home,{outboundTag:'residential-v6'});
  store.meter.allowUser(exit.id,id);
  check(home);
  const relay=store.meter.register(grants[0],front);
  store.meter.allowUser(relay.id,id);
  check(label);
  const state=store.rulesState(id),preview=store.previewRules({revision:state.revision,mode:'inherit',rules:[]},id);
  assert.deepEqual(preview.effectiveRules,[`MATCH,${label}`]);
  assert.deepEqual(preview.draftRules,[`MATCH,${home}`]);
  store.saveRules({revision:state.revision,mode:'replace',rules:preview.draftRules},id);
  check(label);
  for(const format of ['stash','shadowrocket']){
   assert.equal(config(format).proxies[2].name,home);
   assert.equal(config(format).proxies[2]['dialer-proxy'],undefined);
  }
  for(const meter of [exit,relay]){
   store.db.prepare('UPDATE meter_nodes SET enabled=0,direct_delivery=1 WHERE id=?').run(meter.id);
   check(home);
   store.db.prepare('UPDATE meter_nodes SET enabled=1,direct_delivery=0 WHERE id=?').run(meter.id);
  }
  store.db.prepare('UPDATE meter_nodes SET outbound_tag=NULL WHERE id=?').run(exit.id);
  check(home);
  store.db.prepare('DELETE FROM meter_allowlist WHERE node_id=?').run(relay.id);
  assert.ok(config().proxies.every(p=>p.name!==front&&!p['dialer-proxy']));
 }finally{store.close();await rm(dir,{recursive:true,force:true});}
});

test('only the named account’s Clash export chains the two managed routes; credentials and mobile formats stay unchanged',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'kenxu-dialer-test-')),store=openStore(directory);let server;
 try{
  store.importSource(YAML.stringify(fixture));
  for(const entry of store.inventory())store.meter.register(entry.id,entry.name);
  const authorized=store.inventory().map(n=>n.id);
  const own=await store.createUser('owner','own-fixture-password',authorized);
  const peer=await store.createUser('friend','peer-fixture-password',authorized);
  await store.setPassword(own,'own-fixture-password');await store.setPassword(peer,'peer-fixture-password');
  server=createApp({store,origin:'http://127.0.0.1:4450'}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const sameLinks=[own,peer].map(id=>store.subscription(store.getUser(id)));
  const download=async(i,format)=>{
   const r=await fetch(base+'/s/'+sameLinks[i]+'.yaml'+(format?'?format='+format:''));
   assert.equal(r.status,200);
   return r.text();
  };
  const oldOwn=await download(0),oldPeer=await download(1),oldStash=await download(0,'stash'),oldRocket=await download(0,'shadowrocket');
  const write=store.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  write.run(scopeKey(own),JSON.stringify(policy));
  const changed=YAML.parse(await download(0)),before=YAML.parse(oldOwn);
  const changedNodes=changed.proxies.filter(p=>p['dialer-proxy']);
  assert.deepEqual(changedNodes.map(p=>[p.name,p['dialer-proxy']]),policy.exits.map(n=>[n,policy.front]));
  assert.ok(changedNodes.every(p=>p.uuid&&!p.uuid.startsWith('fixture-shared-')));
  for(const row of changedNodes)delete row['dialer-proxy'];
  assert.deepEqual(changed,before,'all logical nodes, individual credentials, groups and rules stay the same');
  assert.equal(await download(1),oldPeer);assert.equal(await download(0,'stash'),oldStash);
  assert.equal(await download(0,'shadowrocket'),oldRocket);
  assert.equal(store.subscription(store.getUser(own)),sameLinks[0]);
  write.run(scopeKey(own),JSON.stringify({front:names[1],exits:[names[1],names[2]]}));
  assert.equal(await download(0),oldOwn,'no dependency on the same node and no partial malformed overlay');
  write.run(scopeKey(own),JSON.stringify(policy));
  store.setAccess(own,true,authorized.slice(1));
  const revoked=YAML.parse(store.config(store.getUser(own)));
  assert.ok(revoked.proxies.every(p=>p.name!==names[0]&&!p['dialer-proxy']),'removed relay authorization is never restored by the overlay');
 }finally{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  store.close();await rm(directory,{recursive:true,force:true});
 }
});
