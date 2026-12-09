import type { MadeProp } from '@offivelle/protocol';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api } from '../net/api.ts';
import { closeDialog, focusRoom, worldStore } from '../state/worldStore.ts';
import { Icon } from '../ui/icons.tsx';
import { useRooms } from '../world/layout.ts';
import { Modal } from './Modal.tsx';
import { PropUpload } from './OwnModelUpload.tsx';

function readImage(file: File): Promise<{ mime: string; data: string; preview: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ mime: file.type, data: url.slice(url.indexOf(',') + 1), preview: url });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Connect the owner's free Hugging Face account (its token gives free GPU time). */
function ConnectHf({ onConnected }: { onConnected: () => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.connectHf(token);
      setToken('');
      onConnected();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form hf-connect" onSubmit={submit}>
      <p className="lead">
        {tr(
          "Objects are made with free, open AI models (FLUX and Microsoft TRELLIS.2) on Hugging Face's free GPUs. Connect your free Hugging Face account once: create a {type} token at {link} and paste it here. It stays on this Mac and is never shown again.",
          {
            type: <b>Read</b>,
            link: (
              <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">
                huggingface.co/settings/tokens
              </a>
            ),
          },
        )}
      </p>
      <label>
        {t('Hugging Face token')}
        <input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="hf_…"
        />
      </label>
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="submit" className="btn primary" disabled={busy || !token.startsWith('hf_')}>
          {busy ? t('Checking…') : t('Connect')}
        </button>
      </footer>
    </form>
  );
}

function PropRow({ p, roomName }: { p: MadeProp; roomName: string }) {
  const [error, setError] = useState<string | null>(null);
  const placing = useStore(worldStore, (s) => s.placingPropId === p.id);
  const act = (fn: () => Promise<unknown>) => fn().catch((e: Error) => setError(e.message));
  return (
    <li className={`made-prop ${p.status}`}>
      <img
        src={`/v1/props/${p.id}/image.png`}
        alt=""
        onError={(e) => (e.currentTarget.style.visibility = 'hidden')}
      />
      <div className="made-info">
        <strong>{p.name}</strong>
        <span className="muted">
          {roomName} · {t('{h} m', { h: p.height.toFixed(2) })}
        </span>
        {p.status === 'making' && (
          <span className="step">
            <Icon name="waiting" size={13} /> {p.step ?? t('Working…')}
          </span>
        )}
        {p.status === 'failed' && <span className="error">{p.error}</span>}
        {error && <span className="error">{error}</span>}
      </div>
      <div className="made-actions">
        {p.status === 'ready' && (
          <>
            <button
              type="button"
              className={`btn small${placing ? ' on' : ''}`}
              title={t('Then click a floor in the world')}
              onClick={() => {
                worldStore.setState({ placingPropId: placing ? null : p.id });
                if (!placing) {
                  focusRoom(p.roomId);
                  closeDialog();
                }
              }}
            >
              {placing ? t('Click a floor…') : t('Move')}
            </button>
            <button
              type="button"
              className="btn small"
              title={t('Turn')}
              onClick={() => act(() => api.updateProp(p.id, { rot: p.rot + 45 }))}
            >
              ⟳
            </button>
            <button
              type="button"
              className="btn small"
              title={t('Smaller')}
              onClick={() =>
                act(() => api.updateProp(p.id, { height: Math.max(0.05, +(p.height * 0.85).toFixed(3)) }))
              }
            >
              −
            </button>
            <button
              type="button"
              className="btn small"
              title={t('Bigger')}
              onClick={() =>
                act(() => api.updateProp(p.id, { height: Math.min(6, +(p.height * 1.15).toFixed(3)) }))
              }
            >
              +
            </button>
          </>
        )}
        {p.status === 'failed' && (
          <button type="button" className="btn small" onClick={() => act(() => api.retryProp(p.id))}>
            {t('Try again')}
          </button>
        )}
        <button
          type="button"
          className="btn small ghost icon"
          title={t('Delete')}
          aria-label={t('Delete {name}', { name: p.name })}
          onClick={() =>
            window.confirm(t('Delete {name}?', { name: p.name })) && act(() => api.deleteProp(p.id))
          }
        >
          <Icon name="trash" size={14} />
        </button>
      </div>
    </li>
  );
}

/** Make a 3D object from a description or a photo, and put it in a room. */
export function PropsPanel() {
  const props = useStore(worldStore, (s) => s.world.madeProps);
  const focus = useStore(worldStore, (s) => s.focusRoomId);
  const rooms = useRooms();
  const [hf, setHf] = useState<{ connected: boolean; name?: string } | null>(null);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [photo, setPhoto] = useState<{ mime: string; data: string; preview: string } | null>(null);
  const [roomId, setRoomId] = useState(focus ?? 'ceo');
  const [height, setHeight] = useState('1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      api
        .integrations()
        .then((r) => setHf(r.huggingface))
        .catch(() => setHf({ connected: false })),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const list = useMemo(() => Object.values(props).sort((a, b) => b.createdAt - a.createdAt), [props]);
  const roomName = (id: string) => rooms.find((r) => r.id === id)?.name ?? id;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.makeProp({
        name: name.trim() || prompt.trim().split(/\s+/).slice(0, 3).join(' ') || 'Object',
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        ...(photo ? { image: { mime: photo.mime, data: photo.data } } : {}),
        roomId,
        height: Math.min(6, Math.max(0.05, Number(height) || 1)),
      });
      setName('');
      setPrompt('');
      setPhoto(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('Make a 3D object')} icon="make3d" onClose={closeDialog} wide>
      <div className="work">
        {hf && !hf.connected ? (
          <ConnectHf onConnected={() => void refresh()} />
        ) : (
          <form className="form make-prop" onSubmit={submit}>
            <div className="row">
              <label className="grow">
                {t('Describe it')}
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={t('e.g. a modern espresso machine, a tall monstera plant in a white pot')}
                  maxLength={400}
                />
              </label>
              <label>
                {t('…or a photo')}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    setPhoto(f ? await readImage(f) : null);
                  }}
                />
              </label>
            </div>
            {photo && <img className="photo-preview" src={photo.preview} alt="" />}
            <div className="row">
              <label className="grow">
                {t('Name')}
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('Espresso machine')}
                  maxLength={60}
                />
              </label>
              <label>
                {t('Room')}
                <select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('Height (m)')}
                <input
                  type="number"
                  min={0.05}
                  max={6}
                  step={0.05}
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                />
              </label>
            </div>
            {error && <p className="error">{error}</p>}
            <footer>
              <span className="muted">
                {hf?.name
                  ? t(
                      'Free, open models (FLUX.1-schnell → TRELLIS.2) on your Hugging Face account ({name}).',
                      {
                        name: hf.name,
                      },
                    )
                  : t('Free, open models (FLUX.1-schnell → TRELLIS.2) on your Hugging Face account.')}{' '}
                {t('About a minute each.')}
              </span>
              <button type="submit" className="btn primary" disabled={busy || (!prompt.trim() && !photo)}>
                {busy ? t('Starting…') : t('Make it')}
              </button>
            </footer>
          </form>
        )}
        <details className="own-models">
          <summary>{t('Add your own 3D model (.glb)')}</summary>
          <PropUpload rooms={rooms} roomId={roomId} />
        </details>
        {list.length > 0 && (
          <>
            <h3>{t('Made ({n})', { n: list.length })}</h3>
            <ul className="made-list">
              {list.map((p) => (
                <PropRow key={p.id} p={p} roomName={roomName(p.roomId)} />
              ))}
            </ul>
          </>
        )}
        {hf?.connected && (
          <p className="muted small-print">
            {hf.name
              ? t('Connected to Hugging Face as {name}.', { name: hf.name })
              : t('Connected to Hugging Face.')}{' '}
            <button type="button" className="link" onClick={() => api.disconnectHf().then(refresh)}>
              {t('Disconnect')}
            </button>
          </p>
        )}
      </div>
    </Modal>
  );
}
