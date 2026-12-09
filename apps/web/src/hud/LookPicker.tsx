import { isThreadSkin, ownsItem, THREAD_ROSTER } from '@offivelle/protocol';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import { api, type OwnCharacter } from '../net/api.ts';
import { openDialog, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { portraitUrl, usePeople } from '../world/people.ts';
import { CharacterUpload } from './OwnModelUpload.tsx';

/** Choose which person an agent looks like — a row of portraits. */
export function LookPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const people = usePeople();
  const appearance = useStore(worldStore, (s) => s.world.appearance);
  const skins = THREAD_ROSTER.filter((s) => ownsItem(appearance, s.id));
  const [collection, setCollection] = useState<'all' | 'tailored' | 'everyday'>('all');
  // The owner's own characters (figures they brought, rigged by Offivelle Bots).
  const [own, setOwn] = useState<OwnCharacter[]>([]);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    api
      .characters()
      .then((r) => setOwn(r.characters))
      .catch(() => setOwn([]));
  }, []);
  if (people.length < 2) return null;
  return (
    <div className="look-library">
      <div className="look-filters">
        {skins.length > 0 && (
          <select
            className={`look-filter${isThreadSkin(value) ? ' picked' : ''}`}
            aria-label={t('Common Thread character')}
            value={isThreadSkin(value) ? value : ''}
            onChange={(e) => e.target.value && onChange(e.target.value)}
          >
            <option value="">Common Thread…</option>
            {skins.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {own.length > 0 && (
          <select
            className={`look-filter${value.startsWith('char:') ? ' picked' : ''}`}
            aria-label={t('Your characters')}
            value={value.startsWith('char:') ? value : ''}
            onChange={(e) => e.target.value && onChange(e.target.value)}
          >
            <option value="">{t('Your characters…')}</option>
            {own.map((c) => (
              <option key={c.id} value={`char:${c.id}`}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="look-filter" onClick={() => openDialog('collections')}>
          {t('Browse collections')}
        </button>
        <button
          type="button"
          className="look-filter"
          aria-pressed={adding}
          onClick={() => setAdding((a) => !a)}
        >
          {t('Add your own…')}
        </button>
      </div>
      {adding && (
        <CharacterUpload
          onAdded={(c) => {
            setOwn((list) => [c, ...list]);
            onChange(`char:${c.id}`);
          }}
        />
      )}
      <fieldset className="look-filters" aria-label={t('Character styles')}>
        {(['all', 'tailored', 'everyday'] as const).map((style) => (
          <button
            type="button"
            className="look-filter"
            key={style}
            aria-pressed={collection === style}
            onClick={() => setCollection(style)}
          >
            {style === 'all'
              ? t('All {n}', { n: people.length })
              : style === 'tailored'
                ? t('Tailored')
                : t('Everyday')}
          </button>
        ))}
      </fieldset>
      <fieldset className="look-picker" aria-label={t('Character looks')}>
        {people
          .filter((p) => collection === 'all' || (p.collection ?? 'tailored') === collection)
          .map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === value}
              className={`look${p.id === value ? ' on' : ''}`}
              title={p.label ?? p.id.replace(/_/g, ' ')}
              aria-label={p.label ?? p.id.replace(/_/g, ' ')}
              onClick={() => onChange(p.id)}
            >
              {p.portrait ? (
                <img src={portraitUrl(p.id)} alt="" loading="lazy" />
              ) : (
                <span>{p.gender[0]}</span>
              )}
              {p.id === value && (
                <span className="look-check" aria-hidden="true">
                  <Icon name="check" size={11} strokeWidth={3} />
                </span>
              )}
            </button>
          ))}
      </fieldset>
    </div>
  );
}
