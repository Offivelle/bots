import { type FormEvent, useState } from 'react';
import { t } from '../i18n/index.ts';
import { api, type OwnCharacter } from '../net/api.ts';

/**
 * Bring your own 3D files (.glb from Meshy, Tripo, Rodin, Blender…): a figure becomes a
 * character agents can wear (rigged automatically), an object goes into a room.
 */
const baseName = (file: File) =>
  file.name
    .replace(/\.glb$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim()
    .slice(0, 60);

/** A standing figure (A- or T-pose, facing you) → a character with walking, sitting and typing. */
export function CharacterUpload({ onAdded }: { onAdded: (c: OwnCharacter) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [height, setHeight] = useState('1.75');
  const [turn, setTurn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<OwnCharacter | null>(null);
  const submit = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const c = await api.addCharacter(file, {
        name: name.trim() || baseName(file) || 'My character',
        height: Math.min(2.4, Math.max(0.4, Number(height) || 1.75)),
        turn,
      });
      setDone(c);
      onAdded(c);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    // A fieldset, not a form: it sits inside the Hire form, and a form inside a form reloads the page.
    <fieldset
      className="form own-upload"
      aria-label={t('Add your own character')}
      onKeyDown={(e) => {
        // Enter in a field adds the character (instead of hiring the agent around it).
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <p className="hint">
        {t(
          'A standing figure in a .glb file — arms a little away from the body, facing you. It gets a skeleton automatically, so it can walk, sit, type and wave. Stays on this computer.',
        )}
      </p>
      <div className="row">
        <label className="grow">
          {t('File (.glb)')}
          <input
            type="file"
            accept=".glb,model/gltf-binary"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !name) setName(baseName(f));
            }}
          />
        </label>
        <label>
          {t('Height (m)')}
          <input
            type="number"
            min={0.4}
            max={2.4}
            step={0.05}
            value={height}
            onChange={(e) => setHeight(e.target.value)}
          />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          {t('Name')}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={turn} onChange={(e) => setTurn(e.target.checked)} />
        {t('It faces away from me — turn it around')}
      </label>
      {error && <p className="error">{error}</p>}
      {done && (
        <p className="hint">
          {t('{name} is ready ({k}k triangles). {notes}.', {
            name: done.name,
            k: Math.round(done.triangles / 1000),
            notes: done.notes.join(' · '),
          })}
        </p>
      )}
      <footer>
        <button type="button" className="btn primary" disabled={busy || !file} onClick={() => void submit()}>
          {busy ? t('Adding a skeleton…') : t('Add character')}
        </button>
      </footer>
    </fieldset>
  );
}

/** An object for a room (a statue, a plant, a sign…), made light for the browser. */
export function PropUpload({
  rooms,
  roomId: initial,
}: {
  rooms: Array<{ id: string; name: string }>;
  roomId: string;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [roomId, setRoomId] = useState(initial);
  const [height, setHeight] = useState('1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await api.uploadProp(file, {
        name: name.trim() || baseName(file) || 'My model',
        roomId,
        height: Math.min(6, Math.max(0.05, Number(height) || 1)),
      });
      setFile(null);
      setName('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form own-upload" onSubmit={submit}>
      <div className="row">
        <label className="grow">
          {t('File (.glb)')}
          <input
            type="file"
            accept=".glb,model/gltf-binary"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !name) setName(baseName(f));
            }}
          />
        </label>
        <label className="grow">
          {t('Name')}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </label>
      </div>
      <div className="row">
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
          {t('Large files are simplified automatically. It stays on this computer.')}
        </span>
        <button type="submit" className="btn primary" disabled={busy || !file}>
          {busy ? t('Adding…') : t('Place it')}
        </button>
      </footer>
    </form>
  );
}
