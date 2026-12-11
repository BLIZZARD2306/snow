// The agentic loop (spec diagram): an error is spotted in an agent's output →
// the Manager decides "revision needed?" → yes: back to that agent / no: dismiss
// and continue. The Manager reflects on its own decision in the same call, and
// both the agent and the Manager keep lessons from it (agents/core/lessons.ts).

import {runAgent} from './agent';
import {addLesson} from './lessons';
import type {CheckIssue} from '@/lib/factory/project-check';
import type {PlanBlock} from '@/lib/factory/revision';

// The loop may run this many Manager reviews per project, so free quotas last.
export const MAX_LOOP_REVIEWS = 8;

export type IssueKind = 'template' | 'contract-call' | 'contract-missing' | 'leading-slash' | 'missing-file' | 'missing-css' | 'orphan-page' | 'unused-script' | 'other';
export function issueKind(issue: CheckIssue): IssueKind {
  if (/template requires/.test(issue.problem)) return 'template';
  if (/isn't in the blueprint/.test(issue.problem)) return 'contract-call';
  if (/blueprint/.test(issue.problem)) return 'contract-missing';
  if (/leading slash/.test(issue.problem)) return 'leading-slash';
  if (/doesn't exist/.test(issue.problem)) return 'missing-file';
  if (/shared stylesheet/.test(issue.problem)) return 'missing-css';
  if (/no other page links/.test(issue.problem)) return 'orphan-page';
  if (/no page loads this script/.test(issue.problem)) return 'unused-script';
  return 'other';
}
// Real errors start the loop right away. Orphan pages and unused scripts are normal
// mismatches mid-build; the Manager's integration step and QA deal with those.
export const isError = (issue: CheckIssue) => ['leading-slash', 'missing-file', 'missing-css', 'contract-call'].includes(issueKind(issue));
export const issueKey = (issue: CheckIssue) => `${issue.file}|${issue.problem}`;
// QA or Cybersecurity findings marked high or critical ("## High", "High severity", "Severity: critical") always go back
// for fixes, whatever the Manager decides: a dismissal there ships the problem.
export const hasBlockingFindings = (text: string) =>
  /(^|\n)\s*#{1,6}\s*(critical|high)\b|\b(critical|high)[\s-]+(severity|risk|priority)\b|\bseverity\W{0,4}(critical|high)\b/i.test(text);

const KIND_LESSON: Record<IssueKind, string> = {
  'template': 'A page built from a design template must keep that structure (fields, ids, classes); remake it from the template instead of improvising.',
  'contract-call': 'A call to an endpoint that is not in the blueprint breaks the app; send it back so the call matches the blueprint or the Backend adds the endpoint.',
  'contract-missing': 'Pages, scripts and endpoints the blueprint promises must exist; a missing one is a real gap, not a detail to dismiss.',
  'leading-slash': 'Links with a leading slash break when the files are opened directly; send them back instead of dismissing them.',
  'missing-file': 'A link to a file that does not exist stays broken unless someone is assigned to create it; revise it or make sure a later block owns it.',
  'missing-css': 'A page without the shared stylesheet makes the app look like separate sites; this needs a revision, not a dismissal.',
  'orphan-page': 'Pages nothing links to stay unreachable unless the integration step adds them to the navigation.',
  'unused-script': 'Scripts no page loads never run; make sure each one is wired into a page.',
  'other': 'Problems dismissed mid-build were still there at QA; revise real errors when they are first spotted.',
};

export type Review = {decision: 'revise' | 'dismiss'; reason: string; fixes: {name: string; detail: string}[]; by: 'Manager' | 'rules'; model?: string; changedMind?: boolean};
type ReviewAnswer = {first?: string; challenge?: string; decision?: string; reason?: string; fixes?: {item?: string; detail?: string}[]; agentLesson?: string; managerLesson?: string};

// Without a working Manager model: revise real errors in the agent's own files, dismiss the rest.
function byRules(issues: CheckIssue[], findings?: string): Review {
  const errors = issues.filter(isError);
  if (findings !== undefined) return {decision: 'revise', reason: 'Manager model unavailable, so QA findings are sent back by default.', fixes: [], by: 'rules'};
  return errors.length
    ? {decision: 'revise', reason: `Manager model unavailable; ${errors.length} broken ${errors.length === 1 ? 'link or style' : 'links or styles'} sent back by rule.`, fixes: errors.slice(0, 12).map(i => ({name: `${i.file}: ${i.problem}`, detail: i.fix})), by: 'rules'}
    : {decision: 'dismiss', reason: 'Manager model unavailable; only normal mid-build mismatches, continuing.', fixes: [], by: 'rules'};
}

export async function managerReview(owner: string, projectId: string, input: {
  agentRole: string; instanceId: string; task: string; output: string; issues: CheckIssue[]; findings?: string; remaining: string[]; groceryList?: string; lessonRoles?: string[];
}): Promise<Review> {
  const prompt = JSON.stringify({
    agent: `${input.agentRole} (${input.instanceId})`, task: input.task.slice(0, 3000), agentOutput: input.output.slice(0, 4000),
    spotted: input.findings !== undefined ? {by: input.agentRole, findings: input.findings.slice(0, 8000)} : {by: 'project check', problems: input.issues.slice(0, 30).map(i => `${i.file}: ${i.problem} → ${i.fix}`)},
    stillToBuild: input.remaining, groceryList: input.groceryList?.slice(0, 6000),
  });
  try {
    const {data, model} = await runAgent<ReviewAnswer>({owner, role: 'Manager', mode: 'review', input: prompt,
      accept: d => d.decision === 'revise' || d.decision === 'dismiss' ? null : 'decision must be revise or dismiss'});
    const decision = data.decision as Review['decision'];
    const fixes = (Array.isArray(data.fixes) ? data.fixes : []).filter(f => f && typeof f.item === 'string').slice(0, 12).map(f => ({name: String(f.item).slice(0, 120), detail: String(f.detail || '').slice(0, 600)}));
    const changedMind = !!data.first && data.first !== decision;
    // Self-reflection is kept: the agent learns from being sent back, the Manager from changing its mind.
    if (decision === 'revise' && data.agentLesson) for (const role of input.lessonRoles || [input.agentRole]) await addLesson(owner, role, data.agentLesson, `${input.instanceId} sent back`, projectId);
    if (changedMind && data.managerLesson) await addLesson(owner, 'Manager', data.managerLesson, `self-reflection on ${input.instanceId}`, projectId);
    return {decision, reason: String(data.reason || '').slice(0, 300) || (decision === 'revise' ? 'Needs fixes.' : 'Fine for now.'), fixes, by: 'Manager', model: model.model, changedMind};
  } catch {
    return byRules(input.issues, input.findings);
  }
}

// "Yes, revision needed": the same agent gets its work back right away.
export function errorFixBlock(active: PlanBlock, review: Review, issues: CheckIssue[]): PlanBlock {
  const items = review.fixes.length ? review.fixes : issues.filter(isError).slice(0, 12).map(i => ({name: `${i.file}: ${i.problem}`, detail: i.fix}));
  return {
    id: crypto.randomUUID(), role: active.role, category: 'error-fix', status: 'queued', generation: 1,
    instanceId: `${active.instanceId}-fix`, items,
    descriptor: `The Manager sent your work back (${review.reason}). Fix every item below in the existing files and return the updated files with the same paths. Keep everything else working.\n${items.map(i => `- ${i.name}: ${i.detail}`).join('\n')}`,
  };
}

// Outcome reflection (free): problems the Manager dismissed that are still there when QA fails
// become Manager lessons, so it stops waving the same kind of problem through.
export async function reflectOnDismissals(owner: string, projectId: string, dismissed: string[], stillThere: CheckIssue[]) {
  const wrong = stillThere.filter(i => dismissed.includes(issueKey(i)));
  for (const kind of new Set(wrong.map(issueKind))) await addLesson(owner, 'Manager', KIND_LESSON[kind], 'dismissed, still broken at QA', projectId);
  return wrong.length;
}
