import type { LibraryKind, LibraryOption } from '@offivelle/protocol';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { worldStore } from '../../state/worldStore.ts';
import { Brand } from '../../ui/Brand.tsx';
import { Icon } from '../../ui/icons.tsx';
import {
  ACCESS_LABEL,
  type Access,
  type ActionInfo,
  BRAINS,
  type Draft,
  nobody,
  usesRules,
} from './model.ts';

/**
 * The owner's settings for one item — the same form before installing and for installed items:
 * who may use it, which brains, each action, the internet, and the item's own options.
 */
export function SettingsForm({
  kind,
  draft,
  onChange,
  actions,
  options,
  wantsNetwork,
  installing,
  fromInternet = false,
}: {
  kind: LibraryKind;
  draft: Draft;
  onChange: (next: Draft) => void;
  actions: ActionInfo[];
  options: LibraryOption[];
  /** The item says it needs the internet to work. */
  wantsNetwork: boolean;
  /** Keys can be typed only while installing (they are never shown again). */
  installing: boolean;
  /** It came from a link: nobody may use it until the owner chooses. */
  fromInternet?: boolean;
}) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const rules = usesRules(kind);
  if (!rules && options.length === 0) {
    return <p className="lib-foot">{t('Nothing to set up. It’s ready as soon as it’s installed.')}</p>;
  }
  return (
    <div className="lib-settings">
      {rules && <WhoMayUse draft={draft} set={set} fromInternet={fromInternet} />}
      {rules && (
        <section className="lib-group">
          <h4>{t('Which brains')}</h4>
          <div className="lib-box lib-row lib-brains">
            {BRAINS.map((b) => {
              const on = draft.brains.includes(b.id);
              return (
                <button
                  type="button"
                  key={b.id}
                  className={`lib-pick${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => {
                    const next = on ? draft.brains.filter((x) => x !== b.id) : [...draft.brains, b.id];
                    if (next.length) set({ brains: next });
                  }}
                >
                  <Brand id={b.id} size={14} /> {t(b.label)}
                  {on && <Icon name="check" size={13} />}
                </button>
              );
            })}
          </div>
          <p className="lib-foot">
            {t('Agents on a brain you leave out don’t get it. At least one stays on.')}
          </p>
        </section>
      )}
      {rules && actions.length > 0 && (
        <section className="lib-group">
          <h4>{t('What it may do on its own')}</h4>
          <div className="lib-box">
            {actions.map((a) => (
              <div key={a.name} className="lib-row">
                <span className="lib-label">
                  {a.label}
                  {a.hint && <small>{a.hint}</small>}
                </span>
                <fieldset className="seg lib-seg" aria-label={a.label}>
                  {(['auto', 'ask', 'off'] as const).map((v: Access) => (
                    <button
                      type="button"
                      key={v}
                      aria-pressed={(draft.access[a.name] ?? a.initial) === v}
                      onClick={() => set({ access: { ...draft.access, [a.name]: v } })}
                    >
                      {t(ACCESS_LABEL[v])}
                    </button>
                  ))}
                </fieldset>
              </div>
            ))}
          </div>
          <p className="lib-foot">
            {t('Reading can run on its own; changing things asks you; deleting starts off.')}
          </p>
        </section>
      )}
      {rules && (
        <section className="lib-group">
          <div className="lib-box">
            <label className="lib-row">
              <span className="lib-label">
                {t('Internet')}
                <small>
                  {wantsNetwork
                    ? t('It says it needs the internet to work.')
                    : t('Off keeps it to this computer and your company.')}
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="switch"
                checked={draft.network}
                aria-checked={draft.network}
                onChange={(e) => set({ network: e.target.checked })}
              />
            </label>
          </div>
        </section>
      )}
      {options.length > 0 && (
        <section className="lib-group">
          <h4>{t('Its settings')}</h4>
          <div className="lib-box">
            {options.map((o) => (
              <OptionRow key={o.key} o={o} draft={draft} set={set} installing={installing} kind={kind} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function WhoMayUse({
  draft,
  set,
  fromInternet,
}: {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  fromInternet: boolean;
}) {
  const departments = useStore(worldStore, (s) => s.world.departments);
  const allAgents = useStore(worldStore, (s) => s.world.agents);
  const agents = useMemo(
    () =>
      Object.values(allAgents)
        .filter((a) => a.kind === 'managed')
        .sort((a, b) => a.name.localeCompare(b.name)),
    [allAgents],
  );
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  return (
    <section className="lib-group">
      <h4>{t('Who may use it')}</h4>
      <div className="lib-box">
        <div className="lib-row">
          <span className="lib-label">{t('Everyone, or only some')}</span>
          <fieldset className="seg lib-seg" aria-label={t('Who may use it')}>
            <button
              type="button"
              aria-pressed={draft.who === 'everyone'}
              onClick={() => set({ who: 'everyone' })}
            >
              {t('Everyone')}
            </button>
            <button type="button" aria-pressed={draft.who === 'some'} onClick={() => set({ who: 'some' })}>
              {t('Only some')}
            </button>
          </fieldset>
        </div>
        {draft.who === 'some' && (
          <>
            <div className="lib-row lib-stack">
              <span className="lib-label">{t('Departments')}</span>
              <div className="lib-picks">
                {Object.values(departments).map((d) => (
                  <button
                    type="button"
                    key={d.id}
                    className={`lib-pick${draft.departments.includes(d.id) ? ' on' : ''}`}
                    aria-pressed={draft.departments.includes(d.id)}
                    onClick={() => set({ departments: toggle(draft.departments, d.id) })}
                  >
                    <span className="lib-dot" style={{ background: d.accent }} /> {d.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="lib-row lib-stack">
              <span className="lib-label">{t('People')}</span>
              <div className="lib-picks">
                {agents.map((a) => (
                  <button
                    type="button"
                    key={a.id}
                    className={`lib-pick${draft.agents.includes(a.id) ? ' on' : ''}`}
                    aria-pressed={draft.agents.includes(a.id)}
                    title={a.role}
                    onClick={() => set({ agents: toggle(draft.agents, a.id) })}
                  >
                    {a.name}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      <p className={`lib-foot${nobody(draft) ? ' warn' : ''}`}>
        {nobody(draft)
          ? fromInternet
            ? t('Things from the internet start with nobody. Pick departments or people, now or later.')
            : t('Nobody yet. Pick departments or people, now or later.')
          : draft.who === 'everyone'
            ? t('Every agent may use it, including people you hire later.')
            : t('Only the departments and people you picked.')}
      </p>
    </section>
  );
}

function OptionRow({
  o,
  draft,
  set,
  installing,
  kind,
}: {
  o: LibraryOption;
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  installing: boolean;
  kind: LibraryKind;
}) {
  const label = (
    <span className="lib-label">
      <span>
        {o.label}
        {o.required && <em className="lib-req"> · {t('required')}</em>}
      </span>
      {o.help && <small>{o.help}</small>}
    </span>
  );
  if (o.type === 'boolean') {
    const on = draft.options[o.key] === true;
    return (
      <label className="lib-row">
        {label}
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={on}
          aria-checked={on}
          onChange={(e) => set({ options: { ...draft.options, [o.key]: e.target.checked } })}
        />
      </label>
    );
  }
  if (o.type === 'secret') {
    if (!installing) {
      return (
        <div className="lib-row lib-stack">
          {label}
          <small className="lib-hint">
            <Icon name="lock" size={12} />{' '}
            {kind === 'app'
              ? t('Saved and hidden. Change it under the app’s controls above.')
              : t('Saved and hidden. To change it, remove the item and install it again.')}
          </small>
        </div>
      );
    }
    return (
      <label className="lib-row lib-stack">
        {label}
        <input
          className="lib-input"
          type="password"
          autoComplete="off"
          value={draft.secrets[o.key] ?? ''}
          onChange={(e) => set({ secrets: { ...draft.secrets, [o.key]: e.target.value } })}
        />
        <small className="lib-hint">
          <Icon name="lock" size={12} />{' '}
          {t(
            'Kept in Offivelle Bots’ key store on this computer. Agents never see it, and it’s never shown again.',
          )}
        </small>
      </label>
    );
  }
  const value = draft.options[o.key];
  return (
    <label className="lib-row lib-stack">
      {label}
      <input
        className="lib-input"
        type={o.type === 'number' ? 'number' : 'text'}
        value={value === undefined ? '' : String(value)}
        placeholder={o.type === 'folder' ? '/Users/you/Documents/Folder' : undefined}
        spellCheck={false}
        onChange={(e) => {
          const raw = e.target.value;
          const next = { ...draft.options };
          if (raw === '') delete next[o.key];
          else next[o.key] = raw;
          set({ options: next });
        }}
      />
      {o.type === 'folder' && (
        <small className="lib-hint">{t('The full path of a folder on this computer.')}</small>
      )}
    </label>
  );
}
