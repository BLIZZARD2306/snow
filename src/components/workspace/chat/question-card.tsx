'use client';
import {useMemo, useState} from 'react';
import {Check, Sparkles} from 'lucide-react';
import {formatAnswers, readQuestions, type Question} from '@/agents/core/questions';

// The questions SNOW asks before planning (a kit's own, or the Curator's), shown as a card: pick options, type your
// own under Other, or go with the recommendations. Sending turns the choices into a normal "My answers:" message.

export default function QuestionCard({raw, onAnswer, answered}: {raw: string; onAnswer?: (text: string) => void; answered?: boolean}) {
  const parsed = useMemo(() => readQuestions('```snow-questions\n' + raw + '\n```'), [raw]);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [otherOpen, setOtherOpen] = useState<Record<string, boolean>>({});
  const [sent, setSent] = useState(false);
  if (!parsed?.questions.length) return null;
  const locked = answered || sent || !onAnswer;

  const toggle = (q: Question, label: string) => {
    if (locked) return;
    setPicked(prev => {
      const now = prev[q.id] || [];
      const next = q.multi ? (now.includes(label) ? now.filter(l => l !== label) : [...now, label]) : (now[0] === label ? [] : [label]);
      return {...prev, [q.id]: next};
    });
    if (!q.multi) setOtherOpen(prev => ({...prev, [q.id]: false}));
  };
  const answers = () => Object.fromEntries(parsed.questions.map(q => {
    const typed = (other[q.id] || '').trim();
    const chosen = q.text ? (typed ? [typed] : []) : [...(picked[q.id] || []), ...(otherOpen[q.id] && typed ? [typed] : [])];
    return [q.id, q.multi || q.text ? chosen : chosen.slice(-1)];
  }));
  const send = (useRecommended: boolean) => { if (locked) return; setSent(true); onAnswer!(formatAnswers(parsed.questions, answers(), useRecommended)); };

  return <div className={`wf-questions ${locked ? 'is-locked' : ''}`}>
    {parsed.questions.map(q => <fieldset key={q.id} className="wf-question" disabled={locked}>
      <legend><span className="wf-question-chip">{q.header}</span>{q.question}{q.multi ? <small> · pick any</small> : null}</legend>
      {q.text ? <input className="wf-question-text" value={other[q.id] || ''} placeholder={q.placeholder || 'Type your answer'} aria-label={q.header}
        onChange={e => setOther(prev => ({...prev, [q.id]: e.target.value}))}/>
      : <div className="wf-question-options" role={q.multi ? 'group' : 'radiogroup'} aria-label={q.header}>
        {q.options.map(o => {
          const on = (picked[q.id] || []).includes(o.label);
          return <button type="button" key={o.label} role={q.multi ? 'checkbox' : 'radio'} aria-checked={on} className={on ? 'on' : ''} onClick={() => toggle(q, o.label)}>
            <span className="wf-question-mark" aria-hidden>{on ? <Check size={13}/> : null}</span>
            <span><b>{o.label}</b>{o.recommended ? <em className="wf-question-rec">Recommended</em> : null}{o.detail ? <small>{o.detail}</small> : null}</span>
          </button>;
        })}
        <button type="button" role={q.multi ? 'checkbox' : 'radio'} aria-checked={!!otherOpen[q.id]} className={otherOpen[q.id] ? 'on' : ''}
          onClick={() => { if (locked) return; setOtherOpen(prev => ({...prev, [q.id]: !prev[q.id]})); if (!q.multi) setPicked(prev => ({...prev, [q.id]: []})); }}>
          <span className="wf-question-mark" aria-hidden>{otherOpen[q.id] ? <Check size={13}/> : null}</span><span><b>Other</b><small>Something that isn't listed</small></span>
        </button>
      </div>}
      {!q.text && otherOpen[q.id] ? <input className="wf-question-text" autoFocus value={other[q.id] || ''} placeholder="Type what you want" aria-label={`${q.header}: other`}
        onChange={e => setOther(prev => ({...prev, [q.id]: e.target.value}))}/> : null}
    </fieldset>)}
    {locked ? <p className="wf-question-done"><Check size={14}/> Answered</p>
    : <div className="wf-question-actions">
      <button type="button" className="wf-secondary wf-small" onClick={() => send(true)}><Sparkles size={14}/> Go with your recommendations</button>
      <button type="button" className="wf-primary wf-small" onClick={() => send(false)}>Send answers</button>
    </div>}
  </div>;
}
