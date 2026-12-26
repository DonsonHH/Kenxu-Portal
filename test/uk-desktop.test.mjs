import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {runCampusCheck,inspectScript} from '../deploy/uk-recovery.mjs';
test('a working SOCKS response with an unconfirmed exit can never trigger replacement',t=>{
 const shell=process.platform==='win32'?path.join(process.env.ProgramFiles,'Git','bin','bash.exe'):'/bin/bash';
 if(!existsSync(shell))return t.skip('Requires Bash for the relay script');
 function probe(ip,trace,web=1,gateway=0){
  // The real remote script runs with fake network commands only.
  const script=[
   'timeout(){ return "$GATEWAY"; }',
   'curl(){ case "$*" in',
   ' *ipify*) test -n "$IP" && echo "$IP";;',
   ' *cloudflare*) test -n "$TRACE" && echo "ip=$TRACE";;',
   ' *gstatic*) return "$WEB";; *) return 1;; esac; }',
   inspectScript
  ].join('\n');
  return execFileSync(shell,['--noprofile','--norc','-s'],{input:script,encoding:'utf8',
   env:{...process.env,IP:ip,TRACE:trace,WEB:String(web),GATEWAY:String(gateway)}}).trim();
 }
 assert.equal(probe('192.0.2.1',''),'uncertain');
 assert.equal(probe('','192.0.2.2'),'uncertain');
 assert.equal(probe('192.0.2.1','130.209.1.2'),'healthy');
 assert.equal(probe('130.209.1.2',''),'healthy');
 assert.equal(probe('130.209.invalid',''),'uncertain');
 assert.equal(probe('','',0),'uncertain');
 assert.equal(probe('','',1,1),'gateway');
 assert.equal(probe('',''),'down');
});
function fixture(states){
 const calls=[];
 const adapter={
  async inspect(){calls.push('inspect');return states.shift();},
  async signIn(){calls.push('signin');return {cookie:'fixture',fingerprint:'pin'};},
  async start(auth){assert.equal(auth.cookie,'fixture');calls.push('start');},
  async local(){calls.push('local');return true;}
 };
 const run=()=>runCampusCheck(adapter,async step=>calls.push(step));
 return {calls,adapter,run};
}
test('a healthy UK relay is never interrupted and never opens MFA',async()=>{
 const f=fixture(['healthy']);assert.equal(await f.run(),'healthy');assert.deepEqual(f.calls,['inspect','local']);
});
test('interactive branch validates again before replacement, then checks both paths',async()=>{
 const f=fixture(['down','down','healthy']);
 assert.equal(await f.run(),'restored');
 assert.deepEqual(f.calls,['inspect','login','signin','verifying','inspect','verifying','start','inspect','local']);
 const recovered=fixture(['down','healthy']);assert.equal(await recovered.run(),'healthy');assert(!recovered.calls.includes('start'));
});
test('cancel, lost authorization and gateway failure do not replace the relay',async()=>{
 const f=fixture(['down']);f.adapter.signIn=async()=>null;assert.equal(await f.run(),'cancelled');assert(!f.calls.includes('start'));
 const g=fixture(['gateway']);assert.equal(await g.run(),'gateway');assert.deepEqual(g.calls,['inspect']);
 const unknown=fixture(['uncertain']);assert.equal(await unknown.run(),'uncertain');assert.deepEqual(unknown.calls,['inspect']);
 const changed=fixture(['down','down']);let reports=0;
 await assert.rejects(()=>runCampusCheck(changed.adapter,async()=>{if(++reports===3)throw Error('expired')}));
 assert(!changed.calls.includes('start'));
 const h=fixture(['down']);await assert.rejects(()=>runCampusCheck(h.adapter,async()=>{throw Error('expired')}));assert(!h.calls.includes('signin'));
});
