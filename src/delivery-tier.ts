import type {StoryPlan} from './journey-types.ts';
import {nodeFingerprintHash} from './story-failure.ts';

/** Bumped when the wording or set of soft items changes, so old notes are never silently reinterpreted. */
export const DELIVERY_TIER_VERSION='delivery-tier-v2';

export type SoftItem='S1'|'S2'|'S3';
export interface DegradedNote {soft:SoftItem;stage:string;detail:string;dimension?:string;score?:number;similarity?:number;similarJourneyId?:string;}
export interface DeliveryTier {tier:'standard'|'degraded';notes:DegradedNote[];}
export interface ReviewTier {accepted:string[];degraded:Array<{candidateId:string;notes:DegradedNote[]}>;blocked:Array<{candidateId:string;reasons:string[]}>;}
export interface HistorySignature {id:string;signature:StoryPlan['signature'];nodeFingerprint?:string;nodeHash?:string;}
export interface CandidateTier {
 tier:DeliveryTier|null;
 blockedReasons:string[];
 similarity?:{score:number;journeyId:string};
}

const LABEL:Record<string,string>={detail:'细节偏少',agency:'角色缺少具体主动选择',connection:'事件到感受的推进偏弱',standalone_payoff:'这一次的收获偏淡',visual:'画面表现偏平',novelty:'与近期故事差异有限',naturalness:'反应或语气略显生硬'};
const MAX_REASON=80;
const clip=(value:unknown)=>typeof value==='string'?[...value.trim()].slice(0,MAX_REASON).join(''):'';

/** One note per low-scoring dimension. Novelty is its own soft item. */
export function scoreNote(dimension:string,score:number,reason?:unknown,stage='story-review'):DegradedNote {
 const novelty=dimension==='novelty';
 const basis=clip(reason);
 return {soft:novelty?'S2':'S1',stage,dimension,score,
  detail:(novelty?'与近期故事的新意评分偏低（':'评分偏低（')+score+'/3，2 分为具体自然可用）：'+(basis||LABEL[dimension]||'该维度偏弱')+'；已按可接受瑕疵交付，未调高评分'};
}

/**
 * Business tiering of a seven-dimension review. Structural validation stays in validateStoryReview;
 * this only decides whether a pass is clean, degraded-but-usable, or still blocked.
 * Rule issues are never degraded: they cover fabricated sources, unsupported knowledge and impossible continuity.
 */
export function assessStoryReview(review:any,plans:StoryPlan[]):ReviewTier {
 const accepted:string[]=[],degraded:ReviewTier['degraded']=[],blocked:ReviewTier['blocked']=[];
 const reviews=Array.isArray(review?.reviews)?review.reviews:[];
 for(const r of reviews){
  const plan=plans.find(p=>p.id===r?.candidateId);
  if(!plan)throw Error('故事评审引用了不存在的候选');
  if(Array.isArray(r.ruleIssues)&&r.ruleIssues.length){blocked.push({candidateId:plan.id,reasons:r.ruleIssues.map((x:unknown)=>String(x))});continue;}
  const low=(Array.isArray(r.ratings)?r.ratings:[]).filter((x:any)=>x&&x.dimension!=='novelty'&&typeof x.score==='number'&&x.score<2);
  const novelty=(Array.isArray(r.ratings)?r.ratings:[]).find((x:any)=>x&&x.dimension==='novelty');
  const lowNovelty=!!novelty&&typeof novelty.score==='number'&&novelty.score<2;
  if(r.decision==='pending'){blocked.push({candidateId:plan.id,reasons:['评审未给出结论（pending），不能当作通过']});continue;}
  if(r.decision==='reject'){blocked.push({candidateId:plan.id,reasons:['评审结论为拒绝，且未列出可降级的软性问题']});continue;}
  if(r.decision==='accept'&&!low.length&&!lowNovelty){accepted.push(plan.id);continue;}
  if(r.decision==='accept'||r.decision==='revise'){
   const notes:DegradedNote[]=[...low.map((x:any)=>scoreNote(x.dimension,x.score,x.reason)),...(lowNovelty?[scoreNote('novelty',novelty.score,novelty.reason)]:[])];
   if(notes.length){degraded.push({candidateId:plan.id,notes});continue;}
  }
  blocked.push({candidateId:plan.id,reasons:['评审未通过，但没有可记录的软性项；不能只把结论改成通过']});
 }
 return {accepted,degraded,blocked};
}

/** Stable comparison for identical event/action/payoff chains; old history without this field stays eligible. */
export function storyNodeFingerprint(plan:StoryPlan):string {
 return JSON.stringify(plan.nodes.map(node=>[node.event.trim(),node.action.trim(),node.payoff.trim()]));
}

export function structureSimilarity(a:StoryPlan['signature'],b:StoryPlan['signature']){
 const jaccard=(x:string[],y:string[])=>{const set=new Set([...x,...y]);return set.size?new Set(x.filter(value=>y.includes(value))).size/set.size:0;};
 return Math.round(Math.min(1,.35*Number(a.development===b.development)+.3*jaccard(a.links,b.links)+.2*Number(a.ending===b.ending)+.15*jaccard(a.activities,b.activities))*1e6)/1e6;
}

export function structureSimilarityNote(score:number,journeyId:string):DegradedNote {
 const percent=Math.round(score*100);
 const previous=journeyId.startsWith('previous-batch:');
 return {soft:'S2',stage:'story-structure',dimension:'novelty',similarity:score,similarJourneyId:journeyId,
  detail:(previous?'与上一批被拒候选的结构相似度约为 ':'与历史系列 '+journeyId+' 的结构相似度约为 ')+percent+'%；来源、事件行动结果和其余质量维度已另行通过，按可接受瑕疵交付，不宣称首次即完全新颖。'};
}

/**
 * One business decision for a reviewed candidate. Rule issues always block. Measured structure similarity
 * is a soft S2 item; an exact historical event/action/payoff chain still blocks when that history has a fingerprint.
 */
export function assessCandidate(
 review:any,
 plan:StoryPlan,
 history:HistorySignature[],
 nodeCount=3,
 extraBlocked:string[]=[],
 repetitionIssues:string[]=[],
):CandidateTier {
 const one={...review,reviews:Array.isArray(review?.reviews)?review.reviews.filter((item:any)=>item?.candidateId===plan.id):[]};
 const tiering=assessStoryReview(one,[plan]);
 const blocked=tiering.blocked[0]?.reasons??[];
 if(blocked.length||extraBlocked.length)return {tier:null,blockedReasons:[...extraBlocked,...blocked]};
 const fingerprint=storyNodeFingerprint(plan),fingerprintHash=nodeFingerprintHash(plan);
 const exact=history.find(item=>item.nodeHash===fingerprintHash||item.nodeFingerprint===fingerprint);
 if(exact){
  const code=exact.id.startsWith('previous-batch:')?'DUPLICATE_PREVIOUS_BATCH':'DUPLICATE_HISTORY';
  return {tier:null,blockedReasons:[code+'：'+exact.id]};
 }
 const similarities=history.map(item=>({journeyId:item.id,score:structureSimilarity(plan.signature,item.signature)}));
 const best=similarities.sort((a,b)=>b.score-a.score)[0];
 const reviewedNotes=tiering.degraded.find(item=>item.candidateId===plan.id)?.notes??[];
 let notes=reviewedNotes;
 if(best&&best.score>=.8){
  // A model novelty score and the measured structure score describe the same soft finding; keep one measured S2.
  notes=notes.filter(note=>note.dimension!=='novelty');
  notes=[...notes,structureSimilarityNote(best.score,best.journeyId)];
 }
 notes=mergeNotes(notes,repetitionNotes(repetitionIssues));
 return {tier:tierOf(notes),blockedReasons:[],...(best&&best.score>=.8?{similarity:best}:{})};
}

/** Expressive repetition is a soft item: keep the delivered moment, label it, never fabricate new beats. */
export function repetitionNotes(issues:string[],stage='story-review'):DegradedNote[] {
 return issues.map(issue=>({soft:'S3' as const,stage,detail:issue+'；已按可接受瑕疵交付，角色身份与图文矛盾仍会阻断'}));
}

export function mergeNotes(...groups:DegradedNote[][]):DegradedNote[] {
 const seen=new Set<string>(),result:DegradedNote[]=[];
 for(const note of groups.flat()){
  const key=[note.soft,note.stage,note.dimension??'',note.detail].join('|');
  if(seen.has(key))continue;seen.add(key);result.push(note);
 }
 return result;
}

export function tierOf(notes:DegradedNote[]):DeliveryTier {return {tier:notes.length?'degraded':'standard',notes};}

/** Validates the persisted tier file; a hash mismatch means the plan changed and the note no longer applies. */
export function parseDeliveryTier(value:unknown,planHash:string):DeliveryTier {
 const v=value as any;
 // v1 notes predate measured structure notes; keep reading them, but never reinterpret their wording.
 if(!v||v.schema!==1||!['delivery-tier-v1',DELIVERY_TIER_VERSION].includes(v.version)||v.planHash!==planHash||!['standard','degraded'].includes(v.tier)||!Array.isArray(v.notes))return {tier:'standard',notes:[]};
 const notes=v.notes.filter((n:any)=>n&&['S1','S2','S3'].includes(n.soft)&&typeof n.detail==='string'&&typeof n.stage==='string').map((n:any)=>({soft:n.soft,stage:n.stage,detail:[...n.detail].slice(0,300).join(''),...(typeof n.dimension==='string'?{dimension:n.dimension}:{}),...(typeof n.score==='number'?{score:n.score}:{}),...(typeof n.similarity==='number'?{similarity:n.similarity}:{}),...(typeof n.similarJourneyId==='string'?{similarJourneyId:n.similarJourneyId}:{})}));
 if(v.tier==='degraded'&&!notes.length)return {tier:'standard',notes:[]};
 return {tier:v.tier,notes};
}
