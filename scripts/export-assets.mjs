import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {publicAssetSnapshot} from '../src/public-assets.mjs';

// A fresh destination is mandatory. Never merge into a live release.
const target=process.argv[2];
if(!target)throw Error('Usage: node scripts/export-assets.mjs <new assets directory>');
await mkdir(target);
for(const [name,body] of publicAssetSnapshot()){
 const file=path.join(target,name);
 await mkdir(path.dirname(file),{recursive:true});
 await writeFile(file,body,{flag:'wx'});
}
