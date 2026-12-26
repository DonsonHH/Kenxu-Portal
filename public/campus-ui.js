const messages={
 checking:'正在检查校园出口…',login:'请在电脑弹出的学校窗口完成登录和 MFA。',verifying:'正在验证英国出口…',
 healthy:'校园出口正常，无需重新登录。',restored:'已重新登录，校园出口正常。',local:'校园出口正常，未能确认本机 Clash 连接。',
 uncertain:'校园连接可用，但暂时无法确认出口，已保留原会话。',gateway:'学校网关暂时不可达，请稍后再试。',ssh:'未连上中转机。请检查网络，或在本机 PowerShell 运行 ssh-add "$HOME\\.ssh\\vps_donson" 后重试。',cancelled:'未完成学校登录，请重试。',
 failed:'未能完成检查，请核对本机登录助手和网络。',timeout:'本次登录已超时，请重试。',setup:'本机登录组件未就绪。'
};
export function createCampusUI({api,refresh}){
 const box=document.getElementById('uk-recovery'),button=document.getElementById('uk-start'),label=document.getElementById('uk-state');
 let active=false,revision=0,timer,submitting=false,lastResult=null;
 function reset(){
  active=false;revision++;clearTimeout(timer);box.hidden=true;label.textContent='';submitting=false;
 }
 function schedule(ms){
  clearTimeout(timer);
  if(active&&!document.hidden)timer=setTimeout(()=>read(false),ms);
 }
 async function read(start){
  if(!active||submitting)return;
  const seq=++revision;
  clearTimeout(timer);
  if(start){submitting=true;button.disabled=true;label.textContent=messages.checking;}
  try{
   const state=await api('/api/admin/uk-relay',start?{method:'POST',body:{}}:{});
   if(!active||revision!==seq)return;
   box.hidden=!state.available;
   if(box.hidden)return;
   const busy=['checking','login','verifying'].includes(state.status);
   const recent=state.updated&&Date.now()-state.updated<300000;
   button.disabled=busy||!state.online;
   const result=messages[state.status];
   label.textContent=(busy||recent)&&result?result:
    state.online?'连接异常时可在本机完成学校验证。':'请双击电脑桌面的「Kenxu 管理中心」连接登录助手。';
   if(busy||!state.online)schedule(busy?1800:5000);
   else schedule(25000);
   if(state.online&&recent&&lastResult!==state.updated&&['restored','healthy','local'].includes(state.status)&&!busy){
    lastResult=state.updated;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(active&&revision===seq){refresh();schedule(25000);}},15000);
   }
  }catch(error){
   if(!active||revision!==seq)return;
   if(error.status===404){box.hidden=true;return;}
   button.disabled=false;label.textContent=error.message;schedule(5000);
  }finally{if(seq===revision)submitting=false;}
 }
 button.addEventListener('click',()=>read(true));
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden)clearTimeout(timer);else if(active)read(false);
 });
 return {reset,onPanel(panel){
  reset();if(panel!=='nodes')return;
  active=true;read(false);
 }};
}
