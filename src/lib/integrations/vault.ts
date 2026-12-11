import {env} from 'cloudflare:workers';
async function key(){const hex=(env as unknown as Record<string,string>).MODEL_VAULT_KEY;if(!hex||!/^[a-f0-9]{64}$/i.test(hex))throw Error('Model vault is not configured.');return crypto.subtle.importKey('raw',Uint8Array.from(hex.match(/../g)!,x=>parseInt(x,16)),'AES-GCM',false,['encrypt','decrypt']);}
export async function encrypt(value:string){const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(),new TextEncoder().encode(value));return JSON.stringify({iv:Array.from(iv),data:Array.from(new Uint8Array(data))});}
export async function decrypt(value:string){const {iv,data}=JSON.parse(value);return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:Uint8Array.from(iv)},await key(),Uint8Array.from(data)));}
// Local model servers (Ollama, LM Studio) are only allowed when SNOW itself runs on this computer:
// SNOW_ALLOW_LOCAL_MODELS=1 lives in .dev.vars, which is never deployed, so a hosted SNOW can't reach anyone's local network.
export const localModelsAllowed=()=>(env as unknown as Record<string,string>).SNOW_ALLOW_LOCAL_MODELS==='1';
export const isLocalEndpoint=(value:string)=>{try{const h=new URL(value).hostname;return h==='localhost'||h==='127.0.0.1'}catch{return false}};
export function validEndpoint(value:string){const u=new URL(value);
if(isLocalEndpoint(value)){if(!localModelsAllowed())throw Error('Local models only work when SNOW runs on your own computer.');if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||u.search)throw Error('Use a local address like http://localhost:11434/v1 without a query string.');return u.toString().replace(/\/$/,'');}
if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.search||!u.hostname.includes('.')||/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':')||/(^|\.)(localhost|local|internal|test|invalid)$/.test(u.hostname))throw Error('Use a public HTTPS OpenAI-compatible API endpoint without a query string.');return u.toString().replace(/\/$/,'');}
