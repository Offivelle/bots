import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '../../i18n/index.ts';
import { closeDialog } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { Modal } from '../Modal.tsx';
import { drawFrame, sceneCanvas } from './compose.ts';
import {
  companyName,
  download,
  fileDate,
  recordTimelapse,
  SECONDS,
  shareStore,
  stats,
  today,
} from './recorder.ts';
import './share.css';
import { DEMO } from '../../demo/mode.ts';
import { nextFrameCopy, wantFrames } from '../../world/capture.ts';

/**
 * Share my office: a picture of the office right now, or a short timelapse of today played
 * back from the event log. Names are on, what people say is off (it can be private), and the
 * 3D view itself never shows private text.
 */

function canShareFiles(file: File): boolean {
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

export function ShareDialog() {
  const { video, error } = useStore(shareStore);
  const [names, setNames] = useState(true);
  const [words, setWords] = useState(false);
  const [whole, setWhole] = useState(true);
  const [picture, setPicture] = useState<{ url: string; blob: Blob } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const shot = useRef<string | null>(null);

  // The picture: the office as it is right now, with the chosen labels.
  useEffect(() => {
    const gl = sceneCanvas();
    if (!gl) return;
    let cancelled = false;
    // The office's pixels can only be read as they are drawn: ask for a copy of the next frame.
    const release = wantFrames();
    void nextFrameCopy().then(() => {
      if (cancelled) return;
      const out = document.createElement('canvas');
      const scale = Math.min(1, 2400 / gl.width);
      out.width = Math.round(gl.width * scale);
      out.height = Math.round(gl.height * scale);
      const ctx = out.getContext('2d') as CanvasRenderingContext2D;
      drawFrame(ctx, gl, { names, words, title: companyName(), corner: today(), cornerSub: stats() });
      release();
      out.toBlob((blob) => {
        if (!blob || cancelled) return;
        if (shot.current) URL.revokeObjectURL(shot.current);
        const url = URL.createObjectURL(blob);
        shot.current = url;
        setPicture({ url, blob });
      }, 'image/png');
    });
    return () => {
      cancelled = true;
      release();
    };
  }, [names, words]);
  useEffect(
    () => () => {
      if (shot.current) URL.revokeObjectURL(shot.current);
    },
    [],
  );

  const pictureFile = picture
    ? new File([picture.blob], `${t('My office {date}', { date: fileDate() })}.png`, { type: 'image/png' })
    : null;

  const close = () => {
    closeDialog();
    shareStore.setState({ error: null });
  };

  return (
    <Modal title={t('Share your office')} icon="share" onClose={close} wide className="share-sheet">
      <div className="share">
        {video ? (
          <section className="share-result">
            <video src={video.url} controls autoPlay muted loop playsInline />
            <div className="share-actions">
              <button
                type="button"
                className="btn primary"
                onClick={() =>
                  download(video.url, `${t('My office {date}', { date: fileDate() })}.${video.ext}`)
                }
              >
                <Icon name="download" size={15} /> {t('Save video')}
              </button>
              <ShareFileButton
                url={video.url}
                name={`${t('My office {date}', { date: fileDate() })}.${video.ext}`}
                type={video.type}
              />
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  URL.revokeObjectURL(video.url);
                  shareStore.setState({ video: null, phase: 'idle' });
                }}
              >
                {t('Back')}
              </button>
            </div>
          </section>
        ) : (
          <>
            <figure className="share-preview">
              {picture ? (
                <img src={picture.url} alt={t('Your office, ready to share')} />
              ) : (
                <div className="share-wait" />
              )}
            </figure>
            <div className="share-options">
              <label className="check">
                <input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />
                {t('Names of rooms and people')}
              </label>
              <label className="check">
                <input type="checkbox" checked={words} onChange={(e) => setWords(e.target.checked)} />
                {t('What they say')}{' '}
                <span className="muted">{t('— speech bubbles can show private words')}</span>
              </label>
            </div>
            <div className="share-actions">
              <button
                type="button"
                className="btn primary"
                disabled={!picture}
                onClick={() =>
                  picture && download(picture.url, `${t('My office {date}', { date: fileDate() })}.png`)
                }
              >
                <Icon name="image" size={15} /> {t('Save picture')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={!picture}
                onClick={async () => {
                  if (!picture) return;
                  try {
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture.blob })]);
                    setNote(t('Copied — paste it anywhere.'));
                  } catch {
                    setNote(t('Couldn’t copy here — use Save picture.'));
                  }
                }}
              >
                <Icon name="copy" size={15} /> {t('Copy')}
              </button>
              {pictureFile && canShareFiles(pictureFile) && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void navigator.share({ files: [pictureFile] }).catch(() => undefined)}
                >
                  <Icon name="share" size={15} /> {t('Share…')}
                </button>
              )}
              {note && <span className="muted">{note}</span>}
            </div>

            {!DEMO && (
              <section className="share-film">
                <div>
                  <strong>{t('Timelapse of today')}</strong>
                  <small>
                    {t(
                      'A {seconds}-second film of your office’s day, played back from what really happened.',
                      {
                        seconds: SECONDS,
                      },
                    )}
                  </small>
                </div>
                <label className="check">
                  <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
                  {t('Whole office')}
                </label>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void recordTimelapse({ names, words, whole })}
                >
                  <Icon name="video" size={15} /> {t('Make timelapse')}
                </button>
              </section>
            )}
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}

/** "Share…" for a file on phones and Macs that support it (AirDrop, Messages…). */
function ShareFileButton({ url, name, type }: { url: string; name: string; type: string }) {
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    let live = true;
    void fetch(url)
      .then((r) => r.blob())
      .then((b) => live && setFile(new File([b], name, { type })));
    return () => {
      live = false;
    };
  }, [url, name, type]);
  if (!file || !canShareFiles(file)) return null;
  return (
    <button
      type="button"
      className="btn"
      onClick={() => void navigator.share({ files: [file] }).catch(() => undefined)}
    >
      <Icon name="share" size={15} /> {t('Share…')}
    </button>
  );
}
