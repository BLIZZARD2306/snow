// The spec's revision loop: when QA or Cybersecurity fails, send the findings
// back to the agents responsible as fix-up blocks, then re-check. Bounded, so a
// project can't loop forever; after the last round it fails with diagnostics.

import type {CheckIssue} from './project-check';
import {MANAGER_INTEGRATION_ITEMS} from './grocery';

export const MAX_REVISION_ROUNDS = 2;

export type PlanBlock = {
  id: string; role: string; category: string; descriptor: string; status: string; instanceId: string;
  items?: {name: string; detail: string}[]; generation?: number; output?: string; verdict?: string; revisionRound?: number;
};

const FRONT = /\b(page|html|css|style|layout|link|nav|button|form|frontend|ui|screen|dashboard|login|signup|password|script|js\/)\b/i;
const BACK = /\b(server|api|endpoint|database|schema|sql|backend|session|hash|token|migration|route)\b/i;

export const revisionRounds = (blocks: PlanBlock[]) => Math.max(0, ...blocks.map(b => b.revisionRound || 0));

// Who should fix what: authors of flagged files first, then keywords in the findings.
export function planRevision(blocks: PlanBlock[], failedIndex: number, findings: string, issues: CheckIssue[]): PlanBlock[] {
  const round = revisionRounds(blocks) + 1;
  const failed = blocks[failedIndex];
  const roleOf = (instance?: string) => blocks.find(b => b.instanceId === instance)?.role;
  const byRole = new Map<string, {name: string; detail: string}[]>();
  const add = (role: string, item: {name: string; detail: string}) => { if (!byRole.has(role)) byRole.set(role, []); byRole.get(role)!.push(item); };

  for (const issue of issues) {
    const role = issue.role || roleOf(issue.author) || (/\.(html?|css|js)$/i.test(issue.file) ? 'Frontend' : 'Backend');
    if (['QA', 'Cybersecurity'].includes(role)) continue;
    add(role, {name: `${issue.file}: ${issue.problem}`, detail: issue.fix});
  }
  const lines = findings.split('\n').map(l => l.replace(/^[\s>*#-]*(\d+[.)])?\s*/, '').trim()).filter(l => l.length > 12 && !/^(pass|passed|summary|overall)\b/i.test(l)).slice(0, 12);
  for (const line of lines.length ? lines : [findings.slice(0, 400)]) {
    const roles = [FRONT.test(line) ? 'Frontend' : '', BACK.test(line) ? 'Backend' : ''].filter(Boolean);
    for (const role of roles.length ? roles : ['Frontend']) add(role, {name: `${failed.role} finding`, detail: line.slice(0, 500)});
  }

  const fixes: PlanBlock[] = [...byRole].map(([role, items]) => ({
    id: crypto.randomUUID(), role, category: 'revision', status: 'queued', generation: 1, revisionRound: round,
    instanceId: `${role.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-fix-${round}`,
    items: items.slice(0, 20),
    descriptor: `Revision round ${round}: ${failed.role} rejected the work. Fix every item below in the existing files (return the updated files with the same paths). Keep everything else working.\n${items.slice(0, 20).map(i => `- ${i.name}: ${i.detail}`).join('\n')}`,
  }));
  const recheck: PlanBlock = {
    ...failed, id: crypto.randomUUID(), status: 'queued', output: undefined, verdict: undefined, generation: 1, revisionRound: round,
    instanceId: `${failed.instanceId.replace(/-recheck-\d+$/, '')}-recheck-${round}`,
    descriptor: `Re-check after revision round ${round}. ${failed.descriptor}`,
  };
  const done: PlanBlock = {...failed, status: 'complete', verdict: 'changes requested'};
  // Projects planned before the Manager joined get one integration pass after the fixes.
  const integrate: PlanBlock[] = blocks.some(b => b.role.toLowerCase() === 'manager') ? [] : [{
    id: crypto.randomUUID(), role: 'Manager', category: 'integration', status: 'queued', generation: 1, revisionRound: round,
    instanceId: `manager-${String(round).padStart(2, '0')}`, items: MANAGER_INTEGRATION_ITEMS.map(i => ({...i})),
    descriptor: `Manager work (integration). Connect everything the agents built into one working app:\n${MANAGER_INTEGRATION_ITEMS.map(i => `- ${i.name}: ${i.detail}`).join('\n')}`,
  }];
  return [...blocks.slice(0, failedIndex), done, ...fixes, ...integrate, recheck, ...blocks.slice(failedIndex + 1)];
}
