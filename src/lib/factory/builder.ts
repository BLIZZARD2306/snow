// The Builder: one agent (Gemini first, every other model only as a fallback) builds the whole app after the Manager's
// blueprint, in four phases that always run in order and stay separate: Design → Backend → Frontend → Connect.
// Each phase is one run of the same block. Between phases there is a checkpoint: the files are saved, the free checks
// run and the preview shows the work, so a mistake is caught at the phase where it happened, and only that phase is
// redone. In "review" mode (the default) the project pauses at every checkpoint; in "auto" mode it pauses only when a
// check fails. The person can leave a note for the Builder at any checkpoint; it is part of the next phase's task.
//
// The Builder keeps its memory across phases through the files it wrote and a short log of each phase (what it did,
// which model), not by re-sending a whole conversation, so a fallback model can pick up any phase.

export const PHASES = ['design', 'backend', 'frontend', 'connect'] as const;
export type Phase = typeof PHASES[number];
export const PHASE_LABEL: Record<Phase, string> = {design: 'Design', backend: 'Backend', frontend: 'Frontend', connect: 'Connect'};
// Which kind of work each phase is, for the parts of SNOW that pick files and templates by role.
export const PHASE_ROLE: Record<Phase, string> = {design: 'Design', backend: 'Backend', frontend: 'Frontend', connect: 'Manager'};
export const MAX_CONNECT_TURNS = 6;

export type PhaseLog = {phase: Phase; by: string; ms: number; tokens: number; summary: string; files: string[]; at: string};
export type Gate = {phase: Phase; next?: Phase; reason: string; problems: string[]; at: string};
// steps: the phases this block runs, in order (a change the person asked for runs only the phase it touches, then Connect).
export type BuilderBlock = {role: string; category?: string; phase?: Phase; steps?: Phase[]; turn?: number; review?: boolean; notes?: {text: string; at: string; phase: Phase}[];
  phases?: PhaseLog[]; gate?: Gate; items?: {name: string; detail: string}[]};

export const isBuilder = (b: {role: string}) => b.role.toLowerCase() === 'builder';
export const phaseOf = (b: BuilderBlock): Phase => (PHASES as readonly string[]).includes(b.phase || '') ? b.phase as Phase : b.steps?.[0] || 'design';
export const nextPhase = (p: Phase, steps?: Phase[]): Phase | undefined => steps?.length ? steps[steps.indexOf(p) + 1] : PHASES[PHASES.indexOf(p) + 1];

// Builder items are written "Backend · seed: ..." so each lands in its phase.
const ROLE_PHASE: Record<string, Phase> = {design: 'design', backend: 'backend', integration: 'backend', devops: 'backend', frontend: 'frontend', manager: 'connect', maintenance: 'connect', connect: 'connect'};
export function itemPhase(name: string): Phase {
  const head = name.split(' · ')[0].trim().toLowerCase();
  return ROLE_PHASE[head] || 'frontend';
}
export const stripPhase = (name: string) => name.includes(' · ') ? name.split(' · ').slice(1).join(' · ') : name;
export const phaseItems = (b: BuilderBlock, p: Phase) => (b.items || []).filter(i => itemPhase(i.name) === p).map(i => ({name: stripPhase(i.name), detail: i.detail}));

const DO: Record<Phase, string> = {
  design: 'Phase 1 of 4, Design. Give this app a look of its own, chosen for this business and its customers: return brand.json with nav, density, cards, header, logo {shape, text}, layouts {page file: layout} and categories {category: icon}, using only the options in brandChoices, plus why (one sentence). Do not repeat any of recentLooks: this person has seen those. The blueprint names the style and SNOW draws everything from your choices, so write no CSS and no pages; describe in DESIGN.md (short) the look of any page that has no template.',
  backend: 'Phase 2 of 4, Backend. Build the server and its data: every endpoint in the blueprint, real storage, input checks and JSON errors. When SNOW already wrote a server from a kit, change it only with edits and write the data this business needs (server/seed.json). Use only Node built-ins and the packages in lib/node-packages. Do not write pages yet.',
  frontend: 'Phase 3 of 4, Frontend. Build every page. Pages SNOW wrote from templates change only with edits; write the pages that have no template yourself. Each page calls the endpoints you built in phase 2, with the same paths, methods and fields; use the shelf libraries (charts, scanning, PDFs, CSV) instead of hand-writing them.',
  connect: 'Phase 4 of 4, Connect. You built every part of this app, so connect it: every page call reaches a server route with the same method and fields, every link and script works, and README.md says how to run it. Fix every problem in connectionCheck and projectCheck. Return done: true when nothing is left.',
};

// The task for one phase: what to do, the plan items for it, what earlier phases did, and the person's notes.
export function phaseTask(b: BuilderBlock, p: Phase, problems: string[] = []) {
  const items = phaseItems(b, p);
  const log = (b.phases || []).map(l => `- ${PHASE_LABEL[l.phase]}: ${l.summary.slice(0, 400)}`);
  // Every note counts for every phase after it was written (a note about payments matters to the server and the pages).
  const notes = (b.notes || []).map(n => `- ${n.text}`);
  return [
    `You are the Builder: you build this whole app yourself, one phase at a time. ${DO[p]}`,
    items.length ? `Plan items for this phase:\n${items.map(i => `- ${i.name}${i.detail ? `: ${i.detail}` : ''}`).join('\n')}` : '',
    log.length ? `What you already did in earlier phases:\n${log.join('\n')}` : '',
    notes.length ? `Notes from the person reviewing your work (do these):\n${notes.join('\n')}` : '',
    problems.length ? `Problems to fix now:\n${problems.slice(0, 20).map(x => `- ${x}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

// The Builder's plan: every build block of the Curator's (or the kit's) list folded into one, each item tagged with its
// phase, plus the connect items the Manager's integration step used to have.
export function foldIntoBuilder<B extends {role: string; category: string; items: {name: string; detail: string}[]; known: boolean}>(blocks: B[], connectItems: {name: string; detail: string}[]): B {
  const items = blocks.flatMap(b => b.items.map(i => ({name: `${PHASE_LABEL[ROLE_PHASE[b.role.toLowerCase()] || 'frontend']} · ${i.name}`, detail: i.detail})));
  return {...blocks[0], role: 'Builder', category: 'app', known: true, items: [...items, ...connectItems.map(i => ({name: `Connect · ${i.name}`, detail: i.detail}))]};
}
