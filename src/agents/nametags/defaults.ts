import curator from './Curator.md?raw';
import manager from './Manager.md?raw';
import frontend from './Frontend.md?raw';
import backend from './Backend.md?raw';

// The roles a new user starts with. Once copied in they are the user's own to edit or delete.
const body = (md: string) => md.replace(/\r\n/g, '\n').replace(/^# .*\n+/, '').trim();

export const DEFAULT_ROLES = [
  {name: 'Curator', description: body(curator), tools: ['web_fetch']},
  {name: 'Manager', description: body(manager), tools: []},
  {name: 'Frontend', description: body(frontend), tools: []},
  {name: 'Backend', description: body(backend), tools: []},
];
