import Home from '../components/workspace/shell/workspace';
import {requireChatGPTUser} from '../lib/integrations/chatgpt-auth';
export const dynamic='force-dynamic';
export default async function Page(){await requireChatGPTUser('/');return <Home/>;}
