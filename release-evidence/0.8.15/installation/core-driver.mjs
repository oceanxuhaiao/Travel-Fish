import fs from 'node:fs';import http from 'node:http';
const root='E:/zcdfy/postcard-0815-final';let round=0,phase='1';
const server=http.createServer(async(req,res)=>{
 if(req.url==='/reset'){round=0;phase='2';res.end('ok');return;}
 const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');round++;
 const tools=(body.tools??[]).map(t=>t.function?.name);const outputs=(body.messages??[]).filter(m=>m.role==='tool').map(m=>({tool_call_id:m.tool_call_id,content:m.content}));
 fs.appendFileSync(root+'/core-driver-records.jsonl',JSON.stringify({phase,round,url:req.url,tools,outputs,network:'loopback only; server has no upstream transport'})+'\n');
 if(req.url!='/chat/completions'){res.writeHead(404);res.end();return;}
 const names=['postcard_status','postcard_list'];if(round===1&&names.some(n=>!tools.includes(n))){res.writeHead(400);res.end('Required tools absent');return;}
 const delta=round===1?{role:'assistant',tool_calls:names.map((name,i)=>({index:i,id:'local_smoke_'+phase+'_'+i,type:'function',function:{name,arguments:'{}'}}))}:{role:'assistant',content:'Local read-only smoke complete.'};
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 const chunk=(delta,finish_reason)=>({id:'chatcmpl_local_'+phase+'_'+round,object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),model:'local-smoke',choices:[{index:0,delta,finish_reason}]});
 res.write('data: '+JSON.stringify(chunk(delta,null))+'\n\n');res.write('data: '+JSON.stringify(chunk({},round===1?'tool_calls':'stop'))+'\n\n');res.end('data: [DONE]\n\n');
});server.listen(18830,'127.0.0.1',()=>console.log('local deterministic read-only driver listening, no forwarding'));
