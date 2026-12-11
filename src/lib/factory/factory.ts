export const ROLES = ['Frontend','Backend','Design','Integration','QA','Cybersecurity','DevOps','Maintenance'] as const;
export const FEATURES = [
 {id:'auth',name:'Accounts & access',description:'Login, signup and password recovery',role:'Backend'},
 {id:'core',name:'Core experience',description:'Main pages and your essential user journey',role:'Frontend'},
 {id:'data',name:'Data & storage',description:'Schema, persistence and data access',role:'Backend'},
 {id:'payments',name:'Payments',description:'Checkout, payment states and webhooks',role:'Backend'},
 {id:'messaging',name:'Messaging',description:'Conversations and notifications',role:'Frontend'},
 {id:'deployment',name:'Deployment',description:'Environment configuration and release',role:'DevOps'},
] as const;
export type Block={id:string;role:string;category:string;descriptor:string;status:string;instanceId:string;output?:string;checkpoint?:string;tokens?:number;generation?:number};
export function plan(features:string[],brief:string):Block[]{
 const order=['data','auth','core','messaging','payments','deployment'];
 const blocks:Block[]=order.filter(id=>features.includes(id)).map((id,i)=>{const f=FEATURES.find(x=>x.id===id)!;return {id:crypto.randomUUID(),role:f.role,category:id,descriptor:`${f.description}. Project requirements: ${brief}`,status:'queued',instanceId:`${f.role.toLowerCase()}-${String(i+1).padStart(2,'0')}`,generation:1};});
 for(const role of ['QA','Cybersecurity'])blocks.push({id:crypto.randomUUID(),role,category:'validation',descriptor:`Validate the entire project against the interview: ${brief}. Return concrete findings and pass/fail evidence.`,status:'queued',instanceId:`${role.toLowerCase()}-01`,generation:1});
 return blocks;
}

