import type { AgentEvent, CompanyMap, MapKind, MapNode } from '@offivelle/protocol';
import { MAP_KINDS } from '@offivelle/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { closeDialog, openDialog, selectAgent, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { Modal } from '../Modal.tsx';
import { layout, separate } from './layout.ts';
import { groupsOf, insideGroup, kindWord, neighbours, searchMap } from './view.ts';

const W = 1000;
const H = 600;

/** Where something is happening right now: agents at work, and files changed in the last minutes. */
function useLive(): Set<string> {
  const agents = useStore(worldStore, (s) => s.world.agents);
  const feed = useStore(worldStore, (s) => s.feed);
  return useMemo(() => {
    const live = new Set<string>();
    for (const a of Object.values(agents)) {
      if (a.status !== 'idle' && a.status !== 'offline') live.add(`agent:${a.id}`);
    }
    const since = Date.now() - 3 * 60_000;
    for (const e of feed as AgentEvent[]) {
      if (e.ts < since || e.kind !== 'tool.finished' || !e.tool?.summary) continue;
      if (['Write', 'Edit', 'MultiEdit'].includes(e.tool.name))
        live.add(`file:${e.agentId}/${e.tool.summary}`);
    }
    return live;
  }, [agents, feed]);
}

/**
 * The Map: everything the company knows about and how it hangs together, as a picture. Groups
 * first; a click goes inside one; a click on a thing says in words what it is connected to.
 */
export function MapPanel() {
  const [map, setMap] = useState<CompanyMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<ReadonlySet<MapKind>>(new Set());
  const live = useLive();
  const seq = useStore(worldStore, (s) => s.world.seq);

  // Fresh when opened, and again a moment after something happens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: seq is the signal that something happened
  useEffect(() => {
    let on = true;
    const timer = window.setTimeout(
      () =>
        void api
          .map()
          .then((m) => {
            if (!on) return;
            setMap(m);
            setError(null);
          })
          .catch((err) => on && setError((err as Error).message)),
      map ? 3500 : 0,
    );
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [seq]);

  const top = useMemo(() => (map ? groupsOf(map, hidden) : { bubbles: [], ties: [] }), [map, hidden]);
  const inside = useMemo(
    () => (map && group ? insideGroup(map, group, hidden, picked) : null),
    [map, group, hidden, picked],
  );
  const most = Math.max(1, ...top.bubbles.map((b) => b.count));
  // How big each thing is drawn: a group by how much is in it, a thing by how connected it is.
  const sizes = useMemo(
    () =>
      new Map<string, number>(
        inside
          ? inside.nodes.map((n) => [n.id, 7 + Math.min(14, Math.sqrt(n.links) * 3)])
          : top.bubbles.map((b) => [b.id, 26 + 44 * Math.sqrt(b.count / most)]),
      ),
    [inside, top, most],
  );
  const placed = useMemo(() => {
    const ids = inside ? inside.nodes.map((n) => n.id) : top.bubbles.map((b) => b.id);
    const links = inside ? inside.links : top.ties;
    // Linked things are drawn near each other, then moved apart so none hides another
    // (inside a group, with room for the name under each).
    const drawn = layout(ids, links).map((p) => ({
      id: p.id,
      x: p.x * W,
      y: p.y * H,
      r: (sizes.get(p.id) ?? 10) + (inside ? 12 : 0),
    }));
    return new Map(separate(drawn, W, H).map((p) => [p.id, p]));
  }, [inside, top, sizes]);
  const found = useMemo(() => (map ? searchMap(map, query) : []), [map, query]);
  const node = map && picked ? map.nodes.find((n) => n.id === picked) : undefined;
  const around = useMemo(() => (map && picked ? neighbours(map, picked) : []), [map, picked]);
  const liveGroups = useMemo(() => {
    const out = new Set<string>();
    if (map) for (const n of map.nodes) if (live.has(n.id)) out.add(n.group);
    return out;
  }, [map, live]);

  const go = (n: MapNode) => {
    setGroup(n.group);
    setPicked(n.id);
    setQuery('');
  };
  const pos = (id: string) => {
    const p = placed.get(id);
    return { x: p?.x ?? W / 2, y: p?.y ?? H / 2 };
  };

  return (
    <Modal title={t('The Map')} icon="map" onClose={closeDialog} wide className="map-sheet">
      <p className="hint map-intro">
        {t(
          'Everything your company knows about, and how it hangs together. Your agents use it to find what their colleagues made and how things are connected.',
        )}
      </p>
      <div className="map-bar">
        <label className="map-search">
          <Icon name="search" size={15} />
          <input
            type="search"
            value={query}
            placeholder={t('Find a person, a task, a note, a file…')}
            aria-label={t('Search the map')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <fieldset className="map-kinds" aria-label={t('What to show')}>
          {MAP_KINDS.filter((k) => k !== 'department').map((k) => (
            <button
              type="button"
              key={k}
              className={`btn small kind-${k}`}
              aria-pressed={!hidden.has(k)}
              onClick={() => {
                const next = new Set(hidden);
                if (next.has(k)) next.delete(k);
                else next.add(k);
                setHidden(next);
              }}
            >
              <span className="map-dot" aria-hidden="true" /> {kindWord(k)}
            </button>
          ))}
        </fieldset>
      </div>
      {query && (
        <ul className="map-found" aria-label={t('Search results')}>
          {found.length === 0 && <li className="hint">{t('Nothing on the map is called that.')}</li>}
          {found.map((n) => (
            <li key={n.id}>
              <button type="button" className={`btn small kind-${n.kind}`} onClick={() => go(n)}>
                <span className="map-dot" aria-hidden="true" /> {n.label}
                <span className="muted"> · {kindWord(n.kind)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
      <div className="map-body">
        <div className="map-picture">
          <nav className="map-crumbs" aria-label={t('Where you are on the map')}>
            <button
              type="button"
              className="linklike"
              disabled={!group}
              onClick={() => {
                setGroup(null);
                setPicked(null);
              }}
            >
              {t('Everything')}
            </button>
            {group && <span> ▸ {group}</span>}
            {inside && inside.more > 0 && (
              <span className="muted"> · {tp(inside.more, '{n} more not drawn', '{n} more not drawn')}</span>
            )}
          </nav>
          {!map ? (
            <p className="hint map-empty">{t('Drawing the map…')}</p>
          ) : map.nodes.length === 0 ? (
            <p className="hint map-empty">
              {t('Nothing to show yet. The map fills as your team works, writes notes and makes files.')}
            </p>
          ) : (
            <svg viewBox={`0 0 ${W} ${H}`} className="map-svg" aria-label={t('The map')}>
              {(inside ? inside.links : top.ties).map((l) => {
                const a = pos(l.from);
                const b = pos(l.to);
                const sure = !('sure' in l) || l.sure;
                const weight = 'weight' in l ? l.weight : 1;
                return (
                  <line
                    key={`${l.from}>${l.to}>${'kind' in l ? l.kind : ''}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    className={`map-line${sure ? '' : ' guess'}${picked && (l.from === picked || l.to === picked) ? ' on' : ''}`}
                    strokeWidth={Math.min(6, 1 + Math.log2(weight))}
                  />
                );
              })}
              {inside
                ? inside.nodes.map((n) => {
                    const p = pos(n.id);
                    const r = sizes.get(n.id) ?? 10;
                    const named = inside.nodes.length <= 40 || n.links >= 3 || n.id === picked;
                    return (
                      // biome-ignore lint/a11y/useSemanticElements: an SVG shape can't be a <button>
                      <g
                        key={n.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${n.label}, ${kindWord(n.kind)}`}
                        aria-pressed={n.id === picked}
                        className={`map-node kind-${n.kind}${n.id === picked ? ' on' : ''}${live.has(n.id) ? ' live' : ''}`}
                        transform={`translate(${p.x} ${p.y})`}
                        onClick={() => setPicked(n.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setPicked(n.id);
                          }
                        }}
                      >
                        <title>{`${n.label} · ${kindWord(n.kind)}`}</title>
                        {live.has(n.id) && <circle r={r + 6} className="map-pulse" />}
                        <circle r={r} />
                        {named && (
                          <text y={r + 13} textAnchor="middle">
                            {n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label}
                          </text>
                        )}
                      </g>
                    );
                  })
                : top.bubbles.map((b) => {
                    const p = pos(b.id);
                    const r = sizes.get(b.id) ?? 30;
                    return (
                      // biome-ignore lint/a11y/useSemanticElements: an SVG shape can't be a <button>
                      <g
                        key={b.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${b.id}, ${tp(b.count, '{n} thing', '{n} things')}`}
                        className={`map-node bubble kind-${b.kind}${liveGroups.has(b.id) ? ' live' : ''}`}
                        transform={`translate(${p.x} ${p.y})`}
                        onClick={() => setGroup(b.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setGroup(b.id);
                          }
                        }}
                      >
                        <title>{b.id}</title>
                        {liveGroups.has(b.id) && <circle r={r + 8} className="map-pulse" />}
                        <circle r={r} />
                        <text textAnchor="middle" y={-2}>
                          {b.id.length > 22 ? `${b.id.slice(0, 21)}…` : b.id}
                        </text>
                        <text textAnchor="middle" y={15} className="count">
                          {b.count}
                        </text>
                      </g>
                    );
                  })}
            </svg>
          )}
          <p className="hint map-legend">
            <span className="map-line-key" aria-hidden="true" /> {t('read from the records')}
            <span className="map-line-key guess" aria-hidden="true" />{' '}
            {t('worked out from the text (may be wrong)')}
            <span className="map-pulse-key" aria-hidden="true" /> {t('something is happening here now')}
          </p>
        </div>
        <aside className="map-card" aria-label={t('About what you picked')} aria-live="polite">
          {!node ? (
            <p className="hint">
              {group
                ? t('Pick something to see what it is connected to.')
                : t('Pick a group to go inside it, or search for something by name.')}
            </p>
          ) : (
            <>
              <h3 className={`kind-${node.kind}`}>
                <span className="map-dot" aria-hidden="true" /> {node.label}
              </h3>
              <p className="muted">
                {kindWord(node.kind)}
                {node.about ? ` · ${node.about}` : ''}
              </p>
              {node.kind === 'agent' && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    selectAgent(node.id.slice('agent:'.length));
                    openDialog('screen');
                  }}
                >
                  <Icon name="monitor" size={14} /> {t('Watch {name} work', { name: node.label })}
                </button>
              )}
              {around.length === 0 ? (
                <p className="hint">{t('Not connected to anything yet.')}</p>
              ) : (
                <dl>
                  {[...new Set(around.map((a) => a.phrase))].map((phrase) => (
                    <div key={phrase}>
                      <dt>{phrase}</dt>
                      {around
                        .filter((a) => a.phrase === phrase)
                        .slice(0, 12)
                        .map((a) => (
                          <dd key={a.node.id}>
                            <button
                              type="button"
                              className={`linklike kind-${a.node.kind}`}
                              onClick={() => go(a.node)}
                            >
                              {a.node.label}
                            </button>
                            {!a.sure && <span className="muted"> · {t('a guess')}</span>}
                          </dd>
                        ))}
                      {around.filter((a) => a.phrase === phrase).length > 12 && (
                        <dd className="muted">
                          {t('and {n} more', { n: around.filter((a) => a.phrase === phrase).length - 12 })}
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
              )}
            </>
          )}
        </aside>
      </div>
    </Modal>
  );
}
