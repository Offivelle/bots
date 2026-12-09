import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.ts';
import { openDialog } from '../state/worldStore.ts';
import { docsUrl } from '../ui/docs.ts';
import { STATUS_LABEL, type WorldsList, worldsBridge } from './worlds.ts';

/**
 * The company name at the top-left, in the Mac app: every company with its projects (each a world
 * of its own — its own team, files and memory, all of them working at once). Open one, pause or
 * resume another, add a project or a company.
 */
export function WorldSwitcher({ onClose }: { onClose: () => void }) {
  const bridge = worldsBridge();
  const [list, setList] = useState<WorldsList | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Which form is open: a project in that company (its id), or a new company. */
  const [adding, setAdding] = useState<string | null>(null);
  const [company, setCompany] = useState('');
  const [project, setProject] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    void bridge?.list().then(setList);
  }, [bridge]);
  useEffect(() => {
    refresh();
    return bridge?.onChanged(refresh);
  }, [bridge, refresh]);
  // Esc, or a click anywhere else, closes it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const click = (e: PointerEvent) => {
      const target = e.target as Node;
      if (box.current?.contains(target) || (target as Element).closest?.('.brand .company')) return;
      onClose();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', click);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', click);
    };
  }, [onClose]);

  if (!bridge) return null;
  const open = (id: string) => {
    onClose();
    void bridge.open(id);
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!adding) return;
    setBusy(true);
    setError(null);
    const done =
      adding === 'company'
        ? await bridge.addCompany(company, project || t('Main'))
        : await bridge.addProject(adding, project);
    setBusy(false);
    if (!done.ok) return setError(done.error ?? t('That didn’t work.'));
    onClose();
  };
  const startAdding = (what: string) => {
    setAdding(what);
    setCompany('');
    setProject('');
    setError(null);
  };

  return (
    <div className="world-switcher glass" role="dialog" aria-label={t('Companies and projects')} ref={box}>
      {list?.companies.map((c) => (
        <section key={c.id}>
          <h4>{c.name}</h4>
          <ul>
            {c.projects.map((p) => (
              <li key={p.id} className={p.id === list.active ? 'on' : ''}>
                <button
                  type="button"
                  className="project"
                  aria-current={p.id === list.active ? 'true' : undefined}
                  onClick={() => (p.id === list.active ? onClose() : open(p.id))}
                >
                  <span className={`dot ${p.status}`} aria-hidden="true" />
                  <span className="name">{p.name}</span>
                  {STATUS_LABEL[p.status] && <small>{t(STATUS_LABEL[p.status])}</small>}
                </button>
                {!p.first &&
                  p.id !== list.active &&
                  (p.status === 'running' || p.status === 'starting' ? (
                    <button type="button" className="btn ghost small" onClick={() => void bridge.pause(p.id)}>
                      {t('Pause')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => void bridge.resume(p.id)}
                    >
                      {t('Resume')}
                    </button>
                  ))}
              </li>
            ))}
          </ul>
          {adding === c.id ? (
            <form className="world-add" onSubmit={(e) => void add(e)}>
              <input
                // biome-ignore lint/a11y/noAutofocus: the form was just opened to type a name
                autoFocus
                aria-label={t('Project name')}
                placeholder={t('Project name')}
                value={project}
                maxLength={60}
                onChange={(e) => setProject(e.target.value)}
              />
              <button type="submit" className="btn small primary" disabled={busy || !project.trim()}>
                {t('Add')}
              </button>
            </form>
          ) : (
            <button type="button" className="btn ghost small add" onClick={() => startAdding(c.id)}>
              + {t('Add a project')}
            </button>
          )}
        </section>
      ))}
      {adding === 'company' ? (
        <form className="world-add company" onSubmit={(e) => void add(e)}>
          <input
            // biome-ignore lint/a11y/noAutofocus: the form was just opened to type a name
            autoFocus
            aria-label={t('Company name')}
            placeholder={t('Company name')}
            value={company}
            maxLength={60}
            onChange={(e) => setCompany(e.target.value)}
          />
          <input
            aria-label={t('First project')}
            placeholder={t('First project (e.g. Main)')}
            value={project}
            maxLength={60}
            onChange={(e) => setProject(e.target.value)}
          />
          <button type="submit" className="btn small primary" disabled={busy || !company.trim()}>
            {t('Add the company')}
          </button>
        </form>
      ) : (
        <button type="button" className="btn ghost small add" onClick={() => startAdding('company')}>
          + {t('Add a company')}
        </button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <hr />
      <button
        type="button"
        className="btn ghost small"
        onClick={() => {
          onClose();
          openDialog('company');
        }}
      >
        {t('Edit company & CEO')}
      </button>
      <p className="hint">
        {t(
          'Every project is a world of its own: its own team, files and memory. All of them keep working, even when you look at another one.',
        )}{' '}
        <a href={docsUrl('companies-and-projects')} target="_blank" rel="noreferrer">
          {t('How this works')}
        </a>
      </p>
    </div>
  );
}
