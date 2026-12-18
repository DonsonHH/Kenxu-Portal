import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {mkdtemp, readdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../src/app.mjs';
import {openStore} from '../src/store.mjs';

async function fixture(t,admin=false,prepare){
 const dir=await mkdtemp(path.join(tmpdir(),'kenxu-delivery-'));
 const store=openStore(dir);
 const server=createApp({store,origin:'http://127.0.0.1:4450',admin}).listen(0,'127.0.0.1');
 t.after(async()=>{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  store.close();
  await rm(dir,{recursive:true,force:true});
 });
 await once(server,'listening');
 if(prepare)await prepare(store);
 return (url,options)=>fetch('http://127.0.0.1:'+server.address().port+url,options);
}

test('the public entry references immutable content-addressed assets, including pictures inside CSS',async t=>{
 const get=await fixture(t);
 const page=await get('/');
 assert.match(page.headers.get('cache-control'),/no-store/);
 const html=await page.text();
 assert.equal(await (await get('/index.html')).text(),html);
 const assets=new Set([...html.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js|svg))"/g)].map(m=>m[1]));
 assert.equal(assets.size,6);
 for(const url of assets){
  const response=await get(url);
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/^public, max-age=31536000, immutable$/,url);
  assert.equal(response.headers.has('set-cookie'),false);
  const body=Buffer.from(await response.arrayBuffer());
  const digest=createHash('sha256').update(body).digest('hex').slice(0,24);
  assert.ok(url.includes('/'+digest+'/'),url);
  if(url.endsWith('.css')){
   const images=[...body.toString().matchAll(/url\(["']?(\/[^"')]+\.webp)/g)].map(m=>m[1]);
   assert.equal(new Set(images).size,4);
   for(const image of images)assets.add(image);
  }
 }
 assert.equal(assets.size,10);
});

test('long caching never reaches legacy resources, error pages, private APIs or the admin portal',async t=>{
 const get=await fixture(t), admin=await fixture(t,true);
 const html=await (await get('/')).text();
 const asset=html.match(/src="([^"]+\/theme\.js)"/)[1];
 const head=await get(asset,{method:'HEAD'});
 assert.equal(head.status,200);
 assert.match(head.headers.get('cache-control'),/immutable/);
 assert.match(head.headers.get('content-type'),/javascript/);
 assert.equal((await get(asset,{cache:'no-cache',headers:{'If-None-Match':head.headers.get('etag')}})).status,304);
 for(const [url,status] of [['/api/interface',200],['/api/me',401],['/api/config',401],
  ['/s/unavailable.yaml',404],['/alpine-dawn.webp',200],['/healthz',200],
  [asset.replace('/assets/','/assets/unknown/'),404],[asset.replace('theme.js','app.js'),404]]){
  const res=await get(url);
  assert.equal(res.status,status,url);
  assert.match(res.headers.get('cache-control'),/no-store/,url);
 }
 assert.match((await get('/client.js')).headers.get('cache-control'),/private, no-cache/);
 assert.match((await admin('/')).headers.get('cache-control'),/no-store/);
 assert.match(await (await admin('/')).text(),/src="\/theme\.js"/);
 const missing=await admin(asset);
 assert.equal(missing.status,404);
 assert.match(missing.headers.get('cache-control'),/no-store/);
});

test('two signed-in users share only identical public assets and keep separate, non-storable responses',async t=>{
 const names=['viewer_one','viewer_two'];
 const get=await fixture(t,false,async store=>{
  for(const username of names)await store.createUser(username,'isolated-test-password',[]);
 });
 const html=await (await get('/')).text();
 const asset=html.match(/src="([^"]+\/theme\.js)"/)[1];
 const expected=await (await get(asset)).text();
 for(const username of names){
  const login=await get('/api/login',{method:'POST',headers:{
   Origin:'http://127.0.0.1:4450','Content-Type':'application/json'
  },body:JSON.stringify({username,password:'isolated-test-password'})});
  assert.equal(login.status,200);
  assert.match(login.headers.get('cache-control'),/no-store/);
  const headers={cookie:login.headers.get('set-cookie').split(';')[0]};
  const identity=await get('/api/me',{headers});
  assert.match(identity.headers.get('cache-control'),/no-store/);
  const me=await identity.json();
  assert.equal(me.username,username);
  const resource=await get(asset,{headers});
  assert.equal(resource.headers.has('set-cookie'),false);
  assert.equal(await resource.text(),expected);
  const logout=await get('/api/logout',{method:'POST',headers:{...headers,Origin:'http://127.0.0.1:4450','X-CSRF-Token':me.csrf}});
  assert.equal(logout.status,200);
  assert.equal((await get('/api/me',{headers})).status,401);
 }
});

test('a rollback snapshot contains exactly the ten immutable resources at their published addresses',async t=>{
 const get=await fixture(t);
 const dir=await mkdtemp(path.join(tmpdir(),'kenxu-rollback-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const target=path.join(dir,'assets');
 const command=fileURLToPath(new URL('../scripts/export-assets.mjs',import.meta.url));
 execFileSync(process.execPath,[command,target]);
 const files=(await readdir(target,{recursive:true,withFileTypes:true})).filter(f=>f.isFile());
 assert.equal(files.length,10);
 for(const file of files){
  const local=path.join(file.parentPath,file.name);
  const res=await get('/'+path.relative(dir,local).split(path.sep).join('/'));
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/immutable/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),await readFile(local));
 }
 assert.throws(()=>execFileSync(process.execPath,[command,target],{stdio:'pipe'}));
});
