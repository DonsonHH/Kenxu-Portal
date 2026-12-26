// Launched by launch-admin on the paired Windows desktop. No local HTTP server,
// inbound port, browser extension, or command text supplied by the portal.
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import net from 'node:net';
import {desktopAdapter,runCampusCheck} from './uk-recovery.mjs';

function tunnel(){
 const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const config=fileURLToPath(new URL('./admin-ssh.config',import.meta.url)).replaceAll("'","''");
 const query=`$ErrorActionPreference='Stop'
 $c=@(Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort 4451 -ErrorAction SilentlyContinue)
 if($c.Count -eq 1){
  $p=Get-Process -Id $c[0].OwningProcess
  $line=(Get-CimInstance Win32_Process -Filter ("ProcessId="+$p.Id)).CommandLine
  $privateConfig='${config}'
  $expected='ssh.exe -N -T -F '+$privateConfig+' -L 127.0.0.1:4451:127.0.0.1:4451 kenxu-admin'
  $strict=$expected.Replace(' -F ',' -o StrictHostKeyChecking=yes -F ')
  if($p.Path -eq (Join-Path $env:SystemRoot 'System32\\OpenSSH\\ssh.exe') -and $line.Replace('"','') -in @($expected,$strict)){$p.Id}
 }`;
 return Number(execFileSync(shell,['-NoProfile','-NonInteractive','-Command',query],{windowsHide:true,encoding:'utf8',timeout:15000,stdio:['ignore','pipe','ignore']}).trim());
}
async function watch(){
 const config=JSON.parse(readFileSync(path.join(homedir(),'.kenxu','uk-bridge.json'),'utf8'));
 if(!/^[a-f0-9]{64}$/.test(config.key))return;
 const adapter=desktopAdapter(config);
 let pid=tunnel();if(!pid)return;
 const origin='http://127.0.0.1:4451';
 async function send(body){
  process.kill(pid,0);
  const response=await fetch(origin+'/api/uk-worker',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(34000),
   headers:{origin,authorization:'Bearer '+config.key,'content-type':'application/json'},
   body:JSON.stringify(body)
  });
  if(!response.ok)throw Error('Private pairing unavailable');
  return response.json();
 }
 let misses=0;
 while(misses<5){
  try{
   const {id}=await send({action:'claim'});
   misses=0;
   if(id===null)continue;
   if(!/^[a-f0-9]{32}$/.test(id))return;
   const report=status=>send({action:'report',id,status});
   let status;
   try{status=await runCampusCheck(adapter,report);}
   catch{status='failed';}
   await report(status);
  }catch{
   misses++;await sleep(3000);
   try{pid=tunnel();}catch{pid=0;}
   if(!pid)return;
  }
 }
}

if(process.platform==='win32'&&process.argv.includes('--verify-tunnel')){
 console.log(JSON.stringify({matched:!!tunnel()}));
}else if(process.platform==='win32'){
 // An exclusive local name prevents duplicate workers after repeated shortcut clicks.
 const lock=net.createServer(socket=>socket.destroy());
 lock.on('error',()=>{process.exitCode=1;});
 lock.listen('\\\\.\\pipe\\kenxu-uk-worker-4451',async()=>{
  try{await watch();}catch{process.exitCode=1;}finally{lock.close();}
 });
}
