'use client';
import {useMemo, useState} from 'react';
import {ChevronRight, FileCode2, FileJson, FileText, Folder, FolderOpen, Image as ImageIcon, Palette, Database} from 'lucide-react';

// A folder tree for a flat list of file paths (e.g. "server/index.js").
// Folders first, then files, alphabetically; folders start open.

export type TreeFile = {path: string; size: number; role?: string; updated_at?: string};
type Node = {name: string; path: string; folders: Map<string, Node>; files: TreeFile[]; count: number};

function build(files: TreeFile[]): Node {
  const root: Node = {name: '', path: '', folders: new Map(), files: [], count: 0};
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    node.count++;
    for (const [i, part] of parts.slice(0, -1).entries()) {
      const path = parts.slice(0, i + 1).join('/');
      if (!node.folders.has(part)) node.folders.set(part, {name: part, path, folders: new Map(), files: [], count: 0});
      node = node.folders.get(part)!;
      node.count++;
    }
    node.files.push(file);
  }
  return root;
}

const ICONS: [RegExp, typeof FileText][] = [[/\.(md|txt)$/i, FileText], [/\.json$/i, FileJson], [/\.(css|scss)$/i, Palette], [/\.sql$/i, Database], [/\.(png|jpe?g|gif|svg|webp)$/i, ImageIcon]];
const iconFor = (name: string) => ICONS.find(([re]) => re.test(name))?.[1] || FileCode2;
const sizeLabel = (n: number) => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
const byName = (a: {name: string}, b: {name: string}) => a.name.localeCompare(b.name, undefined, {numeric: true});

export default function FileTree({files, onOpen, meta}: {
  files: TreeFile[]; onOpen: (file: TreeFile) => void; meta?: (file: TreeFile) => string;
}) {
  const root = useMemo(() => build(files), [files]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const allFolders = useMemo(() => { const out: string[] = []; const walk = (n: Node) => n.folders.forEach(f => { out.push(f.path); walk(f); }); walk(root); return out; }, [root]);
  const toggle = (path: string, open?: boolean) => setClosed(cur => { const next = new Set(cur); const isOpen = !next.has(path); if (open ?? !isOpen) next.delete(path); else next.add(path); return next; });

  const render = (node: Node, depth: number) => <>
    {[...node.folders.values()].sort(byName).map(folder => {
      const open = !closed.has(folder.path);
      return <li key={folder.path} role="treeitem" aria-expanded={open} aria-level={depth + 1}>
        <button className="wf-tree-row folder" style={{paddingLeft: 10 + depth * 18}} onClick={() => toggle(folder.path)}
          onKeyDown={e => { if (e.key === 'ArrowRight') { e.preventDefault(); toggle(folder.path, true); } if (e.key === 'ArrowLeft') { e.preventDefault(); toggle(folder.path, false); } }}>
          <ChevronRight size={14} className={`wf-tree-chevron ${open ? 'open' : ''}`}/>
          {open ? <FolderOpen size={15} className="wf-tree-folder"/> : <Folder size={15} className="wf-tree-folder"/>}
          <span className="wf-mono">{folder.name}</span>
          <small>{folder.count} {folder.count === 1 ? 'file' : 'files'}</small>
        </button>
        {open ? <ul role="group" className="wf-tree-group" style={{'--depth': depth} as React.CSSProperties}>{render(folder, depth + 1)}</ul> : null}
      </li>;
    })}
    {[...node.files].sort((a, b) => a.path.localeCompare(b.path, undefined, {numeric: true})).map(file => {
      const name = file.path.split('/').pop() || file.path;
      const Icon = iconFor(name);
      return <li key={file.path} role="treeitem" aria-level={depth + 1}>
        <button className="wf-tree-row" style={{paddingLeft: 10 + depth * 18 + 18}} onClick={() => onOpen(file)} title={file.path}>
          <Icon size={15} className="wf-tree-file"/>
          <span className="wf-mono">{name}</span>
          <small>{meta ? meta(file) : sizeLabel(file.size)}</small>
        </button>
      </li>;
    })}
  </>;

  return <div className="wf-tree">
    {allFolders.length ? <div className="wf-tree-tools">
      <button type="button" className="wf-link-button" onClick={() => setClosed(new Set())}>Expand all</button>
      <span aria-hidden="true">·</span>
      <button type="button" className="wf-link-button" onClick={() => setClosed(new Set(allFolders))}>Collapse all</button>
    </div> : null}
    <ul role="tree" aria-label="Project files" className="wf-tree-root">{render(root, 0)}</ul>
  </div>;
}
