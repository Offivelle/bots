import { useEffect, useMemo, useState } from 'react';
import { t } from '../i18n/index.ts';
import { api } from '../net/api.ts';
import { closeDialog } from '../state/worldStore.ts';
import { errorDetails, recentErrors } from '../ui/errors.ts';
import { Modal } from './Modal.tsx';

type Kind = 'problem' | 'idea';

/** The whole report as one text: what "Copy" and "Save" give, and what "Send" carries. */
export function reportText(kind: Kind, message: string, details: unknown, pageErrors: string | null): string {
  const lines = [`Offivelle Bots: ${kind === 'problem' ? 'a problem' : 'an idea'}`, '', message.trim()];
  if (details)
    lines.push(
      '',
      '--- About this computer and company (no names, texts or files) ---',
      JSON.stringify(details, null, 2),
    );
  if (pageErrors) lines.push('', '--- What the window saw go wrong ---', pageErrors);
  return `${lines.join('\n')}\n`;
}

/**
 * "Report a problem / Send an idea". The owner writes what happened; the app can add what it
 * knows about itself (versions, counts, recent errors — never chats, notes, names or files) and
 * shows every character of it before anything leaves the computer.
 */
export function ReportDialog() {
  const [kind, setKind] = useState<Kind>('problem');
  const [message, setMessage] = useState('');
  const [include, setInclude] = useState(true);
  const [show, setShow] = useState(false);
  const [info, setInfo] = useState<{ canSend: boolean; diagnostics: unknown } | null>(null);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .diagnostics()
      .then(setInfo)
      .catch(() => setInfo({ canSend: false, diagnostics: null }));
  }, []);

  const pageErrors = useMemo(() => (recentErrors().length > 0 ? errorDetails() : null), []);
  const details = include ? (info?.diagnostics ?? null) : null;
  const text = reportText(kind, message, details, include ? pageErrors : null);
  // The details take a moment to gather: a report asked to carry them waits for them, so it
  // can't go out without what the owner was shown it would have.
  const gathering = include && info === null;
  const ready = message.trim().length >= 3 && !gathering;

  const send = async () => {
    setState('sending');
    setError(null);
    try {
      await api.sendReport({
        kind,
        message: message.trim(),
        ...(details ? { diagnostics: details as Record<string, unknown> } : {}),
        ...(include && pageErrors ? { pageErrors } : {}),
      });
      setState('sent');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  };
  const copy = () => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setNote(t('Copied')))
      .catch(() => setNote(t('Copying isn’t possible here. Use “Save to a file”.')));
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `offivelle-bots-report-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setNote(t('Saved'));
  };

  if (state === 'sent') {
    return (
      <Modal title={t('Thank you')} icon="done" onClose={closeDialog}>
        <p className="lead">
          {kind === 'problem'
            ? t('Your report is on its way. It helps fix this for everyone.')
            : t('Your idea is on its way. Thank you for taking the time.')}
        </p>
        <footer>
          <button type="button" className="btn primary" onClick={closeDialog}>
            {t('Close')}
          </button>
        </footer>
      </Modal>
    );
  }

  return (
    <Modal help="report-a-problem" title={t('Report a problem or send an idea')} onClose={closeDialog} wide>
      <div className="form report">
        <div className="report-kinds">
          {(['problem', 'idea'] as const).map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={kind === k}
              className={`btn small${kind === k ? ' on' : ''}`}
              onClick={() => setKind(k)}
            >
              {k === 'problem' ? t('Something is wrong') : t('I have an idea')}
            </button>
          ))}
        </div>
        <label>
          {kind === 'problem'
            ? t('What happened, and what did you expect?')
            : t('What would make this better for you?')}
          <textarea
            rows={5}
            value={message}
            maxLength={4000}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              kind === 'problem'
                ? t('For example: I asked my CEO to plan the week and nothing happened for five minutes.')
                : t('For example: I would like my team to send me a summary every Friday.')
            }
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
          <span>
            {t('Add details about this computer and app')}{' '}
            <span className="hint">
              {t('Versions, counts and recent errors. Never your chats, notes, names or files.')}
            </span>
          </span>
        </label>
        <button type="button" className="btn ghost small report-peek" onClick={() => setShow((v) => !v)}>
          {show ? t('Hide what is sent') : t('See exactly what is sent')}
        </button>
        {show && (
          <section className="report-text" aria-label={t('The whole report')}>
            <pre>{text}</pre>
          </section>
        )}
        {gathering && <p className="hint">{t('Gathering the details…')}</p>}
        {info && !info.canSend && (
          <p className="hint">
            {t(
              'This copy can’t send reports by itself yet. Copy or save the report and send it to the makers.',
            )}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        {note && <p className="hint">{note}</p>}
        <footer>
          <button type="button" className="btn ghost" disabled={!ready} onClick={copy}>
            {t('Copy')}
          </button>
          <button type="button" className="btn ghost" disabled={!ready} onClick={save}>
            {t('Save to a file')}
          </button>
          {info?.canSend && (
            <button
              type="button"
              className="btn primary"
              disabled={!ready || state === 'sending'}
              onClick={() => void send()}
            >
              {state === 'sending' ? t('Sending…') : t('Send')}
            </button>
          )}
        </footer>
      </div>
    </Modal>
  );
}
