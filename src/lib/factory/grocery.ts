import {foldIntoBuilder} from './builder';
// The Curator's grocery list: the plan, in a format people can read and the
// database can split into rows.
//
//   [Frontend] auth          ← role header (+ optional category) = one agent
//   - login: email + password form   ← one item of work (+ optional detail)
//   - signup
//   [Backend] auth
//   - session API
//
// Rules from the spec: a repeated header is a separate agent instance; top to
// bottom is execution order; roles come from a fixed list and are matched
// exactly (with a small alias table), never guessed.

export type GroceryItem = {name: string; detail: string};
export type GroceryBlock = {role: string; category: string; items: GroceryItem[]; known: boolean};
export type GroceryList = {blocks: GroceryBlock[]; warnings: string[]};

export const CORE_ROLES = ['Frontend', 'Backend', 'Design', 'Integration', 'QA', 'Cybersecurity', 'DevOps', 'Maintenance'];
export const SYSTEM_ROLES = ['Curator', 'Manager', 'Librarian']; // they run the factory; never planned as blocks
const VALIDATION = ['QA', 'Cybersecurity'];

// Common near-misses → the real role. Anything else unknown is kept but flagged.
const ALIASES: Record<string, string> = {
  'ui': 'Frontend', 'ux': 'Design', 'ui/ux': 'Design', 'ui ux': 'Design', 'front end': 'Frontend', 'front-end': 'Frontend', 'web': 'Frontend', 'client': 'Frontend',
  'back end': 'Backend', 'back-end': 'Backend', 'api': 'Backend', 'server': 'Backend', 'database': 'Backend', 'db': 'Backend', 'data': 'Backend', 'data & storage': 'Backend',
  'designer': 'Design', 'graphics': 'Design', 'branding': 'Design',
  'integrations': 'Integration', 'payments': 'Integration', 'payment integration': 'Integration', 'notifications': 'Integration', 'third-party': 'Integration',
  'testing': 'QA', 'tester': 'QA', 'qa & testing': 'QA', 'qa and testing': 'QA', 'quality assurance': 'QA', 'quality': 'QA',
  'security': 'Cybersecurity', 'cyber security': 'Cybersecurity', 'appsec': 'Cybersecurity',
  'deployment': 'DevOps', 'infrastructure': 'DevOps', 'ops': 'DevOps', 'hosting': 'DevOps', 'ci/cd': 'DevOps',
  'support': 'Maintenance', 'upkeep': 'Maintenance',
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function normalizeRole(raw: string, allowed: string[]): {role: string; known: boolean} {
  const clean = raw.trim().replace(/\s+/g, ' ');
  const exact = allowed.find(r => r.toLowerCase() === clean.toLowerCase());
  if (exact) return {role: exact, known: true};
  const alias = ALIASES[clean.toLowerCase()];
  const mapped = alias && allowed.find(r => r.toLowerCase() === alias.toLowerCase());
  return mapped ? {role: mapped, known: true} : {role: clean.slice(0, 60), known: false};
}

// Which checks a project needs. A model security review only when there is something worth attacking (sign-in, money,
// personal data, uploads, several users); a model QA review only when there is a server to get wrong. The free checks
// (project, contract and money-route checks) run on every project either way.
// Money that changes hands in the real world (cash, GCash at the counter, a local utang ledger) is only recorded, so it is
// not on this list: a personal app that runs on this computer has nothing to attack. Risk means people signing in,
// online payments, uploads or other people's personal data. (Shipping to the internet asks for a review then.)
const RISK = /\b(log ?in|sign ?(in|up)|accounts?|passwords?|auth\w*|stripe|paymongo|xendit|paypal|online payments?|card payments?|online checkout|subscriptions?|uploads?|phone numbers?|emails? addresses|personal data|members?|multi-?user|several users|public)\b/i;
const SERVER = /\b(server|api|database|backend|express|sqlite|postgres|mysql|endpoint)\b/i;
const ASKS_OPS = /\b(docker\w*|deploy\w*|hosting|ci\/cd|kubernetes)\b/i, ASKS_UPKEEP = /\b(backups?|maintenance|monitoring|upkeep)\b/i;
export const needsSecurity = (text: string) => RISK.test(text);
export type PlanOptions = {brief?: string; kitBlocks?: string; builder?: boolean};

export function parseGroceryList(text: string, allowed: string[], opts: PlanOptions = {}): GroceryList {
  const blocks: GroceryBlock[] = [];
  const warnings: string[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    // RAG templates write headers as Markdown headings ("## [Frontend] auth"); same meaning.
    const line = raw.trim().replace(/^#{1,6}\s+(?=\[)/, '');
    if (!line) continue;
    const header = /^\[([^\]]+)\]\s*[:(|-]?\s*([^)]*?)\)?\s*$/.exec(line);
    if (header) {
      const {role, known} = normalizeRole(header[1], allowed);
      if (SYSTEM_ROLES.some(r => r.toLowerCase() === role.toLowerCase())) { warnings.push(`[${header[1]}] is a factory role, not work to plan; its items were skipped.`); blocks.push({role, category: '', items: [], known: false}); continue; }
      if (!known) warnings.push(`[${header[1]}] isn't one of your roles; it will use a General model and no nametag.`);
      else if (header[1].trim().toLowerCase() !== role.toLowerCase()) warnings.push(`[${header[1]}] was read as [${role}].`);
      blocks.push({role, category: slug(header[2] || '') || 'general', items: [], known});
      continue;
    }
    const item = /^(?:[-*•]|\d+[.)])\s*(.+)$/.exec(line);
    const current = blocks[blocks.length - 1];
    if (!item || !current) continue; // stray text outside the list is ignored
    if (SYSTEM_ROLES.some(r => r.toLowerCase() === current.role.toLowerCase())) continue;
    const [name, ...rest] = item[1].split(/\s*:\s+|\s+[—–]\s+/);
    if (name.trim()) current.items.push({name: name.trim().slice(0, 120), detail: rest.join(': ').trim().slice(0, 600)});
  }
  const work = blocks.filter(b => b.items.length && !SYSTEM_ROLES.some(r => r.toLowerCase() === b.role.toLowerCase()));
  if (opts.brief !== undefined) {
    const all = `${opts.brief}
${text}`;
    // A matching kit (kit/pos ...) brings a proven, short block plan: it replaces the Curator's builder blocks.
    if (opts.kitBlocks) {
      const kit = parseGroceryList(opts.kitBlocks, allowed).blocks.filter(b => !VALIDATION.includes(b.role) && b.role.toLowerCase() !== 'manager');
      if (kit.length) { work.splice(0, work.length, ...kit, ...work.filter(b => VALIDATION.includes(b.role))); warnings.push(opts.builder ? 'Planned from a ready-made kit: SNOW writes its pages and server, the Builder adapts them.' : 'Planned from a ready-made kit: one block for the server and one for the pages.'); }
    }
    for (let i = work.length - 1; i >= 0; i--) {
      const role = work[i].role.toLowerCase();
      if ((role === 'devops' && !ASKS_OPS.test(opts.brief)) || (role === 'maintenance' && !ASKS_UPKEEP.test(opts.brief))) { warnings.push(`Skipped [${work[i].role}]: the brief does not ask for it; SNOW writes the README and how to run it.`); work.splice(i, 1); }
    }
    const server = work.some(b => ['backend', 'integration'].includes(b.role.toLowerCase())) || SERVER.test(all);
    const risky = needsSecurity(all);
    for (let i = work.length - 1; i >= 0; i--) {
      if (work[i].role === 'Cybersecurity' && !risky) { warnings.push('Skipped the security review: no sign-in, money, personal data or uploads in this project. The free checks still run.'); work.splice(i, 1); }
      else if (work[i].role === 'QA' && !server) { warnings.push('Skipped the QA model review: there is no server; the free checks still run.'); work.splice(i, 1); }
    }
    opts = {...opts, kitBlocks: undefined};
    (work as GroceryBlock[] & {skipChecks?: string[]}).skipChecks = [...(!risky ? ['Cybersecurity'] : []), ...(!server ? ['QA'] : [])];
  }
  // One Builder (lib/factory/builder.ts): the Manager plans, the Builder builds everything in phases, the Manager checks the
  // connections. No separate QA model review: the free checks and the connection check run on every project.
  if (opts.builder && work.some(b => BUILD_ROLES.includes(b.role.toLowerCase()))) {
    const build = work.filter(b => BUILD_ROLES.includes(b.role.toLowerCase()));
    const security = work.filter(b => b.role === 'Cybersecurity');
    return {blocks: [managerBlueprint(allowed), foldIntoBuilder(build, MANAGER_INTEGRATION_ITEMS), managerConnections(allowed), ...security], warnings};
  }
  // The Manager writes the blueprint first, and connects what the builders made before validation.
  if (work.some(b => ['frontend', 'design', 'backend', 'integration'].includes(b.role.toLowerCase()))) {
    const firstCheck = work.findIndex(b => VALIDATION.includes(b.role));
    work.splice(firstCheck < 0 ? work.length : firstCheck, 0, managerIntegration(allowed));
    work.unshift(managerBlueprint(allowed));
  }
  // The spec always ends with validation; add it if the Curator left it out.
  const skip = (work as GroceryBlock[] & {skipChecks?: string[]}).skipChecks || [];
  for (const role of VALIDATION) {
    if (work.some(b => b.role === role) || skip.includes(role)) continue;
    const name = allowed.find(r => r.toLowerCase() === role.toLowerCase()) || role;
    work.push({role: name, category: 'validation', known: true, items: [{name: role === 'QA' ? 'review every item above' : 'security review', detail: role === 'QA' ? 'Check each grocery item was delivered, files link together, the blueprint (blueprint.json) was followed, and nothing in the brief is missing.' : 'Check auth, data handling, secrets and inputs for vulnerabilities.'}]});
  }
  return {blocks: orderBlocks(work), warnings};
}

// Build order, enforced here instead of trusting the Curator: blueprint, design, data and API, outside
// services, screens, anything else, then ops, the Manager's integration, and finally QA and security.
// Blocks of the same role keep the order the Curator gave them.
const PHASE: Record<string, number> = {design: 1, backend: 2, integration: 3, frontend: 4, devops: 6, maintenance: 6, qa: 8, cybersecurity: 9};
const phase = (b: GroceryBlock) => b.category === 'blueprint' ? 0 : b.role.toLowerCase() === 'manager' ? 7 : PHASE[b.role.toLowerCase()] ?? 5;
export const orderBlocks = (blocks: GroceryBlock[]) => blocks.map((b, i) => ({b, i})).sort((x, y) => phase(x.b) - phase(y.b) || x.i - y.i).map(x => x.b);

// The Manager's integration step: turn separately built pieces into one working app.
export const MANAGER_INTEGRATION_ITEMS: GroceryItem[] = [
  {name: 'shared navigation', detail: 'one header with links to every page, identical on every page. If SNOW already added js/snow-nav.js, keep it and add any new page to its list instead of building a second header'},
  {name: 'wire styles and scripts', detail: 'every page loads the shared stylesheets and each script it uses; no script file is left unused'},
  {name: 'fix links', detail: 'relative links only (no leading slash); every link points at a real file; create any page that is linked but missing'},
  {name: 'one design', detail: 'apply the design tokens everywhere and remove one-off inline styles so all pages look like one product'},
  {name: 'connect frontend to backend', detail: 'forms and fetch calls use the backend endpoints with matching paths and fields; note any endpoint that is missing'},
  {name: 'how to run it', detail: 'README.md at the root: how to open the pages and how to start the backend'},
];
export const managerIntegration = (allowed: string[] = []): GroceryBlock => ({
  role: allowed.find(r => r.toLowerCase() === 'manager') || 'Manager', category: 'integration', known: true, items: MANAGER_INTEGRATION_ITEMS.map(i => ({...i})),
});

// The blueprint: the written agreement every agent builds to. Its format is checked by code (lib/factory/contract-check.ts).
export const MANAGER_BLUEPRINT_ITEMS: GroceryItem[] = [
  {name: 'blueprint.json', detail: 'machine-readable agreement: every page (file, owner role, scripts it loads, API calls it makes), every API endpoint (method, path, owner, request fields, response fields), data tables, design files, and which role owns which files'},
  {name: 'BLUEPRINT.md', detail: 'the same agreement in short readable form: one line per page, endpoint and table, plus the chosen stack and naming rules'},
];
export const managerBlueprint = (allowed: string[] = []): GroceryBlock => ({
  role: allowed.find(r => r.toLowerCase() === 'manager') || 'Manager', category: 'blueprint', known: true, items: MANAGER_BLUEPRINT_ITEMS.map(i => ({...i})),
});

// The Manager's connection check after the Builder: free, and a model is asked only when something is broken.
export const managerConnections = (allowed: string[] = []): GroceryBlock => ({
  role: allowed.find(r => r.toLowerCase() === 'manager') || 'Manager', category: 'connections', known: true,
  items: [{name: 'connection check', detail: 'every page call reaches a real server route with the same method; broken ones go back to the Builder'}],
});
const BUILD_ROLES = ['frontend', 'design', 'backend', 'integration', 'devops', 'maintenance'];

// Canonical text form (what the user sees and what is stored).
export const formatGroceryList = (blocks: GroceryBlock[]) =>
  blocks.map(b => [`[${b.role}]${b.category && b.category !== 'general' ? ` ${b.category}` : ''}`, ...b.items.map(i => `- ${i.name}${i.detail ? `: ${i.detail}` : ''}`)].join('\n')).join('\n');

// What the agent for one block is told to do.
export const blockDescriptor = (b: GroceryBlock) =>
  `${b.role} work${b.category && b.category !== 'general' ? ` (${b.category})` : ''}. Deliver every item below, in order:\n${b.items.map(i => `- ${i.name}${i.detail ? `: ${i.detail}` : ''}`).join('\n')}`;
