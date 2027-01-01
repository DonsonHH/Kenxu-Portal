import YAML from 'yaml';
import {ruleParts} from './rules.mjs';

export const hasUpstream=proxy=>!!proxy?.['dialer-proxy']&&proxy['dialer-proxy']!=='DIRECT';
export const dialerProfileKey=userId=>'user_dialer_profile:'+userId;

// Only edit the already-filtered, per-user Clash export. No new proxy or
// credential is issued, and a revoked front will never be added back.
export function applyDialerProfile(configuration,raw,metered){
 if(typeof raw!=='string'||raw.length>4096)return configuration;
 let policy;
 try{policy=JSON.parse(raw);}catch{return configuration;}
 const name=x=>typeof x==='string'&&x.length>0&&x.length<=100&&!/[,\x00-\x1f]/.test(x);
 if(!policy||Object.keys(policy).some(k=>k!=='front'&&k!=='exits')||!name(policy.front)||
   !Array.isArray(policy.exits)||policy.exits.length<1||policy.exits.length>12||
   !policy.exits.every(name)||new Set(policy.exits).size!==policy.exits.length||policy.exits.includes(policy.front))
  return configuration;
 const document=YAML.parseDocument(configuration),proxies=document.toJS()?.proxies;
 if(document.errors.length||!Array.isArray(proxies))return configuration;
 const front=proxies.find(p=>p?.name===policy.front);
 if(front?.type!=='vless'||hasUpstream(front))return configuration;
 const indices=policy.exits.map(exit=>proxies.findIndex(p=>p?.name===exit));
 // Either all configured routes are still authorized and direct, or keep
 // their unmodified base export. No cycle or overwritten source dependency.
 if(indices.some(i=>i<0||proxies[i].type!=='vless'||proxies[i]['dialer-proxy']))return configuration;
 for(const i of indices)document.setIn(['proxies',i,'dialer-proxy'],policy.front);
 // Only the delivered, metered residential chain gets a client-side alias.
 const groups=document.get('proxy-groups')?.items||[];
 for(const index of indices){
  const home=proxies[index].name,label=home+' x2';
  if(!metered?.has(policy.front)||metered.get(home)!=='residential-ipv6'||home.endsWith(' x2')||
    label.length>100||proxies.some(p=>p.name===label)||groups.some(g=>g.get('name')===label))continue;
  document.setIn(['proxies',index,'name'],label);
  for(const proxy of document.get('proxies').items)if(proxy.get('dialer-proxy')===home)proxy.set('dialer-proxy',label);
  for(const group of groups)for(const member of group.get('proxies').items)if(member.value===home)member.value=label;
  for(const rule of document.get('rules')?.items||[]){
   if(!rule.value.includes(home))continue;
   const {parts,target,targetIndex}=ruleParts(rule.value);
   if(target===home){parts[targetIndex]=label;rule.value=parts.join(',');}
  }
 }
 return String(document);
}
