import {spawn} from 'node:child_process';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import YAML from 'yaml';

// This adapter is only used on the paired Windows computer. The portal never
// provides commands, destinations, credentials, or paths to executables.
export const inspectScript=`set -eu
responded=no
campus(){
 printf '%s\\n' "$1" | grep -Eq '^130[.]209([.](25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){2}$'
}
if ip=$(curl -fsS --socks5-hostname 127.0.0.1:11080 --connect-timeout 5 --max-time 12 https://api.ipify.org 2>/dev/null); then
 responded=yes
 if campus "$ip"; then echo healthy; exit 0; fi
fi
if trace=$(curl -fsS --socks5-hostname 127.0.0.1:11080 --connect-timeout 5 --max-time 9 https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null); then
 responded=yes
 if campus "$(printf '%s\\n' "$trace" | sed -n 's/^ip=//p')"; then echo healthy; exit 0; fi
fi
if [ "$responded" = yes ] || curl -fsS --socks5-hostname 127.0.0.1:11080 --connect-timeout 5 --max-time 8 -o /dev/null https://www.gstatic.com/generate_204 2>/dev/null; then echo uncertain
elif ! timeout 6 bash -c 'exec 3<>/dev/tcp/gucsasa3.cent.gla.ac.uk/443' 2>/dev/null; then echo gateway
else echo down; fi`;

export const startScript=`set -eu
IFS= read -r pin
IFS= read -r session
pidfile=/run/gusecure2-openconnect.pid
if [ -s "$pidfile" ]; then
 old=$(cat "$pidfile")
 case "$old" in ''|*[!0-9]*|0|1) exit 2;; esac
 if sudo -n kill -0 "$old" 2>/dev/null; then
  test "$(sudo -n readlink -f /proc/$old/exe)" = /usr/local/sbin/openconnect
  sudo -n grep -aqF -- "--pid-file=$pidfile" "/proc/$old/cmdline"
  sudo -n kill "$old"
  sleep 1
 fi
fi
printf '%s' "$session" | sudo -n /usr/local/sbin/openconnect \\
 --protocol=anyconnect --useragent='AnyConnect Linux_64 4.7.00136' --version-string=4.7.00136 \\
 --cookie-on-stdin --servercert="$pin" --script-tun --script='ocproxy -D 11080' \\
 --no-dtls --reconnect-timeout=86400 --background --pid-file="$pidfile" \\
 https://gucsasa3.cent.gla.ac.uk >/dev/null 2>&1
unset session pin
sleep 3
pid=$(cat "$pidfile")
sudo -n kill -0 "$pid"
ps -o args= -p "$pid" | grep -q -- '--reconnect-timeout=86400'
pgrep -f '^ocproxy -D 11080$' >/dev/null
ss -H -lnt 'sport = :11080' | grep -q '127.0.0.1:11080'
systemctl is-active --quiet gusecure2-monitor.service
echo started`;

function run(file,args,input,timeout){
 return new Promise((resolve,reject)=>{
  const child=spawn(file,args,{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const timer=setTimeout(()=>{
   if(process.platform==='win32'&&child.pid){
    const stop=spawn(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/T','/F','/PID',String(child.pid)],{windowsHide:true,stdio:'ignore'});
    stop.on('error',()=>child.kill());
   }else child.kill();
  },timeout);
  let output='';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{output+=chunk;if(output.length>65536)child.kill();});
  child.stdin.on('error',()=>{});
  child.stdin.end(input);
  child.on('error',()=>{clearTimeout(timer);reject(Error('Process unavailable'));});
  child.on('close',code=>{clearTimeout(timer);resolve({code,output});});
 });
}
async function localProbe(){
 const config=YAML.parse(readFileSync(path.join(process.env.APPDATA,'io.github.clash-verge-rev.clash-verge-rev','clash-verge.yaml'),'utf8'));
 const socketPath=config['external-controller-pipe'];
 if(!socketPath?.startsWith('\\\\.\\pipe\\verge-mihomo'))return false;
 const get=url=>new Promise((resolve,reject)=>{
  const req=http.get({socketPath,path:url,headers:{Authorization:'Bearer '+config.secret},timeout:18000},response=>{
   let text='';
   response.on('data',part=>{text+=part;if(text.length>4000000)req.destroy();});
   response.on('end',()=>{try{resolve(JSON.parse(text));}catch{reject(Error('Controller unavailable'));}});
   response.on('error',reject);
  });
  req.on('timeout',()=>req.destroy());req.on('error',reject);
 });
 const {proxies}=await get('/proxies');
 const uk=Object.keys(proxies).find(name=>name.startsWith('UK@GUSecure2'));
 if(!uk)return false;
 const result=await get('/proxies/'+encodeURIComponent(uk)+'/delay?timeout=15000&url='+encodeURIComponent('https://www.gstatic.com/generate_204'));
 return Number.isFinite(result.delay)&&result.delay>0;
}
export function desktopAdapter({host,identity,sso}){
 if(!/^[\d.]+$/.test(host)||!path.isAbsolute(identity)||!path.isAbsolute(sso))throw Error('Invalid local pairing');
 const ssh=(cmd,input='')=>run(path.join(process.env.SystemRoot,'System32','OpenSSH','ssh.exe'),
  ['-T','-i',identity,'-o','StrictHostKeyChecking=yes','-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','ConnectTimeout=10','donson@'+host,cmd],input,55000);
 return {
  async inspect(){
   const {code,output}=await ssh(inspectScript);
   if(code!==0||!['healthy','down','gateway','uncertain'].includes(output.trim()))return 'ssh';
   return output.trim();
  },
  async signIn(){
   if(!existsSync(sso))throw Error('SSO unavailable');
   const {code,output}=await run(sso,['--server','gucsasa3.cent.gla.ac.uk','--authgroup','Campus_use','--proxy','http://127.0.0.1:7897','--authenticate','json','--browser-display-mode','shown'],'',390000);
   if(code!==0)return null;
   const payload=JSON.parse(output.slice(output.lastIndexOf('{')));
   if(![payload.cookie,payload.fingerprint].every(s=>typeof s==='string'&&s.length&&s.length<32768&&!/[\r\n\0]/.test(s)))return null;
   return payload;
  },
  async start(auth){
   // SSH consumes the two ephemeral values on stdin. Redirect both streams of
   // the background child so it cannot keep this transport alive after login.
   const {code,output}=await ssh(startScript,auth.fingerprint+'\n'+auth.cookie+'\n');
   if(code!==0||output.trim()!=='started')throw Error('Relay restart failed');
  },
  local:localProbe
 };
}

export async function runCampusCheck(adapter,report){
 const local=async success=>{try{return await adapter.local()?success:'local';}catch{return 'local';}};
 const status=await adapter.inspect();
 if(status==='healthy')return local('healthy');
 if(status!=='down')return status;
 await report('login');
 let auth;
 try{auth=await adapter.signIn();}catch{return 'setup';}
 if(!auth)return 'cancelled';
 try{
  await report('verifying');
  const current=await adapter.inspect();
  if(current==='healthy')return local('healthy');
  if(current!=='down')return current;
  // Revalidate the outstanding job immediately before replacing a dead relay.
  await report('verifying');
  await adapter.start(auth);
 }finally{auth.cookie='';auth.fingerprint='';}
 if(await adapter.inspect()!=='healthy'){
  await wait(1500);
  if(await adapter.inspect()!=='healthy')return 'failed';
 }
 return local('restored');
}
