'use client';
import { useState } from 'react';
import { Loader2, Download, FileText, RefreshCw, Undo2 } from 'lucide-react';
import { saveBlob } from '@/lib/jobs/download';
import { MAX_LETTER } from '@/lib/jobs/coverLetter';

import { slug } from './api';
import { ChatBox } from './ChatBox';
import { CopyButton } from './Outreach';
import { TweakFlags } from './TweakList';
import { useCoverLetter, type LetterTurn } from './useCoverLetter';

async function letterFile(url: string, body: unknown): Promise<Blob> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('failed');
  return r.blob();
}

type EditorProps = { value: string; locked: boolean; onSave: (text: string) => void };

/** Saves when the user leaves the box; clearing it puts the letter back. */
function LetterEditor({ value, locked, onSave }: EditorProps) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) { setShown(value); setText(value); }
  const commit = () => {
    const next = text.trim();
    if (!next) setText(value);
    else if (next !== value.trim()) onSave(next);
  };
  return (
    <textarea
      value={text}
      aria-label="Cover letter text"
      readOnly={locked}
      maxLength={MAX_LETTER}
      rows={14}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      className="block w-full px-3 py-2 rounded border border-border bg-surface text-sm leading-relaxed resize-y focus:border-accent outline-none"
    />
  );
}

function Turn({ turn, onUndo }: { turn: LetterTurn; onUndo?: () => void }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="ml-8 rounded-lg bg-accent/10 px-3 py-2 whitespace-pre-wrap">{turn.ask}</p>
      <p className="whitespace-pre-wrap">{turn.reply}</p>
      <TweakFlags tweak={turn} source="neither your resume nor your feedback says" />
      {onUndo && <button onClick={onUndo} className="inline-flex items-center gap-1.5 hover:text-accent"><Undo2 size={13} /> Undo</button>}
    </div>
  );
}

const FORMATS = [['pdf', 'PDF'], ['docx', 'Word'], ['txt', 'Text']] as const;

function LetterDownloads({ listingId, letter, company }: { listingId: string; letter: string; company: string }) {
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState(false);
  const download = async (format: (typeof FORMATS)[number][0]) => {
    setBusy(format); setFailed(false);
    try {
      const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
      const file = format === 'txt' ? new Blob([letter], { type: 'text/plain' }) : await letterFile(`/api/jobs/${listingId}/coverletter/file`, { letter, format, date });
      saveBlob(file, `${slug(company)}-cover-letter.${format}`);
    } catch { setFailed(true); } finally { setBusy(''); }
  };
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <Download size={12} /> Download
      {FORMATS.map(([format, label]) => (
        <button key={format} onClick={() => download(format)} disabled={!!busy} aria-label={`Download as ${label}`} className="text-accent hover:underline disabled:opacity-50">
          {busy === format ? <Loader2 size={12} className="animate-spin" /> : label}
        </button>
      ))}
      {failed && <span role="alert" className="text-red-600">Could not make that file. Try again.</span>}
    </span>
  );
}

type Props = { listingId: string; resumeId: string; savedUrl: string | null; company: string; onChanged: () => void };

export function CoverLetterSection({ company, ...args }: Props) {
  const { busy, err, letter, url, turns, generate, open, save, revise } = useCoverLetter(args);
  const locked = !!busy;
  const button = 'inline-flex items-center gap-2 px-3 py-1.5 rounded border border-border text-sm hover:border-accent disabled:opacity-50';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {url && !letter && <button onClick={open} disabled={locked} className={button}><FileText size={14} /> Show and edit cover letter</button>}
        <button onClick={generate} disabled={locked || !args.resumeId} className={button}>
          {url ? <RefreshCw size={14} /> : <FileText size={14} />} {url ? 'Regenerate cover letter' : 'Generate cover letter'}
        </button>
      </div>
      {letter && (
        <section className="border border-border rounded p-3 bg-bg space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold flex items-center gap-1.5"><FileText size={14} /> Cover letter</h4>
            <div className="flex items-center gap-3">
              <CopyButton text={letter} />
              <LetterDownloads listingId={args.listingId} letter={letter} company={company} />
            </div>
          </div>
          <LetterEditor value={letter} locked={locked} onSave={save} />
          {turns.length === 0 && <p className="text-sm">Type over the letter to change it, or say what you want different below. Changes save on their own.</p>}
          {turns.map((t, i) => {
            const { before } = t;
            const undoable = before !== undefined && t.after === letter && !locked;
            return <Turn key={i} turn={t} onUndo={undoable ? () => save(before) : undefined} />;
          })}
          <ChatBox label="Feedback on the cover letter" placeholder="Make it shorter, and mention that I trained the whole city team myself" locked={locked} onSend={revise} />
        </section>
      )}
      {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={14} className="animate-spin" /> {busy}</p>}
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
