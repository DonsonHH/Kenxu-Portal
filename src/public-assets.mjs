import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const read=name=>readFileSync(new URL('../public/'+name,import.meta.url));
const assets=new Map();

// Freeze each URL and its bytes together once at startup, never on a request.
// Only these files are independent of the account, host and current session.
function publish(name,body=read(name)){
 const digest=createHash('sha256').update(body).digest('hex');
 const url='/assets/'+digest.slice(0,24)+'/'+name;
 assets.set(url,{name,body,etag:'"'+digest+'"'});
 return url;
}

const images={
 light:'alpine-dawn.webp', dark:'alpine-dusk.webp',
 'light-small':'alpine-dawn-small.webp', 'dark-small':'alpine-dusk-small.webp'
};
const panorama=[];
let css=read('portal.css').toString();
for(const [variant,name] of Object.entries(images)){
 const url=publish(name);
 if(!css.includes('/'+name))throw Error('Missing panorama in portal.css: '+name);
 css=css.replaceAll('/'+name,url);
 panorama.push(`data-${variant}="${url}"`);
}
// The user bootstrap and stylesheet must reference exactly the same URL.
let html=read('index.html').toString().replace('src="/theme.js"',`src="/theme.js" ${panorama.join(' ')}`);
for(const name of ['donson.svg','theme.js','portal.css','notifications.js','icons.js','client.js']){
 const ref='"/'+name+'"';
 if(!html.includes(ref))throw Error('Missing entry asset: '+name);
 const url=publish(name,name==='portal.css'?Buffer.from(css):read(name));
 html=html.replaceAll(ref,'"'+url+'"');
}
const entry=Buffer.from(html);

// Let the release tool carry these exact public files into a rollback copy.
export function* publicAssetSnapshot(){
 for(const [url,{body}] of assets)yield [url.slice('/assets/'.length),Buffer.from(body)];
}

export function servePublicAssets(req,res,next){
 if(req.method!=='GET'&&req.method!=='HEAD')return next();
 if(req.path==='/'||req.path==='/index.html')return res.type('html').send(entry);
 const asset=assets.get(req.path);
 if(!asset)return next();
 return res.type(asset.name.split('.').at(-1))
  .set('Cache-Control','public, max-age=31536000, immutable')
  .set('ETag',asset.etag).send(asset.body);
}
