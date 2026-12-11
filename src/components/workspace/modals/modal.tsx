'use client';
import {useEffect, useRef, type ReactNode} from 'react';
import {X} from 'lucide-react';

// Every SNOW modal uses this shell so they all behave the same:
// Esc and Tab act only on the top-most layer (a delete confirmation over the
// Agent box closes first), clicking the backdrop closes, and focus returns to
// whatever opened the modal. Put data-autofocus on the element to focus first.

const LAYERS = '[aria-modal="true"], [role="menu"]';
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export default function Modal({label, className = 'wf-modal', role = 'dialog', onClose, closeButton = false, children}: {
  label: string; className?: string; role?: 'dialog' | 'alertdialog'; onClose: () => void; closeButton?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      const target = ref.current?.querySelector<HTMLElement>('[data-autofocus]') || ref.current?.querySelector<HTMLElement>(FOCUSABLE);
      target?.focus();
    });
    const isTop = () => { const layers = document.querySelectorAll(LAYERS); return layers[layers.length - 1] === ref.current; };
    const key = (event: KeyboardEvent) => {
      if (!isTop() || !ref.current) return;
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key === 'Tab') {
        const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener('keydown', key);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', key); opener?.focus?.(); };
  }, []);

  return <div className="wf-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={ref} className={className} role={role} aria-modal="true" aria-label={label}>
      {closeButton ? <button className="wf-icon wf-modal-close" onClick={onClose} aria-label={`Close ${label}`}><X size={18}/></button> : null}
      {children}
    </div>
  </div>;
}
