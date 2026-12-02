import fs from 'node:fs';import {join,relative} from 'node:path';import {createHash} from 'node:crypto';
const root='E:/zcdfy/postcard-0815-final',out=process.argv[2]??'1';
const api=async p=>{const r=await fetch('http://127.0.0.1:18829'+p);if(!r.ok)throw Error(p+' '+r.status);return r.json()};
for(const [name,p] of Object.entries({worlds:'/api/worlds',tools:'/api/tool-schemas',manifest:'/api/webui/manifest',extensions:'/api/extensions',lifecycle:'/api/run/lifecycle',usage:'/api/usage?bucket=day&days=1'}))fs.writeFileSync(root+'/'+name+'-'+out+'.json',JSON.stringify(await api(p),null,2));
for(const [panel,method] of [['album','snapshot'],['setup','snapshot'],['setup','check']]){
 const r=await fetch('http://127.0.0.1:18829/api/webui/providers/world%3Apostcard/panels/'+panel+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({args:[]})});fs.writeFileSync(root+'/'+panel+'-'+method+'-'+out+'.json',await r.text());if(!r.ok)throw Error(panel+' '+r.status);
}
const pkg=root+'/profile/extensions/node_modules/cortico-world-postcard';const listed=JSON.parse(fs.readFileSync(process.env.PACK_JSON,'utf8'))[0].files;
const h=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');const source=process.env.SOURCE_DIR;
const records=listed.map(x=>({path:x.path,size:x.size,sha256:h(join(pkg,x.path)),sourceSha256:h(join(source,x.path)),extractedSha256:h(join(root,'final-extract/package',x.path))}));
fs.writeFileSync(root+'/installed-package-'+out+'.json',JSON.stringify({tgzSha256:h(root+'/cortico-world-postcard-0.8.15.tgz'),files:records,mismatches:records.filter(x=>x.sha256!==x.sourceSha256||x.sha256!==x.extractedSha256)},null,2));console.log('collected live read-only APIs and installed package hashes');

