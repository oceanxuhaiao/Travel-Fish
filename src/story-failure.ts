import {createHash} from 'node:crypto';
import type {StoryPlan} from './journey-types.ts';
import {PipelineError} from './generation.ts';

export type StoryFailureCode =
 |'SIMILARITY_DEGRADED'
 |'PREREQUISITE_UNSATISFIED'
 |'INCOMPATIBLE_CONDITION_PRESENT'
 |'INCOMPATIBLE_CONDITION_UNCERTAIN'
 |'DUPLICATE_PREVIOUS_BATCH'
 |'DUPLICATE_HISTORY'
 |'STORY_REVIEW_REJECTED'
 |'REVIEW_OUTPUT_INVALID'
 |'SOURCE_EVIDENCE_INVALID'
 |'UNSUPPORTED_KNOWLEDGE'
 |'CONTINUITY_INVALID'
 |'NO_USABLE_STORY_DIRECTION'
 |'NO_USABLE_STORY_CANDIDATE';

export interface StoryFailureDetail {
 candidateId:string;
 outcome:'blocked'|'degraded'|'accepted';
 code:string;
 summary:string;
 similarity?:number;
 similarJourneyId?:string;
 checkpoint?:string;
}

export interface StoryBatchCandidate extends StoryFailureDetail {
 motifIds:string[];
 directionHash?:string;
 nodeHash?:string;
 chain:string[];
 signature?:StoryPlan['signature'];
}

export interface PreviousBatchSummary {
 batch:number;
 candidates:StoryBatchCandidate[];
}

export interface ReviewFailureMarker {
 code:'REVIEW_OUTPUT_INVALID';
 contractId:string;
 requestHash:string;
 stage:string;
 at:number;
 source:string;
}

export class ReviewOutputInvalidError extends PipelineError {
 constructor(message:string,stage:string,readonly candidateId?:string,readonly batch?:number){
  super(message,'content_invalid',stage,{code:'REVIEW_OUTPUT_INVALID',candidateId,batch});
 }
}

function detailsCode(error:PipelineError):string|undefined{
 if(!error.details||typeof error.details!=='object'||Array.isArray(error.details))return undefined;
 const code=(error.details as Record<string,unknown>).code;
 return typeof code==='string'?code:undefined;
}

/** Stable classification for errors crossing the host/model boundary; messages are diagnostic only. */
export function isPipelineFailure(error:unknown,code:string):error is PipelineError{
 return error instanceof PipelineError&&detailsCode(error)===code;
}

export function isReviewFailureMarker(value:unknown):value is ReviewFailureMarker{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const marker=value as Record<string,unknown>;
 return marker.code==='REVIEW_OUTPUT_INVALID'
  &&typeof marker.contractId==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(marker.contractId)
  &&typeof marker.requestHash==='string'&&/^[a-f0-9]{64}$/.test(marker.requestHash)
  &&typeof marker.stage==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(marker.stage)
  &&Number.isSafeInteger(marker.at)&&(marker.at as number)>=0
  &&typeof marker.source==='string'&&/^[A-Za-z0-9._:-]{1,80}$/.test(marker.source);
}

const CODE_SUMMARY:Record<string,string>={
 SIMILARITY_DEGRADED:'与近期故事结构相似，按普通成品降级',
 PREREQUISITE_UNSATISFIED:'素材适用前提没有得到独立评审确认',
 INCOMPATIBLE_CONDITION_PRESENT:'故事出现了素材声明的不适用条件',
 INCOMPATIBLE_CONDITION_UNCERTAIN:'素材禁用条件无法在全部节点安全确认',
 DUPLICATE_PREVIOUS_BATCH:'与上一批被拒候选的事件行动结果链完全相同',
 DUPLICATE_HISTORY:'与此前已交付故事的事件行动结果链完全相同',
 STORY_REVIEW_REJECTED:'独立故事评审未接受该候选',
 REVIEW_OUTPUT_INVALID:'故事评审结果不完整或无法安全确认',
 SOURCE_EVIDENCE_INVALID:'来源证据或原文边界未通过',
 UNSUPPORTED_KNOWLEDGE:'存在无来源支撑的知识结论',
 CONTINUITY_INVALID:'故事连续性或前序事实不成立',
 NO_USABLE_STORY_DIRECTION:'没有可用故事方向',
 NO_USABLE_STORY_CANDIDATE:'没有可交付故事候选',
};

export function hashText(value:string):string{return createHash('sha256').update(value).digest('hex');}

/** Remove obvious credentials, addresses, URLs, filesystem paths and control characters from short summaries. */
export function sanitizeStoryText(value:unknown,max=140):string{
 if(typeof value!=='string')return'';
 let text=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
 text=text
  .replace(/(?:authorization|api[_ -]?key|access[_ -]?token|bearer)\s*[:=]?\s*[^\s，。；,;]+/gi,'[已隐藏凭据]')
  .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g,'[已隐藏凭据]')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[已隐藏邮箱]')
  .replace(/https?:\/\/[^\s，。；]+/gi,'[已隐藏链接]')
  .replace(/["'](?:[A-Za-z]:\\|\\\\|\/(?:Users|home|mnt|root|opt|workspace|srv|var|tmp|etc)\/)[^"'\r\n]+["']/gi,'[已隐藏路径]')
  .replace(/(?:[A-Za-z]:\\|\\\\|\/(?:Users|home|mnt|root|opt|workspace|srv|var|tmp|etc)\/)[^，。；;\r\n"']+/gi,'[已隐藏路径]')
  .trim();
 return [...text].slice(0,max).join('');
}

export function codeSummary(code:string):string{return CODE_SUMMARY[code]??'候选未通过安全校验';}

/** Classify raw internal issues into a fixed code without forwarding arbitrary model prose. */
export function classifyStoryIssue(issue:unknown):{code:StoryFailureCode;summary:string}{
 const raw=typeof issue==='string'?issue:'';
 const prefix=/^([A-Z][A-Z0-9_]{2,})(?:[:：]|\s|$)/.exec(raw)?.[1];
 let code:StoryFailureCode;
 if(prefix&&CODE_SUMMARY[prefix])code=prefix as StoryFailureCode;
 else if(/禁用条件|incompatible/i.test(raw))code=prefix==='INCOMPATIBLE_CONDITION_UNCERTAIN'?prefix:'INCOMPATIBLE_CONDITION_PRESENT';
 else if(/适用前提|prerequisite|避雨|下雨|设施/i.test(raw))code='PREREQUISITE_UNSATISFIED';
 else if(/完全相同|重复|duplicate/i.test(raw))code='DUPLICATE_PREVIOUS_BATCH';
 else if(/伪造|来源|原文|source/i.test(raw))code='SOURCE_EVIDENCE_INVALID';
 else if(/知识|依据|knowledge/i.test(raw))code='UNSUPPORTED_KNOWLEDGE';
 else if(/连续|前序|引用|continuity/i.test(raw))code='CONTINUITY_INVALID';
 else if(/格式|结构|截断|JSON|无效/i.test(raw))code='REVIEW_OUTPUT_INVALID';
 else code='STORY_REVIEW_REJECTED';
 const safeToken=/^(?:PREREQUISITE_UNSATISFIED|INCOMPATIBLE_CONDITION_PRESENT|DUPLICATE_PREVIOUS_BATCH)[:：]\s*([A-Za-z0-9_-]{1,80})/.exec(raw)?.[1];
 return {code,summary:codeSummary(code)+(safeToken?'（'+safeToken+'）':'')};
}

export function directionHash(chain:string[]):string{return hashText(JSON.stringify(chain.map(item=>sanitizeStoryText(item,180))));}
export function nodeFingerprintHash(plan:StoryPlan):string{return hashText(JSON.stringify(plan.nodes.map(node=>[node.event.trim(),node.action.trim(),node.payoff.trim()])));}
export function safeChainSummary(plan:StoryPlan):string[]{
 return plan.nodes.slice(0,3).map((node,index)=>[
  '节点'+(index+1),
  sanitizeStoryText(node.event,90),
  sanitizeStoryText(node.action,90),
  sanitizeStoryText(node.payoff,90),
 ].join('→'));
}
