import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import http from 'node:http';
import path from 'node:path';
import {chromium} from 'playwright';
import {openStore} from '../src/store.mjs';
import {createApp} from '../src/app.mjs';

const dir=await mkdtemp(path.join(tmpdir(),'kenxu-render-'));
const store=openStore(dir);
let app, browser;
const server=http.createServer((req,res)=>{
 // A slow identity lookup must not hold up the correct panorama.
 if(req.url==='/api/me')setTimeout(()=>app(req,res),350);
 else app(req,res);
});
try{
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 app=createApp({store,origin});
 browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
 for(const [width,scheme,saved,expected] of [
  [1440,'light',null,'alpine-dawn.webp'],[390,'dark',null,'alpine-dusk-small.webp'],
  [851,'light','dark','alpine-dusk.webp'],[850,'dark','light','alpine-dawn-small.webp']
 ]){
  const ctx=await browser.newContext({colorScheme:scheme,viewport:{width,height:900},reducedMotion:'reduce'});
  if(saved)await ctx.addInitScript(value=>localStorage.setItem('kenxu-theme',value),saved);
  for(const visit of ['cold','warm']){
   const page=await ctx.newPage();
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(origin);
   await page.locator('#login-form').waitFor({state:'visible'});
   await page.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('.webp')));
   const {images,scene,api,transfers}=await page.evaluate(()=>{
    const rows=performance.getEntriesByType('resource');
    const images=rows.filter(r=>r.name.endsWith('.webp')).map(r=>({url:r.name,start:r.startTime}));
    return {images,scene:getComputedStyle(document.querySelector('#login-scene')).backgroundImage,
     api:rows.find(r=>r.name.endsWith('/api/me')).responseEnd,
     transfers:rows.filter(r=>r.name.includes('/assets/')&&r.transferSize>0).map(r=>r.name)};
   });
   assert.deepEqual(errors,[]);
   assert.equal(images.length,1);
   assert.ok(images[0].url.endsWith('/'+expected));
   assert.ok(scene.includes(images[0].url));
   assert.ok(images[0].start<api,'requested the selected image before the identity check finished');
   if(visit==='warm')assert.deepEqual(transfers,[]);
   await page.close();
  }
  await ctx.close();
 }
 console.log('PASS: 4 viewport/theme combinations x 2 visits, one matching early background, no warm asset transfers');
}finally{
 await browser?.close();
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
 store.close();
 await rm(dir,{force:true,recursive:true});
}
