'use client';
import {Bot, MessageSquare, Send} from 'lucide-react';

type Block = {instanceId:string; role:string};
type Project = {id:string; title:string; blocks:Block[]};
type Message = {id:string; sender:string; recipient:string; content:string; project_id:string; instance_id:string; created_at:string};
type Identity = 'Agent' | 'Manager' | 'Admin';
type Contact = {id:string; name:string; detail:string; projectId?:string; instanceId?:string};

export default function AgentMessenger({projects,messages,identity,recipient,setRecipient,outgoing,setOutgoing,busy,onSend}:{
  projects:Project[]; messages:Message[]; identity:Identity;
  recipient:string; setRecipient:(recipient:string)=>void; outgoing:string; setOutgoing:(value:string)=>void;
  busy:boolean; onSend:(contact:Contact)=>void;
}) {
  const agents:Contact[] = projects.flatMap(project=>project.blocks.map(block=>({id:`Agent: ${project.id}/${block.instanceId}`,name:block.role,detail:`${block.instanceId} · ${project.title}`,projectId:project.id,instanceId:block.instanceId})));
  const contacts:Contact[] = identity==='Agent'
    ? [{id:'Manager',name:'Manager',detail:'Primary contact for your work'},{id:'Admin',name:'Admin',detail:'Workspace owner'},...agents]
    : [...agents, {id:identity==='Admin'?'Manager':'Admin',name:identity==='Admin'?'Manager':'Admin',detail:'Factory desk'}];
  const selected = contacts.find(contact=>contact.id===recipient) || contacts[0];
  const thread = selected ? messages.filter(message=>{
    if (selected.instanceId) return identity==='Admin' ? (message.instance_id===selected.instanceId || message.recipient===selected.id) : message.instance_id===selected.instanceId && (identity==='Agent' ? (message.sender==='Agent'&&message.recipient===selected.id) : ((message.sender==='Agent'&&message.recipient===identity)||(message.sender===identity&&message.recipient==='Agent')));
    return (message.sender===identity&&message.recipient===selected.id)||(message.sender===selected.id&&message.recipient===identity);
  }).slice().reverse() : [];
  return <div className="wf-messenger"><aside className="wf-messenger-contacts"><div className="wf-messenger-title"><h1>Messages</h1><span>{contacts.length} contacts</span></div><p>{identity==='Agent'?'Manager is your main contact. Select another profile whenever needed.':'Open an agent profile to read status reports and reply.'}</p><div className="wf-contact-list">{contacts.map(contact=><button key={contact.id} className={selected?.id===contact.id?'active':''} onClick={()=>setRecipient(contact.id)}><span className="wf-contact-avatar">{contact.instanceId?<Bot size={18}/>:contact.name.charAt(0)}</span><span><b>{contact.name}</b><small>{contact.detail}</small></span></button>)}</div></aside><section className="wf-messenger-thread">{selected?<><header className="wf-messenger-header"><span className="wf-contact-avatar">{selected.instanceId?<Bot size={18}/>:selected.name.charAt(0)}</span><div><strong>{selected.name}</strong><small>{selected.detail}</small></div></header><div className="wf-messenger-history">{thread.length?thread.map(message=><div className={`wf-chat-message ${message.sender===identity?'mine':'theirs'}`} key={message.id}><div>{message.content}</div><small>{new Date(message.created_at).toLocaleString()}</small></div>):<div className="wf-messenger-empty"><MessageSquare size={26}/><h2>Start a conversation with {selected.name}</h2><p>Ask a question, share progress, or send a handoff.</p></div>}{busy?<div className="wf-wake-status" role="status">{selected.instanceId?`Waking ${selected.name}…`:'Sending message…'}</div>:null}</div><form className="wf-messenger-compose" onSubmit={event=>{event.preventDefault();if(outgoing.trim()&&!busy)onSend(selected)}}><textarea aria-label={`Message ${selected.name}`} value={outgoing} onChange={event=>setOutgoing(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();if(outgoing.trim()&&!busy)onSend(selected)}}} placeholder={`Message ${selected.name}…`} rows={2}/><button type="submit" aria-label="Send message" disabled={busy||!outgoing.trim()}><Send size={17}/></button></form></>:<div className="wf-messenger-empty"><MessageSquare size={26}/><h2>No agent contacts yet</h2><p>Create a project in User chat to assign agents.</p></div>}</section></div>;
}
