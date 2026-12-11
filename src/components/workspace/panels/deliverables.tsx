'use client';
import {useEffect, useRef, useState} from 'react';
import {AlertTriangle, Check, Download, Eye, FolderOpen, RotateCcw, Wrench, X} from 'lucide-react';
import Modal from '../modals/modal';
import {makeZip} from '@/lib/helpers/zip';
import {buildPreview} from '@/lib/preview/preview';
import type {PreviewDb} from '@/lib/preview/preview-db';
import {resolveLink} from '@/lib/preview/preview-nav';
import {timeAgo} from '@/lib/helpers/model-types';
import FileTree from './file-tree';
import type {CheckIssue} from '@/lib/factory/project-check';
import {checkProjectFull} from '@/lib/factory/contract-check';
import SetupPanel, {type Connector} from './setup-panel';
import ShipPanel from './ship-panel';
import ActivityLog from './activity-log';

type FileRow = {path: string; size: number; role: string; instance_id: string; updated_at: string; content?: string};
type Project = {id: string; title: string; status: string; revision: number; blocks: {status: string; role?: string}[]};

const sizeLabel = (n: number) => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';

async function getFiles(projectId: string, all = false): Promise<FileRow[]> {
  const response = await fetch(`/api/files?project=${encodeURIComponent(projectId)}${all ? '&all=1' : ''}`);
  const data = await response.json() as {files?: FileRow[]; error?: string};
  if (!response.ok) throw Error(data.error || 'Could not load files');
  return data.files || [];
}

export default function Deliverables({project, busy, onRerun, onAssemble, onAddReview, connector}: {project: Project; busy: boolean; onRerun: () => void; onAssemble: () => void; onAddReview?: () => void; connector?: Connector}) {
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<FileRow | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // The preview shows one page at a time; clicking a link inside it, or using the picker, switches page.
  const [previewFiles, setPreviewFiles] = useState<{path: string; content: string}[]>([]);
  const [previewPage, setPreviewPage] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  // The preview's demo database (lib/preview/preview-db.ts): the pages send every change here, and the next page starts from it.
  const previewDb = useRef<PreviewDb | null>(null);
  const showPage = (path: string, list = previewFiles) => { setPreviewPage(path); setPreview(buildPreview(list, path, previewDb.current) ?? ''); };
  useEffect(() => {
    if (preview === null) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.snowPreviewDb && typeof event.data.snowPreviewDb === 'object') { previewDb.current = event.data.snowPreviewDb; return; }
      if (typeof event.data?.snowPreviewGo !== 'string') return;
      const target = resolveLink(previewPage, event.data.snowPreviewGo);
      if (previewFiles.some(f => f.path === target && /\.html?$/i.test(f.path))) showPage(target);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, previewPage, previewFiles]);
  const [working, setWorking] = useState(false);
  const [issues, setIssues] = useState<CheckIssue[] | null>(null);
  const done = project.blocks.filter(b => b.status === 'complete').length;

  // Reload whenever the project changes (each finished block bumps the revision).
  useEffect(() => {
    let live = true;
    // The free project check reads every file's content (no model involved).
    // The template Check lists (synced design templates) let the project check confirm each page kept its template's structure.
    const checks = fetch('/api/templates').then(r => r.json() as Promise<{templates?: {name: string; check: string[]}[]}>)
      .then(d => Object.fromEntries((d.templates || []).map(t => [t.name, t.check]))).catch(() => undefined);
    Promise.all([getFiles(project.id, true), checks]).then(([list, templateChecks]) => { if (live) { setFiles(list); setError(''); setIssues(checkProjectFull(list.map(f => ({path: f.path, content: f.content || '', instance_id: f.instance_id})), templateChecks)); } }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [project.id, project.revision]);

  async function open(file: FileRow) {
    const response = await fetch(`/api/files?project=${encodeURIComponent(project.id)}&path=${encodeURIComponent(file.path)}`);
    const data = await response.json() as {file?: FileRow};
    if (data.file) setViewing(data.file);
  }
  async function download() {
    setWorking(true);
    try {
      const all = await getFiles(project.id, true);
      const url = URL.createObjectURL(makeZip(all.map(f => ({path: f.path, content: f.content || ''})), slug(project.title)));
      const link = Object.assign(document.createElement('a'), {href: url, download: `${slug(project.title)}.zip`});
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { setError(e instanceof Error ? e.message : 'Download failed'); }
    finally { setWorking(false); }
  }
  async function showPreview() {
    setWorking(true);
    try {
      const list = (await getFiles(project.id, true)).map(f => ({path: f.path, content: f.content || ''}));
      const entry = list.find(f => f.path === 'index.html')?.path || list.find(f => /\.html?$/i.test(f.path))?.path || '';
      previewDb.current = null; // each time the preview opens, the demo data starts from the project's seed again
      setPreviewFiles(list); setPreviewPage(entry);
      setPreview(buildPreview(list, entry) ?? '<p style="font-family:sans-serif;padding:24px">No HTML page in this project yet.</p>');
    }
    finally { setWorking(false); }
  }

  const hasHtml = !!files?.some(f => f.path.endsWith('.html'));
  const finishedEmpty = files !== null && !files.length && project.status === 'complete';

  return <section className="wf-card wf-deliverables" id="wf-deliverables">
    <div className="wf-card-heading">
      <h2><FolderOpen size={17}/> Deliverables</h2>
      <span>{files ? `${files.length} ${files.length === 1 ? 'file' : 'files'}` : 'Loading…'}</span>
    </div>

    {error ? <p className="wf-warning">{error}</p> : null}

    {finishedEmpty ? <div className="wf-deliverables-empty bad">
      <AlertTriangle size={18}/>
      <div><b>Finished, but no files were made.</b><span>The agents wrote descriptions only. This project ran before agents could deliver real files. Re-run it to build them; each block will now produce actual code and documents.</span></div>
      <button className="wf-primary wf-small" disabled={busy} onClick={onRerun}><RotateCcw size={13}/> Re-run to build files</button>
    </div> : null}

    {files && !files.length && !finishedEmpty ? <p className="wf-deliverables-note">{done ? 'No files yet. ' : ''}Files appear here as each agent finishes. You’ll get a notification when the project is done.</p> : null}

    {files?.length ? <>
      <div className="wf-actions wf-deliverables-actions">
        {hasHtml ? <button className="wf-primary" disabled={working} onClick={() => void showPreview()}><Eye size={14}/> Preview</button> : null}
        <button className={hasHtml ? 'wf-secondary' : 'wf-primary'} disabled={working} onClick={() => void download()}><Download size={14}/> Download all (.zip)</button>
        <ActivityLog project={project}/>
        <span className="wf-help wf-progress">{project.status === 'complete' ? 'Project complete' : `${done} / ${project.blocks.length} blocks done`}</span>
        <ShipPanel project={project} files={files} reviewed={project.blocks.some(b => b.role === 'Cybersecurity' && b.status === 'complete')} onAddReview={onAddReview}/>
      </div>
      {project.status === 'complete' ? <SetupPanel project={project} files={files.map(f => ({path: f.path, content: f.content || ''}))} connector={connector}/> : null}
      <FileTree files={files} onOpen={file => void open(file as FileRow)} meta={file => `${sizeLabel(file.size)} · ${file.role} · ${timeAgo(file.updated_at || '')}`}/>
      {issues ? <details className={`wf-check ${issues.length ? 'bad' : 'ok'}`} open={issues.length > 0 && issues.length <= 8}>
        <summary>{issues.length ? <><AlertTriangle size={14}/> Project check: {issues.length} {issues.length === 1 ? 'problem' : 'problems'} connecting the files</> : <><Check size={14}/> Project check: all files connected</>}</summary>
        {issues.length ? <ul>{issues.map((issue, i) => <li key={i}><span className="wf-mono">{issue.file}</span> {issue.problem}<small>Fix: {issue.fix}{issue.author ? ` · made by ${issue.author}` : ''}</small></li>)}</ul> : null}
        {issues.length ? <p className="wf-deliverables-note">The Manager's integration step and QA see this list; "Send back for fixes" hands it to the responsible agents.</p> : null}
      </details> : null}
      {project.status !== 'running' ? <div className="wf-assemble"><button className="wf-secondary wf-small" disabled={busy} onClick={onAssemble}><Wrench size={13}/> Connect and tidy files</button><span className="wf-help">Free, no AI: adds base styles and one shared navigation, links every page to the shared styles, fixes absolute links, and marks module scripts.</span></div> : null}
      <p className="wf-deliverables-note">The preview shows the web pages. To use the whole app with its server, install and run it on your computer{project.status === 'complete' ? ' (above)' : ' once the project is complete'}.</p>
    </> : null}

    {viewing ? <Modal label={viewing.path} className="wf-modal wf-file-modal" onClose={() => setViewing(null)}>
      <div className="wf-modal-head"><div><small>{viewing.role} · {viewing.instance_id}</small><h2 className="wf-mono">{viewing.path}</h2></div><button className="wf-icon" onClick={() => setViewing(null)} aria-label="Close"><X size={18}/></button></div>
      <pre className="wf-result wf-file-content">{viewing.content}</pre>
    </Modal> : null}

    {preview !== null ? <Modal label={`Preview of ${project.title}`} className="wf-page-modal wf-preview-modal" closeButton onClose={() => setPreview(null)}>
      <div className="wf-preview-bar"><Eye size={14}/> <b>{project.title}</b>
        {previewFiles.filter(f => /\.html?$/i.test(f.path)).length > 1 ? <select className="wf-preview-pages" aria-label="Page" value={previewPage} onChange={event => showPage(event.target.value)}>
          {previewFiles.filter(f => /\.html?$/i.test(f.path)).map(f => <option key={f.path} value={f.path}>{f.path}</option>)}
        </select> : null}
        <span>Sandboxed preview — the page can’t reach your SNOW account.</span></div>
      {/* No allow-same-origin: generated code runs isolated from SNOW. */}
      <iframe ref={frame} title={`Preview of ${project.title}`} sandbox="allow-scripts allow-forms allow-modals" srcDoc={preview}/>
    </Modal> : null}
  </section>;
}
