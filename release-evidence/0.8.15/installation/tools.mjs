import fs from 'node:fs';import {pathToFileURL} from 'node:url';
const root='E:/zcdfy/postcard-0815-final',app='E:/zcdfy/Coopanion/resources/app';
await import(pathToFileURL(app+'/build/cortico/src/extensions/runtime.ts'));
const pkg=root+'/profile/extensions/node_modules/cortico-world-postcard';
const {default:definition}=await import(pathToFileURL(pkg+'/src/index.ts'));
const cfg={...definition.defaults(),cloudEnabled:false,mailboxEnabled:false,proactiveEnabled:false,recallEnabled:false};
const dataDir=root+'/tool-read-'+process.argv[2];fs.mkdirSync(dataDir,{recursive:true});
const world=await definition.create({cfg,timezone:'Asia/Shanghai',botName:'isolated smoke',botDir:root,packageDir:pkg,dataDir,repoRoot:app,secret:()=>'',storeSecret:()=>{throw Error('secrets disabled')},persist:()=>{},restart:()=>{throw Error('not used')}});
world.service.open();
const result={executionScope:'Unmodified installed production definition, separate temporary no-cost data; no live Core tool invocation API exists in this host. Live registration separately verified by /api/tool-schemas.',defaultConfigCreated:true,tools:world.tools().map(x=>({name:x.name,parameters:x.parameters})),reads:{}};
for(const name of ['postcard_status','postcard_list'])result.reads[name]=await world.tools().find(x=>x.name===name).handler({});
fs.writeFileSync(root+'/tool-reads-'+process.argv[2]+'.json',JSON.stringify(result,null,2));world.service.close();console.log(JSON.stringify(result.reads));

