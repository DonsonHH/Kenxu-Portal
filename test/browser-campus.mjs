import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createApp} from '../src/app.mjs';
import {openStore} from '../src/store.mjs';
import {createCampus} from '../src/campus.mjs';

const dir=await mkdtemp(path.join(tmpdir(),'kenxu-uk-ui-')),store=openStore(dir),key=randomBytes(32).toString('hex');
const campus=createCampus(store,key),servers=[],errors=[];
let browser;
async function serve(admin){
 let app;const server=http.createServer((req,res)=>app(req,res));servers.push(server);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 app=createApp({store,origin,admin,campus});return origin;
}
try{
 store.importSource('proxies: [{name: UK@GUSecure2, type: vless, server: private.example, port: 443}]');
 const [uk]=store.inventory();
 await store.createUser('operator','uk-operator-fixture',[],'admin');
 const user=await store.createUser('viewer','uk-viewer-fixture',[uk.id]);
 await store.setPassword(user,'uk-viewer-fixture');
 const registered=store.meter.register(uk.id,uk.name);
 store.db.prepare('UPDATE meter_nodes SET last_seen=? WHERE id=?').run(Date.now(),registered.id);
 store.health.record(uk.id,store.source().proxies[0],{at:Date.now(),status:'failed',latency:null});
 const admin=await serve(true),viewer=await serve(false);
 const call=async body=>(await fetch(admin+'/api/uk-worker',{method:'POST',headers:{Origin:admin,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)})).json();
 browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
 const page=await browser.newPage({viewport:{width:1440,height:950},colorScheme:'dark'});
 page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));
 async function login(origin,name){
  await page.goto(origin);
  await page.locator('#login-form [name=username]').fill(name);
  await page.locator('#login-form [name=password]').fill('uk-'+name+'-fixture');
  await page.locator('#login-form .primary').click();
  await page.waitForFunction(()=>document.querySelector('#page-sync').textContent.startsWith('更新于'));
 }
 await login(viewer,'viewer');
 assert.equal(await page.locator('#uk-recovery').isVisible(),false);
 await login(admin,'operator');
 await page.getByRole('link',{name:'节点管理',exact:true}).click();
 const start=page.getByRole('button',{name:'检查并登录 UK'});
 await start.waitFor();assert.ok(await start.isDisabled());
 await page.locator('#admin-nodes .chip.failed').waitFor();
 await page.locator('#admin-node-filter').selectOption('attention');
 assert.equal(await page.locator('#admin-nodes .route-card:visible').count(),1);
 const work=call({action:'claim'});
 await page.waitForFunction(()=>!document.querySelector('#uk-start').disabled);
 await start.click();const {id}=await work;assert.ok(id);
 assert.ok(await start.isDisabled());
 await call({action:'report',id,status:'login'});
 await page.locator('#uk-state').filter({hasText:'MFA'}).waitFor();
 const shot=process.env.KENXU_TEST_SHOTS;
 if(shot)await page.screenshot({path:path.join(shot,'admin-uk.png')});
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 if(shot)await page.screenshot({path:path.join(shot,'admin-uk-phone.png')});
 await call({action:'report',id,status:'restored'});
 await page.locator('#uk-state').filter({hasText:'已重新登录'}).waitFor();
 await page.locator('#profile-toggle').click();await page.locator('#logout').click();
 await page.locator('#login-form').waitFor();
 assert.equal(await page.locator('#uk-state').textContent(),'');assert.deepEqual(errors,[]);
 console.log('PASS: paired private UK action, failure priority over collector health, desktop/mobile, login, completion, sign-out and user isolation');
}finally{
 campus.close();await browser?.close();for(const server of servers){server.closeAllConnections();await new Promise(r=>server.close(r));}
 store.close();await rm(dir,{recursive:true,force:true});
}
