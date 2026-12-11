'use client';
import {useCallback, useRef, useState} from 'react';
import {AlertTriangle, CheckCircle2, X} from 'lucide-react';

export type ToastAction = {label: string; run: () => void};
export type Toast = {id: number; message: string; tone: 'ok' | 'warn'; action?: ToastAction};
export type Notify = (message: string, tone?: Toast['tone'], action?: ToastAction) => void;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setToasts(list => list.filter(t => t.id !== id)), []);
  const notify = useCallback<Notify>((message, tone = 'ok', action) => {
    const id = next.current++;
    setToasts(list => [...list.slice(-3), {id, message, tone, action}]);
    // Toasts with a next step stay longer so there's time to act on them.
    setTimeout(() => dismiss(id), action ? 12000 : tone === 'warn' ? 6000 : 3500);
  }, [dismiss]);
  return {toasts, notify, dismiss};
}

export function Toasts({toasts, dismiss}: {toasts: Toast[]; dismiss: (id: number) => void}) {
  return <div className="wf-toasts" role="status" aria-live="polite">
    {toasts.map(t => <div key={t.id} className={`wf-toast ${t.tone}`}>
      {t.tone === 'ok' ? <CheckCircle2 size={17}/> : <AlertTriangle size={17}/>}
      <span>{t.message}</span>
      {t.action ? <button className="wf-toast-action" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button> : null}
      <button className="wf-icon" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={14}/></button>
    </div>)}
  </div>;
}
