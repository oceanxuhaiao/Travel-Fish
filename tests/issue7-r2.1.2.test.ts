import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {validateNode} from '../src/story.ts';
import {validateReviewApplicability,STORY_NARRATIVE_FIELDS,checkedFieldsForNode} from '../src/story-quality.ts';
import {objectContract,outputFeedback} from '../src/model-feedback.ts';

const templates=JSON.parse(readFileSync(new URL('./fixtures/story-candidates.json',import.meta.url),'utf8'));
const dimensions=['detail','agency','connection','standalone_payoff','visual','novelty','naturalness'];
const material={
 id:'d2-life-weather',
 applicability:{prerequisites:['确有安全有顶的公共避雨处']},
 incompatibleConditions:['原行程雷暴与暴雨预警不移植'],
};

function plan(){
 const value=structuredClone(templates[0]);
 value.id='r212-contract';
 value.motifIds=[material.id];
 value.grounding=value.nodes.map((node:any,index:number)=>({
  ...value.grounding[index],
  motifId:material.id,
  prerequisiteEvidence:[{prerequisite:material.applicability.prerequisites[0],nodeIndex:index+1,evidence:node.event}],
 }));
 return value;
}

function review(checkedFields:unknown,status='satisfied'){
 const value=plan();
 const body={
  candidateId:value.id,candidateVersion:value.version,historyIds:[],ruleIssues:[],decision:'accept',
  ratings:dimensions.map(dimension=>({dimension,score:dimension==='novelty'?null:3,reason:'受控评分'})),
  applicabilityReview:{
   issues:[],
   prerequisites:value.grounding.map((grounding:any)=>({
    motifId:material.id,nodeIndex:grounding.nodeIndex,prerequisite:material.applicability.prerequisites[0],
    status,evidence:value.nodes[grounding.nodeIndex-1].event,reason:'根据当前节点原文判断。',
   })),
   incompatibleConditions:value.nodes.map((node:any,index:number)=>({
    motifId:material.id,condition:material.incompatibleConditions[0],nodeIndex:index+1,status:'absent',
    checkedFields,reason:'逐项核对当前节点的叙事字段。',
   })),
  },
 };
 return {plan:value,review:{reviews:[body]}};
}

function feedbackFor(checkedFields:unknown,status='satisfied'){
 const value=review(checkedFields,status);
 const contract=objectContract('story-review-seven-dimensions-staged-v3',candidate=>validateReviewApplicability(candidate,value.plan,[material]));
 return {value,feedback:outputFeedback('v3-review-2',contract,value.review)};
}

it('R2.1.2-T01九字段合法输出通过并保留唯一规范顺序',()=>{
 const {value,feedback}=feedbackFor([...STORY_NARRATIVE_FIELDS]);
 expect(feedback.valid).toBe(true);
 expect(value.review.reviews[0].applicabilityReview.incompatibleConditions[0].checkedFields).toEqual([...STORY_NARRATIVE_FIELDS]);
});

it.each([
 ['T02',[...STORY_NARRATIVE_FIELDS,'carryovers']],
 ['T03',[...STORY_NARRATIVE_FIELDS,'nextInterest']],
 ['T04',[...STORY_NARRATIVE_FIELDS,'dependencies']],
 ['T05',STORY_NARRATIVE_FIELDS.filter(field=>field!=='role')],
 ['T06',STORY_NARRATIVE_FIELDS.filter(field=>field!=='location')],
 ['T07',STORY_NARRATIVE_FIELDS.filter(field=>field!=='role'&&field!=='location')],
 ['T08',['carryovers','nextInterest','dependencies','role']],
 ['T09',[...STORY_NARRATIVE_FIELDS].reverse()],
 ['T10',['role','role','location']],
])('%s checkedFields由程序规范生成，不受模型机械清单影响',(_id,fields)=>{
 const {value,feedback}=feedbackFor(fields);
 expect(feedback.valid).toBe(true);
 const entries=value.review.reviews[0].applicabilityReview.incompatibleConditions;
 expect(entries.map((entry:any)=>entry.checkedFields)).toEqual(value.plan.nodes.map((node:any)=>checkedFieldsForNode(node)));
});

it('R2.1.2-T11节点缺少必需叙事字段时在计划节点层阻断',()=>{
 const value=plan();
 delete value.nodes[1].role;
 expect(()=>validateNode(value.nodes[1],2,new Map())).toThrow('故事节点格式无效');
});

it('R2.1.2-T12字段完整但语义状态不满足时仍阻断',()=>{
 const {value,feedback}=feedbackFor([...STORY_NARRATIVE_FIELDS],'unsatisfied');
 expect(feedback.valid).toBe(true);
 expect(validateReviewApplicability(value.review,value.plan,[material])).toContain('PREREQUISITE_UNSATISFIED：d2-life-weather:node1');
});
