'use client';
import {Fragment, useState, type ReactNode} from 'react';
import {Bot, Check, Copy, Download, Eye, FileCode2, PanelRight} from 'lucide-react';
import {splitFiles, type TextFile} from '@/lib/helpers/files-in-text';
import {IMAGE_TOKEN} from '@/lib/helpers/attachments';
import QuestionCard from './question-card';

// Renders a chat message: light Markdown for text, and file cards for code.
// Built from React nodes (no innerHTML), so model output can't inject markup.

export function downloadText(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], {type: 'text/plain;charset=utf-8'}));
  const link = Object.assign(document.createElement('a'), {href: url, download: name.split('/').pop() || name});
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const sizeLabel = (n: number) => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`\n]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0, i = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**')) out.push(<strong key={`${key}-${i++}`}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) out.push(<code key={`${key}-${i++}`}>{token.slice(1, -1)}</code>);
    else out.push(<a key={`${key}-${i++}`} href={m[2]} target="_blank" rel="noopener noreferrer">{token.slice(1, token.indexOf(']'))}</a>);
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// `soft` joins wrapped lines into one paragraph (standard Markdown, used for
// nametag previews); chat keeps the user's own line breaks.
export function Markdown({text, soft = false}: {text: string; soft?: boolean}) {
  // A heading line starts its own block, even when text follows directly under it.
  const blocks = text.trim().split(/\n{2,}/).flatMap(block => block.split(/\n(?=#{1,4}\s)/)).flatMap(block => {
    const [first, ...rest] = block.split('\n');
    return /^#{1,4}\s/.test(first) && rest.length ? [first, rest.join('\n')] : [block];
  });
  return <>{blocks.map((block, b) => {
    // Indented lines continue the list item above them.
    const lines = block.split('\n').reduce<string[]>((out, line) => {
      if (out.length && /^\s{2,}\S/.test(line) && /^\s*([-*•]|\d+[.)])\s+/.test(out[out.length - 1])) out[out.length - 1] += ` ${line.trim()}`;
      else if (soft && out.length && line.trim() && !/^\s*([-*•]|\d+[.)])\s+/.test(line) && !/^\s*([-*•]|\d+[.)])\s+/.test(out[out.length - 1])) out[out.length - 1] += ` ${line.trim()}`;
      else out.push(line);
      return out;
    }, []);
    const heading = /^(#{1,4})\s+(.*)$/.exec(lines[0]);
    if (heading && lines.length === 1) return <p key={b} className={`wf-md-heading h${heading[1].length}`}>{inline(heading[2], `h${b}`)}</p>;
    // A list, optionally introduced by a line such as "To use this:".
    const isItem = (l: string) => /^\s*([-*•]|\d+[.)])\s+/.test(l);
    const start = lines.findIndex(isItem);
    if (start >= 0 && lines.slice(start).every(isItem)) {
      const ordered = /^\s*\d/.test(lines[start]);
      const items = lines.slice(start).map((l, i) => <li key={i}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''), `l${b}-${i}`)}</li>);
      return <Fragment key={b}>
        {start ? <p>{lines.slice(0, start).map((l, i) => <Fragment key={i}>{i ? <br/> : null}{inline(l, `i${b}-${i}`)}</Fragment>)}</p> : null}
        {ordered ? <ol>{items}</ol> : <ul>{items}</ul>}
      </Fragment>;
    }
    return <p key={b}>{lines.map((l, i) => <Fragment key={i}>{i ? <br/> : null}{inline(l, `p${b}-${i}`)}</Fragment>)}</p>;
  })}</>;
}

function Snippet({file}: {file: TextFile}) {
  const [copied, setCopied] = useState(false);
  return <div className="wf-snippet">
    <pre><code>{file.content}</code></pre>
    <button className="wf-icon" aria-label="Copy" title="Copy" onClick={() => { void navigator.clipboard?.writeText(file.content); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check size={14}/> : <Copy size={14}/>}</button>
  </div>;
}

export function FileCard({file, onOpen}: {file: TextFile; onOpen: (file: TextFile) => void}) {
  const lines = file.content.split('\n').length;
  return <div className="wf-file-card">
    <button className="wf-file-card-main" onClick={() => onOpen(file)} title="Open in the side panel">
      <span className="wf-suggestion-icon"><FileCode2 size={16}/></span>
      <span><b className="wf-mono">{file.name}</b><small>{file.lang.toUpperCase()} · {lines} {lines === 1 ? 'line' : 'lines'} · {sizeLabel(new Blob([file.content]).size)}</small></span>
    </button>
    <button className="wf-secondary wf-small" onClick={() => onOpen(file)}><PanelRight size={13}/> Open</button>
    <button className="wf-icon" aria-label={`Download ${file.name}`} title="Download" onClick={() => downloadText(file.name, file.content)}><Download size={15}/></button>
  </div>;
}

// Attached images (data: URLs only, so nothing is fetched from the web) between pieces of text.
function TextWithImages({text}: {text: string}) {
  const parts: ReactNode[] = [];
  let last = 0, images: ReactNode[] = [];
  const flushImages = () => { if (images.length) { parts.push(<div key={`g${parts.length}`} className="wf-message-images">{images}</div>); images = []; } };
  for (const m of text.matchAll(new RegExp(IMAGE_TOKEN.source, 'g'))) {
    const before = text.slice(last, m.index);
    if (before.trim()) { flushImages(); parts.push(<Markdown key={`t${parts.length}`} text={before}/>); }
    images.push(<a key={`i${m.index}`} href={m[2]} target="_blank" rel="noopener noreferrer" title={m[1] || 'image'}><img src={m[2]} alt={m[1] || 'Attached image'}/></a>);
    last = (m.index || 0) + m[0].length;
  }
  flushImages();
  const rest = text.slice(last);
  if (rest.trim()) parts.push(<Markdown key={`t${parts.length}`} text={rest}/>);
  return <>{parts}</>;
}

// The "answered by" footer SNOW adds to an agent's reply: "*Curator · model via host*" and, for the Curator,
// "*Why files here in the chat: ...*". Shown as one quiet line instead of raw asterisks.
const FOOTER = /\n\n\*((?:Curator|Scheduler)\b[^\n]*)\*(?:\n\*Why ([^:\n]*): ([^\n]*)\*)?\s*$/;

export default function MessageBody({text: full, onOpenFile, onAnswer, answered}: {text: string; onOpenFile: (file: TextFile) => void; onAnswer?: (text: string) => void; answered?: boolean}) {
  const footer = FOOTER.exec(full);
  const text = footer ? full.slice(0, footer.index) : full;
  const segments = splitFiles(text);
  // A reply with a web page gets a Preview button: it opens the page in the Files panel's sandboxed preview.
  const pages = segments.flatMap(s => s.type === 'file' && /\.html?$/i.test(s.file.name) ? [s.file] : []);
  const page = pages.find(f => /(^|\/)index\.html?$/i.test(f.name)) || pages[0];
  return <div className="wf-message-text">{segments.map((segment, i) => {
    if (segment.type === 'text') return segment.text.trim() ? <TextWithImages key={i} text={segment.text}/> : null;
    // SNOW's questions before planning: an answerable card, not a file.
    if (segment.file.lang === 'snow-questions') return <QuestionCard key={i} raw={segment.file.content} onAnswer={onAnswer} answered={answered}/>;
    const named = segment.file.name !== 'file.txt' && !/^file(-\d+)?\.txt$/.test(segment.file.name);
    const big = segment.file.content.split('\n').length >= 12;
    // Real files become cards; a short unnamed snippet (like a command) stays inline.
    return big || (named && segment.file.lang !== 'txt' && segment.file.content.split('\n').length > 3)
      ? <FileCard key={i} file={segment.file} onOpen={onOpenFile}/>
      : <Snippet key={i} file={segment.file}/>;
  })}
    {page ? <button type="button" className="wf-secondary wf-small wf-chat-preview-btn" onClick={() => onOpenFile(page)}><Eye size={13}/> Preview page</button> : null}
    {footer ? <p className="wf-answered-by">
      <span><Bot size={12}/> Answered by {footer[1]}</span>
      {footer[2] ? <span><b>Why {footer[2]}:</b> {footer[3]}</span> : null}
    </p> : null}
  </div>;
}
