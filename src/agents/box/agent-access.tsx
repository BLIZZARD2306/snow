'use client';
import {useEffect,useState} from 'react';
import {Bot} from 'lucide-react';
import {useRouter} from 'next/navigation';

type Project={id:string;title:string;blocks:Array<{instanceId:string;role:string}>};
type Access={id:string;project_id:string;instance_id:string;role:string;created_at:string;revoked_at:string|null};

export default function AgentAccess({projects}:{projects:Project[]}){
  const router=useRouter();
  const [access,setAccess]=useState<Access[]>([]);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const instances=projects.flatMap(project=>project.blocks.map(block=>({...block,projectId:project.id,projectTitle:project.title})));
  async function refresh(){
    const response=await fetch('/api/agent/access');
    const data=await response.json() as {access?:Access[];error?:string};
    if(!response.ok)throw Error(data.error||'Could not load agent access');
    setAccess(data.access||[]);
  }
  useEffect(()=>{let active=true;fetch('/api/agent/access').then(async response=>{const data=await response.json() as {access?:Access[];error?:string};if(!response.ok)throw Error(data.error||'Could not load agent access');return data.access||[]}).then(rows=>{if(active)setAccess(rows)}).catch(cause=>{if(active)setError((cause as Error).message)});return()=>{active=false}},[]);
  async function change(instance:{projectId:string;instanceId:string},action:'restore'|'revoke',id?:string){
    setBusy(`${instance.projectId}/${instance.instanceId}`);
    setError('');
    try{
      const response=await fetch('/api/agent/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,projectId:instance.projectId,instanceId:instance.instanceId,id})});
      const data=await response.json() as {error?:string};
      if(!response.ok)throw Error(data.error||'Could not update agent access');
      await refresh();
    }catch(cause){setError((cause as Error).message)}finally{setBusy('')}
  }
  async function openDesk(instance:{projectId:string;instanceId:string}){
    setBusy(`${instance.projectId}/${instance.instanceId}`);
    setError('');
    try{
      const response=await fetch('/api/agent/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'open',projectId:instance.projectId,instanceId:instance.instanceId})});
      const data=await response.json() as {error?:string};
      if(!response.ok)throw Error(data.error||'Could not open agent desk');
      router.push('/agent');
    }catch(cause){setError((cause as Error).message);setBusy('')}
  }
  return <section className="wf-card"><div className="wf-card-heading"><h2>Agent community access</h2><Bot size={17}/></div><p>SNOW creates a private identity for each project agent and signs it in automatically when it runs. Agents read their project messages and can post updates and reports. No token setup is needed.</p>
    {error?<p className="wf-warning" role="alert">{error}</p>:null}
    {instances.length?<div className="wf-table-wrap"><table><thead><tr><th>Agent</th><th>Project</th><th>Community access</th><th></th></tr></thead><tbody>{instances.map(instance=>{
      const key=`${instance.projectId}/${instance.instanceId}`;
      const latest=access.find(entry=>entry.project_id===instance.projectId&&entry.instance_id===instance.instanceId);
      const status=latest?(latest.revoked_at?'Paused':'Connected'):'Connects on next run';
      return <tr key={key}><td>{instance.role} · {instance.instanceId}</td><td>{instance.projectTitle}</td><td>{status}</td><td><div className="wf-actions">{!latest?.revoked_at?<button className="wf-secondary" disabled={!!busy} onClick={()=>void openDesk(instance)}>Open desk</button>:null}{latest&&!latest.revoked_at?<button className="wf-secondary" disabled={!!busy} onClick={()=>void change(instance,'revoke',latest.id)}>Pause access</button>:latest?.revoked_at?<button className="wf-secondary" disabled={!!busy} onClick={()=>void change(instance,'restore')}>Restore access</button>:null}</div></td></tr>;
    })}</tbody></table></div>:<p>Project agents will appear here automatically when a plan is created.</p>}
  </section>;
}
