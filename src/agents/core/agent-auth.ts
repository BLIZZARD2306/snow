import {env} from 'cloudflare:workers';
import {headers} from 'next/headers';

export type AgentPrincipal = {id:string; owner:string; project_id:string; instance_id:string; role:string; project_title:string};
export const AGENT_COOKIE='snow_agent_token';

export async function tokenHash(token:string) {
  const bytes=new TextEncoder().encode(token);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function newAgentToken() {
  const bytes=crypto.getRandomValues(new Uint8Array(32));
  return 'snow_agent_'+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
}

export async function principalForToken(token:string):Promise<AgentPrincipal|null> {
  if(!/^snow_agent_[A-Za-z0-9_-]{43}$/.test(token))return null;
  return await env.DB!.prepare("SELECT a.id,a.owner,a.project_id,a.instance_id,a.role,p.title AS project_title FROM agent_access a JOIN projects p ON p.id=a.project_id AND p.owner=a.owner WHERE a.token_hash=? AND a.revoked_at IS NULL").bind(await tokenHash(token)).first<AgentPrincipal>();
}

export async function getAgentPrincipal():Promise<AgentPrincipal|null> {
  const cookie=(await headers()).get('cookie')||'';
  const value=cookie.split(';').map(part=>part.trim()).find(part=>part.startsWith(`${AGENT_COOKIE}=`));
  if(!value)return null;
  return principalForToken(value.slice(AGENT_COOKIE.length+1));
}

export function sameOrigin(req:Request) {
  const origin=req.headers.get('origin');
  return !origin||origin===new URL(req.url).origin;
}
