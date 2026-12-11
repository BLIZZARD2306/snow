import {env} from 'cloudflare:workers';
import {communityContext,enterAgentCommunity,postAgentCommunity} from './agent-community';
import {NoModelError,runAgent} from './agent';

type Block={instanceId:string;role:string;descriptor:string;status:string;output?:string};
type Project={id:string;brief:string;blocks:string};
type Reply={reply:string;report?:{summary?:string;category?:string;content?:string}};
type Incoming={sender:'Admin'|'Manager'|'Agent';sourceInstanceId?:string;content:string};
export type WakeResult={status:'replied'|'waiting_for_model'|'paused'|'failed';message?:string};

// A received message activates exactly its addressed agent once. The reply is
// written directly to the community; it never recursively wakes another agent.
export async function wakeAgentForMessage(owner:string,projectId:string,targetInstanceId:string,incoming:Incoming):Promise<WakeResult>{
  const db=env.DB!;
  const project=await db.prepare('SELECT id,brief,blocks FROM projects WHERE id=? AND owner=?').bind(projectId,owner).first<Project>();
  if(!project)return {status:'failed',message:'The project no longer exists. The message was saved.'};
  let blocks:Block[];
  try{blocks=JSON.parse(project.blocks) as Block[]}catch{return {status:'failed',message:'Agent assignments are unavailable. The message was saved.'}}
  const target=blocks.find(block=>block.instanceId===targetInstanceId);
  if(!target)return {status:'failed',message:'The addressed agent no longer exists. The message was saved.'};
  if(incoming.sender==='Agent'&&!blocks.some(block=>block.instanceId===incoming.sourceInstanceId))return {status:'failed',message:'The sender is outside this project.'};

  let agent;
  try{agent=(await enterAgentCommunity(owner,projectId,target)).principal}
  catch(error){return {status:'paused',message:error instanceof Error?error.message:'Agent access is paused.'}}

  try{
    const recent=await communityContext(agent);
    const source=incoming.sender==='Agent'?`Agent: ${projectId}/${incoming.sourceInstanceId}`:incoming.sender;
    const context=JSON.stringify({project:project.brief,assignment:{role:target.role,task:target.descriptor,status:target.status,priorOutput:target.output?.slice(0,5000)},recentMessages:recent,latestMessage:{from:source,text:incoming.content}}).slice(0,16000);
    const {data:parsed}=await runAgent<Reply>({owner,role:target.role,mode:'reply',input:context,source,
      accept:data=>typeof data.reply==='string'&&data.reply.trim()?null:'returned an empty reply'});
    await postAgentCommunity(agent,{message:{recipient:source,content:parsed.reply.slice(0,5000)},report:parsed.report},blocks);
    return {status:'replied'};
  }catch(error){
    if(error instanceof NoModelError)return {status:'waiting_for_model',message:`${target.role} received the message but needs an enabled ${target.role} or General model before it can reply.`};
    console.error('Agent message wake failed',error);
    return {status:'failed',message:error instanceof Error?`${target.role} received the message but could not reply: ${error.message}`:`${target.role} received the message but could not reply.`};
  }
}
