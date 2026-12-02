import fs from 'node:fs';import {join,relative} from 'node:path';import {createHash} from 'node:crypto';import {spawn} from 'node:child_process';
const root='E:/zcdfy/postcard-0815-final';const formal='E:/zcdfy/Coopanion/data';
const walk=d=>fs.existsSync(d)?fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(d,e.name)):e.isFile()?[join(d,e.name)]:[]):[];
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const snap=()=>[join(formal,'home/companion/config.json'),...walk(join(formal,'home/companion/data/postcard')).filter(f=>!/(writer\.lock|\.tmp$|\.pending(?:$|\\))/.test(f))].sort().map(f=>({path:relative(formal,f).replaceAll('\\','/'),size:fs.statSync(f).size,sha256:hash(f)}));
if(process.argv.includes('snapshot')){fs.writeFileSync(root+'/formal-before.json',JSON.stringify(snap()));console.log('formal snapshot hash-only saved');process.exit(0);}
if(process.argv.includes('compare')){const a=JSON.parse(fs.readFileSync(root+'/formal-before.json'));const b=snap();fs.writeFileSync(root+'/formal-diff.json',JSON.stringify({before:a.length,after:b.length,unchanged:JSON.stringify(a)===JSON.stringify(b)}));console.log(fs.readFileSync(root+'/formal-diff.json','utf8'));process.exit(0);}
const env={...process.env,CORTICO_COMPANION_DATA:root+'/profile',COOPANION_SELF_UPDATE:'0'};
for(const k of Object.keys(env))if(/API_KEY|TOKEN|SECRET|ELECTRON_RUN_AS_NODE/i.test(k))delete env[k];
const fd=fs.openSync(root+'/app-'+(process.argv[2]??'1')+'.log','a');
const child=spawn('E:/zcdfy/Coopanion/Coopanion.exe',[],{env,windowsHide:true,detached:true,stdio:['ignore',fd,fd]});child.unref();fs.writeFileSync(root+'/pid.json',JSON.stringify({pid:child.pid,profile:root+'/profile',port:18829}));console.log('isolated pid',child.pid);
