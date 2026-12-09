import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../i18n/index.ts';
import { worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';

type Kind = 'claude' | 'codex' | 'shell';
interface Session {
  id: string;
  kind: Kind;
  title: string;
  running: boolean;
}

const KINDS: Array<{ kind: Kind; label: string; blurb: string }> = [
  {
    kind: 'claude',
    label: tx('Builder · Claude Code'),
    blurb: tx('Change Offivelle Bots itself with Claude Code — it shows up in the world as the Builder.'),
  },
  { kind: 'codex', label: tx('Builder · Codex'), blurb: tx('The same, with Codex on your ChatGPT plan.') },
  { kind: 'shell', label: tx('Terminal'), blurb: tx('A plain shell in the Offivelle Bots source folder.') },
];

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? t('request failed ({status})', { status: res.status }));
  return json as T;
}

/** One live terminal, attached over a WebSocket; it keeps running when hidden. */
export function TerminalView({ id, active }: { id: string; active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [ended, setEnded] = useState<number | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const term = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      theme: { background: '#0e1116', foreground: '#e6e3dc', cursor: '#e0b04a' },
      scrollback: 5000,
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.open(host.current);
    fit.fit();
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/v1/terminals/${id}/ws`);
    const resize = () => {
      fit.fit();
      if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ t: 'resize', cols: term.cols, rows: term.rows }));
    };
    ws.onopen = resize;
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as { t: string; d?: string; code?: number };
      if (msg.t === 'out' && msg.d) term.write(msg.d);
      if (msg.t === 'exit') {
        setEnded(msg.code ?? 0);
        term.write(`\r\n\x1b[2m[ended${msg.code ? ` with code ${msg.code}` : ''}]\x1b[0m\r\n`);
      }
    };
    ws.onclose = (e) => {
      if (e.code === 4404) term.write('\r\n\x1b[2m[this terminal is gone]\x1b[0m\r\n');
    };
    const input = term.onData((d) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'in', d }));
    });
    const observer = new ResizeObserver(() => resize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      input.dispose();
      ws.close();
      term.dispose();
    };
  }, [id]);

  useEffect(() => {
    if (active) setTimeout(() => fitRef.current?.fit(), 0);
  }, [active]);

  return (
    <div className="terminal-view" style={{ display: active ? 'flex' : 'none' }}>
      <div ref={host} className="xterm-host" />
      {ended !== null && (
        <p className="muted ended">{t('This session ended. Close it, or start a new one.')}</p>
      )}
    </div>
  );
}

/**
 * The owner's terminal: change the system directly — run the Builder (Claude Code or Codex) or
 * a shell in the Offivelle Bots source. Opens on this Mac only.
 */
export function OwnerTerminal() {
  const open = useStore(worldStore, (s) => s.terminalOpen);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [cwd, setCwd] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [big, setBig] = useState(false);

  const refresh = async () => {
    try {
      const r = await call<{ terminals: Session[]; cwd: string }>('GET', '/v1/terminals');
      setSessions(r.terminals);
      setCwd(r.cwd);
      setError(null);
      setCurrent((c) => (c && r.terminals.some((t) => t.id === c) ? c : (r.terminals.at(-1)?.id ?? null)));
      if (r.terminals.length === 0) setChoosing(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh when the panel opens
  useEffect(() => {
    if (open) void refresh();
  }, [open]);

  const start = async (kind: Kind) => {
    try {
      const { id } = await call<{ id: string }>('POST', '/v1/terminals', { kind, cols: 110, rows: 30 });
      setChoosing(false);
      await refresh();
      setCurrent(id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const close = async (id: string) => {
    const s = sessions.find((x) => x.id === id);
    if (s?.running && !window.confirm(t("Stop “{title}”? Anything it's doing ends.", { title: s.title })))
      return;
    await call('DELETE', `/v1/terminals/${id}`).catch(() => undefined);
    await refresh();
  };

  if (!open) return null;
  return (
    <section className={`owner-terminal glass${big ? ' big' : ''}`} aria-label={t('Owner terminal')}>
      <header>
        <strong>
          <Icon name="owner" size={15} /> {t('Owner')}
        </strong>
        <span className="muted cwd">{cwd}</span>
        <div className="tabs">
          {sessions.map((s) => (
            <span key={s.id} className={`tab${s.id === current && !choosing ? ' on' : ''}`}>
              <button
                type="button"
                onClick={() => {
                  setCurrent(s.id);
                  setChoosing(false);
                }}
              >
                <span className={`run-dot${s.running ? ' on' : ''}`} /> {s.title}
              </button>
              <button type="button" className="x" title={t('Close')} onClick={() => void close(s.id)}>
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            className="tab new"
            onClick={() => setChoosing(true)}
            title={t('New terminal')}
            aria-label={t('New terminal')}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setBig((b) => !b)}
          title={t('Bigger / smaller')}
        >
          {big ? '⤡' : '⤢'}
        </button>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => worldStore.setState({ terminalOpen: false })}
          title={t('Hide (keeps running)')}
        >
          ▁
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      {choosing && !error && (
        <div className="terminal-choose">
          <p className="hint">
            {t(
              'Open a terminal in the Offivelle Bots source code. Pick who works with you — changes go straight into the system (the Builder commits; you decide what to push).',
            )}
          </p>
          <div className="choices-big">
            {KINDS.map((k) => (
              <button key={k.kind} type="button" className="position" onClick={() => void start(k.kind)}>
                <strong>{t(k.label)}</strong>
                <span>{t(k.blurb)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="terminal-body" style={{ display: choosing ? 'none' : 'flex' }}>
        {sessions.map((s) => (
          <TerminalView key={s.id} id={s.id} active={s.id === current && !choosing} />
        ))}
      </div>
    </section>
  );
}
