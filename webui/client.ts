import {mountSetup} from './setup.ts';
import {STAMP_ART} from './stamp-art.ts';
import type {WebUiPanelContext} from 'cortico/web/shared/client-panel.ts';

interface Card {tripId:string;scene:string;title:string;note:string;completedAt:number;unread?:boolean;series?:{id:string;mark:string;nodeIndex:number;total:3};deliveryTier?:'degraded';degradedNotes?:Array<{soft:string;stage:string;detail:string}>;}
interface StoryFailureCandidate {candidateId:string;outcome:string;code?:string;summary?:string;similarity?:number;similarJourneyId?:string;checkpoint?:string;}
interface Trip {id:string;scene:string;status:string;startedAt:number;dueAt:number;error?:string;phase?:string;storyReady?:boolean;failure?:{kind:string;stage?:string;message:string;at:number;details?:{code?:string;candidates?:StoryFailureCandidate[]}};}
interface Snapshot {journey?:{id:string;mark:string;phase:string;completed:number;nextNode:number|null;summary?:{status:string;error?:string;text?:string}}|null;cost?:{normalImageCost:number|null;maxImageCost:number|null;hostCost:string};readyForTravel?:boolean;trip:Trip|null;cards:Card[];minutes:number;generatorConnected:boolean;mailbox?:{unreadCount:number};mailboxWindow?:{phase:string;detail:string};}
type SummaryPayload={status:string;error?:string;text?:string};
type SummaryKind='loading'|'ready'|'running'|'failed'|'empty'|'missing'|'error';
interface SummaryView {kind:SummaryKind;text?:string;error?:string;message?:string;}
const SUMMARY_TTL=30000;
const date=(n:number)=>new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'}).format(new Date(n));
const active=(t:Trip|null)=>!!t&&['traveling','generating','awaiting_service','failed'].includes(t.status);
function sealTheme(id:string){let h=2166136261;for(let i=0;i<id.length;i++){h^=id.charCodeAt(i);h=Math.imul(h,16777619);}const n=h>>>0;return {hue:(-6+(n>>>9)%13)+'deg',rotate:(-9+(n>>>10)%6)+'deg'};}

export async function mountAlbum(ctx:WebUiPanelContext):Promise<void>{
  const doc=ctx.root.ownerDocument;
  const el=<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text='')=>{const node=doc.createElement(tag);node.className=cls;if(text)node.textContent=text;return node;};
  const handlers=new WeakMap<HTMLButtonElement,()=>unknown>();
  const button=(text:string,fn:()=>unknown,cls='pc-button')=>{const b=el('button',cls,text);b.type='button';handlers.set(b,fn);return b;};
  let data:Snapshot|null=null,busy=false,loading=false,selected=ctx.memo.get<string|null>('selected',null),flipped=ctx.memo.get('flipped',false),imageEpoch=0,detailToken=0,detailUrl:string|undefined,summaryFocus=false;
  const thumbnailUrls=new Map<string,string>();let lastCards='';
  const summaryCache=new Map<string,{view:SummaryView;at:number}>();
  const summaryInflight=new Map<string,Promise<SummaryView>>();
  let openSummarySlot:{token:number;id:string;section:HTMLElement}|null=null;
  let lastSummaryBar='\u0000';
  let travelMode:'long'|'short'|null=null;
  let revision=0;
  const shell=el('section','pc-app');shell.addEventListener('click',event=>{const target=event.target as Element;const b=target.closest('button');if(b&&shell.contains(b)&&!b.disabled){const handler=handlers.get(b);if(handler)void handler();}},{signal:ctx.signal});shell.setAttribute('aria-label','远方来信旅行与收藏');
  const hero=el('header','pc-hero');hero.append(el('p','pc-eyebrow','A LITTLE WAY FROM HOME'),el('h1','','远方来信'),el('p','pc-intro','让它去远方走走，把想念装进一张明信片。'));
  const stamp=el('span','pc-hero-stamp','✦\n小小旅人');stamp.setAttribute('aria-hidden','true');hero.append(stamp);
  const message=el('p','pc-message');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
  const journey=el('section','pc-journey');journey.setAttribute('aria-label','当前旅行');
  const collection=el('section','pc-collection');
  const heading=el('div','pc-collection-heading');heading.append(el('h2','','旅行收藏册'));const count=el('span','pc-count');heading.append(count);
  const summaryBar=el('section','pc-journey-summary');summaryBar.hidden=true;summaryBar.setAttribute('aria-label','这趟长途的总结');
  const grid=el('div','pc-grid');const detail=el('section','pc-detail');detail.hidden=true;detail.setAttribute('aria-label','明信片详情');
  collection.append(heading,summaryBar,grid,detail);shell.append(hero,message,journey,collection);ctx.root.replaceChildren(shell);
  function tell(text:string,error=false){message.textContent=text;message.classList.toggle('pc-error',error);}
  function sealFor(card:Card,large=false){
    const series=card.series!;const theme=sealTheme(series.id);
    const wrap=el('span',large?'pc-seal pc-seal-large':'pc-seal');
    wrap.setAttribute('aria-hidden','true');wrap.title=series.mark+' · 第'+series.nodeIndex+'/'+series.total+'张';
    wrap.style.setProperty('--pc-seal-hue',theme.hue);wrap.style.setProperty('--pc-seal-rotate',theme.rotate);
    const art=el('img','pc-seal-art');art.src=STAMP_ART;art.alt='';art.draggable=false;
    const num=el('span','pc-seal-number',series.nodeIndex+'/'+series.total);
    wrap.append(art,num);return wrap;
  }
  function releaseDetail(){if(detailUrl){URL.revokeObjectURL(detailUrl);detailUrl=undefined;}}
  ctx.own({dispose(){imageEpoch++;detailToken++;openSummarySlot=null;releaseDetail();for(const url of thumbnailUrls.values())URL.revokeObjectURL(url);thumbnailUrls.clear();}});
  function remember(){ctx.memo.set('selected',selected);ctx.memo.set('flipped',flipped);}
  async function action(method:string,args:unknown[]=[]){
    if(busy||ctx.signal.aborted)return;revision++;busy=true;renderJourney();
    try {data=await ctx.invoke<Snapshot>(method,args);if(method==='retrySummary')summaryCache.delete(String(args[0]));if(method==='start'||method==='startShort')travelMode=null;tell(method==='start'?'已经出发了，等它带一封来信回来。':method==='startShort'?'短途出发了，两小时后会带回一张明信片。':method==='cancel'?'这次先回家，下一段风景还在等它。':method==='regenerateStory'?'会保留旧记录，再尝试一组新的故事方向。':(method==='openMailbox'||method==='closeMailbox')?(data.mailboxWindow?.detail??'已请求打开桌面邮箱'):'已继续准备这封来信。');render();}
    catch(error){if(!ctx.signal.aborted)tell(error instanceof Error?error.message:'操作暂时没有完成，请稍后再试。',true);}
    finally {busy=false;if(!ctx.signal.aborted)renderJourney();}
  }
  async function cancel(){if(!data?.trip)return;if(await ctx.ui.confirm({title:'让它先回家吗？',body:'这趟旅行将结束。已经发出的云端生成请求可能仍会计费。'}))await action('cancel',[data.trip.id]);}
  async function requalify(){
    if(!data?.trip||busy||ctx.signal.aborted)return;
    try{
      const q=await ctx.invoke<{verdict:'reusable'|'needs_grant'|'no_local_result';stages:Array<{stage:string;reusable:boolean;unblocks:boolean;detail:string}>}>('qualify',[data.trip.id]);
      if(ctx.signal.aborted)return;
      const usable=q.stages.filter(s=>s.reusable);
      if(q.verdict==='reusable')tell('本地找到 '+usable.length+' 处候选，其中 '+usable.filter(s=>s.unblocks).length+' 处对应当前失败阶段。可以先点「先试本地修复」按完整规则再验一次：本地复核本身不产生调用，也不消耗次数。');
      else if(q.verdict==='needs_grant')tell('按当前修复规则重新核查过：当前失败阶段没有可复用的本地结果，需要显式追加一次授权才能继续。这次核查本身没有产生调用。',true);
      else tell('按当前修复规则重新核查过：本地没有可复用的结果，原来的失败结论仍然成立。',true);
    }catch(error){if(!ctx.signal.aborted)tell(error instanceof Error?error.message:'本地核查暂时失败。',true);}
  }
  async function localRepair(){
    if(!data?.trip||busy||ctx.signal.aborted)return;
    if(!await ctx.ui.confirm({title:'先试一次本地修复？',body:'只重新读取并校验已经保存的故事结果，不重新生成候选、不发起模型请求、不生图，也不消耗本阶段次数。'}))return;
    await action('retryLocal',[data.trip.id]);
  }
  async function regenerateStory(){
    if(!data?.trip||busy||ctx.signal.aborted)return;
    if(!await ctx.ui.confirm({title:'换一组故事方向？',body:'会保留旧检查点，再执行最多一组方向、筛选、展开和完整评审，可能产生多次宿主文字用量；不会生图，也不会自动开始下一趟旅行。'}))return;
    await action('regenerateStory',[data.trip.id]);
  }
  async function retry(){if(!data?.trip)return;const failure=data.trip.failure;
    if(failure?.kind==='policy_blocked'){tell('本轮内容被宿主模型策略拦截，重试同一阶段大概率仍会失败；已有来信仍可阅读，也可结束本次旅行。',true);return;}
    if(failure?.kind==='content_invalid'&&failure.stage==='note'){tell('这封短笺两版都因明确的图文反证未通过；图片和进度已保留，但重试同一流程不会产生新的文字结果，可以结束本次旅行。',true);return;}
    if(failure?.kind==='story_blocked'&&!data.trip.storyReady){tell('普通重试只会复用原候选。请先做零调用本地复核；需要新故事时选择「换一组故事方向」。',true);return;}
    let grantId:string|undefined;
    if(failure?.kind==='budget_exhausted'){
      let grant:{grantId:string;kind:string;message:string};
      try{grant=await ctx.invoke<{grantId:string;kind:string;message:string}>('grantRetry',[data.trip.id]);}
      catch(error){tell(error instanceof Error?error.message:'暂时无法申请追加授权。',true);return;}
      const ok=await ctx.ui.confirm({title:'追加一次本阶段重试？',body:grant.message+' 确认只追加这一轮；取消不会发出任何生成请求。'});
      if(!ok)return;
      grantId=grant.grantId;
    }
    let confirmed=false;if(failure?.kind==='remote_unknown'||data.trip.error?.includes('不确定')){confirmed=await ctx.ui.confirm({title:'确认后继续准备',body:'上次请求的结果不确定。请先核对服务记录；确认继续可能再次产生费用，且仍受本趟次数限制。'});if(!confirmed)return;}
    await action('retry',[data.trip.id,confirmed,...(grantId?[grantId]:[])]);}
  function renderJourney(){
    if(!data)return;journey.replaceChildren();const t=data.trip;
    const text=el('div','pc-journey-copy');const title=el('h2');const sub=el('p','pc-muted');const controls=el('div','pc-journey-actions');
    const inTravel=!!t&&Date.now()<t.dueAt;
    if(active(t)){
      const failed=t!.status==='failed';
      title.textContent=failed?'这次旅行没走完':inTravel?'正在远方旅行':t!.status==='awaiting_service'?'旅途到了，等来信启程':'正在把旅途装进信里';
      if(failed){
        const kind=t!.failure?.kind;
        sub.textContent='尚未收到这封来信；已保存的进度、候选图和已有收藏都还在。'+(kind==='story_blocked'?(t!.storyReady?'本地复核已经确定了一份可交付故事，现在可以继续后面的制作。':'这一组故事候选都没有通过。普通重试不会换故事；可以先做零调用本地复核，仍无可用候选时再明确换一组方向。'):kind==='budget_exhausted'?'本阶段调用额度已用完。先点「先试本地修复」只会重读已保存的结果，不产生调用；本地结果不够时再决定是否追加一次授权。':kind==='policy_blocked'?'本轮内容被宿主模型策略拦截，重试同一阶段大概率仍会失败。':kind==='content_invalid'&&t!.failure?.stage==='note'?'两版短笺都没有通过明确的图文反证检查；图片已保留，但重试同一文字流程不会产生新的结果。':kind==='transient'?'像是临时服务问题，可以稍后再试。':'可以直接再试一次，问题未解决时会保留原进度。');
      }else{
        sub.textContent=inTravel?'预计 '+new Date(t!.dueAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})+' 归来，明信片将在旅途中准备。':t!.status==='awaiting_service'?'请先在扩展配置中连接云端生成服务。':'明信片和短笺准备好后，会自动收进下面的收藏册。';
        const preparation:Record<string,string>={story_directions:'正在整理旅途方向',story_selection:'正在核对方向与素材',story_expand:'正在展开旅途故事',story_review:'正在核对故事内容'};
        if(t!.phase&&preparation[t!.phase])sub.textContent+=' '+preparation[t!.phase]+'。';
      }
      if(failed){
        const spent=t!.failure?.kind==='budget_exhausted';
        if(t!.failure?.kind==='story_blocked'&&t!.storyReady)controls.append(button('继续已通过的故事',retry,'pc-button pc-primary'),button('重新核查本地结果',requalify),button('结束本次旅行',cancel));
        else if(t!.failure?.kind==='story_blocked')controls.append(button('先核验已保存候选（不产生调用）',localRepair,'pc-button pc-primary'),button('换一组故事方向',regenerateStory),button('重新核查本地结果',requalify),button('结束本次旅行',cancel));
        else if(spent)controls.append(button('先试本地修复（不产生调用）',localRepair,'pc-button pc-primary'),button('重试本阶段',retry),button('重新核查本地结果',requalify),button('结束本次旅行',cancel));
        else controls.append(button('重试本阶段',retry,'pc-button pc-primary'),button('重新核查本地结果',requalify),button('结束本次旅行',cancel));
      }
      else controls.append(button('先回家',cancel));
      if(t!.error){const info=el('details','pc-error-details');info.append(el('summary','','查看原因'),el('p','',t!.error));for(const candidate of t!.failure?.details?.candidates??[]){const similarity=typeof candidate.similarity==='number'?'；结构相似度 '+Math.round(candidate.similarity*100)+'%'+(candidate.similarJourneyId?'（历史 '+candidate.similarJourneyId+'）':''):'';const checkpoint=candidate.checkpoint?'；检查点 '+candidate.checkpoint:'';const safe=candidate.summary||candidate.code||'候选未通过安全校验';info.append(el('p','pc-muted',candidate.candidateId+'：'+safe+similarity+checkpoint));}text.append(info);}
    }else{
      const continuation=data.journey?.phase==='waiting_continue';
      title.textContent=continuation?'继续这段小旅程':'让它去远方走走';
      sub.textContent=data.generatorConnected?'每趟'+(data.minutes===5?'开发测试等待5分钟':'旅行固定2小时')+'。明信片在旅途中制作，到时交付；云端生成按服务计费。':'先在扩展配置中连接图片与视觉服务，再让它出发。已收到的来信随时可以翻看。';
      const duration=data.minutes===5?'5分钟（开发测试）':'2小时';
      if(data.cost)text.append(el('p','pc-cost',data.cost.normalImageCost===null?'下一趟图片费用按所选模型费率，另加宿主模型用量。':'下一趟图片通常约 ¥'+data.cost.normalImageCost.toFixed(2)+'，两张候选约 ¥'+data.cost.maxImageCost!.toFixed(2)+'；另加宿主模型用量。'));
      if(continuation){sub.textContent=data.journey!.mark+' · 已收到 '+data.journey!.completed+'/3 张。下次出发仍等'+(data.minutes===5?'5分钟（开发测试）':'2小时')+'；隔几天再来、没读上一张都不影响进度。';controls.append(button('结束这段旅程',async()=>{if(await ctx.ui.confirm({title:'结束这段旅程？',body:'已收到的明信片保留，不再补齐剩余节点，也不额外制作总结。'}))await action('endJourney',[data!.journey!.id]);}));if(data.journey!.nextNode===3)text.append(el('p','pc-muted pc-final-hint','下一张是三张里的最后一张，收齐后会附上这趟的总结笔记。'));}
      const choose=(mode:'long'|'short')=>{travelMode=mode;renderJourney();};
      const long=button(continuation?'继续长途 · 第'+data.journey!.nextNode+'/3张'+(data.minutes===5?' · 5分钟':''):'长途 · 3×'+(data.minutes===5?'5分钟':'2小时'),()=>choose('long'),'pc-button pc-mode');
      const short=button('短途 · '+(data.minutes===5?'5分钟':'2小时')+' · 一张卡',()=>choose('short'),'pc-button pc-mode');
      long.setAttribute('aria-pressed',String(travelMode==='long'));short.setAttribute('aria-pressed',String(travelMode==='short'));
      const start=button('开始旅行',()=>{if(travelMode)void action(travelMode==='short'?'startShort':'start');},'pc-button pc-primary');
      long.disabled=short.disabled=!data.generatorConnected||data.readyForTravel===false||busy;start.disabled=long.disabled||travelMode===null;
      text.append(el('p','pc-muted',travelMode===null?'先选择短途或长途，再点击「开始旅行」。选择类型不会开始制作。':travelMode==='short'?'已选短途：点击「开始旅行」后出发，收到一张明信片。':continuation?'已选继续长途：点击「开始旅行」后续行下一段。':'已选长途：点击「开始旅行」后开启第一段，后续每段另行出发。'));
      const explain=(b:HTMLButtonElement,id:string,description:string)=>{const wrap=el('span','pc-mode-help'),tip=el('span','pc-mode-tooltip',description);tip.id=id;tip.setAttribute('role','tooltip');b.setAttribute('aria-describedby',id);if(b.disabled)wrap.tabIndex=0;wrap.append(b,tip);return wrap;};
      controls.append(explain(long,'pc-long-tip','一段连续故事，分三次出发。每次'+duration+'、一张明信片，集齐三张后附旅程总结。每段需再次确认，可随时停留，也可穿插短途。'),explain(short,'pc-short-tip','出发一次，等待'+duration+'，收到一张独立故事的明信片；不含系列或总结，不影响未完成的长途。'),start);
      if(!data.generatorConnected||data.readyForTravel===false){
        const notice=el('div','pc-start-blocked'),reason=el('p','',data.generatorConnected?'配置已更改，请先验证明信片制作':'请先完成生图配置，并验证明信片制作');reason.id='pc-start-disabled-reason';for(const b of [long,short,start]){b.setAttribute('aria-describedby',[b.getAttribute('aria-describedby'),reason.id].filter(Boolean).join(' '));b.title=reason.textContent??'';}
        const link=el('a','pc-button','前往验证');link.href='#/provider/world%3Apostcard/setup';link.addEventListener('click',()=>{try{doc.defaultView?.sessionStorage.setItem('postcard:focus-verification','1');}catch{}});notice.append(reason,link);controls.append(notice);
      }

    }
    if(data.journey?.summary?.status==='failed'){text.append(el('p','pc-muted','三张已收好，总结尚未完成：'+(data.journey.summary.error??'可稍后恢复文字。')));controls.append(button('仅重试总结',async()=>{if(await ctx.ui.confirm({title:'恢复总结文字？',body:'只处理总结，不重新生图；仍可能产生宿主模型用量。'}))await action('retrySummary',[data!.journey!.id]);}));}
    if(data.mailboxWindow){const shown=data.mailboxWindow.phase==='running';const mailbox=button(shown?'关闭桌面邮箱':'显示桌面邮箱',()=>action(shown?'closeMailbox':'openMailbox'));mailbox.disabled=busy;controls.append(mailbox);}
    if(active(t)&&t!.status!=='failed'){
      const meter=el('div','pc-travel-progress');
      const total=t!.dueAt-t!.startedAt;
      const fraction=Number.isFinite(total)&&total>0?Math.max(0,Math.min(1,(Date.now()-t!.startedAt)/total)):0;
      const traveling=inTravel;const percent=traveling?Math.floor(fraction*100):100;
      const label=el('p','pc-progress-label',traveling?'旅行进度 · '+percent+'%':'预计归来时间已到 · 来信仍在整理');
      const bar=el('progress','pc-progress');bar.max=100;bar.value=percent;bar.setAttribute('aria-label','旅行等待进度');bar.setAttribute('aria-valuetext',traveling?percent+'%，明信片在旅途中准备':'旅行等待已结束，明信片尚未完成');
      const left=Math.max(0,Math.ceil((t!.dueAt-Date.now())/60000));
      const hint=el('p','pc-muted',traveling?(left>0?'约 '+left+' 分钟后结束旅行':'旅行等待已结束，正在同步归来状态'):'这条进度仅表示旅行等待，明信片保存后才算收到来信。');
      meter.append(label,bar,hint);text.append(meter);
    }
    text.prepend(title,sub);for(const b of controls.querySelectorAll('button'))if(busy)b.disabled=true;journey.append(text,controls);
  }
  async function thumbnail(card:Card,img:HTMLImageElement){
    const known=thumbnailUrls.get(card.tripId);if(known){img.src=known;return;}
    try {const blob=await ctx.invokeBinary('thumbnail',[card.tripId]);if(ctx.signal.aborted)return;const previous=thumbnailUrls.get(card.tripId);if(previous){img.src=previous;return;}const url=URL.createObjectURL(blob);thumbnailUrls.set(card.tripId,url);if(img.isConnected)img.src=url;}
    catch{if(!ctx.signal.aborted&&img.isConnected)img.alt='暂时无法载入图片，可点击查看短笺';}
  }
  function summaryViewFromPayload(id:string,payload:{id?:string;summary?:SummaryPayload}|null|undefined):SummaryView{
    if(!payload)return {kind:'missing',message:'没有找到这趟旅程的总结记录。'};
    if(payload.id!==id)return {kind:'error',message:'查到的记录不属于这趟旅程，已停止显示。'};
    const sm=payload.summary;
    if(!sm)return {kind:'missing',message:'这趟旅程还没有总结记录。'};
    if(sm.status==='ready')return sm.text&&sm.text.trim()?{kind:'ready',text:sm.text}:{kind:'empty'};
    if(sm.status==='running')return {kind:'running'};
    if(sm.status==='failed')return {kind:'failed',error:sm.error};
    return {kind:'error',message:'总结状态无法识别，暂时不能显示。'};
  }
  function immediateSummary(id:string):SummaryView|null{
    const j=data?.journey;if(!j||j.id!==id)return null;
    const sm=j.summary;if(!sm)return {kind:'missing',message:'这趟旅程还没有总结记录。'};
    if(sm.status==='ready')return sm.text&&sm.text.trim()?{kind:'ready',text:sm.text}:{kind:'empty'};
    if(sm.status==='running')return {kind:'running'};
    if(sm.status==='failed')return {kind:'failed',error:sm.error};
    return null;
  }
  function resolveSummary(id:string,force=false):Promise<SummaryView>{
    const immediate=immediateSummary(id);if(immediate)return Promise.resolve(immediate);
    const cached=summaryCache.get(id);
    if(!force&&cached&&Date.now()-cached.at<SUMMARY_TTL)return Promise.resolve(cached.view);
    const pending=summaryInflight.get(id);if(pending)return pending;
    const request=(async():Promise<SummaryView>=>{
      try{
        const payload=await ctx.invoke<{id?:string;summary?:SummaryPayload}|null>('journey',[id]);
        if(ctx.signal.aborted)return {kind:'loading'};
        const view=summaryViewFromPayload(id,payload);
        if(view.kind!=='error')summaryCache.set(id,{view,at:Date.now()});
        return view;
      }catch(error){return {kind:'error',message:error instanceof Error&&error.message?error.message:'总结暂时无法读取。'};}
      finally{summaryInflight.delete(id);}
    })();
    summaryInflight.set(id,request);return request;
  }
  function paintSummary(section:HTMLElement,id:string,view:SummaryView){
    const signature=[view.kind,view.text??'',view.error??'',view.message??''].join('\u0001');
    if(section.dataset.summaryJourney===id&&section.dataset.summarySignature===signature)return;
    section.dataset.summaryJourney=id;section.dataset.summarySignature=signature;
    const head=el('div','pc-summary-head');head.append(el('span','pc-summary-kicker','三张已收齐'),el('h3','','这趟的总结笔记'));
    section.replaceChildren(head);section.removeAttribute('aria-busy');
    if(view.kind==='loading'){section.setAttribute('aria-busy','true');section.append(el('p','pc-muted','正在读取这趟的总结…'));return;}
    if(view.kind==='ready'){section.append(el('p','pc-note',view.text??''));return;}
    if(view.kind==='running'){section.append(el('p','pc-muted','三张已收齐，正在整理这段旅程。'));return;}
    if(view.kind==='failed'){
      section.append(el('p','pc-muted','总结尚未完成：'+(view.error??'可稍后恢复文字。')));
      section.append(button('恢复总结文字',async()=>{if(await ctx.ui.confirm({title:'恢复总结文字？',body:'只处理总结，不重新生图；仍可能产生宿主模型用量。'}))await action('retrySummary',[id]);},'pc-button pc-primary'));return;
    }
    if(view.kind==='empty'){section.append(el('p','pc-muted','这趟的总结还是空的，暂时没有文字可读。'));return;}
    if(view.kind==='missing'){section.append(el('p','pc-muted',view.message??'这趟旅程还没有总结记录。'));return;}
    section.append(el('p','pc-error',view.message??'总结暂时无法读取。'));
  }
  async function loadSummaryInto(section:HTMLElement,id:string,token:number,force=false){
    const view=await resolveSummary(id,force);
    if(ctx.signal.aborted||token!==detailToken||!section.isConnected)return;
    paintSummary(section,id,view);
  }
  function syncOpenSummary(){
    const slot=openSummarySlot;if(!slot||!slot.section.isConnected)return;
    if(slot.token!==detailToken)return;
    const immediate=immediateSummary(slot.id);
    if(immediate){paintSummary(slot.section,slot.id,immediate);return;}
    void loadSummaryInto(slot.section,slot.id,slot.token);
  }
  function openSummary(id:string){
    const card=data?.cards.find(c=>c.series?.id===id&&c.series.nodeIndex===3&&c.series.total===3);
    if(!card){tell('第三张明信片还没入藏，总结暂时读不到。',true);return;}
    selected=card.tripId;flipped=false;summaryFocus=true;remember();void renderDetail(true);
  }
  function renderSummaryBar(){
    const signature=[data?.journey?.id??'',data?.journey?.mark??'',data?.journey?.summary?.status??'',data?.journey?.summary?.text??'',String(data?.journey?.completed??0)].join('\u0001');
    if(signature===lastSummaryBar)return;
    lastSummaryBar=signature;
    summaryBar.replaceChildren();summaryBar.hidden=true;
    const j=data?.journey,sm=j?.summary;
    if(!j||j.completed<3||!sm||sm.status==='failed')return;
    summaryBar.hidden=false;
    const theme=sealTheme(j.id),emblem=el('span','pc-summary-emblem','✦');emblem.style.setProperty('--pc-seal-color','#2456a0');emblem.setAttribute('aria-hidden','true');
    const copy=el('div','pc-summary-copy');
    copy.append(el('p','pc-eyebrow',j.mark+' · 三张已收齐'),el('h3','','这趟的总结笔记'));
    const excerpt=(sm.text??'').replace(/\s+/g,' ').trim();
    copy.append(el('p','pc-muted',sm.status==='ready'?(excerpt?(excerpt.length>62?excerpt.slice(0,62)+'…':excerpt):'三张明信片串起来的一段回顾。'):'三张已收齐，正在整理这段旅程。'));
    summaryBar.append(emblem,copy);
    if(sm.status==='ready')summaryBar.append(button('读这趟的总结',()=>openSummary(j.id),'pc-button pc-primary'));
  }
  function renderCollection(){
    if(!data)return;count.textContent=data.cards.length+' 封旅途来信'+(data.mailbox?.unreadCount?' · '+data.mailbox.unreadCount+' 封未读':'');grid.replaceChildren();renderSummaryBar();
    const cards=[...data.cards].sort((a,b)=>b.completedAt-a.completedAt);
    if(!cards.length){const empty=el('div','pc-empty');empty.append(el('span','pc-empty-symbol','✉'),el('h3','','第一封来信，还在路上'),el('p','','让它去远方走走，等一封属于这趟旅程的来信。'));grid.append(empty);}
    for(const card of cards){const open=button('',()=>{selected=card.tripId;flipped=false;remember();void renderDetail(true);},'pc-postcard');open.setAttribute('aria-label','打开来信：'+card.title);
      const image=el('img');image.alt=card.title+'旅行明信片';image.loading='lazy';image.width=360;image.height=540;
      const art=el('span','pc-postcard-art');art.append(image);if(card.series?.total===3)art.append(sealFor(card));
      const footer=el('div','pc-card-footer');footer.append(el('h3','',card.title+(card.unread?' · 新来信':'')),el('time','',date(card.completedAt)));if(card.series?.nodeIndex===3&&card.series.total===3)footer.append(el('span','pc-summary-tag','含这趟总结'));
      if(card.deliveryTier==='degraded'){const tag=el('span','pc-summary-tag','普通成品');tag.title=(card.degradedNotes??[]).map(n=>n.detail).join('；')||'按可接受瑕疵交付';tag.setAttribute('aria-label','这封来信按可接受瑕疵交付：'+(tag.title||''));footer.append(tag);}
      open.append(art,footer);grid.append(open);void thumbnail(card,image);
    }
    if(selected&&!data.cards.some(c=>c.tripId===selected)){selected=null;remember();}
    void renderDetail(false);
  }
  async function download(card:Card,kind:'png'|'zip'){
    try {const blob=await ctx.invokeBinary(kind,[card.tripId]);if(ctx.signal.aborted)return;const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='postcard-'+card.scene+'-'+card.tripId.slice(0,8)+'.'+kind;shell.append(a);a.click();a.remove();ctx.timeout(()=>URL.revokeObjectURL(url),1000);ctx.own({dispose:()=>URL.revokeObjectURL(url)});tell(kind==='png'?'明信片图片已准备下载。':'图片、短笺和旅行记录已打包下载。');}
    catch(error){if(!ctx.signal.aborted)tell(error instanceof Error?error.message:'下载暂时失败，请稍后再试。',true);}
  }
  async function renderDetail(scroll:boolean){
    const epoch=++imageEpoch,token=++detailToken;openSummarySlot=null;releaseDetail();detail.replaceChildren();const card=data?.cards.find(c=>c.tripId===selected);detail.hidden=!card;if(!card)return;
    let readInFlight=false;
    async function acknowledgeRead(){if(!card?.unread||readInFlight||ctx.signal.aborted||epoch!==imageEpoch)return;readInFlight=true;try{const next=await ctx.invoke<Snapshot>('markRead',[card.tripId]);if(!ctx.signal.aborted&&epoch===imageEpoch){data=next;render();}}catch{if(!ctx.signal.aborted)tell('来信已打开，已读状态保存失败，稍后可重试。',true);}}
    const bar=el('div','pc-detail-bar');bar.append(el('h2','','旅途寄来的信'),button('收起来',()=>{selected=null;remember();void renderDetail(false);}));
    const content=el('div','pc-letter');
    if(flipped){content.classList.add('pc-letter-back');content.append(el('span','pc-postmark','旅途留念 · '+date(card.completedAt)),el('h3','',card.title),el('p','pc-note',card.note),el('span','pc-signature','把这一刻，寄给你。'));if(card.deliveryTier==='degraded'){const notes=el('p','pc-delivery-note');notes.append(el('span','','这封来信按可接受瑕疵交付：'+(card.degradedNotes??[]).map(n=>n.detail).join('；')+'。结构与归属、角色身份、图文一致和来源均已复核，只是没有为了更好而反复重画。'));content.append(notes);}}
    else {const art=el('span','pc-detail-art'),image=el('img','pc-full-image');image.width=1664;image.height=2496;image.onload=()=>{void acknowledgeRead();};image.alt=card.title;art.append(image);if(card.series?.total===3)art.append(sealFor(card,true));content.append(art);try{const blob=await ctx.invokeBinary('image',[card.tripId]);if(ctx.signal.aborted||epoch!==imageEpoch)return;detailUrl=URL.createObjectURL(blob);image.src=detailUrl;}catch{if(epoch===imageEpoch)content.append(el('p','pc-error','图片暂时无法载入，仍可翻到背面读信。'));}}
    if(ctx.signal.aborted||epoch!==imageEpoch)return;
    const actions=el('div','pc-detail-actions');const flip=button(flipped?'看看风景':'翻到背面读信',()=>{flipped=!flipped;remember();void renderDetail(false);},'pc-button pc-primary');flip.setAttribute('aria-pressed',String(flipped));actions.append(flip,button('保存图片',()=>download(card,'png')),button('打包带走',()=>download(card,'zip')));
    detail.append(bar,content,actions);
    if(card.series?.nodeIndex===3&&card.series.total===3){
      const journeyId=card.series.id,section=el('section','pc-summary');section.tabIndex=-1;
      openSummarySlot={token,id:journeyId,section};detail.append(section);
      paintSummary(section,journeyId,{kind:'loading'});
      void loadSummaryInto(section,journeyId,token);
    }
    if(flipped)await acknowledgeRead();
    if(summaryFocus){summaryFocus=false;const section=detail.querySelector<HTMLElement>('.pc-summary');if(section){const jump=()=>{if(!section.isConnected)return;section.scrollIntoView({block:'start'});section.focus({preventScroll:true});};jump();ctx.timeout(jump,120);}else if(scroll)detail.scrollIntoView({behavior:'smooth',block:'start'});}
    else if(scroll)detail.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function render(){renderJourney();const key=JSON.stringify(data?.cards);if(key!==lastCards){lastCards=key;renderCollection();}else{renderSummaryBar();syncOpenSummary();}}
  async function refresh(){if(loading||busy||ctx.signal.aborted)return;loading=true;const version=revision;try{const next=await ctx.invoke<Snapshot>('snapshot');if(!ctx.signal.aborted&&version===revision){data=next;render();}}catch{if(!ctx.signal.aborted)tell('暂时联系不上旅行册，已打开的来信仍留在这里。',true);}finally{loading=false;}}
  await refresh();ctx.interval(()=>{void refresh();},5000);ctx.interval(()=>{if(!ctx.signal.aborted&&data?.trip&&active(data.trip))renderJourney();},1000);
}
export default {panels:{album:{mount:mountAlbum},setup:{mount:mountSetup}}};



