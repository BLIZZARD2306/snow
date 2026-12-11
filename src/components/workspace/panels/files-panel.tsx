'use client';
import {useEffect, useState} from 'react';
import {Code2, Download, Eye, FileCode2, FolderPlus} from 'lucide-react';
import type {TextFile} from '@/lib/helpers/files-in-text';
import {buildPreview} from '@/lib/preview/preview';
import {makeZip} from '@/lib/helpers/zip';
import {downloadText} from '../chat/message-body';

// The right panel's Files tab: files from the current chat, previewed safely.
export default function FilesPanel({files, active, setActive, onSave, busy}: {
  files: TextFile[]; active: string | null; setActive: (name: string) => void;
  onSave: (files: TextFile[]) => void; busy: boolean;
}) {
  const file = files.find(f => f.name === active) || files[files.length - 1];
  const hasHtml = files.some(f => f.name.endsWith('.html'));
  const [mode, setMode] = useState<'preview' | 'code'>('preview');
  useEffect(() => { setMode(file?.name.endsWith('.html') ? 'preview' : 'code'); }, [file?.name]);

  if (!file) return <div className="wf-panel-body"><p className="wf-panel-note">Files from this chat show up here. Ask SNOW for a page, template or document and open it from the chat.</p></div>;

  const preview = mode === 'preview' && hasHtml ? buildPreview(files.map(f => ({path: f.name, content: f.content})), file.name.endsWith('.html') ? file.name : undefined) : null;
  const downloadAll = () => {
    const url = URL.createObjectURL(makeZip(files.map(f => ({path: f.name, content: f.content})), 'snow-files'));
    const link = Object.assign(document.createElement('a'), {href: url, download: 'snow-files.zip'});
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  return <div className="wf-panel-body wf-files-panel">
    {files.length > 1 ? <div className="wf-file-chips" role="tablist" aria-label="Files">{files.map(f =>
      <button key={f.name} role="tab" aria-selected={f.name === file.name} className={f.name === file.name ? 'active' : ''} onClick={() => setActive(f.name)}><FileCode2 size={12}/> {f.name}</button>)}</div> : null}
    <div className="wf-files-toolbar">
      <b className="wf-mono">{file.name}</b>
      {hasHtml ? <div className="wf-segmented" role="radiogroup" aria-label="View">
        <button role="radio" aria-checked={mode === 'preview'} className={mode === 'preview' ? 'active' : ''} onClick={() => setMode('preview')}><Eye size={13}/> Preview</button>
        <button role="radio" aria-checked={mode === 'code'} className={mode === 'code' ? 'active' : ''} onClick={() => setMode('code')}><Code2 size={13}/> Code</button>
      </div> : null}
    </div>
    {/* No allow-same-origin: generated code runs isolated from SNOW. */}
    {preview ? <iframe key={file.name} title={`Preview of ${file.name}`} sandbox="allow-scripts allow-forms allow-modals" srcDoc={preview}/>
      : <pre className="wf-result wf-files-code"><code>{file.content}</code></pre>}
    <div className="wf-files-actions">
      <button className="wf-secondary wf-small" onClick={() => downloadText(file.name, file.content)}><Download size={13}/> Download</button>
      {files.length > 1 ? <button className="wf-secondary wf-small" onClick={downloadAll}><Download size={13}/> All (.zip)</button> : null}
      <button className="wf-primary wf-small" disabled={busy} onClick={() => onSave(files)}><FolderPlus size={13}/> Save to Projects</button>
    </div>
  </div>;
}
