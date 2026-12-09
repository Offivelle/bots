import {
  type AppearanceCommand,
  appearanceItem,
  characterAppearance,
  isThreadSkin,
  ownsItem,
  roomAppearance,
  roomTheme,
  rosterSkin,
  THREAD_COLLECTION,
  THREAD_ROOM_ITEMS,
  THREAD_ROSTER,
} from '@offivelle/protocol';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../i18n/index.ts';
import { api } from '../net/api.ts';
import { closeDialog, focusRoom, worldStore } from '../state/worldStore.ts';
import { PALETTES, themedRooms } from '../world/common-thread/rooms.ts';
import { SWATCHES } from '../world/common-thread/swatches.ts';
import type { PurlClip } from '../world/common-thread/ThreadBody.tsx';
import { roomsById } from '../world/floorplan.ts';
import { CollectionPreview } from './CollectionPreview.tsx';
import { Modal } from './Modal.tsx';
import './collections.css';

const POSES: Array<[PurlClip, string]> = [
  ['idle', tx('Relax')],
  ['walk', tx('Walk')],
  ['sit_desk', tx('Type')],
  ['sit_chair', tx('Sit')],
  ['wave', tx('Wave')],
  ['phone', tx('Phone')],
  ['drink', tx('Coffee')],
];
const roomName = (id: string) => roomsById.get(id)?.name ?? id;

export function Collections() {
  const world = useStore(worldStore, (s) => s.world);
  const connected = useStore(worldStore, (s) => s.connection === 'live' && !s.replay);
  const [mode, setMode] = useState<'character' | 'office'>('character');
  const [agentId, setAgentId] = useState(
    worldStore.getState().selectedAgentId ?? Object.keys(world.agents)[0] ?? '',
  );
  const agent = world.agents[agentId];
  const [skin, setSkin] = useState(() => rosterSkin(agent?.departmentId));
  const [roomId, setRoomId] = useState(() => {
    const home = agent?.homeRoomId;
    return home && themedRooms.includes(home) ? home : 'ceo';
  });
  const [theme, setTheme] = useState(() => roomTheme(roomId) ?? 'realistic');
  const [pose, setPose] = useState<PurlClip>('idle');
  const [busy, setBusy] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => {
    let active = true;
    if (!connected) {
      setCanEdit(false);
      return;
    }
    fetch('/v1/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((actor) => {
        if (active) setCanEdit(actor?.role === 'owner' || actor?.role === 'admin');
      })
      .catch(() => {
        if (active) setCanEdit(false);
      });
    return () => {
      active = false;
    };
  }, [connected]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const owned = (id: string) => ownsItem(world.appearance, id);
  const current = mode === 'character' ? skin : theme;
  const wearing = characterAppearance(world.appearance, agent);
  const equipped =
    mode === 'character'
      ? skin === 'realistic'
        ? !isThreadSkin(wearing)
        : wearing === skin
      : roomAppearance(world.appearance, roomId) === theme;
  const item = appearanceItem(current);
  const roomItems = THREAD_ROOM_ITEMS.filter((i) => i.roomIds?.includes(roomId));
  const pickRoom = (id: string) => {
    setRoomId(id);
    setTheme(roomTheme(id) ?? 'realistic');
  };
  const act = async (command: AppearanceCommand, success: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.appearance(command);
      setMessage(success);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || !connected || !canEdit;
  const palette = item?.family ? PALETTES[item.family] : undefined;
  const swatches: Array<[string, string]> =
    mode === 'character'
      ? (SWATCHES[skin] ?? [])
      : palette
        ? [
            [palette.walls, t('Walls')],
            [palette.accent, t('Accent')],
            [palette.floor, t('Floor')],
            [palette.seat, t('Seats')],
          ]
        : [];
  const department = item?.departmentId ? world.departments[item.departmentId]?.name : undefined;
  return (
    <Modal title={t('Collections')} icon="palette" onClose={closeDialog} wide className="thread-modal">
      <div className="thread-heading">
        <div>
          <span className="thread-kicker">{t('THE STUDIO SERIES / 001')}</span>
          <h3>
            Common Thread<span className="thread-volume">01</span>
          </h3>
          <p>{t('Thirteen characters. A place for each of them.')}</p>
        </div>
        <span className="thread-edition">
          {t('ORIGINAL COLLECTION')}
          <br />
          {t('13 CHARACTERS · 9 ROOMS')}
        </span>
      </div>
      <div className="thread-layout">
        <div className="thread-stage">
          <fieldset className="thread-tabs" aria-label={t('Preview subject')}>
            {(['character', 'office'] as const).map((m) => (
              <button type="button" key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m === 'character' ? t('Character') : t('Office')}
              </button>
            ))}
          </fieldset>
          <section
            className="thread-canvas"
            aria-label={
              mode === 'character' ? t('Interactive character preview') : t('Interactive office preview')
            }
          >
            <CollectionPreview mode={mode} skin={skin} theme={theme} pose={pose} roomId={roomId} />
          </section>
          <span className="thread-drag">{t('Drag to rotate · Scroll to zoom')}</span>
          {mode === 'character' && (
            <fieldset className="thread-poses" aria-label={t('Preview animation')}>
              {POSES.map(([id, label]) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={pose === id}
                  disabled={id === 'wave' && !isThreadSkin(skin)}
                  onClick={() => setPose(id)}
                >
                  {t(label)}
                </button>
              ))}
            </fieldset>
          )}
        </div>
        <div className="thread-details">
          {mode === 'character' ? (
            <fieldset className="thread-roster" aria-label={t('Characters')}>
              {THREAD_ROSTER.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  aria-pressed={skin === s.id}
                  title={world.departments[s.departmentId ?? '']?.name}
                  onClick={() => setSkin(s.id)}
                >
                  <span style={{ background: SWATCHES[s.id]?.[0]?.[0] }} aria-hidden="true" />
                  {s.name}
                </button>
              ))}
              <button type="button" aria-pressed={skin === 'realistic'} onClick={() => setSkin('realistic')}>
                <span className="thread-real" aria-hidden="true" />
                {t('Realistic')}
              </button>
            </fieldset>
          ) : (
            <fieldset className="thread-roster" aria-label={t('Rooms')}>
              {themedRooms.map((id) => (
                <button type="button" key={id} aria-pressed={roomId === id} onClick={() => pickRoom(id)}>
                  <span
                    style={{ background: PALETTES[appearanceItem(roomTheme(id) ?? '')?.family ?? '']?.walls }}
                    aria-hidden="true"
                  />
                  {roomName(id)}
                </button>
              ))}
            </fieldset>
          )}
          <div className="thread-product-heading">
            <span className="thread-kicker">
              {mode === 'character'
                ? `01 / ${department ? department.toUpperCase() : t('THE CHARACTER')}`
                : `02 / ${roomName(roomId).toUpperCase()}`}
            </span>
            <h4>
              {mode === 'character'
                ? item
                  ? t('Meet {name}.', { name: item.name })
                  : t('The original look.')
                : item
                  ? `${item.name}.`
                  : t('Your familiar office.')}
            </h4>
          </div>
          <p className="thread-description">
            {mode === 'character'
              ? (item?.description ??
                t(
                  'The realistic people remain available. Switching back restores the person this character wore before.',
                ))
              : (item?.description ??
                t('The existing room, with its original materials, furniture and lighting.'))}
          </p>
          {swatches.length > 0 && (
            <div className="thread-swatches">
              {swatches.map(([color, name]) => (
                <span key={name} style={{ background: color }} title={name} />
              ))}
              <small>{swatches.map(([, name]) => name.toUpperCase()).join(' / ')}</small>
            </div>
          )}
          {mode === 'office' && (
            <label className="thread-field" htmlFor="thread-item">
              {t('Office treatment')}
              <select
                id="thread-item"
                aria-label={t('Office treatment')}
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
              >
                {roomItems
                  .slice()
                  .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'environment' ? -1 : 1))
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {i.kind === 'walls' ? t('Walls only') : t('Complete room')}
                    </option>
                  ))}
                <option value="realistic">{t('Realistic · Original')}</option>
              </select>
            </label>
          )}
          {mode === 'character' && (
            <label className="thread-field" htmlFor="thread-agent">
              {t('Dress a company character')}
              <select id="thread-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                {Object.values(world.agents).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.role}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="thread-scope">
            {mode === 'character'
              ? `${t('Skin changes the body, clothing and accessories. Roles, work and interactions stay with the character.')}${
                  agent && skin !== rosterSkin(agent.departmentId)
                    ? ` ${t("Made for {name}'s team: {skin}.", {
                        name: agent.name,
                        skin: appearanceItem(rosterSkin(agent.departmentId))?.name ?? '',
                      })}`
                    : ''
                }`
              : !item
                ? t('ORIGINAL ROOM · Restore all original materials and furniture.')
                : item.kind === 'walls'
                  ? t('WALLS ONLY · Wall finish and panels. Floor, furniture and lights stay as they are.')
                  : t(
                      'COMPLETE ROOM · Walls, floor, seat covers, rugs, soft seating and lamps. Every desk, seat, door and route stays where it is.',
                    )}
          </div>
          <button
            className="thread-primary"
            type="button"
            disabled={disabled || (owned(current) && (equipped || (mode === 'character' && !agentId)))}
            onClick={() => {
              if (!owned(current))
                void act(
                  { action: 'acquire', itemId: current },
                  t('Added to your collection. Ready to equip.'),
                );
              else
                void act(
                  mode === 'character'
                    ? { action: 'skin', itemId: skin, agentId }
                    : { action: 'room', itemId: theme, roomId },
                  t('Appearance equipped and saved.'),
                );
            }}
          >
            {busy
              ? t('Saving…')
              : !owned(current)
                ? t('Add to collection · Free')
                : equipped
                  ? t('Equipped')
                  : mode === 'character'
                    ? t('Equip character skin')
                    : t('Apply to {room}', { room: roomName(roomId) })}
          </button>
          <div className="thread-bundle">
            <div>
              <strong>{t('The complete collection')}</strong>
              <small>{t('13 characters + both treatments for all 9 rooms')}</small>
            </div>
            <button
              type="button"
              disabled={disabled || (owned(THREAD_COLLECTION) && !agentId)}
              onClick={() =>
                void act(
                  owned(THREAD_COLLECTION)
                    ? { action: 'collection', agentId, roomId }
                    : { action: 'acquire', itemId: THREAD_COLLECTION },
                  owned(THREAD_COLLECTION)
                    ? agent
                      ? t('{name} and {room} now wear the collection.', {
                          name: agent.name,
                          room: roomName(roomId),
                        })
                      : t('The character and {room} now wear the collection.', { room: roomName(roomId) })
                    : t('The whole collection is now yours.'),
                )
              }
            >
              {owned(THREAD_COLLECTION) ? t('Equip set') : t('Get free set')}
            </button>
          </div>
          {owned(THREAD_COLLECTION) && (
            <div className="thread-bundle">
              <div>
                <strong>{t('The whole company')}</strong>
                <small>
                  {t("Each agent wears their team's character; each room gets its complete theme")}
                </small>
              </div>
              <div className="thread-pair">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void act(
                      { action: 'company', look: 'collection' },
                      t('Everyone is dressed in Common Thread.'),
                    )
                  }
                >
                  {t('Dress everyone')}
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void act(
                      { action: 'company', look: 'realistic' },
                      t('Everyone and every room is realistic again, with their own looks back.'),
                    )
                  }
                >
                  {t('All realistic')}
                </button>
              </div>
            </div>
          )}
          <details className="thread-defaults">
            <summary>{t('Default appearance')}</summary>
            <p>
              {t(
                "Used by characters and rooms without their own choice. Existing choices are kept. “By team” gives each agent their department's character and each room its complete theme.",
              )}
            </p>
            <label className="thread-field">
              {t('New character default')}
              <select
                disabled={disabled}
                value={world.appearance.defaults.character}
                onChange={(e) =>
                  void act(
                    {
                      action: 'defaults',
                      character: e.target.value,
                      office: world.appearance.defaults.office,
                    },
                    t('Default saved.'),
                  )
                }
              >
                <option value="realistic">{t('Realistic')}</option>
                <option value={THREAD_COLLECTION} disabled={!owned(THREAD_COLLECTION)}>
                  {owned(THREAD_COLLECTION)
                    ? t('Common Thread · by team')
                    : t('Common Thread · by team · get the set first')}
                </option>
                {THREAD_ROSTER.map((s) => (
                  <option key={s.id} value={s.id} disabled={!owned(s.id)}>
                    {owned(s.id) ? s.name : t('{name} · acquire first', { name: s.name })}
                  </option>
                ))}
              </select>
            </label>
            <label className="thread-field">
              {t('Office default')}
              <select
                disabled={disabled}
                value={world.appearance.defaults.office}
                onChange={(e) =>
                  void act(
                    {
                      action: 'defaults',
                      character: world.appearance.defaults.character,
                      office: e.target.value,
                    },
                    t('Default saved.'),
                  )
                }
              >
                <option value="realistic">{t('Realistic')}</option>
                <option value={THREAD_COLLECTION} disabled={!owned(THREAD_COLLECTION)}>
                  {t('Common Thread · complete in every room')}
                </option>
                {THREAD_ROOM_ITEMS.map((i) => (
                  <option key={i.id} value={i.id} disabled={!owned(i.id)}>
                    {i.name} · {(i.roomIds ?? []).map(roomName).join(', ')}
                  </option>
                ))}
              </select>
            </label>
          </details>
          <div aria-live="polite">
            {message && <p className="thread-feedback">{message}</p>}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {connected && !canEdit && (
              <p className="thread-feedback">
                {t('Preview available. An admin or owner can change company appearances.')}
              </p>
            )}
            {!connected && (
              <p className="thread-feedback">
                {t('Preview available. Connect to the live company to equip.')}
              </p>
            )}
          </div>
        </div>
      </div>
      <footer className="thread-footer">
        <span>{t('Free · 13 characters · 9 rooms · Paid checkout not connected')}</span>
        <button
          type="button"
          className="btn"
          onClick={() => {
            focusRoom(roomId);
            closeDialog();
          }}
        >
          {t('View {room}', { room: roomName(roomId) })}
        </button>
      </footer>
    </Modal>
  );
}
