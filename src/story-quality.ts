import type {StoryPlan,StoryNode,Portrayal} from './journey-types.ts';
import {OutputValidationError} from './model-feedback.ts';
export const EMOTIONAL_GUIDANCE='每节点写emotionalBeat{before,trigger,response,after}：原先期待/心境→具体发生的小事→自己的选择或反应→此刻感受。情绪可细微，也可留下小遗憾；不强求冲突、补偿或升华。平静可以有层次，但三节点不能只是换三处景物再重复心慢下来。至少两节点有具体可辨的主动选择，情感由事件引起，不堆情绪形容词。';
export const VISUAL_GUIDANCE='每节点写visualBeat{orientation:front|side|three-quarter-back,action,expression}。三节点至少两种朝向、两种实际动作和两种神态；动作服务当前事件，表情可含蓄，不能三张都正面直立看镜头。由每节点composition决定近景、中景或远景及人物大小，不设统一人物占比；环境细节与当前景别和事件相适应。保留身份服装，不照搬参考图的姿态和脸部表情。';
export function validateExpressiveNode(node:StoryNode){
 const e=node.emotionalBeat,v=node.visualBeat;
 if(!e||!['before','trigger','response','after'].every(k=>typeof (e as any)[k]==='string'&&(e as any)[k].trim()))throw Error('emotionalBeat缺少before/trigger/response/after，需具体事件、角色反应及感受');
 if(!v||!['front','side','three-quarter-back'].includes(v.orientation)||!v.action?.trim()||!v.expression?.trim())throw Error('visualBeat须有受控orientation、具体action和expression');
}
/** Per-node structure only: fields must exist and use the controlled vocabulary. Repetition is a soft quality item. */
export function validateExpressiveNodes(p:StoryPlan){
 p.nodes.forEach(validateExpressiveNode);
}
/** Soft quality findings, returned instead of thrown so a plain-but-usable plan can still be delivered with a note. */
export function expressiveRepetitionIssues(p:StoryPlan,nodeCount=3):string[] {
 if(nodeCount<2)return [];
 const issues:string[]=[];
 if(new Set(p.nodes.map(n=>n.visualBeat!.orientation)).size<2||new Set(p.nodes.map(n=>n.visualBeat!.action.trim())).size<2||new Set(p.nodes.map(n=>n.visualBeat!.expression.trim())).size<2)issues.push('三节点角色表现重复：至少两种朝向、动作、神态，不能只换背景');
 if(new Set(p.nodes.map(n=>n.emotionalBeat!.trigger.trim())).size<2||new Set(p.nodes.map(n=>n.emotionalBeat!.response.trim())).size<2)issues.push('情绪发展重复：不同节点须有各自具体触发与角色反应');
 return issues;
}
/** Kept for callers that gate on the full expressive bar (for example a human pre-approval checkpoint). */
export function validateExpressivePlan(p:StoryPlan,nodeCount=3){
 validateExpressiveNodes(p);
 const issues=expressiveRepetitionIssues(p,nodeCount);
 if(issues.length)throw Error(issues[0]);
}
export function validatePortrayal(p:any):asserts p is Portrayal {
 const enums={orientation:['front','side','three-quarter','back','uncertain'],action:['idle','walk','sit','bend','reach','interact','other','uncertain'],expression:['neutral','curious','focused','surprised','pleased','disappointed','amused','not-visible','other','uncertain']};
 for(const [field,allowed] of Object.entries(enums))if(!p||!allowed.includes(p[field]))throw new OutputValidationError('portrayal.'+field,allowed.join('|'),'portrayal.'+field+'不在识别词表中；请按实际观察选择'+allowed.join('/')+'，看不清不要猜测');
 if(!(p.subjectHeightRatio===null||typeof p.subjectHeightRatio==='number'&&p.subjectHeightRatio>0&&p.subjectHeightRatio<=1))throw new OutputValidationError('portrayal.subjectHeightRatio','大于0且不超过1的比例或null','人物比例须为0至1比例或无法判断时null');
}
export const PORTRAYAL_INSTRUCTION='另返回portrayal{orientation:front|side|three-quarter|back|uncertain,action:idle|walk|sit|bend|reach|interact|other|uncertain,expression:neutral|curious|focused|surprised|pleased|disappointed|amused|not-visible|other|uncertain,subjectHeightRatio:含帽全身高度/画布高度的估计比例或无法判断时null}。必须报告实际看见的状态，不复述生成要求；侧背面看不到神态用not-visible。';
export function portrayalIssues(current:Portrayal,previous?:Portrayal):string[]{
 const issues:string[]=[];
 if(previous&&current.orientation!=='uncertain'&&current.action!=='uncertain'&&!['uncertain','not-visible'].includes(current.expression)&&current.orientation===previous.orientation&&current.action===previous.action&&current.expression===previous.expression)issues.push('与上一张实际朝向、动作、神态三项全部相同，请保留角色身份但改变事件相关动作或朝向与表情，不能只换背景');
 return issues;
}

export const GROUNDING_GUIDANCE='真实游记改编必须保留可辨认的处境—行动—结果，不能只抽取观察/好奇机制后发明整段经历。grounding必须是数组：每个节点在数组中放一项（短途1项、长途3项），每项{nodeIndex,motifId,sourceSituation,sourceAction,sourceResult,retained,adaptation,originalDetails:字符串数组,knowledgeClaims:[{statement,basis:source|character_guess,evidence}]}；只有一项时也须写成grounding:[{...}]，不能把单个对象直接当作grounding。motifId须属于本故事素材，并逐字复制。前三字段只写资料明确提供的内容，不从未读照片猜。retained说明保留的具体经历关系；adaptation说明虚构地点角色和跨轮调整；originalDetails标出原创物件/动作/情绪，不伪称原文。知识性因果结论只能有来源证据或明确保留为未证实猜想，禁止从鞋尖划沙等单次动作推导自然规律。三个节点应有不同的具体生活处境和行动结果，不将同一观察拆成三次伪行程；无需强塞衣食住行全套。';
export function validateGroundedPlan(p:StoryPlan,nodeCount=3){
 const g=(p as any).grounding,nodeLabel=nodeCount===1?'短途节点':'三个节点';
 if(!Array.isArray(g))throw new OutputValidationError('grounding',"数组，每节点一项：[{nodeIndex,motifId,sourceSituation,...}]；短途也必须写成[{...}]",'grounding必须是数组（现为'+(g===null?'null':Array.isArray(g)?'数组':typeof g)+'）；'+nodeLabel+'要写成grounding:[{...}]，不能把单个对象直接作为grounding');
 if(g.length!==nodeCount)throw new OutputValidationError('grounding','恰好'+nodeCount+'项（'+nodeLabel+'各一项）','grounding现有'+g.length+'项，'+nodeLabel+'须逐一覆盖真实处境、行动和结果，每节点恰好一项');
 const indices=g.map((a:any)=>a?.nodeIndex);
 if(new Set(indices).size!==nodeCount)throw new OutputValidationError('grounding.nodeIndex','1至'+nodeCount+'各出现一次','grounding的nodeIndex须对应实际节点且不重复；当前='+JSON.stringify(indices));
 g.forEach((a:any,i:number)=>{
  const path='grounding['+i+']';
  if(!a||typeof a!=='object'||Array.isArray(a))throw new OutputValidationError(path,'对象','grounding每项须为{...}对象，不能是字符串或数组');
  if(!Number.isInteger(a.nodeIndex)||a.nodeIndex<1||a.nodeIndex>nodeCount)throw new OutputValidationError(path+'.nodeIndex','1至'+nodeCount+'的整数','nodeIndex须为对应节点的整数编号');
  if(!p.motifIds.includes(a.motifId))throw new OutputValidationError(path+'.motifId',p.motifIds.join('/'),'motifId须逐字复制本故事的素材ID，不能只给编号或新造ID');
  for(const key of ['sourceSituation','sourceAction','sourceResult','retained','adaptation'])if(typeof a[key]!=='string'||!a[key].trim())throw new OutputValidationError(path+'.'+key,'非空字符串','来源映射字段缺失或为空，不能只提供素材编号');
  if(!Array.isArray(a.originalDetails)||a.originalDetails.some((x:any)=>typeof x!=='string'||!x.trim()))throw new OutputValidationError(path+'.originalDetails','字符串数组；无原创细节用[]','原创细节须为字符串数组，用于区分原文与虚构');
  if(!Array.isArray(a.knowledgeClaims))throw new OutputValidationError(path+'.knowledgeClaims','数组；无结论用[]','知识结论须为数组');
  a.knowledgeClaims.forEach((c:any,j:number)=>{
   const cp=path+'.knowledgeClaims['+j+']';
   if(!c||typeof c.statement!=='string'||!c.statement.trim())throw new OutputValidationError(cp+'.statement','非空字符串','知识结论须写明确陈述');
   if(!['source','character_guess'].includes(c.basis))throw new OutputValidationError(cp+'.basis','source|character_guess','知识结论必须说明来源证据或明确未证实的猜想');
   if(typeof c.evidence!=='string'||!c.evidence.trim())throw new OutputValidationError(cp+'.evidence','非空字符串','须给出证据，或明确说明这是原创猜想');
  });
 });
}

const narrativeOf=(node:StoryNode):string=>[
 node.role,node.location,node.event,node.action,node.payoff,node.visibleScene,node.composition,
 node.emotionalBeat?.before,node.emotionalBeat?.trigger,node.emotionalBeat?.response,node.emotionalBeat?.after,
 node.visualBeat?.action,node.visualBeat?.expression,
].filter(Boolean).join('\n');

/** v3 requires every material prerequisite to be surfaced with literal evidence from the planned node text. */
export function validateMaterialApplicability(plan:StoryPlan,materials:any[],nodeCount=plan.nodes.length){
 const groundings=(plan as any).grounding as StoryPlan['grounding'];
 if(!Array.isArray(groundings))throw new OutputValidationError('grounding','已通过 grounding 校验的数组','适用性校验缺少 grounding');
 const byId=new Map(materials.map(material=>[material.id,material]));
 const covered=new Set<string>();
 for(const [index,grounding] of groundings.entries()){
  covered.add(grounding.motifId);
  const material=byId.get(grounding.motifId);
  if(!material)throw new OutputValidationError('grounding['+index+'].motifId','所选素材ID','适用性校验找不到素材 '+grounding.motifId);
  if(material.applicability!==undefined&&!Array.isArray(material.applicability.prerequisites))throw new OutputValidationError('materials.'+grounding.motifId+'.applicability.prerequisites','字符串数组','素材适用前提缺失，不能作为可适配素材使用');
  const required:string[]=material.applicability?.prerequisites??[];
  const proofs=grounding.prerequisiteEvidence;
  if(!Array.isArray(proofs))throw new OutputValidationError('grounding['+index+'].prerequisiteEvidence','数组；逐项复制素材applicability.prerequisites','v3展开结果缺少素材适用前提证据');
  const seen=new Set<string>();
  proofs.forEach((proof,proofIndex)=>{
   const path='grounding['+index+'].prerequisiteEvidence['+proofIndex+']';
   if(!proof||typeof proof.prerequisite!=='string'||!proof.prerequisite.trim())throw new OutputValidationError(path+'.prerequisite','非空前提原文','适用前提必须逐字复制素材条件');
   if(seen.has(proof.prerequisite))throw new OutputValidationError(path+'.prerequisite','同一前提只出现一次','适用前提证据重复');
   seen.add(proof.prerequisite);
   if(!Number.isInteger(proof.nodeIndex)||proof.nodeIndex<1||proof.nodeIndex>nodeCount)throw new OutputValidationError(path+'.nodeIndex','1至'+nodeCount+'的整数','适用前提证据必须指向本故事节点');
   if(typeof proof.evidence!=='string'||!proof.evidence.trim()||[...proof.evidence].length>240)throw new OutputValidationError(path+'.evidence','1至240字符的节点原文片段','适用前提须给出节点中的具体证据');
   if(!narrativeOf(plan.nodes[proof.nodeIndex-1]).includes(proof.evidence.trim()))throw new OutputValidationError(path+'.evidence','所指向节点文字中的逐字片段','适用前提证据不能由模型自行概括或补造');
  });
  for(const prerequisite of required){
   if(!seen.has(prerequisite))throw new OutputValidationError('grounding['+index+'].prerequisiteEvidence','逐项包含：'+required.join(' / '),'素材适用前提“'+prerequisite+'”没有在本节点材料映射中给出证据');
  }
  for(const proof of proofs)if(!required.includes(proof.prerequisite))throw new OutputValidationError('grounding['+index+'].prerequisiteEvidence','只能逐项复制：'+required.join(' / '),'出现素材没有声明的前提：'+proof.prerequisite);
 }
 for(const motifId of plan.motifIds)if(!covered.has(motifId))throw new OutputValidationError('grounding','每个故事素材至少出现一次','素材 '+motifId+' 没有对应的 grounding 与适用性证据');
}

/**
 * v3 reviewer output has to enumerate every incompatible condition. The final decision remains semantic;
 * this function makes omissions and invented condition labels structurally detectable.
 */
export function validateReviewApplicability(review:any,plan:StoryPlan,materials:any[]):string[] {
 const body=Array.isArray(review?.reviews)?review.reviews.find((item:any)=>item?.candidateId===plan.id):null;
 if(!body)throw new OutputValidationError('reviews','包含当前候选 '+plan.id+' 的评审','适用性评审缺少当前候选');
 const compatibility=body.applicabilityReview;
 if(!compatibility||typeof compatibility!=='object'||Array.isArray(compatibility))throw new OutputValidationError('reviews.applicabilityReview','{issues,prerequisites,incompatibleConditions}','v3评审缺少适用性结论');
 if(!Array.isArray(compatibility.issues)||compatibility.issues.some((item:any)=>typeof item!=='string'||!item.trim()||item.length>300))throw new OutputValidationError('reviews.applicabilityReview.issues','字符串数组；无问题用[]','适用性问题须逐条说明，或明确为空');
 if(!Array.isArray(compatibility.prerequisites))throw new OutputValidationError('reviews.applicabilityReview.prerequisites','数组；逐项覆盖全部素材适用前提','缺少适用前提语义核对');
 if(!Array.isArray(compatibility.incompatibleConditions))throw new OutputValidationError('reviews.applicabilityReview.incompatibleConditions','数组；逐项覆盖所有禁用条件','缺少禁用条件核对');
 const byId=new Map(materials.map(material=>[material.id,material]));
 const prerequisiteActual=new Map<string,Map<string,any>>();
 compatibility.prerequisites.forEach((item:any,index:number)=>{
  const path='reviews.applicabilityReview.prerequisites['+index+']';
  if(!item||typeof item.motifId!=='string'||!byId.has(item.motifId))throw new OutputValidationError(path+'.motifId','所选素材ID','适用前提引用了未提供的素材');
  if(typeof item.prerequisite!=='string'||!item.prerequisite.trim())throw new OutputValidationError(path+'.prerequisite','非空前提原文','适用前提必须逐字复制素材条件');
  if(!['satisfied','unsatisfied','uncertain'].includes(item.status))throw new OutputValidationError(path+'.status','satisfied|unsatisfied|uncertain','适用前提状态不合法');
  if(!Number.isInteger(item.nodeIndex)||item.nodeIndex<1||item.nodeIndex>plan.nodes.length)throw new OutputValidationError(path+'.nodeIndex','1至'+plan.nodes.length+'的整数','适用前提必须关联本故事的具体节点');
  if(typeof item.evidence!=='string'||!item.evidence.trim()||[...item.evidence].length>300)throw new OutputValidationError(path+'.evidence','1至300字符的节点原文片段','适用前提核对须给出节点中的真实证据');
  if(!narrativeOf(plan.nodes[item.nodeIndex-1]).includes(item.evidence.trim()))throw new OutputValidationError(path+'.evidence','所指向节点文字中的逐字片段','适用前提证据不能来自其他节点、来源描述或模型补写');
  if(typeof item.reason!=='string'||!item.reason.trim()||item.reason.length>240)throw new OutputValidationError(path+'.reason','1至240字符的语义核对理由','适用前提须说明证据为何支持或无法支持该条件');
  const material=byId.get(item.motifId),required=material.applicability?.prerequisites;
  if(!Array.isArray(required)||!required.includes(item.prerequisite))throw new OutputValidationError(path+'.prerequisite','只能逐字复制：'+(required??[]).join(' / '),'不能新增素材未声明的适用前提');
  const perMaterial=prerequisiteActual.get(item.motifId)??new Map<string,any>();
  if(perMaterial.has(item.prerequisite))throw new OutputValidationError(path+'.prerequisite','每项适用前提只出现一次','适用前提核对重复');
  perMaterial.set(item.prerequisite,item);prerequisiteActual.set(item.motifId,perMaterial);
 });
 const actual=new Map<string,Map<string,any>>();
 compatibility.incompatibleConditions.forEach((item:any,index:number)=>{
  const path='reviews.applicabilityReview.incompatibleConditions['+index+']';
  if(!item||typeof item.motifId!=='string'||!byId.has(item.motifId))throw new OutputValidationError(path+'.motifId','所选素材ID','禁用条件引用了未提供的素材');
  if(typeof item.condition!=='string'||!item.condition.trim())throw new OutputValidationError(path+'.condition','非空禁用条件原文','禁用条件必须逐字复制素材');
  if(typeof item.present!=='boolean')throw new OutputValidationError(path+'.present','boolean','禁用条件结论必须是布尔值');
  if(typeof item.evidence!=='string'||!item.evidence.trim()||item.evidence.length>300)throw new OutputValidationError(path+'.evidence','1至300字符的核对说明','禁用条件核对须给出节点中的事实依据');
  const material=byId.get(item.motifId),required=material.incompatibleConditions??[];
  if(!required.includes(item.condition))throw new OutputValidationError(path+'.condition','只能逐字复制：'+required.join(' / '),'不能新增素材未声明的禁用条件');
  const perMaterial=actual.get(item.motifId)??new Map<string,any>();
  if(perMaterial.has(item.condition))throw new OutputValidationError(path+'.condition','每项禁用条件只出现一次','禁用条件核对重复');
  perMaterial.set(item.condition,item);actual.set(item.motifId,perMaterial);
 });
 const issues:string[]=[];
 for(const motifId of new Set(plan.grounding?.map(item=>item.motifId)??[])){
  const material=byId.get(motifId),requiredPrerequisites=material?.applicability?.prerequisites??[],prerequisiteChecks=prerequisiteActual.get(motifId)??new Map<string,any>();
  for(const prerequisite of requiredPrerequisites){
   const item=prerequisiteChecks.get(prerequisite);
   if(!item)throw new OutputValidationError('reviews.applicabilityReview.prerequisites','逐项覆盖 '+motifId+'：'+requiredPrerequisites.join(' / '),'适用前提“'+prerequisite+'”没有语义核对');
   if(item.status!=='satisfied')issues.push('PREREQUISITE_UNSATISFIED：'+motifId);
  }
  const required=material?.incompatibleConditions??[],checked=actual.get(motifId)??new Map<string,any>();
  for(const condition of required){
   const item=checked.get(condition);
   if(!item)throw new OutputValidationError('reviews.applicabilityReview.incompatibleConditions','逐项覆盖 '+motifId+'：'+required.join(' / '),'禁用条件“'+condition+'”没有被核对');
   if(item.present)issues.push('INCOMPATIBLE_CONDITION_PRESENT：'+motifId);
  }
 }
 const used=new Set(plan.grounding?.map(item=>item.motifId)??[]);
 for(const motifId of [...prerequisiteActual.keys(),...actual.keys()])if(!used.has(motifId))throw new OutputValidationError('reviews.applicabilityReview','只覆盖本故事实际使用的素材','适用性评审包含了未使用的素材');
 if(compatibility.issues.length)issues.push('STORY_REVIEW_REJECTED：applicabilityReview');
 return issues;
}
