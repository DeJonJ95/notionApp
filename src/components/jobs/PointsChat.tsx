'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { Exchange } from '@/lib/jobs/points';
import { errorText } from './api';
import { ChatBox } from './ChatBox';

type Drafted = { reply: string; skipped: number; fresh: number };
type Props = { disabled: boolean; onBusy: (busy: boolean) => void; draft: (message: string, history: Exchange[]) => Promise<Drafted> };

const HISTORY = 8;

/** Before tailoring: the user describes experience, and it comes back as points in the list above. */
export function PointsChat({ disabled, onBusy, draft }: Props) {
  const [turns, setTurns] = useState<(Exchange & Drafted)[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async (ask: string) => {
    setErr(''); setBusy(true); onBusy(true);
    try {
      const d = await draft(ask, turns.slice(-HISTORY).map((t) => ({ ask: t.ask, reply: t.reply.slice(0, 2000) })));
      setTurns((prev) => [...prev, { ask, ...d }]);
      return true;
    } catch (e) { setErr(errorText(e, 'Could not write that up')); return false; } finally { setBusy(false); onBusy(false); }
  };
  return (
    <section className="border border-border rounded p-3 bg-bg space-y-3">
      <h4 className="text-sm font-semibold">Add experience or give feedback</h4>
      {turns.length === 0 && <p className="text-sm">Describe it in your own words. It gets written up as resume points in the list above, where you can edit them before tailoring.</p>}
      {turns.map((t, i) => (
        <div key={i} className="space-y-2 text-sm">
          <p className="ml-8 rounded-lg bg-accent/10 px-3 py-2 whitespace-pre-wrap">{t.ask}</p>
          <p className="whitespace-pre-wrap">{t.reply}</p>
          {t.fresh > 0 && <p className="text-emerald-700 dark:text-emerald-400">{t.fresh} point{t.fresh === 1 ? '' : 's'} added or updated above.</p>}
          {t.skipped > 0 && <p className="text-amber-700 dark:text-amber-400">{t.skipped} could not be placed in your resume. Say which job or line it belongs to.</p>}
        </div>
      ))}
      {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={14} className="animate-spin" /> Writing it up…</p>}
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <ChatBox label="Experience or feedback for this resume" placeholder="At my last job I also set up the CI pipeline so nobody had to deploy by hand" locked={disabled || busy} onSend={send} />
    </section>
  );
}
