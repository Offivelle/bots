import { createStore } from 'zustand/vanilla';
import { t, tp } from '../../i18n/index.ts';
import {
  playReplay,
  replaySeqsSince,
  replayTime,
  seekReplay,
  startReplay,
  stopReplay,
} from '../../state/replay.ts';
import { closeDialog, focusRoom, openDialog, selectAgent, worldStore } from '../../state/worldStore.ts';
import { nextFrameCopy, wantFrames } from '../../world/capture.ts';
import { drawFrame, type Overlay, sceneCanvas } from './compose.ts';

/**
 * The timelapse: today played back from the event log in a few seconds while the office is
 * recorded to a video. Shared by the Share window and the "Recording…" pill.
 */

export const SECONDS = 12;
const FPS = 30;
const SIZE = { width: 1920, height: 1080 };

interface Video {
  url: string;
  ext: 'mp4' | 'webm';
  type: string;
}

interface ShareState {
  phase: 'idle' | 'loading' | 'recording' | 'done';
  progress: number;
  video: Video | null;
  error: string | null;
}

export const shareStore = createStore<ShareState>(() => ({
  phase: 'idle',
  progress: 0,
  video: null,
  error: null,
}));

let stopRequested = false;

/** The pill's Stop button: ends the film where it is. */
export function stopRecording(): void {
  stopRequested = true;
}

export const today = () =>
  new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
export const fileDate = () => new Date().toISOString().slice(0, 10);

export function stats(): string {
  const { world } = worldStore.getState();
  const people = Object.keys(world.agents).length;
  const start = new Date().setHours(0, 0, 0, 0);
  const done = Object.values(world.tasks).filter((t) => t.status === 'done' && t.updatedAt >= start).length;
  return `${tp(people, '{n} person', '{n} people')} · ${tp(done, '{n} task done today', '{n} tasks done today')}`;
}

export function companyName(): string {
  return worldStore.getState().world.company.name || t('My company');
}

export function download(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/** The best video type this browser can record: MP4 where possible (it plays everywhere). */
function videoType(): { type: string; ext: Video['ext'] } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const type of ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4']) {
    if (MediaRecorder.isTypeSupported(type)) return { type, ext: 'mp4' };
  }
  for (const type of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(type)) return { type, ext: 'webm' };
  }
  return null;
}

const clock = (ts: number | null) =>
  ts ? new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';

/**
 * Plays today back in about 12 seconds while recording the office. Events are spread evenly over
 * the film (busy hours get more time than quiet ones), stepping a few at a time so speech
 * bubbles and celebrations still happen on the way.
 */
export async function recordTimelapse(opts: { names: boolean; words: boolean; whole: boolean }) {
  const kind = videoType();
  if (!kind) {
    shareStore.setState({ error: t('This browser can’t record video. Try Chrome or the Mac app.') });
    return;
  }
  stopRequested = false;
  let releaseFrames = () => {};
  shareStore.setState({ phase: 'loading', progress: 0, video: null, error: null });
  closeDialog();
  selectAgent(null);
  if (opts.whole) focusRoom(null);
  try {
    if (worldStore.getState().replay) stopReplay();
    await startReplay();
    playReplay(false);
    const startOfDay = new Date().setHours(0, 0, 0, 0);
    let seqs = replaySeqsSince(startOfDay);
    if (seqs.length < 20) seqs = replaySeqsSince(Date.now() - 7 * 864e5);
    if (seqs.length < 20) seqs = replaySeqsSince(0);
    if (seqs.length === 0) throw new Error(t('Nothing has happened in your office yet.'));
    seekReplay(seqs[0] as number);
    // Let everyone find their places before the film starts.
    await new Promise((r) => setTimeout(r, 900));
    const gl = sceneCanvas();
    if (!gl) throw new Error(t('The office isn’t showing.'));
    // Each frame is copied as it is drawn, for as long as the film is being made.
    releaseFrames = wantFrames();
    await nextFrameCopy();
    const out = document.createElement('canvas');
    out.width = SIZE.width;
    out.height = SIZE.height;
    const ctx = out.getContext('2d') as CanvasRenderingContext2D;
    const recorder = new MediaRecorder(out.captureStream(FPS), {
      mimeType: kind.type,
      videoBitsPerSecond: 12_000_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    const finished = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    const title = companyName();
    const day = new Date(replayTime(seqs[0] as number) ?? Date.now());
    const caption = t('A day at {company}', { company: title });
    const sub = day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    shareStore.setState({ phase: 'recording' });
    recorder.start(250);
    const t0 = performance.now();
    let at = 0;
    await new Promise<void>((resolve) => {
      const frame = () => {
        const p = Math.min(1, (performance.now() - t0) / (SECONDS * 1000));
        const target = Math.round(p * (seqs.length - 1));
        // A few events per step: reactions only follow small steps (big jumps stay quiet).
        while (at < target) {
          at = Math.min(target, at + 30);
          seekReplay(seqs[at] as number, false);
        }
        const overlay: Overlay = {
          names: opts.names,
          words: opts.words,
          title,
          corner: clock(replayTime(seqs[at] as number)),
          cornerSub: sub,
          caption: { text: caption, alpha: p < 0.1 ? 1 : Math.max(0, 1 - (p - 0.1) * 10) },
        };
        drawFrame(ctx, gl, overlay);
        shareStore.setState({ progress: p });
        if (p >= 1 || stopRequested) resolve();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    recorder.stop();
    await finished;
    const blob = new Blob(chunks, { type: kind.type.split(';')[0] });
    shareStore.setState({
      phase: 'done',
      video: { url: URL.createObjectURL(blob), ext: kind.ext, type: blob.type },
    });
  } catch (err) {
    shareStore.setState({ phase: 'idle', error: (err as Error).message });
  } finally {
    releaseFrames();
    stopReplay();
    openDialog('share');
  }
}
