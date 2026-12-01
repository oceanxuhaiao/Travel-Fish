import type {MailboxSnapshot} from './mailbox.ts';
import type {MailboxWindowState} from './mailbox-window.ts';
import {TRAVEL_MINUTES} from './config.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { zipSync,strToU8 } from 'fflate';
import {collectionSceneLabel,type Card,type Scene,type TravelService,type Trip} from './travel.ts';
import {qualifyLocalRecovery} from './recovery-audit.ts';
import {sanitizeStoryText} from './story-failure.ts';

export type PublicTrip=Omit<Trip,'generation'|'sceneSnapshot'|'shortPlan'|'plannerVersion'|'storyRevision'|'regenerateStory'>;
export type PublicCard=Pick<Card,'tripId'|'scene'|'title'|'note'|'completedAt'|'sceneLabel'|'series'>&{deliveryTier?:'degraded';degradedNotes?:Array<{soft:string;stage:string;detail:string}>};
export interface PanelSnapshot { journey?:ReturnType<TravelService['journeyStatus']>;trip:PublicTrip|null; cards:Array<PublicCard&{unread?:boolean}>; mailbox?:MailboxSnapshot; mailboxWindow?:MailboxWindowState; minutes:number; generatorConnected:boolean; }
export function tripView(trip:Trip|null):PublicTrip|null {
 if(!trip)return null;
 const {generation,sceneSnapshot,shortPlan,plannerVersion,...view}=trip;
 if(trip.failure){
  const storyBlocked=trip.failure.kind==='story_blocked';
  const candidates=(trip.failure.details?.candidates??[]).slice(0,4).map(candidate=>({
   candidateId:sanitizeStoryText(candidate.candidateId,80),
   outcome:candidate.outcome,
   code:sanitizeStoryText(candidate.code,80)||'STORY_REVIEW_REJECTED',
   summary:sanitizeStoryText(candidate.summary,140)||'候选未通过安全校验',
   ...(typeof candidate.similarity==='number'?{similarity:candidate.similarity}:{}),
   ...(candidate.similarJourneyId?{similarJourneyId:sanitizeStoryText(candidate.similarJourneyId,80)}:{}),
   ...(candidate.checkpoint?{checkpoint:sanitizeStoryText(candidate.checkpoint,80)}:{}),
  }));
  view.failure={...trip.failure,message:storyBlocked?'故事候选未通过完整评审':sanitizeStoryText(trip.failure.message,240),details:{...(trip.failure.details?.code?{code:trip.failure.details.code}:{}),candidates}};
  view.error=storyBlocked?'首选与备用故事未通过完整评审；候选摘要已保存在本页':sanitizeStoryText(trip.error,240);
 }
 return view;
}
function cardView(card:Card):PublicCard {const {tripId,scene,title,note,completedAt,series}=card;const sceneLabel=collectionSceneLabel(card),degraded=card.generation?.deliveryTier==='degraded'&&Array.isArray(card.generation.degradedNotes)?card.generation.degradedNotes:[];return {tripId,scene,title,note,completedAt,...(series?{series}:{}),...(sceneLabel?{sceneLabel}:{}),...(degraded.length?{deliveryTier:'degraded' as const,degradedNotes:degraded}:{})};}
const binary=(mime:string,bytes:Uint8Array)=>({$binary:{mime,base64:Buffer.from(bytes).toString('base64')}});

/** Standard panel data surface; every mutation uses the existing travel service. */
export class PostcardPanel {
  private thumbnails=new Map<string,Buffer>();
  constructor(private service:TravelService,private settings:()=>{minutes:number;generatorConnected:boolean;cost?:unknown;readyForTravel?:boolean},private mail?:{snapshot:()=>MailboxSnapshot|undefined;markRead:(id:string)=>unknown;open:()=>Promise<MailboxWindowState>;close:()=>Promise<unknown>;windowState:()=>MailboxWindowState},private beforeStart?:()=>void,private retrySummary?:(id:string)=>unknown){}
  snapshot():PanelSnapshot {const mailbox=this.mail?.snapshot();return {journey:this.service.journeyStatus(),trip:tripView(this.service.status()),cards:this.service.store.cards().map(c=>({...cardView(c),...(mailbox?{unread:mailbox.cards.find(m=>m.tripId===c.tripId)?.unread??false}:{})})),...(mailbox?{mailbox,mailboxWindow:this.mail!.windowState()}:{}),...this.settings(),minutes:this.service.roundMinutes};}
  async invoke(panel:string,method:string,args:unknown[]):Promise<unknown>{
    if(panel!=='album')throw new Error('未知旅行面板');
    switch(method){
      case 'snapshot': return this.snapshot();
      case 'markRead': if(!this.mail)throw Error('邮箱未接入');this.mail.markRead(String(args[0]));return this.snapshot();
      case 'openMailbox':if(!this.mail)throw Error('邮箱未接入');await this.mail.open();return this.snapshot();
      case 'closeMailbox':if(!this.mail)throw Error('邮箱未接入');await this.mail.close();return this.snapshot();
      case 'start': this.beforeStart?.();this.service.startSeries();return this.snapshot();
      case 'startShort': this.beforeStart?.();this.service.startShort();return this.snapshot();
      case 'journey':return this.service.journeyStatus(String(args[0]));
      case 'endJourney':this.service.endJourney(String(args[0]));return this.snapshot();
      case 'retrySummary':if(!this.retrySummary)throw Error('总结服务未接入');this.retrySummary(String(args[0]));return this.snapshot();
      case 'cancel': this.service.cancel(String(args[0]));return this.snapshot();
      case 'qualify': {const id=String(args[0]),trip=this.service.store.snapshot().trips.find(t=>t.id===id);if(!trip)throw new Error('找不到这趟旅行');return qualifyLocalRecovery(this.service.store.root,trip);}
      case 'grantRetry': return this.service.grantRetry(String(args[0]));
      case 'retry': this.service.retry(String(args[0]),args[1]===true,typeof args[2]==='string'?args[2]:undefined);return this.snapshot();
      case 'retryLocal': this.service.retry(String(args[0]),false,undefined,{localOnly:true});return this.snapshot();
      case 'regenerateStory': this.service.regenerateStory(String(args[0]));return this.snapshot();
      case 'image': case 'thumbnail': case 'png': case 'zip': {
        const id=String(args[0]);const record=this.service.store.card(id);if(!record)throw new Error('找不到这份已完成的来信');
        const image=readFileSync(join(this.service.store.collection,id,'postcard.png'));
        if(method==='zip')return binary('application/zip',zipSync({
          'postcard.png':image,
          'note.md':strToU8('# '+record.title+'\n\n'+record.note+'\n'),
          'metadata.json':strToU8(JSON.stringify({...cardView(record),sha256:record.sha256,schema:1},null,2)),
        }));
        if(method==='thumbnail'){
          let thumb=this.thumbnails.get(record.sha256);
          if(!thumb){
            const original=PNG.sync.read(image),scale=Math.min(1,360/original.width,540/original.height);
            const target=new PNG({width:Math.max(1,Math.round(original.width*scale)),height:Math.max(1,Math.round(original.height*scale))});
            for(let y=0;y<target.height;y++)for(let x=0;x<target.width;x++){
              const sx=Math.min(original.width-1,Math.floor(x/scale)),sy=Math.min(original.height-1,Math.floor(y/scale));
              original.data.copy(target.data,(y*target.width+x)*4,(sy*original.width+sx)*4,(sy*original.width+sx)*4+4);
            }
            thumb=PNG.sync.write(target);this.thumbnails.set(record.sha256,thumb);
            if(this.thumbnails.size>24)this.thumbnails.delete(this.thumbnails.keys().next().value!);
          }
          return binary('image/png',thumb);
        }
        return binary('image/png',image);
      }
      default:throw new Error('未知旅行面板操作');
    }
  }
}
