import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, fsyncSync, unlinkSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {Journey,SeriesRef,StoryPlan} from './journey-types.ts';

import {SCENES,chooseScene,freezeScene,type Scene,type Destination,type SceneSnapshot,type VisualVariation} from './scenes.ts';
export {SCENES,type Scene} from './scenes.ts';
export type Status = 'traveling' | 'awaiting_service' | 'generating' | 'failed' | 'cancelled' | 'completed';
export interface StoryFailureCandidate {candidateId:string;outcome:'blocked'|'degraded'|'accepted';code?:string;summary?:string;reasons?:string[];similarity?:number;similarJourneyId?:string;checkpoint?:string;}
export interface TripFailure {kind:string;stage?:string;message:string;at:number;details?:{code?:string;batch?:number;candidates?:StoryFailureCandidate[]};}
export interface Trip { plannerVersion?:'staged-v2'|'staged-v3';id: string; scene: Scene; series?:SeriesRef;mode?:'short';shortPlan?:StoryPlan;storyReady?:boolean;storyRevision?:number;regenerateStory?:boolean;contentId?:string;prepareDuringTravel?:boolean; sceneSnapshot?: SceneSnapshot; startedAt: number; dueAt: number; status: Status; error?: string; failure?:TripFailure; completedAt?: number; phase?: string; generation?: Record<string,unknown>; /** One free pass that may only re-read saved work; it never opens a network call. */
 localRetry?:boolean; /** Grant reserved for the current attempt, used to tell an interrupted reservation from a spent one. */
 grantRef?:string; }
export interface Card { tripId: string; scene: Scene; series?:SeriesRef;sceneLabel?: string; title: string; note: string; sha256: string; completedAt: number; generation?: Record<string,unknown>; }
interface Snapshot { schema: 1; trips: Trip[]; notified: string[]; journeys?:Journey[]; }
/** Adapter must return an approved complete artifact, never a temporary URL. */
export interface Artifact { image: Uint8Array; title: string; note: string; generation?: Record<string,unknown>; }
/** A legacy catalogue label on a series card is a plan, not the delivered scene. */
export function collectionSceneLabel(card:Card):string|undefined {
 const actual=card.generation?.storyLocation;
 return typeof actual==='string'&&actual.trim()?actual:card.series?undefined:card.sceneLabel;
}
export interface Generator {
  (trip: Readonly<Trip>, signal: AbortSignal, phase?: (value: string)=>void): Promise<Artifact>;
  prepare?(trip: Readonly<Trip>): Record<string,unknown>;
  confirmRetry?(trip: Readonly<Trip>, confirmUnknownOutcome: boolean): void;
}
const active = new Set<Status>(['traveling', 'awaiting_service', 'generating', 'failed']);
const validId = (id: string) => /^[a-f0-9-]{36}$/.test(id);
const png = Buffer.from('89504e470d0a1a0a', 'hex');
/** One explicit, non-renewable user grant per failed stage. Persisted so a restart cannot re-consume it. */
export interface RetryGrant {id:string;tripId:string;owner:string;stage:string;kind:'text'|'image';createdAt:number;consumedAt?:number;consumedBy?:string;
 /** reserved = written but generation never started, so an interrupted attempt may reuse it; running = a call may have happened. */
 state?:'reserved'|'running'; /** When the dispatch was recorded; only used to tell a crash before the first request from a real one. */
 dispatchedAt?:number;}
interface GrantFile {schema:1;grants:RetryGrant[];}
export function loadRetryGrantsAt(file:string):GrantFile {
 if(!existsSync(file))return {schema:1,grants:[]};
 const value=JSON.parse(readFileSync(file,'utf8')) as GrantFile;
 if(value?.schema!==1||!Array.isArray(value.grants)||value.grants.some(g=>!g||typeof g.id!=='string'||typeof g.tripId!=='string'||typeof g.owner!=='string'||typeof g.stage!=='string'||!['text','image'].includes(g.kind)||!Number.isFinite(g.createdAt)))throw Error('重试授权记录损坏');
 return value;
}
export function loadRetryGrants(root:string):GrantFile {return loadRetryGrantsAt(join(root,'retry-grants.json'));}
/** Counts only grants already consumed for this exact stage; a cancelled confirmation never adds budget. */
export function consumedGrantCount(root:string,owner:string,stage:string,tripId?:string):number {
 try{return loadRetryGrants(root).grants.filter(g=>g.owner===owner&&g.stage===stage&&(tripId===undefined||g.tripId===tripId)&&g.consumedAt!==undefined).length;}catch{return 0;}
}
/** A consumed grant raises the allowance of the stage it was granted for; other stages never inherit it. */
export function grantedAttempts(grants:readonly RetryGrant[],owner:string,label:string):number {
 return grants.filter(g=>g.consumedAt!==undefined&&(g.owner===owner||g.tripId===owner)&&grantedStage(g.stage,label)).length;
}
function grantedStage(stage:string,label:string):boolean {
 return stage===label||(stage==='note'&&/-note-\d+$/.test(label));
}

export function atomicJson(path: string, value: unknown): void {
  const temporary = path + '.' + randomUUID() + '.tmp';
  const fd = openSync(temporary, 'wx');
  try {
    try { writeFileSync(fd, JSON.stringify(value, null, 2)); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(temporary, path);
  }
  catch (error) { try { unlinkSync(temporary); } catch {} throw error; }
}

export class TravelStore {
  readonly collection: string;
  private state: Snapshot = { schema: 1, trips: [], notified: [] };
  private lock = false;
  private cardCache = new Map<string,{fingerprint:string;record:Card}>();
  constructor(readonly root: string) { this.collection = join(root, 'collection'); }
  open(): void {
    this.cardCache.clear();
    mkdirSync(this.collection, { recursive: true });
    const lockPath = join(this.root, 'writer.lock');
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, String(process.pid)); closeSync(fd); this.lock = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const pid = Number(readFileSync(lockPath, 'utf8'));
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('旅行存档锁损坏，请检查后恢复');
      let alive = true;
      try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') alive = false; }
      if (alive) throw new Error('旅行存档正在被另一个实例使用');
      unlinkSync(lockPath); return this.open();
    }
    try {
      const file = join(this.root, 'state.json');
      if (existsSync(file)) {
        const value = JSON.parse(readFileSync(file, 'utf8')) as Snapshot;
        if (value.schema !== 1 || !Array.isArray(value.trips) || !Array.isArray(value.notified)
          || value.notified.some(id => typeof id !== 'string' || !validId(id))
          || value.trips.some(t => !t || !validId(t.id) || !SCENES.includes(t.scene) || !Number.isFinite(t.dueAt) || !Number.isFinite(t.startedAt) || !['traveling','awaiting_service','generating','failed','cancelled','completed'].includes(t.status))
          || new Set(value.trips.map(t => t.id)).size !== value.trips.length) throw new Error('旅行存档损坏或版本不支持');
        this.state = value;
      }
      for (const trip of this.state.trips) {
        const card = this.card(trip.id);
        if (card) { trip.status = 'completed'; trip.completedAt = card.completedAt; delete trip.error; }
        else if (trip.status === 'generating'&&trip.prepareDuringTravel) {try{if(this.stagedArtifact(trip.id)){trip.status='traveling';trip.phase='ready_for_return';}else{trip.status='failed';trip.error='应用在生成过程中关闭，请检查服务状态后手动继续';}}catch{trip.status='failed';trip.error='待交付成品损坏，请恢复备份，禁止重新收费生成';}}
        else if (trip.status === 'generating') { trip.status = 'failed'; trip.error = '应用在生成过程中关闭，远端结果未知；请确认后手动重试'; }
        else if (trip.status === 'completed') throw new Error('收藏文件缺失或损坏，禁止自动重新收费生成');
      }
      // A local-only pass never spends budget, so an interrupted one is safe to forget: never let it resume as a paid run.
      for(const trip of this.state.trips) if(trip.localRetry){
        if(trip.status==='traveling'||trip.status==='awaiting_service'||trip.status==='generating'){trip.status='failed';trip.error='本地修复被中断，没有发起任何调用；可以重新点「本地修复」，或确认后追加一次授权。';}
        delete trip.localRetry;
      }
      if (this.state.trips.filter(t => active.has(t.status)).length > 1) throw new Error('存档包含多趟未结束旅行');
      this.validateJourneys();
      this.persist();
    } catch (error) { this.close(); throw error; }
  }
  stageArtifact(trip:Trip,artifact:Artifact):void {
    if(!validId(trip.id))throw new Error('旅行编号无效');
    const folder=join(this.root,'prepared',trip.id);mkdirSync(folder,{recursive:true});const image=Buffer.from(artifact.image);
    if(!image.subarray(0,8).equals(png))throw new Error('候选成品不是PNG');
    const target=join(folder,'postcard.png'),temp=target+'.'+randomUUID()+'.tmp';const fd=openSync(temp,'wx');try{writeFileSync(fd,image);fsyncSync(fd);}finally{closeSync(fd);}renameSync(temp,target);
    atomicJson(join(folder,'artifact.json'),{title:artifact.title,note:artifact.note,generation:artifact.generation,sha256:createHash('sha256').update(image).digest('hex')});
  }
  stagedArtifact(id:string):Artifact|null {
    if(!validId(id))throw new Error('旅行编号无效');const folder=join(this.root,'prepared',id),meta=join(folder,'artifact.json');if(!existsSync(meta))return null;
    const record=JSON.parse(readFileSync(meta,'utf8')),image=readFileSync(join(folder,'postcard.png'));
    if(typeof record.title!=='string'||typeof record.note!=='string'||createHash('sha256').update(image).digest('hex')!==record.sha256)throw new Error('待交付成品损坏，禁止重新收费生成');
    return {image,title:record.title,note:record.note,generation:record.generation};
  }
  close(): void { if (this.lock) { unlinkSync(join(this.root, 'writer.lock')); this.lock = false; } }
  snapshot(): Snapshot { return structuredClone(this.state); }
  private validateJourneys():void {
    const journeys=this.state.journeys??[];
    if(!Array.isArray(journeys)||new Set(journeys.map(j=>j.id)).size!==journeys.length||journeys.some(j=>!validId(j.id)||typeof j.mark!=='string'||!SCENES.includes(j.scene as Scene)||!Number.isFinite(j.createdAt)||(j.endedAt!==undefined&&!Number.isFinite(j.endedAt))||(j.plannerVersion!==undefined&&!['staged-v2','staged-v3'].includes(j.plannerVersion))||(j.storyRevision!==undefined&&(!Number.isInteger(j.storyRevision)||j.storyRevision<0))))throw Error('系列存档损坏');
    for(const t of this.state.trips){
      if(t.storyRevision!==undefined&&(!Number.isInteger(t.storyRevision)||t.storyRevision<0))throw Error('旅行故事批次损坏');
      if(t.contentId&&(!validId(t.contentId)||!this.state.trips.some(p=>p.id===t.contentId&&p.series?.id===t.series?.id&&p.series?.nodeIndex===t.series?.nodeIndex)))throw Error('系列内容归属损坏');
      if(t.series){const s=t.series,j=journeys.find(j=>j.id===s.id);if(!j||s.total!==3||!Number.isInteger(s.nodeIndex)||s.nodeIndex<1||s.nodeIndex>3||s.mark!==j.mark)throw Error('系列节点归属损坏');}
    }
    for(const j of journeys)if(j.summary&&(!['running','failed','ready'].includes(j.summary.status)||!Number.isInteger(j.summary.attempts)||j.summary.attempts<1||j.summary.attempts>2||!/^[a-f0-9]{64}$/.test(j.summary.sourceHash)))throw Error('系列总结检查点损坏');
    for(const j of journeys){const indices=this.cards().filter(c=>c.series?.id===j.id).map(c=>c.series!.nodeIndex).sort();if(indices.some((v,i)=>v!==i+1)||indices.length>3)throw Error('系列已交付节点不连续');}
  }
  updateJourney(id:string,change:(journey:Journey)=>void):void {const state=this.snapshot(),j=state.journeys?.find(j=>j.id===id);if(!j)throw Error('没有这个系列');change(j);this.save(state);}
  save(next: Snapshot): void {
    if (!this.lock) throw new Error('旅行存档未打开');
    atomicJson(join(this.root, 'state.json'), next); this.state = structuredClone(next);
  }
  persist(): void { this.save(this.state); }
  /** Explicit reads/exports always hash; list polling reuses only unchanged files. */
  card(id: string, verify = true): Card | null {
    if (!validId(id)) throw new Error('无效旅行编号');
    const folder = join(this.collection, id), file = join(folder, 'record.json');
    if (!existsSync(file)) { this.cardCache.delete(id); return null; }
    const fingerprint=[file,join(folder,'postcard.png')].map(path=>{
      const s=statSync(path,{bigint:true});return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
    }).join('|');
    const cached=this.cardCache.get(id);
    if(!verify&&cached?.fingerprint===fingerprint)return structuredClone(cached.record);
    const record = JSON.parse(readFileSync(file, 'utf8')) as Card;
    if(record.series){const owner=this.state.trips.find(t=>t.id===id);if(!owner?.series||JSON.stringify(record.series)!==JSON.stringify(owner.series))throw Error('收藏系列归属校验失败');}
    const bytes = readFileSync(join(folder, 'postcard.png'));
    if (record.tripId !== id || !SCENES.includes(record.scene) || typeof record.title !== 'string' || typeof record.note !== 'string' || !Number.isFinite(record.completedAt) || record.sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new Error('收藏文件校验失败');
    this.cardCache.set(id,{fingerprint,record:structuredClone(record)});
    if(this.cardCache.size>512)this.cardCache.delete(this.cardCache.keys().next().value!);
    return record;
  }
  cards(): Card[] { return readdirSync(this.collection).filter(validId).map(id => this.card(id,false)!).filter(Boolean).sort((a,b) => b.completedAt-a.completedAt); }
  commit(trip: Trip, artifact: Artifact, now: number): Card {
    const existing = this.card(trip.id); if (existing) return existing;
    const bytes = Buffer.from(artifact.image);
    if (!bytes.subarray(0,8).equals(png) || !artifact.title || !artifact.note) throw new Error('生成产物不完整');
    const record: Card = { tripId: trip.id, scene: trip.scene, ...(trip.series?{series:trip.series}:{}),...(typeof artifact.generation?.storyLocation==='string'?{sceneLabel:artifact.generation.storyLocation}:trip.sceneSnapshot?{sceneLabel:trip.sceneSnapshot.label}:{}), title: artifact.title, note: artifact.note, sha256: createHash('sha256').update(bytes).digest('hex'), completedAt: now, ...(artifact.generation ? { generation:artifact.generation } : {}) };
    const pending = join(this.collection, trip.id+'.'+randomUUID()+'.pending');
    mkdirSync(pending);
    writeFileSync(join(pending,'postcard.png'), bytes, { flag: 'wx' });
    writeFileSync(join(pending,'note.md'), '# '+artifact.title+'\n\n'+artifact.note+'\n', { flag: 'wx' });
    atomicJson(join(pending,'record.json'), record);
    renameSync(pending, join(this.collection,trip.id));
    return record;
  }
}

export class TravelService {
  private flight?: Promise<void>;
  private controller?: AbortController;
  private stopped = true;
  constructor(readonly store: TravelStore, private generator: Generator | undefined, private now: () => number = Date.now,private earlyPreparation=false,readonly roundMinutes=120,private plannerVersion?:'staged-v2'|'staged-v3') {if(roundMinutes!==120&&roundMinutes!==5)throw Error('仅支持正式2小时或开发5分钟');}
  open(): void { this.store.open(); this.stopped = false; this.normalizeStoryRevisions(); this.reconcileGrantDispatch(); }
  async close(): Promise<void> { this.stopped = true; this.controller?.abort(); try {await this.flight;} finally {this.store.close();} }
  status(): Trip | null { const trips = this.store.snapshot().trips; return trips.find(t => active.has(t.status)) ?? trips.at(-1) ?? null; }
  journeyCards(id:string):Card[] {return this.store.cards().filter(c=>c.series?.id===id).sort((a,b)=>a.series!.nodeIndex-b.series!.nodeIndex);}
  journeyStatus(id?:string){
    const state=this.store.snapshot(),list=state.journeys??[],j=id?list.find(j=>j.id===id):[...list].reverse().find(j=>!j.endedAt&&this.journeyCards(j.id).length<3)??list.at(-1);
    if(!j)return null;
    const cards=this.journeyCards(j.id),running=state.trips.find(t=>t.series?.id===j.id&&active.has(t.status));
    let summary=j.summary?structuredClone(j.summary):null;
    if(summary?.status==='ready'){
      const sources=cards.map(c=>({tripId:c.tripId,nodeIndex:c.series!.nodeIndex,title:c.title,note:c.note,noteHash:createHash('sha256').update(c.note).digest('hex'),imageHash:c.sha256}));
      if(summary.sourceHash!==createHash('sha256').update(JSON.stringify(sources)).digest('hex')||typeof summary.text!=='string'||summary.textHash!==createHash('sha256').update(summary.text).digest('hex'))summary={...summary,status:'failed',text:undefined,error:'总结或来源校验失败，请恢复记录；不会自动重新收费'};
    }
    return {id:j.id,mark:j.mark,completed:cards.length,total:3,phase:j.endedAt?'ended':running?'traveling':cards.length===3?'completed':'waiting_continue',nextNode:cards.length<3?cards.length+1:null,summary};
  }
  setShortPlan(id:string,plan:StoryPlan):void {const state=this.store.snapshot(),trip=state.trips.find(t=>t.id===id);if(!trip||trip.series||trip.mode!=='short')throw Error('没有这趟短途旅行');trip.shortPlan=plan;this.store.save(state);}
  preparationPhase(id:string,phase:string):void {const state=this.store.snapshot(),trip=state.trips.find(t=>t.id===id);if(trip&&['traveling','generating'].includes(trip.status)&&trip.phase!==phase){trip.phase=phase;this.store.save(state);}}
  startSeries():Trip {return this.start('surprise',this.roundMinutes,true);}
  endJourney(id:string){
    const j=this.store.snapshot().journeys?.find(j=>j.id===id);if(!j)throw Error('没有这个系列');
    if(this.store.snapshot().trips.some(t=>t.series?.id===id&&active.has(t.status)))throw Error('请先完成或取消当前这一轮，再结束系列');
    if(this.journeyCards(id).length===3)throw Error('系列已经完成');
    this.store.updateJourney(id,j=>{j.endedAt??=this.now();});return this.journeyStatus(id);
  }
  startShort():Trip {return this.start('surprise',this.roundMinutes,false,true);}
  start(destination: Destination, minutes: number, seriesMode=false, shortMode=false): Trip {
    if(seriesMode&&shortMode)throw new Error('旅行类型只能选一种');
    if (this.stopped) throw new Error('旅行服务未启动');
    if (!(destination==='surprise'||SCENES.includes(destination)) || !Number.isFinite(minutes) || minutes <= 0 || minutes > 10080) throw new Error('目的地或旅行时长无效');
    const state = this.store.snapshot();
    if (state.trips.some(t => active.has(t.status))) throw new Error('已有未结束旅行，请先完成或取消');
    const id=randomUUID();
    let journey:Journey|undefined,previous:Trip|undefined,series:SeriesRef|undefined;
    if(seriesMode){
      state.journeys??=[];
      journey=[...state.journeys].reverse().find(j=>!j.endedAt&&this.journeyCards(j.id).length<3);
      if(!journey){const jid=randomUUID();journey={id:jid,mark:'旅迹·'+jid.slice(0,8),scene:chooseScene(jid,state.trips.map(t=>t.scene)),createdAt:this.now(),...(this.plannerVersion?{plannerVersion:this.plannerVersion,storyRevision:0}:{})};state.journeys.push(journey);}
      const nodeIndex=this.journeyCards(journey.id).length+1;
      series={id:journey.id,mark:journey.mark,nodeIndex,total:3};
      previous=[...state.trips].reverse().find(t=>t.series?.id===journey!.id&&t.series.nodeIndex===nodeIndex&&t.status==='cancelled');
      if(previous)this.generator?.confirmRetry?.(previous,false);
      minutes=this.roundMinutes;
    }
    const recent=state.trips.slice().reverse();
    const recentScenes=recent.map(t=>t.scene);
    const scene=journey?journey.scene as Scene:destination==='surprise'?chooseScene(id,recentScenes):destination;
    const recentVariants=recent.filter(t=>t.scene===scene).map(t=>t.sceneSnapshot?.id??t.generation?.sceneVariant).filter((v):v is string=>typeof v==='string');
    const trip: Trip = { id, scene,...(this.earlyPreparation?{prepareDuringTravel:true}:{}), sceneSnapshot:freezeScene(id,scene,recentScenes,recentVariants,recent.filter(t=>t.status==='completed').map(t=>t.sceneSnapshot?.visualVariation).filter((v):v is VisualVariation=>!!v).slice(0,6)), startedAt: this.now(), dueAt: this.now()+minutes*60000, status: 'traveling' };
    if(series){trip.series=series;if(previous){trip.contentId=previous.contentId??previous.id;trip.sceneSnapshot=previous.sceneSnapshot;trip.generation=previous.generation;}}
    if(journey?.plannerVersion)trip.plannerVersion=journey.plannerVersion;
    if(shortMode){trip.mode='short';if(this.plannerVersion){trip.plannerVersion=this.plannerVersion;trip.storyRevision=0;}}
    if (this.generator?.prepare&&!previous) trip.generation = this.generator.prepare(trip);
    if(previous){const cached=this.store.stagedArtifact(previous.id);if(cached)this.store.stageArtifact(trip,cached);}
    state.trips.push(trip); this.store.save(state); return structuredClone(trip);
  }
  cancel(id: string): Trip {
    const state = this.store.snapshot(), trip = state.trips.find(t => t.id === id);
    if (!trip || !active.has(trip.status)) throw new Error('这趟旅行不能取消');
    trip.status = 'cancelled'; this.store.save(state); this.controller?.abort(); return structuredClone(trip);
  }
  private grants(){return loadRetryGrants(this.store.root);}
  private saveGrants(value:GrantFile){atomicJson(join(this.store.root,'retry-grants.json'),value);}
  /** Creates (or reuses) one pending grant. Creating a grant changes no trip state and spends no model call. */
  grantRetry(id:string){
    const trip=this.store.snapshot().trips.find(t=>t.id===id);
    if(!trip||trip.status!=='failed')throw Error('只有失败的旅行可以申请追加重试');
    if(trip.failure?.kind!=='budget_exhausted')throw Error('本趟失败不需要追加授权：可以先点「本地修复（不产生调用）」，也可以直接重试本阶段');
    const owner=trip.series?.id??trip.id,stage=trip.failure.stage??'unknown';
    const kind:'text'|'image'=/^image/i.test(stage)?'image':'text';
    const grants=this.grants();
    const pending=grants.grants.find(g=>g.tripId===id&&g.stage===stage&&g.consumedAt===undefined&&g.owner===owner);
    const grant=pending??{id:randomUUID(),tripId:id,owner,stage,kind,createdAt:this.now()};
    if(!pending){grants.grants.push(grant);this.saveGrants(grants);}
    const target=trip.series?'本轮':'本次旅行';
    return {grantId:grant.id,tripId:id,stage,kind,owner,
      message:'失败阶段：'+stage+'。'+target+'已交付的卡片、候选图和已通过的文字都会保留；'+(kind==='image'?'本次追加一次图片制作，可能产生图片费用；只追加这一轮，不会重跑整趟旅行，也不授权后续路段。':'本次只追加一次文字调用，不会重跑整趟旅行，也不会自动授权后续路段；宿主模型用量可能收费。')};
  }
  retry(id: string, confirmUnknownOutcome = false, grantId?: string, options?:{localOnly?:boolean}): Trip {
    const localOnly=options?.localOnly===true;
    const state = this.store.snapshot(), trip = state.trips.find(t => t.id === id);
    if (!trip || trip.status !== 'failed') throw new Error('仅失败旅行可以重试');
    const kind = trip.failure?.kind;
    // A paid retry of these two stages cannot produce a new result. A local-only pass is free and read-only, so it may
    // still be worth trying: a newer local repairer may accept work that was rejected when it was written.
    if (!localOnly) {
      if (kind === 'policy_blocked') throw new Error('本轮内容被宿主模型策略拦截；重试同一阶段大概率仍会失败，已保留进度，可以结束本次旅行');
      if (kind === 'content_invalid' && trip.failure?.stage === 'note') throw new Error('这封短笺两版都因明确的图文反证未通过；图片和进度已保留，但重试同一文字流程不会产生新结果，可以结束本次旅行或稍后从记录另行处理');
      if (kind === 'story_blocked' && !trip.storyReady) throw new Error('普通重试只会复用原来被判死的候选，不会换故事。可以先做零调用本地复核；确实需要新候选时，请选择“换一组故事方向”');
    }
    // Everything below this line is read-only until the grant is reserved: a rejected retry must not burn the one shot.
    if (this.flight) throw new Error('上次生成尚未退出');
    if (this.store.card(id)) throw new Error('已有收藏，无需重新生成');
    let grant: RetryGrant | undefined, grants: GrantFile | undefined;
    if (kind === 'budget_exhausted' && !localOnly) {
      if(!grantId)throw new Error('本阶段调用额度已用完；可以先点「本地修复（不产生调用）」重试已保存的结果，仍不够再显式追加一次重试授权。当前不会自动重试，也不会重跑整趟旅行');
      grants=this.grants();grant=grants.grants.find(g=>g.id===grantId);
      if(!grant||grant.tripId!==id||grant.owner!==(trip.series?.id??trip.id))throw new Error('追加授权无效或不属于本次旅行');
      if(grant.consumedAt!==undefined&&grant.state!=='reserved')throw new Error('这次追加授权已经用过，不能重复消费；如再次失败，需要重新确认追加');
    }
    this.generator?.confirmRetry?.(trip, confirmUnknownOutcome);
    if(grant){
      // Reserved before the trip moves, so an interrupted save can reuse the same grant instead of losing it.
      grant.consumedAt??=this.now();grant.consumedBy=id;grant.state='reserved';this.saveGrants(grants!);
    }
    if(localOnly)trip.localRetry=true;else delete trip.localRetry;
    if(grant)trip.grantRef=grant.id;else if(!localOnly)delete trip.grantRef;
    // A local-only pass keeps the recorded failure: if it cannot finish, that is still the reason the trip is stuck.
    trip.status = 'traveling'; delete trip.error; if(!localOnly)delete trip.failure; this.store.save(state); return structuredClone(trip);
  }
  /** Start one explicitly user-approved new story batch without touching image/text budgets or old checkpoints. */
  regenerateStory(id:string):Trip {
    const state=this.store.snapshot(),trip=state.trips.find(item=>item.id===id);
    if(!trip||trip.status!=='failed')throw Error('仅故事候选全部失败时可以换一组故事方向');
    const storyFailure=trip.failure?.kind==='story_blocked'||trip.failure?.stage==='story_review';
    if(!storyFailure)throw Error('当前失败不是故事候选全部被拒，不能换故事方向');
    if(trip.storyReady)throw Error('已有通过本地复核的故事，请先继续本阶段，不需要再换一组');
    if(this.flight)throw Error('上次生成尚未退出');
    if(this.store.card(id))throw Error('已有收藏，无需重新生成故事');
    const journey=trip.series?state.journeys?.find(item=>item.id===trip.series!.id):undefined;
    const revision=Math.max(0,trip.storyRevision??0,journey?.storyRevision??0)+1;
    if(journey)journey.storyRevision=revision;
    trip.storyRevision=revision;trip.regenerateStory=true;trip.storyReady=false;trip.status='traveling';delete trip.localRetry;delete trip.grantRef;delete trip.error;delete trip.failure;
    this.store.save(state);return structuredClone(trip);
  }
  /** Historical double-write crashes are repaired monotonically without deleting any checkpoint. */
  private normalizeStoryRevisions(){
    const state=this.store.snapshot();let changed=false;
    for(const trip of state.trips){
      if(!trip.series)continue;
      const journey=state.journeys?.find(item=>item.id===trip.series!.id);if(!journey)continue;
      const revision=Math.max(0,trip.storyRevision??0,journey.storyRevision??0);
      if(trip.storyRevision!==revision){trip.storyRevision=revision;changed=true;}
      if(journey.storyRevision!==revision){journey.storyRevision=revision;changed=true;}
    }
    if(changed)this.store.save(state);
  }
  /**
   * Running is recorded only after the trip itself is saved as generating, so a grant can never look spent while no
   * dispatch was ever persisted. A failed write aborts the dispatch instead of being ignored.
   */
  private markGrantRunning(grantId:string):boolean{
    try{const grants=this.grants(),grant=grants.grants.find(g=>g.id===grantId);
      if(!grant)return false;
      if(grant.state!=='running'){grant.state='running';grant.dispatchedAt=this.now();this.saveGrants(grants);}
      return true;
    }catch{return false;}
  }
  /**
   * A grant marked running is only spent if the stage actually got as far as writing its request. Every request record
   * (generation text/image, story checkpoint) is stamped with the grant id in the same atomic write that precedes the
   * transport call, so a missing stamp is a positive "no request was made", not an inference from an empty directory.
   * Anything we cannot read resolves to 'unknown' and is never handed back.
   */
  private reconcileGrantDispatch(){
    const state=this.store.snapshot(),pending=state.trips.filter(t=>t.status==='failed'&&t.grantRef);
    if(!pending.length)return;
    let grants:GrantFile;try{grants=this.grants();}catch{return;}
    let changed=false;
    for(const trip of pending){
      const grant=grants.grants.find(g=>g.id===trip.grantRef);
      if(!grant||grant.state!=='running')continue;
      const evidence=this.dispatchEvidence(trip,grant);
      if(evidence==='traced'){
        // Something for this grant reached the transport call: treat it as possibly charged, never resend.
        trip.failure={kind:'budget_exhausted',stage:grant.stage,message:'上次追加尝试已派发但结果不明，可能已产生费用；不会自动重发，确需再试请重新确认追加一次',at:this.now()};
        changed=true;continue;
      }
      if(evidence==='unknown'){
        trip.failure={kind:'budget_exhausted',stage:grant.stage,message:'无法确认上次追加尝试是否已派发（本地请求记录读不出来或无法归属），按可能已产生费用处理；不会自动重发，确需再试请重新确认追加一次',at:this.now()};
        changed=true;continue;
      }
      grant.state='reserved';delete grant.dispatchedAt;delete trip.grantRef;changed=true;
      trip.failure={kind:'budget_exhausted',stage:grant.stage,message:'上次追加授权在派发前中断，本次没有发起任何调用；授权仍可复用，直接重试本阶段即可',at:this.now()};
    }
    if(changed){try{this.saveGrants(grants);}catch{/* Reconcile again on the next start rather than refusing to open. */}this.store.save(state);}
  }
  /**
   * Only the folders that belong to this trip are scanned, and only records of this stage count. A recent file of
   * another stage or another task is not evidence either way; it is ignored rather than allowed to burn or refund.
   */
  private dispatchEvidence(trip:Trip,grant:RetryGrant):'traced'|'none'|'unknown'{
    const owner=trip.series?.id??trip.id,since=grant.dispatchedAt??grant.consumedAt??0;
    let unknown=false;
    const stageFile=(name:string)=>grant.stage==='image'?/^image-\d+-/.test(name):name.startsWith(grant.stage);
    /**
     * A folder that was never written is not the same as one we cannot read. Windows reports both as ENOENT, so walk
     * up to the nearest existing ancestor: only "every missing part is a genuinely absent child of a real directory"
     * counts as absent, and a parent that is not a directory counts as unreadable.
     */
    const neverWritten=(dir:string):boolean=>{
      let current=dir;
      for(;;){
        if(existsSync(current))return false;
        const parent=dirname(current);if(parent===current)return false;
        let stats:ReturnType<typeof statSync>;
        try{stats=statSync(parent);}catch{current=parent;continue;} // The parent is missing as well: keep walking up.
        return stats.isDirectory();
      }
    };
    const scan=(dir:string,own:boolean):boolean=>{
      let names:string[];try{names=readdirSync(dir);}catch{if(!neverWritten(dir))unknown=true;return false;}
      for(const name of names){
        if(!name.endsWith('.json'))continue;
        const file=join(dir,name);
        let record:Record<string,unknown>|null=null;
        try{record=JSON.parse(readFileSync(file,'utf8')) as Record<string,unknown>;}catch{record=null;}
        if(record){
          if(record.grant===grant.id)return true;
          // An image request leaves this before the transport call; a pending one may never have written its record.
          if(own&&grant.kind==='image'&&record.pendingImage===true)return true;
          // Records written before grants were stamped can only be attributed by time, and only as "cannot tell".
          if(own&&record.grant===undefined&&stageFile(name)){
            let mtime:number;try{mtime=statSync(file).mtimeMs;}catch{unknown=true;continue;}
            if(mtime>=since)unknown=true;
          }
          continue;
        }
        let mtime:number;try{mtime=statSync(file).mtimeMs;}catch{unknown=true;continue;}
        if(own||mtime>=since)unknown=true;
      }
      return false;
    };
    if(scan(join(this.store.root,'trips',trip.contentId??trip.id),true))return 'traced';
    if(scan(join(this.store.root,'journey-tasks',owner),true))return 'traced';
    return unknown?'unknown':'none';
  }
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.flight) return this.flight;
    this.flight = this.advance().finally(() => { this.flight = undefined; this.controller = undefined; });
    return this.flight;
  }
  private async advance(): Promise<void> {
    const state = this.store.snapshot();
    const trip = state.trips.find(t => (t.status === 'traveling' || t.status === 'awaiting_service') && (t.dueAt <= this.now()||t.prepareDuringTravel));
    if (!trip) return;
    let prepared:Artifact|null;try{prepared=trip.prepareDuringTravel?this.store.stagedArtifact(trip.id):null;}catch{trip.status='failed';trip.error='待交付成品损坏，请恢复备份，禁止重新收费生成';this.store.save(state);return;}
    if(prepared){if(this.now()<trip.dueAt)return;try{const card=this.store.commit(trip,prepared,this.now());trip.status='completed';trip.completedAt=card.completedAt;delete trip.error;delete trip.failure;delete trip.localRetry;delete trip.grantRef;}catch{trip.status='failed';trip.error='成品交付保存失败，已保留待交付文件；请检查磁盘后手动继续';}this.store.save(state);return;}
    if (!this.generator) { if(this.now()<trip.dueAt)return;trip.status = 'awaiting_service'; this.store.save(state); return; }
    // Start is persisted before the grant is touched: an interrupted run must not leave a spent grant and no dispatch.
    trip.status = 'generating';
    try { this.store.save(state); } catch (error) {
      trip.status = 'failed'; trip.error = '无法保存开始记录，本次没有发起生成；追加授权仍保留，稍后重试即可';
      delete trip.grantRef;
      throw error;
    }
    if (trip.grantRef && !this.markGrantRunning(trip.grantRef)) {
      // Nothing was dispatched without this record, so give the attempt back rather than burning the one grant.
      trip.status = 'failed'; trip.error = '授权派发记录写入失败，本次没有发起生成；追加授权仍可复用，稍后重试即可';
      delete trip.grantRef;
      try { this.store.save(state); } catch { /* open() reconciles from disk if this write also fails. */ }
      return;
    }
    this.controller = new AbortController();
    try {
      const artifact = await this.generator(structuredClone(trip), this.controller.signal, phase=>{
        const snapshot = this.store.snapshot(), current = snapshot.trips.find(t=>t.id===trip.id)!;
        if (current.status === 'generating') { current.phase = phase; this.store.save(snapshot); }
      });
      const latest = this.store.snapshot(), current = latest.trips.find(t => t.id === trip.id)!;
      if (current.status === 'cancelled') return;
      delete current.localRetry;delete current.regenerateStory;delete current.storyReady;delete current.grantRef;
      if (this.stopped) { current.status = 'failed'; current.error = '生成被停止，确认服务状态后可手动重试'; this.store.save(latest); return; }
      if(current.prepareDuringTravel){this.store.stageArtifact(current,artifact);if(this.now()<current.dueAt){current.status='traveling';current.phase='ready_for_return';delete current.error;delete current.failure;this.store.save(latest);return;}}
      const card = this.store.commit(current, artifact, this.now());
      current.status = 'completed'; current.completedAt = card.completedAt; delete current.error; delete current.failure; this.store.save(latest);
    } catch (error) {
      const latest = this.store.snapshot(), current = latest.trips.find(t => t.id === trip.id)!;
      if (current.status !== 'cancelled') {
        const localOnly=current.localRetry===true;
        delete current.localRetry;delete current.regenerateStory;
        const card = this.store.card(current.id);
        if (card) { current.status = 'completed'; current.completedAt = card.completedAt; delete current.error; delete current.failure; delete current.grantRef; }
        else {
          current.status = 'failed';
          const message=error instanceof Error && error.name === 'PostcardPipelineError' ? error.message : '来信未准备好；可能涉及远端请求或保存失败，请检查后手动重试';
          current.error=localOnly?'本地修复未完成：'+message+'（本次没有发起任何收费调用，原有进度不变；仍需要时再确认追加一次授权）':message;
          if(!localOnly){
            const known=error as {kind?:unknown;stage?:unknown;details?:unknown};
            current.failure={kind:typeof known?.kind==='string'?known.kind:'unknown',...(typeof known?.stage==='string'?{stage:known.stage}:{}),message:current.error,at:this.now(),...(known?.details&&typeof known.details==='object'?{details:known.details as TripFailure['details']}:{})};
          }
        }
        this.store.save(latest);
      }
    }
  }
  pendingNotifications(): Card[] { const state = this.store.snapshot(); return this.store.cards().filter(c => !state.notified.includes(c.tripId)); }
  acknowledge(id: string): void { const state = this.store.snapshot(); if (!state.notified.includes(id)) { state.notified.push(id); this.store.save(state); } }
}
