import {
  AGENT_MODELS,
  type AgentModel,
  type AgentState,
  type ChatMessage,
  SetupFix,
} from '@offivelle/protocol';
import {
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import {
  api,
  attachmentUrl,
  type ChatAttachment,
  type ChatLine,
  type OutgoingAttachment,
  type SystemInfo,
} from '../net/api.ts';
import { useSystemInfo } from '../net/useSystem.ts';
import { openDialog, setEditingAgent, worldStore } from '../state/worldStore.ts';
import { Brand, PROVIDER_BRAND } from '../ui/Brand.tsx';
import { Icon } from '../ui/icons.tsx';
import { Markdown } from '../ui/Markdown.tsx';
import { lookFor, usePeople } from '../world/people.ts';
import { BrainSettings } from './AgentEditor.tsx';
import { ack, forEar, workingLine } from './ear.ts';
import { ACTIVITY } from './format.ts';
import { markStarted } from './GettingStarted.tsx';
import {
  agentVoice,
  canDictate,
  canListen,
  canTalk,
  dictate,
  type Listening,
  listenOnce,
  type Speaker,
  speaker,
  type Talk,
  talk,
} from './voice.ts';

const ACCEPT =
  'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/markdown,text/csv,.docx,.xlsx,.pptx,.doc,.rtf,.odt';
const MAX_FILES = 4;
const MAX_BYTES = 10 * 1024 * 1024;

interface Pending extends OutgoingAttachment {
  id: string;
  preview?: string;
}

/** What a "Fix" button in the chat says, per setup step. */
const FIX_LABEL: Record<SetupFix, string> = {
  'claude-install': tx('Install Claude'),
  'claude-login': tx('Sign in to Claude'),
  'codex-login': tx('Connect ChatGPT'),
  'local-setup': tx('Set up the free brain'),
  'api-key': tx('Add an API key'),
};
/** When the browser doesn't name a file's type, its extension does. */
const BY_EXTENSION: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  md: 'text/markdown',
};
function readFile(file: File): Promise<Pending> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({
        id: crypto.randomUUID(),
        name: file.name || 'pasted.png',
        mime:
          file.type ||
          BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() ?? ''] ||
          'application/octet-stream',
        data: url.slice(url.indexOf(',') + 1),
        ...(file.type.startsWith('image/') ? { preview: url } : {}),
      });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function Attachments({ agentId, items }: { agentId: string; items: ChatAttachment[] }) {
  return (
    <div className="attachments">
      {items.map((a) =>
        a.mime.startsWith('image/') ? (
          <a key={a.path} href={attachmentUrl(agentId, a.path)} target="_blank" rel="noreferrer">
            <img src={attachmentUrl(agentId, a.path)} alt={a.name} />
          </a>
        ) : (
          <a
            key={a.path}
            className="file"
            href={attachmentUrl(agentId, a.path)}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="file" size={14} /> {a.name}
          </a>
        ),
      )}
    </div>
  );
}

/**
 * Short label for the agent's brain + model, e.g. "Opus (latest)" or "Codex · GPT-6-Sol".
 * `short`: just the model's name, without "Codex · ", "Local · " or " (newest)" (the pill).
 */
function modelLabel(agent: AgentState, info: SystemInfo | null, short = false): string {
  const model = agent.model ?? 'default';
  if (agent.provider === 'ollama') {
    const which = model === 'default' ? t('best installed') : model;
    return short ? which : t('Local · {model}', { model: which });
  }
  if (agent.provider !== 'codex') {
    if (model === 'default') return t('Default');
    const id = info?.claude.aliases?.[model] ?? model;
    const name = info?.claude.models?.find((m) => m.id === id)?.name;
    if (name) return model in AGENT_MODELS && !short ? t('{name} (newest)', { name }) : name;
    const label = AGENT_MODELS[model as AgentModel]?.label;
    return label ? t(label) : model;
  }
  const id = model === 'default' ? info?.codex.defaults.model : model;
  const name = info?.codex.models.find((m) => m.id === id)?.name ?? id;
  if (short) return name || 'Codex';
  return `Codex${name ? ` · ${name}` : ''}`;
}

/** The model pill under the message box: "Auto" for the brain's default, else the model's name. */
function pillLabel(agent: AgentState, info: SystemInfo | null): string {
  if ((agent.model ?? 'default') === 'default') return t('Auto');
  return modelLabel(agent, info, true);
}

/** Owner ↔ agent conversation. History from the daemon, new lines live from the event stream. */
export function ChatPanel({ agent, hidden = false }: { agent: AgentState; hidden?: boolean }) {
  const agentId = agent.id;
  const name = agent.name;
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<Pending[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showRemote, setShowRemote] = useState(false);
  const system = useSystemInfo();
  const status = useStore(worldStore, (s) => s.world.agents[agentId]?.status);
  const activity = useStore(worldStore, (s) => s.world.agents[agentId]?.activity);
  const tool = useStore(worldStore, (s) => s.world.agents[agentId]?.tool?.summary);
  const writing = useStore(worldStore, (s) => s.writing[agentId] ?? '');
  const list = useRef<HTMLOListElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const lastSeq = useRef(0);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [dictating, setDictating] = useState(false);
  const dictation = useRef<Listening | null>(null);
  // Voice conversation (Speak): listen → send → "Got it" → read each reply aloud as it arrives →
  // listen again once their turn is over and everything has been said.
  const [voice, setVoice] = useState<'off' | 'starting' | 'listening' | 'thinking' | 'speaking'>('off');
  const [heard, setHeard] = useState('');
  /** The natural voice's first-time download, 0–1 (null when there is nothing to wait for). */
  const [readying, setReadying] = useState<number | null>(null);
  /** The Mac app's natural voice, while a conversation uses it (it listens the whole time). */
  const natural = useRef<Talk | null>(null);
  const voiceState = useRef(voice);
  voiceState.current = voice;
  const people = usePeople();
  const voiceOn = useRef(false);
  const voiceNow = useRef<Listening | null>(null);
  const voiceOut = useRef<Speaker | null>(null);
  /** Chat lines up to here were there before what was just said (or have been spoken). */
  const sentAt = useRef(0);
  const spokenSeq = useRef(0);
  /** They started working on what was said (so their turn being over means something). */
  const sawBusy = useRef(false);
  const lastSpoke = useRef(0);
  const updates = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setLines([]);
    lastSeq.current = 0;
    api
      .chat(agentId)
      .then(({ messages }) => {
        if (cancelled) return;
        setLines(messages);
        lastSeq.current = messages.at(-1)?.seq ?? 0;
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    // Live lines: chat messages for this agent as they are appended to the log.
    const unsubscribe = worldStore.subscribe((s, prev) => {
      if (s.feed === prev.feed) return;
      let fresh: ChatLine[] = [];
      let reset = false;
      for (const ev of s.feed) {
        if (ev.seq <= lastSeq.current || ev.agentId !== agentId || ev.kind !== 'message') continue;
        lastSeq.current = ev.seq;
        if (ev.data?.reset) {
          reset = true;
          fresh = [];
          continue;
        }
        const chat = ev.data?.chat as (ChatMessage & { attachments?: ChatAttachment[] }) | undefined;
        if (chat && (chat.content || chat.attachments?.length)) {
          fresh.push({
            seq: ev.seq,
            ts: ev.ts,
            from: chat.from,
            ...(chat.name ? { name: chat.name } : {}),
            content: chat.content,
            attachments: chat.attachments,
            ...(ev.data?.retry === true ? { retry: true } : {}),
            ...(SetupFix.safeParse(ev.data?.fix).success ? { fix: ev.data?.fix as SetupFix } : {}),
          });
        }
      }
      if (reset) setLines(fresh);
      else if (fresh.length > 0) setLines((l) => [...l, ...fresh]);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [agentId]);

  const busy = status === 'thinking' || status === 'working';
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the conversation grows or the agent starts thinking
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [lines.length, busy]);
  // While a reply is being written, the newest words stay in view (now and then, not per letter).
  const written = Math.floor(writing.length / 120);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the reply as it grows
  useEffect(() => {
    if (written > 0) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [written]);

  const addFiles = async (incoming: FileList | File[]) => {
    setError(null);
    const picked = [...incoming].slice(0, MAX_FILES - files.length);
    const tooBig = picked.find((f) => f.size > MAX_BYTES);
    if (tooBig) {
      setError(t('{file} is larger than 10 MB', { file: tooBig.name }));
      return;
    }
    const read = await Promise.all(picked.map(readFile));
    setFiles((f) => [...f, ...read].slice(0, MAX_FILES));
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const content = draft.trim();
    if ((!content && files.length === 0) || sending) return;
    setSending(true);
    setError(null);
    try {
      await api.say(
        agentId,
        content,
        files.map(({ preview: _p, id: _i, ...f }) => f),
      );
      setDraft('');
      setFiles([]);
      if (agent.positionId === 'ceo') markStarted('hello');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = [...e.clipboardData.files];
    if (pasted.length > 0) {
      e.preventDefault();
      void addFiles(pasted);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length > 0) void addFiles(e.dataTransfer.files);
  };

  /** "Send again" after an interrupted turn: repeat the owner's last message before it. */
  const resend = (beforeSeq: number) => {
    const last = [...lines].reverse().find((l) => l.from === 'owner' && l.seq < beforeSeq);
    setError(null);
    api
      .say(agentId, last?.content || 'Please continue where you left off.')
      .catch((err: Error) => setError(err.message));
  };

  const newChat = async () => {
    setError(null);
    try {
      await api.reset(agentId);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  // The message box grows with what you write (up to about eight lines).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the text changes
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  const toggleDictation = () => {
    if (dictation.current) {
      dictation.current.stop();
      dictation.current = null;
      setDictating(false);
      return;
    }
    textRef.current?.focus();
    const before = draft.trim();
    const listening = dictate(
      (text) => setDraft(before ? `${before} ${text}` : text),
      () => {
        dictation.current = null;
        setDictating(false);
      },
    );
    if (!listening) return setError(t('Dictation isn’t available in this browser.'));
    dictation.current = listening;
    // The Mac shows its own dictation bubble; in a browser the mic button glows while it listens.
    if (!window.offivelle?.desktop) setDictating(true);
  };

  /** Who the open voice conversation is with (the daemon keeps their next turn ready meanwhile). */
  const voiceWith = useRef<string | null>(null);
  const stopVoice = useCallback(() => {
    if (voiceWith.current) void api.voice(voiceWith.current, false).catch(() => undefined);
    voiceWith.current = null;
    voiceOn.current = false;
    voiceNow.current?.stop();
    voiceNow.current = null;
    voiceOut.current?.stop();
    if (natural.current) {
      natural.current.close();
      natural.current = null;
      voiceOut.current = null;
    }
    setVoice('off');
    setHeard('');
    setReadying(null);
  }, []);
  /** They finished saying something: "Got it", and it goes to the agent. */
  const said = useCallback(
    (text: string) => {
      if (!voiceOn.current || !text.trim()) return;
      setVoice('thinking');
      sentAt.current = lastSeq.current;
      spokenSeq.current = lastSeq.current;
      sawBusy.current = false;
      updates.current = 0;
      // Answer right away, like a person would, while they think (Claude takes 2–3 s to start).
      voiceOut.current?.say(ack());
      lastSpoke.current = Date.now();
      api.say(agentId, text.trim(), [], { voice: true }).catch((err: Error) => {
        setError(err.message);
        stopVoice();
      });
    },
    [agentId, stopVoice],
  );
  const listenNow = useCallback(() => {
    setVoice('listening');
    setHeard('');
    // The natural voice never stopped listening.
    if (natural.current) return;
    voiceNow.current = listenOnce({
      onText: setHeard,
      onFinal: (text) => {
        voiceNow.current = null;
        if (!voiceOn.current) return;
        if (!text.trim()) return listenNow(); // only silence: keep listening
        said(text);
      },
      onError: (message) => {
        setError(message);
        stopVoice();
      },
    });
    if (!voiceNow.current) {
      setError(
        t('Talking out loud needs the microphone and speech recognition, which this browser doesn’t have.'),
      );
      stopVoice();
    }
  }, [said, stopVoice]);
  /** On a Mac with Apple silicon: the natural voice, with echo cancelling (talk over them any time). */
  const startNatural = (): boolean => {
    const person = people.find((p) => p.id === lookFor(agentId, agent.appearance, people));
    const conversation = talk(agentVoice(agent, person?.gender), {
      onProgress: (fraction) => setReadying(fraction),
      onReady: () => {
        setReadying(null);
        if (voiceOn.current) listenNow();
      },
      onHeard: (text) => setHeard(text),
      // It hears the room the whole time: while the agent works, only a real follow-up (a few
      // words, not a cough or an "mm") becomes a new message.
      onFinal: (text) => {
        if (voiceState.current === 'starting') return;
        if (voiceState.current === 'thinking' && text.trim().split(/\s+/).length < 3) return;
        said(text);
      },
      // They talked over the agent, who stopped: the rest of that reply isn't read out.
      onBargeIn: () => {
        spokenSeq.current = lastSeq.current;
        setVoice('listening');
      },
      onIdle: () => saidAll.current(),
      onError: (message, fatal) => {
        setError(message);
        if (fatal) stopVoice();
      },
    });
    if (!conversation) return false;
    natural.current = conversation;
    voiceOut.current = conversation.out;
    setVoice('starting');
    return true;
  };
  const startVoice = async () => {
    setError(null);
    voiceOn.current = true;
    // While you speak, the daemon starts their next turn's Claude, so the answer comes sooner.
    voiceWith.current = agentId;
    void api.voice(agentId, true).catch(() => undefined);
    if ((await canTalk()) && startNatural()) return;
    if (!(await canListen())) {
      stopVoice();
      setError(
        window.offivelle?.desktop
          ? t('Talking out loud needs the newest Offivelle Bots app.')
          : t('Talking out loud needs Chrome, Edge or Safari (speech recognition).'),
      );
      return;
    }
    listenNow();
  };
  const interruptVoice = () => {
    voiceOut.current?.stop();
    if (voiceOn.current) listenNow();
  };
  // Their turn is over and everything has been said: listen again.
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const linesNow = useRef(lines);
  linesNow.current = lines;
  const turnOver = useCallback(() => {
    if (!voiceOn.current || voiceNow.current || voiceOut.current?.speaking || busyNow.current) return;
    // A reply that came with the end of their turn hasn't been read out yet.
    if (linesNow.current.some((l) => l.from === 'agent' && l.seq > spokenSeq.current)) return;
    if (spokenSeq.current > sentAt.current || sawBusy.current) listenNow();
  }, [listenNow]);
  const saidAll = useRef(() => {});
  saidAll.current = () => {
    if (!voiceOn.current) return;
    setVoice('thinking');
    turnOver();
  };
  voiceOut.current ??= speaker(() => saidAll.current());
  // Another agent's chat: this conversation is over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the agent changes
  useEffect(() => () => stopVoice(), [agentId, stopVoice]);
  useEffect(() => {
    if (busy) sawBusy.current = true;
    if (voice === 'thinking' && !busy) turnOver();
  }, [voice, busy, turnOver]);
  // Read each reply aloud as soon as it arrives (an agent may say "Checking now" before working).
  useEffect(() => {
    if (voice !== 'thinking' && voice !== 'speaking') return;
    const fresh = lines.filter((l) => l.from === 'agent' && l.seq > spokenSeq.current);
    if (fresh.length === 0) return;
    spokenSeq.current = fresh.at(-1)?.seq ?? spokenSeq.current;
    for (const l of fresh) voiceOut.current?.say(forEar(l.content));
    lastSpoke.current = Date.now();
    setVoice('speaking');
  }, [voice, lines]);
  // Working quietly for a while: a short update, so the silence doesn't feel like a dropped call.
  useEffect(() => {
    if (voice !== 'thinking' || !busy) return;
    const timer = window.setInterval(() => {
      if (voiceOut.current?.speaking || updates.current >= 3) return;
      if (Date.now() - lastSpoke.current < 9000) return;
      updates.current++;
      lastSpoke.current = Date.now();
      voiceOut.current?.say(workingLine(activity));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [voice, busy, activity]);
  // Closing the chat ends the conversation and any dictation.
  useEffect(
    () => () => {
      voiceOn.current = false;
      voiceNow.current?.stop();
      voiceOut.current?.stop();
      natural.current?.close();
      dictation.current?.stop();
    },
    [],
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drop zone for files; keyboard users attach with the paperclip button
    <section
      className={`chat${dragging ? ' dragging' : ''}`}
      hidden={hidden}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="chat-head">
        <h3>{t('Talk to {name}', { name })}</h3>
        <div className="chat-tools">
          {agent.provider === 'claude' && (
            <button
              type="button"
              className="btn ghost icon small"
              onClick={() => setShowRemote((v) => !v)}
              title={t('Talk from your phone (Claude app)')}
              aria-label={t('Talk from your phone')}
            >
              <Icon name="phone" size={14} />
            </button>
          )}
          <button
            type="button"
            className="btn ghost small"
            onClick={newChat}
            title={t('Start a new conversation')}
          >
            <Icon name="newChat" size={14} /> {t('New')}
          </button>
        </div>
      </div>

      {showRemote && agent.provider === 'claude' && (
        <div className="settings-panel remote-help">
          <strong>{t('Talk to {name} from your phone (Claude app)', { name })}</strong>
          <p>
            {tr(
              'Run this in Terminal on your Mac, then open {url} or the {app} → Remote Control, and pick “{name}”. Same memory, same abilities — and the world shows everything.',
              { url: <b>claude.ai/code</b>, app: <b>{t('Claude app')}</b>, name },
            )}
          </p>
          <code className="copy">pnpm remote {agentId === 'ceo' ? '' : agentId}</code>
        </div>
      )}

      {agent.remote && (
        <p className="remote-banner">
          <Icon name="phone" size={14} />{' '}
          {t('{name} is in Remote Control — talk in the Claude app. The conversation shows up here.', {
            name,
          })}{' '}
          <button type="button" className="btn ghost small" onClick={() => void api.endRemote(agentId)}>
            {t('Closed it? Unlock chat')}
          </button>
        </p>
      )}

      <ol ref={list} className="chat-lines">
        {lines.length === 0 && !busy && (
          <li className="chat-empty">
            {t(
              'Say hello, or give {name} a goal — e.g. “Plan our open-source launch.” You can attach images too.',
              {
                name,
              },
            )}
          </li>
        )}
        {lines.map((l) => (
          <li key={l.seq} className={`bubble ${l.from}`}>
            {l.attachments && l.attachments.length > 0 && (
              <Attachments agentId={agentId} items={l.attachments} />
            )}
            {l.from === 'colleague' && <span className="from">{l.name ?? t('Colleague')}</span>}
            {l.from === 'owner' ? (
              l.content
            ) : (
              <div className="markdown">
                <Markdown>{l.content}</Markdown>
              </div>
            )}
            {l.retry && l.seq === lines.at(-1)?.seq && !busy && (
              <button type="button" className="btn small retry" onClick={() => resend(l.seq)}>
                <Icon name="retry" size={14} /> {t('Send again')}
              </button>
            )}
            {l.fix && l.seq === lines.at(-1)?.seq && (
              <button type="button" className="btn small primary retry" onClick={() => openDialog('brains')}>
                {t(FIX_LABEL[l.fix])} <Icon name="next" size={14} />
              </button>
            )}
          </li>
        ))}
        {writing && (
          // The reply as it is being written; the finished one takes its place.
          <li className="bubble agent writing" aria-live="off">
            <div className="markdown">
              <Markdown>{writing}</Markdown>
            </div>
          </li>
        )}
        {busy && !writing && (
          <li className="bubble agent typing">
            <span className="dots" aria-hidden>
              <i />
              <i />
              <i />
            </span>
            {status === 'working' && activity ? (
              <>
                <Icon name={ACTIVITY[activity].icon} size={13} />
                {`${t(ACTIVITY[activity].label)}${tool ? ` · ${tool}` : ''}`}
              </>
            ) : (
              t('{name} is thinking…', { name })
            )}
          </li>
        )}
      </ol>

      {showSettings && (
        <div className="settings-panel">
          <BrainSettings agent={agent} />
          <button
            type="button"
            className="link more-settings"
            onClick={() => {
              setShowSettings(false);
              setEditingAgent(true);
            }}
          >
            <Icon name="edit" size={13} /> {t('Name, look, abilities and instructions')}
          </button>
        </div>
      )}

      {voice !== 'off' ? (
        <div className={`composer voice ${voice}`} role="status" aria-live="polite">
          <span className="voice-orb" aria-hidden>
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="voice-text">
            {voice === 'starting'
              ? readying !== null && readying < 1
                ? t('Getting {name}’s voice ready (first time only) — {percent}%', {
                    name,
                    percent: Math.round(readying * 100),
                  })
                : t('Getting {name}’s voice ready…', { name })
              : voice === 'listening'
                ? heard || t('Listening…')
                : voice === 'thinking'
                  ? heard
                    ? t('“{heard}” — {name} is thinking…', { heard, name })
                    : t('{name} is thinking…', { name })
                  : t('{name} is speaking — tap to interrupt', { name })}
          </span>
          {voice === 'speaking' && (
            <button type="button" className="cbtn round" onClick={interruptVoice} aria-label={t('Interrupt')}>
              <Icon name="mic" size={17} />
            </button>
          )}
          <button type="button" className="cbtn end" onClick={stopVoice}>
            <Icon name="close" size={15} strokeWidth={2.4} /> {t('End')}
          </button>
        </div>
      ) : (
        <form onSubmit={send} className={`composer${dictating ? ' dictating' : ''}`}>
          {files.length > 0 && (
            <div className="pending">
              {files.map((f) => (
                <span key={f.id} className="chip-file">
                  {f.preview ? <img src={f.preview} alt="" /> : <Icon name="file" size={14} />}
                  <span>{f.name}</span>
                  <button
                    type="button"
                    aria-label={t('Remove {file}', { file: f.name })}
                    onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={textRef}
            rows={1}
            value={draft}
            disabled={!!agent.remote}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
            aria-label={t('Message {name}', { name })}
            placeholder={
              agent.remote
                ? t('In Remote Control — use the Claude app')
                : busy
                  ? t('{name} is busy — your message will wait in line', { name })
                  : t('Ask {name} anything', { name })
            }
          />
          <div className="composer-bar">
            <button
              type="button"
              className="cbtn round"
              title={t('Add images or files (or paste / drop them)')}
              aria-label={t('Add images or files')}
              onClick={() => picker.current?.click()}
              disabled={files.length >= MAX_FILES || !!agent.remote}
            >
              <Icon name="plus" size={20} strokeWidth={2} />
            </button>
            <input
              ref={picker}
              type="file"
              accept={ACCEPT}
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) void addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className={`cbtn pill model-pill${showSettings ? ' on' : ''}`}
              onClick={() => setShowSettings((v) => !v)}
              title={t('{model} — choose the brain, model and effort', { model: modelLabel(agent, system) })}
              aria-expanded={showSettings}
            >
              {agent.provider !== 'unknown' && <Brand id={PROVIDER_BRAND[agent.provider]} size={17} />}
              {pillLabel(agent, system)}
            </button>
            <span className="grow" />
            {canDictate() && (
              <button
                type="button"
                className={`cbtn round mic${dictating ? ' on' : ''}`}
                onClick={toggleDictation}
                disabled={!!agent.remote}
                title={dictating ? t('Stop dictation') : t('Dictate')}
                aria-label={dictating ? t('Stop dictation') : t('Dictate')}
                aria-pressed={dictating}
              >
                <Icon name="mic" size={18} />
              </button>
            )}
            {draft.trim() || files.length > 0 ? (
              <button
                type="submit"
                className="cbtn send"
                aria-label={t('Send')}
                title={t('Send (Enter)')}
                disabled={sending || !!agent.remote}
              >
                <Icon name="send" size={18} strokeWidth={2.4} />
              </button>
            ) : (
              <button
                type="button"
                className="cbtn speak"
                onClick={() => void startVoice()}
                disabled={!!agent.remote}
                title={t('Talk with {name} out loud — they answer in a voice', { name })}
              >
                <Icon name="voice" size={18} strokeWidth={2.2} /> {t('Speak')}
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
