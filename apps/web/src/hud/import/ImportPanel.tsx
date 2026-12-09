import { type DragEvent, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp, tx } from '../../i18n/index.ts';
import { closeDialog, openDialog, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { Modal } from '../Modal.tsx';
import './import.css';

/**
 * "Bring your Muse, OpenClaw or Hermes": choose an export (or the folder found on this Mac), see
 * everything in it, tick what comes over. Nothing is saved before "Bring it over".
 */

type Kind = 'personality' | 'identity' | 'owner' | 'memory' | 'daily' | 'tools' | 'agents' | 'chat';

interface Piece {
  id: string;
  kind: Kind;
  from: string;
  title: string;
  text: string;
  removed: number;
  warnings: string[];
  optIn?: string;
  pick: boolean;
}

interface Preview {
  previewId: string;
  source: string;
  sourceName: string;
  name?: string;
  pieces: Piece[];
  skipped: Array<{ path: string; why: string }>;
  apps: Array<{ id: string; name: string }>;
}

interface Found {
  source: 'openclaw' | 'hermes' | 'claude';
  name: string;
  path: string;
}

interface Result {
  personality: boolean;
  name?: string;
  brief: boolean;
  notes: string[];
}

/** Where each kind goes, in the order the owner reads them. */
const GROUPS: Array<{ kinds: Kind[]; title: string; goes: string }> = [
  {
    kinds: ['personality', 'identity'],
    title: tx('Personality'),
    goes: tx('Becomes part of who your agent is'),
  },
  { kinds: ['owner'], title: tx('About you'), goes: tx('Added to your company brief') },
  { kinds: ['memory'], title: tx('Memories'), goes: tx('Saved as notes in your company memory') },
  { kinds: ['daily'], title: tx('Daily notes'), goes: tx('Saved in your company journal') },
  { kinds: ['agents', 'tools'], title: tx('How it worked'), goes: tx('Kept as one note, for reference') },
  {
    kinds: ['chat'],
    title: tx('Whole conversations'),
    goes: tx('Each one you tick is saved as a note in your company memory'),
  },
];

/** Fixed texts the daemon sends (why a file was left out, why a piece starts unticked). */
const FROM_DAEMON = new Set([
  tx('may hold keys or passwords — not opened'),
  tx('a skill — skills come from the Library, checked first'),
  tx('instructions for the other app itself'),
  tx('not one of the memory files'),
  tx('bigger than 512 KB'),
  tx('not text'),
  tx('too much at once — bring the rest in a second go'),
  tx('About other people — bring it only if they’d be fine with that.'),
  tx('The assistant’s own reflections, not facts.'),
  tx('Instructions for the other app itself — kept for reference only if you tick it.'),
  tx('only a list of the other notes'),
  tx('From your work with Claude Code on one project. Tick it if this company should know it.'),
  tx('A whole conversation. Tick only the ones your team should know.'),
  tx('Instructions you gave Claude for one project.'),
  tx('A file from one of your Claude projects.'),
  tx('too much at once'),
  tx('too big, or not readable'),
]);
const say = (text: string) => (FROM_DAEMON.has(text) ? t(text) : text);

/** The Mac app knows a dropped file's place on disk: a big export is read there, not uploaded. */
type Bridge = { pathForFile?: (file: File) => string };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok)
    throw new Error(
      json.error ?? json.message ?? t('Something went wrong ({status})', { status: res.status }),
    );
  return json;
}

const post = <T,>(path: string, body: unknown) =>
  call<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const MAX_UPLOAD = 100 * 1024 * 1024;

export function ImportPanel() {
  const agents = useStore(worldStore, (s) => s.world.agents);
  const team = useMemo(
    () => Object.values(agents).filter((a) => a.kind === 'managed' && a.id !== 'builder'),
    [agents],
  );
  const [found, setFound] = useState<Found[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [agentId, setAgentId] = useState('ceo');
  const [useName, setUseName] = useState(false);
  const [done, setDone] = useState<Result | null>(null);
  const [over, setOver] = useState(false);

  useEffect(() => {
    call<{ found: Found[] }>('/v1/import/found')
      .then((r) => setFound(r.found))
      .catch(() => setFound([]));
  }, []);

  const show = (p: Preview) => {
    setPreview(p);
    setPicked(new Set(p.pieces.filter((x) => x.pick).map((x) => x.id)));
    setUseName(false);
  };
  const run = async (label: string, job: () => Promise<Preview>) => {
    setBusy(label);
    setError(null);
    try {
      show(await job());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const openFile = (file: File) => {
    const path = (window.offivelle as Bridge | undefined)?.pathForFile?.(file);
    if (path)
      return run(t('Reading {name}…', { name: file.name }), () => post('/v1/import/inspect', { path }));
    if (file.size > MAX_UPLOAD)
      return setError(
        t('That file is over 100 MB. Open it in the Offivelle Bots Mac app, which reads it in place.'),
      );
    return run(t('Reading {name}…', { name: file.name }), () =>
      call('/v1/import/inspect', {
        method: 'POST',
        headers: { 'content-type': 'application/zip' },
        body: file,
      }),
    );
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file) void openFile(file);
  };

  const bring = async () => {
    if (!preview) return;
    setBusy(t('Bringing it over…'));
    setError(null);
    try {
      setDone(
        await post<Result>('/v1/import/apply', {
          previewId: preview.previewId,
          picks: [...picked],
          agentId,
          useName,
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const who = team.find((a) => a.id === agentId);
  const picksSelf = preview?.pieces.some(
    (p) => picked.has(p.id) && (p.kind === 'personality' || p.kind === 'identity'),
  );

  return (
    <Modal
      help="import-chats"
      title={t('Bring what your other AI knows')}
      icon="download"
      onClose={closeDialog}
      wide
      className="import-modal"
    >
      <div className="imp-scroll">
        {error && <p className="error">{error}</p>}

        {done ? (
          <section className="imp-done">
            <span className="imp-done-icon">
              <Icon name="done" size={22} />
            </span>
            <h3>{t('Brought over from {app}', { app: preview?.sourceName ?? '' })}</h3>
            <ul>
              {done.personality && (
                <li>{t('{agent} has a new personality.', { agent: done.name ?? who?.name ?? '' })}</li>
              )}
              {done.name && <li>{t('Your agent is now called {name}.', { name: done.name })}</li>}
              {done.brief && <li>{t('Your company brief now includes what it knew about you.')}</li>}
              {done.notes.length > 0 && (
                <li>
                  {tp(
                    done.notes.length,
                    '{n} note saved in your company memory.',
                    '{n} notes saved in your company memory.',
                  )}
                </li>
              )}
            </ul>
            <div className="imp-actions">
              {done.brief && (
                <button type="button" className="btn" onClick={() => openDialog('brief')}>
                  {t('Read the brief')}
                </button>
              )}
              {done.notes.length > 0 && (
                <button type="button" className="btn" onClick={() => openDialog('vault')}>
                  {t('Open company memory')}
                </button>
              )}
              <button type="button" className="btn primary" onClick={closeDialog}>
                {t('Done')}
              </button>
            </div>
          </section>
        ) : !preview ? (
          <>
            <p className="imp-lead">
              {t(
                'Used ChatGPT, Claude, Muse, OpenClaw or Hermes before? Bring what it knew about you, its memories and its manner. You see everything first and choose what comes over.',
              )}
            </p>
            {found.map((f) => (
              <button
                key={f.source}
                type="button"
                className="imp-found"
                disabled={!!busy}
                onClick={() =>
                  void run(t('Reading {name}…', { name: f.name }), () =>
                    post('/v1/import/inspect', { local: f.source }),
                  )
                }
              >
                <Icon name="spark" size={18} />
                <span>
                  <b>
                    {f.source === 'claude'
                      ? t('Claude Code’s notes are on this Mac')
                      : t('{app} is on this Mac', { app: f.name })}
                  </b>
                  <small>{f.path}</small>
                </span>
                <span className="lib-grow" />
                <span className="btn small primary">{t('Look inside')}</span>
              </button>
            ))}
            <label
              className={`imp-drop${over ? ' over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={onDrop}
            >
              <Icon name="download" size={22} />
              <b>{t('Drop your export here, or choose it')}</b>
              <small>
                {t(
                  'The .zip from Muse (Settings → Data controls → Download your Muse data), a Hermes backup, or an OpenClaw workspace zipped up.',
                )}
              </small>
              <small>
                {t(
                  'From ChatGPT: Settings → Data controls → Export data. From Claude: Settings → Privacy → Export data. Each sends you an email with a .zip; drop that file here as it is.',
                )}
              </small>
              <input
                type="file"
                accept=".zip,application/zip"
                disabled={!!busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void openFile(file);
                  e.target.value = '';
                }}
              />
            </label>
            <p className="hint">
              {t(
                'Keys, passwords and logins are never opened. Skills don’t come over: add tools from the Library, where they’re checked first.',
              )}
            </p>
            {busy && <p className="hint">{busy}</p>}
          </>
        ) : (
          <>
            <p className="imp-lead">
              {preview.pieces.length === 0
                ? t('Nothing to bring over was found in this export.')
                : t(
                    'From {app}: tick what comes over. Anything that looked like a key or a password was already taken out.',
                    { app: preview.sourceName },
                  )}
            </p>
            {preview.pieces.length > 0 && (
              <div className="imp-who">
                <label>
                  <span>{t('Whose personality')}</span>
                  <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                    {team.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} — {a.role}
                      </option>
                    ))}
                  </select>
                </label>
                {preview.name && (
                  <label className="imp-check">
                    <input
                      type="checkbox"
                      checked={useName}
                      disabled={!picksSelf}
                      onChange={(e) => setUseName(e.target.checked)}
                    />
                    <span>{t('Call {agent} “{name}”', { agent: who?.name ?? '', name: preview.name })}</span>
                  </label>
                )}
              </div>
            )}
            {GROUPS.map((g) => {
              const items = preview.pieces.filter((p) => g.kinds.includes(p.kind));
              if (!items.length) return null;
              return (
                <section key={g.title} className="imp-group">
                  <h4>
                    {t(g.title)} <small>{t(g.goes)}</small>
                  </h4>
                  {items.map((p) => (
                    <div key={p.id} className={`imp-piece${picked.has(p.id) ? ' on' : ''}`}>
                      <label className="imp-check">
                        <input
                          type="checkbox"
                          checked={picked.has(p.id)}
                          onChange={(e) => toggle(p.id, e.target.checked)}
                        />
                        <span className="imp-title">{p.title}</span>
                        <small className="imp-from">{p.from}</small>
                      </label>
                      {p.warnings.length > 0 && (
                        <p className="imp-warn">
                          {t('It has text that tries to give an agent orders — read it before you tick it:')}{' '}
                          {p.warnings[0]}
                        </p>
                      )}
                      {p.optIn && <p className="imp-note">{say(p.optIn)}</p>}
                      {p.removed > 0 && (
                        <p className="imp-note">
                          {tp(
                            p.removed,
                            '{n} key or password taken out.',
                            '{n} keys or passwords taken out.',
                          )}
                        </p>
                      )}
                      <details>
                        <summary>{t('Read it')}</summary>
                        <pre>{p.text.length > 4000 ? `${p.text.slice(0, 4000)}…` : p.text}</pre>
                      </details>
                    </div>
                  ))}
                </section>
              );
            })}
            {preview.apps.length > 0 && (
              <p className="imp-apps">
                {t('It used apps you can connect here too: {apps}.', {
                  apps: preview.apps.map((a) => a.name).join(', '),
                })}{' '}
                <button type="button" className="btn small" onClick={() => openDialog('apps')}>
                  {t('Apps & connectors')}
                </button>
              </p>
            )}
            {preview.skipped.length > 0 && (
              <details className="imp-skipped">
                <summary>{tp(preview.skipped.length, '{n} file left out', '{n} files left out')}</summary>
                <ul>
                  {preview.skipped.map((s) => (
                    <li key={s.path}>
                      <code>{s.path}</code> — {say(s.why)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
      {preview && !done && (
        <footer className="imp-foot">
          <button type="button" className="btn" disabled={!!busy} onClick={() => setPreview(null)}>
            {t('Back')}
          </button>
          <span className="lib-grow" />
          {busy && <span className="hint">{busy}</span>}
          <button
            type="button"
            className="btn primary"
            disabled={!!busy || picked.size === 0}
            onClick={() => void bring()}
          >
            {tp(picked.size, 'Bring over {n} thing', 'Bring over {n} things')}
          </button>
        </footer>
      )}
    </Modal>
  );
}
