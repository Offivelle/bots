import { tx } from '../i18n/index.ts';
import { sentencesOf } from './ear.ts';

/**
 * Speech in and out for the chat.
 *   - Dictation (the mic): in the Mac app, macOS's own dictation (on-device); in a browser, the
 *     browser's speech recognition.
 *   - Listening for voice conversations (Speak): in the Mac app, Offivelle Bots' small on-device speech
 *     helper (Apple's speech recognizer); in a browser, the browser's speech recognition.
 *   - Speaking replies: the system's voices (speechSynthesis), on every platform — sentence by
 *     sentence (`speaker`); ear.ts turns written replies into speech.
 *   - On a Mac with Apple silicon, the app's natural voice (`talk`, native/voice) does both for a
 *     whole conversation: it hears with echo cancelling (the owner can talk over an agent) and
 *     speaks in Kokoro voices, all on the Mac.
 */

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

/** What the Mac app's voice helper reports (apps/desktop/native/voice). */
interface VoiceEvent {
  type: string;
  text?: string;
  id?: string;
  state?: string;
  what?: string;
  fraction?: number;
  message?: string;
  fatal?: boolean;
  voices?: boolean;
}

/** What the Mac app's preload offers (apps/desktop/src/preload.ts). */
interface SpeechBridge {
  dictate?: () => Promise<boolean>;
  speechAvailable?: () => Promise<boolean>;
  startSpeech?: (lang: string) => Promise<void>;
  stopSpeech?: () => Promise<void>;
  onSpeech?: (cb: (e: { type: string; text?: string; message?: string }) => void) => () => void;
  voiceAvailable?: () => Promise<boolean>;
  startVoice?: (voices: string[]) => Promise<void>;
  voiceSend?: (command: object) => Promise<void>;
  stopVoice?: () => Promise<void>;
  previewVoice?: (voice: string, text: string) => Promise<boolean>;
  onVoice?: (cb: (e: VoiceEvent) => void) => () => void;
}

const bridge = () => window.offivelle as SpeechBridge | undefined;
const Recognition = (): RecognitionCtor | null => {
  // Inside the Mac app the browser engine has no speech service: use the app's own instead.
  if (window.offivelle?.desktop) return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const lang = () => navigator.language || 'en-US';

/** Whether the mic button can dictate here. */
export function canDictate(): boolean {
  return !!bridge()?.dictate || !!Recognition();
}

let nativeListen: boolean | null = null;
/** Whether Speak can listen here (asks the Mac app once). */
export async function canListen(): Promise<boolean> {
  if (Recognition()) return true;
  const b = bridge();
  if (!b?.speechAvailable) return false;
  nativeListen ??= await b.speechAvailable().catch(() => false);
  return nativeListen;
}

export interface Listening {
  stop(): void;
}

/**
 * Dictation into a text field. In the Mac app this opens macOS dictation on the focused field (text
 * arrives as typing); in a browser, `onText` gets the words so far until `stop()` or silence.
 */
export function dictate(onText: (text: string) => void, onEnd: () => void): Listening | null {
  const b = bridge();
  if (b?.dictate) {
    void b.dictate().finally(onEnd);
    return { stop: () => {} };
  }
  const Ctor = Recognition();
  if (!Ctor) return null;
  const r = new Ctor();
  r.continuous = true;
  r.interimResults = true;
  r.lang = lang();
  r.onresult = (e) => {
    let text = '';
    for (let i = 0; i < e.results.length; i++) text += e.results[i]?.[0].transcript ?? '';
    onText(text.trim());
  };
  r.onend = onEnd;
  r.onerror = () => onEnd();
  r.start();
  return { stop: () => r.stop() };
}

/**
 * Listens for one thing said (voice conversations): `onText` with what is heard so far, then
 * `onFinal` once the speaker pauses.
 */
export function listenOnce(handlers: {
  onText: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
}): Listening | null {
  const Ctor = Recognition();
  if (Ctor) {
    const r = new Ctor();
    r.continuous = false;
    r.interimResults = true;
    r.lang = lang();
    let heard = '';
    let done = false;
    r.onresult = (e) => {
      let text = '';
      let final = false;
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i]?.[0].transcript ?? '';
        if (e.results[i]?.isFinal) final = true;
      }
      heard = text.trim();
      handlers.onText(heard);
      if (final && !done) {
        done = true;
        handlers.onFinal(heard);
      }
    };
    r.onend = () => {
      if (!done) {
        done = true;
        handlers.onFinal(heard);
      }
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      done = true;
      handlers.onError(
        e.error === 'not-allowed'
          ? 'The microphone is blocked for this page.'
          : `Listening failed (${e.error}).`,
      );
    };
    r.start();
    return { stop: () => r.abort() };
  }
  const b = bridge();
  if (!b?.startSpeech || !b.onSpeech) return null;
  let done = false;
  const off = b.onSpeech((e) => {
    if (done) return;
    if (e.type === 'partial') handlers.onText(e.text ?? '');
    if (e.type === 'final') {
      done = true;
      off();
      handlers.onFinal(e.text ?? '');
    }
    if (e.type === 'error') {
      done = true;
      off();
      handlers.onError(e.message ?? 'Listening failed.');
    }
  });
  void b.startSpeech(lang()).catch((err: Error) => {
    done = true;
    off();
    handlers.onError(err.message);
  });
  return {
    stop: () => {
      done = true;
      off();
      void b.stopSpeech?.();
    },
  };
}

/** The best voice for the page's language: the Mac's Premium or Enhanced voices first. */
function bestVoice(): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices();
  const base = lang().split('-')[0] ?? 'en';
  const mine = voices.filter((v) => v.lang.startsWith(base));
  return (
    mine.find((v) => /premium/i.test(v.name)) ??
    mine.find((v) => /enhanced/i.test(v.name)) ??
    mine.find((v) => v.lang === lang() && v.localService) ??
    mine.find((v) => v.localService) ??
    mine[0]
  );
}

export interface Speaker {
  /** Adds to what is being said: spoken sentence by sentence, after whatever is queued. */
  say(text: string): void;
  /** Stops at once and drops the rest. */
  stop(): void;
  /** Something is being said or waiting to be. */
  readonly speaking: boolean;
}

/**
 * A voice for one conversation. Each sentence is its own utterance, so speaking starts on the
 * first one and can stop between any two (long utterances also stall in some browsers).
 * `onIdle` runs when everything queued has been said (not after `stop()`).
 */
export function speaker(onIdle: () => void): Speaker {
  const queue: string[] = [];
  let current: SpeechSynthesisUtterance | null = null;
  // Bumped by stop(): utterances from before it may still report "end" and must be ignored.
  let generation = 0;
  const can = 'speechSynthesis' in window;
  const next = () => {
    const text = queue.shift();
    if (!text) {
      current = null;
      onIdle();
      return;
    }
    const mine = generation;
    const u = new SpeechSynthesisUtterance(text);
    const voice = bestVoice();
    if (voice) u.voice = voice;
    u.rate = 1.03;
    u.onend = u.onerror = () => {
      if (mine === generation && current === u) next();
    };
    current = u;
    speechSynthesis.speak(u);
  };
  return {
    say(text) {
      if (!can) return;
      queue.push(...sentencesOf(text));
      if (!current) next();
    },
    stop() {
      generation++;
      queue.length = 0;
      current = null;
      if (can) speechSynthesis.cancel();
    },
    get speaking() {
      return current !== null || queue.length > 0;
    },
  };
}

let natural: boolean | null = null;
/** Whether the Mac app's natural voice is here (Apple silicon, macOS 14+). */
export async function canTalk(): Promise<boolean> {
  const b = bridge();
  if (!b?.voiceAvailable) return false;
  natural ??= await b.voiceAvailable().catch(() => false);
  return natural;
}

/** Kokoro's clearest voices first. Each agent keeps one, matched to how their character looks. */
const VOICES = {
  female: ['af_heart', 'af_bella', 'bf_emma', 'af_nicole', 'af_aoede', 'bf_isabella'],
  male: ['am_michael', 'am_fenrir', 'am_puck', 'bm_george', 'bm_fable', 'am_echo'],
};

/** The voices to choose from in an agent's settings (Kokoro ids: a = American, b = British). */
export const VOICE_CHOICES: Array<{ group: string; voices: Array<{ id: string; name: string }> }> = [
  { group: tx('Women'), voices: VOICES.female.map((id) => ({ id, name: voiceName(id) })) },
  { group: tx('Men'), voices: VOICES.male.map((id) => ({ id, name: voiceName(id) })) },
];

/** "bf_emma" → "Emma (British)". */
export function voiceName(id: string): string {
  const [kind = '', name = id] = id.split('_');
  const title = `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}`;
  return kind.startsWith('b') ? `${title} (British)` : `${title} (American)`;
}

/** The agent's own voice, or one picked to match how they look. */
export const agentVoice = (agent: { id: string; voice?: string }, look?: 'female' | 'male') =>
  agent.voice || voiceFor(agent.id, look);

/** "Hear it": a sentence in that voice, through the Mac app. True when it played. */
export function previewVoice(voice: string, text: string): Promise<boolean> {
  return (
    bridge()
      ?.previewVoice?.(voice, text)
      .catch(() => false) ?? Promise.resolve(false)
  );
}

export function voiceFor(agentId: string, look?: 'female' | 'male'): string {
  const pool = look ? VOICES[look] : VOICES.female.flatMap((f, i) => [f, VOICES.male[i] ?? f]);
  if (agentId === 'ceo') return pool[0] ?? 'af_heart';
  let h = 2166136261;
  for (let i = 0; i < agentId.length; i++) h = Math.imul(h ^ agentId.charCodeAt(i), 16777619);
  return pool[(h >>> 0) % pool.length] ?? 'af_heart';
}

/** How much of the first-time download each part is (about 0.8 GB in all, mostly the words model). */
const PARTS: Record<string, number> = { vad: 0.01, turns: 0.03, voices: 0.16, words: 0.8 };

export interface Talk {
  /** The agent's voice: replies sentence by sentence. */
  readonly out: Speaker;
  close(): void;
}

/**
 * A voice conversation through the Mac app's natural voice. It listens the whole time, with echo
 * cancelling, so the owner can talk over the agent (who stops: `onBargeIn`); `onFinal` comes
 * once they've finished a thought. The first time, the models download: `onProgress`.
 */
export function talk(
  voice: string,
  h: {
    onProgress: (fraction: number) => void;
    onReady: () => void;
    onHeard: (text: string) => void;
    onFinal: (text: string) => void;
    onBargeIn: () => void;
    onIdle: () => void;
    onError: (message: string, fatal: boolean) => void;
  },
): Talk | null {
  const b = bridge();
  if (!b?.startVoice || !b.onVoice || !b.voiceSend) return null;
  const send = b.voiceSend;
  const done: Record<string, number> = {};
  const pending = new Set<string>();
  // After stop(): the helper's last "idle" belongs to what was dropped.
  let quiet = false;
  let n = 0;
  let closed = false;
  // Natural voices can't run on this Mac (macOS 26.4–26.5): the Mac's own voice speaks instead.
  let system: Speaker | null = null;
  const off = b.onVoice((e) => {
    if (closed) return;
    if (e.type === 'progress' && e.what) {
      done[e.what] = Math.max(done[e.what] ?? 0, e.fraction ?? 0);
      h.onProgress(
        Object.entries(PARTS).reduce((sum, [part, weight]) => sum + weight * (done[part] ?? 0), 0),
      );
    } else if (e.type === 'ready') {
      if (e.voices === false) system = speaker(h.onIdle);
      h.onReady();
    } else if (e.type === 'partial') h.onHeard(e.text ?? '');
    else if (e.type === 'final') h.onFinal(e.text ?? '');
    else if (e.type === 'bargein') {
      pending.clear();
      quiet = true;
      h.onBargeIn();
    } else if (e.type === 'say' && e.state === 'end' && e.id) pending.delete(e.id);
    else if (e.type === 'idle') {
      if (!quiet && pending.size === 0) h.onIdle();
    } else if (e.type === 'error') h.onError(e.message ?? 'The voice stopped.', !!e.fatal);
    else if (e.type === 'exit') h.onError('The voice stopped. Press Speak to start again.', true);
  });
  void b.startVoice([voice]).catch((err: Error) => h.onError(err.message, true));
  const out: Speaker = {
    say(text) {
      if (system) return system.say(text);
      quiet = false;
      for (const sentence of sentencesOf(text)) {
        const id = `s${++n}`;
        pending.add(id);
        void send({ cmd: 'say', id, text: sentence, voice });
      }
    },
    stop() {
      if (system) return system.stop();
      pending.clear();
      quiet = true;
      void send({ cmd: 'hush' });
    },
    get speaking() {
      return system ? system.speaking : pending.size > 0;
    },
  };
  return {
    out,
    close() {
      out.stop();
      closed = true;
      off();
      void b.stopVoice?.();
    },
  };
}
