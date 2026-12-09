import type { AgentEvent, PlanItem, Receipt, StepDetail } from '@offivelle/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { GetButton } from '../../demo/DemoParts.tsx';
import { DEMO } from '../../demo/mode.ts';
import { t } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { settingsStore } from '../../state/settings.ts';
import { closeDialog, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { Markdown } from '../../ui/Markdown.tsx';
import { clock, statusColor, statusLabel } from '../format.ts';
import { Modal } from '../Modal.tsx';
import { ComputerPane } from './ComputerPane.tsx';
import {
  explanation,
  fileName,
  filesMade,
  filesVersion,
  fileToShow,
  planNow,
  type Step,
  type Stuck,
  storySteps,
  stuck,
} from './story.ts';

/** How a file is shown in the result pane. */
function kindOf(file: string): 'page' | 'picture' | 'words' | 'text' | 'other' {
  const ext = file.toLowerCase().split('.').pop() ?? '';
  if (ext === 'html' || ext === 'htm') return 'page';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'picture';
  if (ext === 'md') return 'words';
  if (['txt', 'csv', 'json', 'css', 'js', 'ts', 'tsx', 'py', 'yaml', 'yml', 'toml'].includes(ext))
    return 'text';
  return 'other';
}

const MARK: Record<Step['state'], string> = { done: '✓', now: '▶', failed: '✕', waiting: '…' };

/** The agent's events: its story so far, then whatever arrives while the Screen is open. */
function useStory(agentId: string): AgentEvent[] {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  useEffect(() => {
    let live = true;
    setEvents([]);
    void api
      .agentStory(agentId)
      .then((story) => {
        if (live) setEvents(story.events);
      })
      .catch(() => undefined);
    // New events come through the world's feed; keep this agent's, without doubles.
    const stop = worldStore.subscribe((state, before) => {
      if (state.feed === before.feed) return;
      const mine = state.feed.filter((e) => e.agentId === agentId);
      if (mine.length === 0) return;
      setEvents((have) => {
        const last = have[have.length - 1]?.seq ?? 0;
        const fresh = mine.filter((e) => e.seq > last);
        return fresh.length > 0 ? [...have, ...fresh].slice(-400) : have;
      });
    });
    return () => {
      live = false;
      stop();
    };
  }, [agentId]);
  return events;
}

/** The thing being made: a page runs in a frame cut off from the app; words and pictures are shown as they are. */
function Result({ base, file, version }: { base: string; file: string; version: number }) {
  const kind = kindOf(file);
  const url = `${base}${file.split('/').map(encodeURIComponent).join('/')}?v=${version}`;
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== 'words' && kind !== 'text') return;
    let live = true;
    void fetch(url)
      .then((r) => (r.ok ? r.text() : ''))
      .then((body) => {
        if (live) setText(body.slice(0, 200_000));
      })
      .catch(() => {
        if (live) setText('');
      });
    return () => {
      live = false;
    };
  }, [url, kind]);
  if (kind === 'page')
    return (
      <iframe
        className="screen-frame"
        title={t('What is being made: {file}', { file: fileName(file) })}
        src={url}
        // No connection to the app around it: its own origin, no cookies, no way out of the frame.
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
      />
    );
  if (kind === 'picture') return <img className="screen-picture" src={url} alt={fileName(file)} />;
  if (kind === 'words')
    return <div className="screen-words">{text === null ? null : <Markdown>{text}</Markdown>}</div>;
  if (kind === 'text') return <pre className="screen-text">{text ?? ''}</pre>;
  return (
    <p className="hint">
      {t('{file} can’t be shown here. It is in the agent’s folder.', { file: fileName(file) })}
    </p>
  );
}

const PLAN_MARK: Record<PlanItem['state'], string> = { done: '✓', doing: '▶', todo: '○' };

/** The agent's own plan for the job, ticking as it goes. */
function Plan({ plan }: { plan: PlanItem[] }) {
  const done = plan.filter((p) => p.state === 'done').length;
  return (
    <div className="screen-plan">
      <h3>
        {t('The plan')}
        <span className="muted"> · {t('{done} of {all} done', { done, all: plan.length })}</span>
      </h3>
      <progress value={done} max={plan.length} aria-label={t('How far the plan has got')} />
      <ul>
        {plan.map((p, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a plan's lines have no ids, and two may read the same
          <li key={n} className={`plan-item ${p.state}`}>
            <span className="step-mark" aria-hidden="true">
              {PLAN_MARK[p.state]}
            </span>
            <span className="step-text">{p.text}</span>
            <span className="sr-only">
              {p.state === 'done' ? t('done') : p.state === 'doing' ? t('in progress') : t('not started')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A job's receipt: which files it made, changed and removed, and one button to put everything
 * back as it was. Asked twice, because it throws work away (though the undo can be undone too).
 */
function ReceiptLine({ agentId, receipt, undone }: { agentId: string; receipt: Receipt; undone: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = [
    ...receipt.created.map((f) => ({ mark: '+', what: t('new'), f })),
    ...receipt.changed.map((f) => ({ mark: '~', what: t('changed'), f })),
    ...receipt.removed.map((f) => ({ mark: '−', what: t('removed'), f })),
  ];
  const more = receipt.total - Math.min(files.length, 6);
  const undo = () => {
    setBusy(true);
    setError(null);
    void api
      .undoJob(agentId, receipt.runId)
      .then(() => setAsking(false))
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="receipt">
      <ul>
        {files.slice(0, 6).map(({ mark, what, f }) => (
          <li key={`${mark}${f}`} title={f}>
            <span aria-hidden="true">{mark}</span> {fileName(f)} <span className="sr-only">({what})</span>
          </li>
        ))}
        {more > 0 && <li className="muted">{t('and {n} more', { n: more })}</li>}
      </ul>
      {receipt.lost ? (
        <p className="hint">
          {t('{n} very large files were changed too; those can’t be put back.', { n: receipt.lost })}
        </p>
      ) : null}
      {undone ? (
        <p className="hint">{t('Undone: the files are as they were before.')}</p>
      ) : asking ? (
        <div className="receipt-ask">
          <span>
            {receipt.undid
              ? t('Bring these changes back?')
              : t('Put all of these files back as they were before this job?')}
          </span>
          <button type="button" className="btn small danger" disabled={busy} onClick={undo}>
            {receipt.undid ? t('Yes, bring them back') : t('Yes, undo')}
          </button>
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => setAsking(false)}>
            {t('No')}
          </button>
        </div>
      ) : DEMO ? null : (
        <button type="button" className="btn small" onClick={() => setAsking(true)}>
          <Icon name="retry" size={14} />{' '}
          {receipt.undid ? t('Bring the changes back') : t('Undo these changes')}
        </button>
      )}
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The current time, refreshed now and then (for "nothing has happened for 5 minutes"). */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

/**
 * The agent seems to be going nowhere: say so in plain words and let the owner choose. Nothing
 * is done by itself; "Let it carry on" hides the card until something new looks wrong.
 */
function StuckCard({
  name,
  stuck: s,
  onStop,
  onWait,
}: {
  name: string;
  stuck: Stuck;
  onStop: () => void;
  onWait: () => void;
}) {
  return (
    <div className="screen-stuck" role="alert">
      <strong>{t('{name} may be stuck', { name })}</strong>
      <p>
        {s.why === 'failing'
          ? t('The last {n} steps didn’t work.', { n: s.n })
          : s.why === 'repeating'
            ? t('It has done the same step {n} times in a row.', { n: s.n })
            : t('Nothing has happened for {n} minutes.', { n: s.minutes })}{' '}
        {t('You can stop it and say what to do differently, or let it carry on.')}
      </p>
      <div className="row">
        <button type="button" className="btn small danger" onClick={onStop}>
          <Icon name="stop" size={14} /> {t('Stop')}
        </button>
        <button type="button" className="btn small" onClick={onWait}>
          {t('Let it carry on')}
        </button>
      </div>
    </div>
  );
}

/** "Why?" under a step: what the agent itself said just before doing it. */
function Why({ name, words }: { name: string; words: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="step-why">
      <button type="button" className="linklike" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {t('Why?')}
      </button>
      {open && (
        <span className="why-words">
          <span className="muted">{t('{name} said:', { name })}</span> {words}
        </span>
      )}
    </span>
  );
}

/** One captioned block of the real thing. */
function Block({ caption, text }: { caption: string; text: string }) {
  return (
    <figure className="step-block">
      <figcaption>{caption}</figcaption>
      <pre>{text}</pre>
    </figure>
  );
}

/**
 * The real thing behind one step, with a caption on each part saying what it is: the command and
 * what the computer answered, a change's before and after, what was written to a file.
 */
function StepMore({ agentId, step }: { agentId: string; step: Step }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<StepDetail | 'none' | null>(null);
  // Asked for when opened, and again when the step ends (its answer arrives then).
  // biome-ignore lint/correctness/useExhaustiveDependencies: step.state is the signal to ask again
  useEffect(() => {
    if (!open || !step.useId) return;
    let live = true;
    void api
      .agentStep(agentId, step.useId)
      .then((d) => {
        if (live) setDetail(d);
      })
      .catch(() => {
        if (live) setDetail('none');
      });
    return () => {
      live = false;
    };
  }, [open, agentId, step.useId, step.state]);
  if (!step.real) return null;
  if (!step.useId) return <code className="step-real">{step.real}</code>;
  const i = detail && detail !== 'none' ? detail.input : undefined;
  const r = detail && detail !== 'none' ? detail.result : undefined;
  const empty = detail === 'none' || (detail !== null && !i && !r);
  return (
    <>
      <button
        type="button"
        className="step-real step-more"
        aria-expanded={open}
        title={open ? t('Hide the details of this step') : t('Show the details of this step')}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">{open ? '▾ ' : '▸ '}</span>
        <code>{step.real}</code>
      </button>
      {open && (
        <div className="step-detail">
          {i?.command && <Block caption={t('The command it ran')} text={i.command} />}
          {i?.file && !i.content && !i.before && !i.after && <Block caption={t('The file')} text={i.file} />}
          {i?.content && (
            <Block
              caption={i.file ? t('What it wrote to {file}', { file: fileName(i.file) }) : t('What it wrote')}
              text={i.content}
            />
          )}
          {i?.before && <Block caption={t('Before the change')} text={i.before} />}
          {i?.after && <Block caption={t('After the change')} text={i.after} />}
          {i?.query && <Block caption={t('What it looked for')} text={i.query} />}
          {i?.url && <Block caption={t('The page it read')} text={i.url} />}
          {i?.files && (
            <Block
              caption={t('The files it changed')}
              text={i.files.map((f) => `${f.kind} · ${f.path}`).join('\n')}
            />
          )}
          {i?.given && <Block caption={t('What the tool was given')} text={i.given} />}
          {r?.text && (
            <Block
              caption={r.failed ? t('Why it didn’t work') : t('What the computer answered')}
              text={r.text}
            />
          )}
          {r && !r.text && r.failed && <p className="hint">{t('It didn’t work, and gave no reason.')}</p>}
          {empty && <p className="hint">{t('Nothing more was kept about this step.')}</p>}
        </div>
      )}
    </>
  );
}

/**
 * An agent's Screen: on the left the story of its job in plain words, on the right the thing it
 * is making, as it is right now. For people who want to see what their AI is really doing
 * without reading code.
 */
export function BotScreen() {
  const agentId = useStore(worldStore, (s) => s.selectedAgentId);
  const name = useStore(worldStore, (s) => (agentId ? s.world.agents[agentId]?.name : undefined));
  if (!agentId || !name) return null;
  return (
    <Modal
      help="watching-work"
      title={t('{name}’s screen', { name })}
      onClose={closeDialog}
      wide
      className="screen-sheet"
    >
      <ScreenBody agentId={agentId} />
    </Modal>
  );
}

/** The Screen itself, wherever it is shown: in its own sheet over the office, or beside a chat. */
export function ScreenBody({ agentId }: { agentId: string }) {
  const agent = useStore(worldStore, (s) => s.world.agents[agentId]);
  const events = useStory(agentId);
  const steps = useMemo(() => storySteps(events), [events]);
  const made = useMemo(() => filesMade(events), [events]);
  const plan = useMemo(() => planNow(events), [events]);
  const version = useMemo(() => filesVersion(events), [events]);
  const plain = useMemo(() => explanation(events), [events]);
  const explainAlways = useStore(settingsStore, (s) => s.explain === 'always');
  const [explainError, setExplainError] = useState<string | null>(null);
  const explain = () => {
    setExplainError(null);
    void api.explainJob(agentId).catch((err) => setExplainError((err as Error).message));
  };
  const [base, setBase] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [real, setReal] = useState(false);
  /** The owner's pick between what it is making and its computer (null: whichever it is using). */
  const [chosen, setPane] = useState<'made' | 'computer' | null>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!agentId) return;
    setBase(null);
    setPicked(null);
    void api
      .agentPreview(agentId)
      .then((p) => setBase(p.base))
      .catch(() => undefined);
  }, [agentId]);
  // The newest step stays in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the story grows
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }, [steps.length]);

  // With "explain every job" on: when a job with real steps has ended and nobody explained it
  // yet, ask once (the answer then shows above the steps).
  const working = !!agent && agent.status !== 'idle' && agent.status !== 'offline';
  const worked = steps.some((s) => s.useId);
  const auto = useRef('');
  const timeNow = useNow(20_000);
  const [waived, setWaived] = useState('');
  useEffect(() => {
    if (!explainAlways || !agentId || working || !worked || plain.state !== 'none') return;
    const job = steps[0]?.id ?? '';
    if (!job || auto.current === job) return;
    auto.current = job;
    void api.explainJob(agentId).catch(() => undefined);
  }, [explainAlways, agentId, working, worked, plain.state, steps]);

  if (!agent) return null;
  const trouble = stuck(steps, working, events[events.length - 1]?.ts ?? 0, timeNow);
  // "Let it carry on" holds for that kind of trouble at that step; anything new shows again.
  const troubleKey = trouble ? `${trouble.why}:${steps[steps.length - 1]?.id ?? ''}` : '';
  const shown = picked && made.includes(picked) ? picked : fileToShow(made);
  const hasComputer = agent.computer === 'box' || agent.computer === 'box-ask';
  // Using its computer right now? Then that is what there is to see.
  const inComputer = !!agent.tool?.name?.includes('computer__');
  const pane = chosen ?? (inComputer ? 'computer' : 'made');
  const now = steps.findLast((s) => s.state === 'now' || s.state === 'waiting');
  return (
    <>
      <div className="screen-now">
        <span className="dot" style={{ background: statusColor(agent) }} />
        <strong>{now ? now.text : working ? statusLabel(agent) : t('Nothing in progress right now')}</strong>
        {!DEMO && !working && worked && plain.state !== 'asking' && (
          <button type="button" className="btn small" onClick={explain}>
            <Icon name="message" size={14} />{' '}
            {plain.state === 'none' ? t('Explain simply') : t('Explain again')}
          </button>
        )}
        {working && !DEMO && (
          <button type="button" className="btn small danger" onClick={() => void api.stopAgent(agentId)}>
            <Icon name="stop" size={14} /> {t('Stop')}
          </button>
        )}
      </div>
      {DEMO && (
        <div className="demo-composer screen-demo-note">
          <span className="demo-composer-note">
            {t(
              'In Offivelle Bots you can also stop a bot from here, ask it to explain what it did in plain words, and undo a job with one click.',
            )}
          </span>
          <GetButton small />
        </div>
      )}
      {trouble && !DEMO && waived !== troubleKey && (
        <StuckCard
          name={agent.name}
          stuck={trouble}
          onStop={() => void api.stopAgent(agentId)}
          onWait={() => setWaived(troubleKey)}
        />
      )}
      {(plain.state !== 'none' || explainError) && (
        <section className="screen-plain" aria-label={t('In plain words')} aria-live="polite">
          <h3>{t('In plain words')}</h3>
          {explainError ? (
            <p className="setup-warn" role="alert">
              {explainError}
            </p>
          ) : plain.state === 'asking' ? (
            <p className="hint">{t('{name} is putting it into plain words…', { name: agent.name })}</p>
          ) : plain.state === 'done' ? (
            <Markdown>{plain.text}</Markdown>
          ) : (
            <p className="hint">
              {plain.state === 'failed' && plain.text
                ? plain.text
                : t('{name} couldn’t explain it this time. Try again.', { name: agent.name })}
            </p>
          )}
        </section>
      )}
      <div className="screen-panes">
        <section
          className="screen-story"
          aria-label={t('What {name} did, step by step', { name: agent.name })}
        >
          {plan.length > 0 && <Plan plan={plan} />}
          <h3>{t('Steps')}</h3>
          {steps.length === 0 ? (
            <p className="hint">
              {t('No steps yet. Give {name} a job and watch it happen here.', { name: agent.name })}
            </p>
          ) : (
            <ol ref={list}>
              {steps.map((s) => (
                <li key={s.id} className={`step ${s.state}`}>
                  <span className="step-mark" aria-hidden="true">
                    {MARK[s.state]}
                  </span>
                  <span className="step-text">
                    {s.text}
                    {s.times > 1 && <span className="muted"> ×{s.times}</span>}
                    {s.why && <Why name={agent.name} words={s.why} />}
                    {real && <StepMore agentId={agentId} step={s} />}
                    {s.receipt && <ReceiptLine agentId={agentId} receipt={s.receipt} undone={!!s.undone} />}
                  </span>
                  <time>{clock(s.at)}</time>
                </li>
              ))}
            </ol>
          )}
          {!DEMO && (
            <button
              type="button"
              className="btn ghost small"
              aria-pressed={real}
              onClick={() => setReal((v) => !v)}
            >
              {real ? t('Hide the technical details') : t('Show the real thing')}
            </button>
          )}
        </section>
        <section className="screen-result" aria-label={t('What {name} is making', { name: agent.name })}>
          {hasComputer ? (
            <div className="screen-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={pane === 'made'}
                className={`btn small${pane === 'made' ? ' on' : ''}`}
                onClick={() => setPane('made')}
              >
                {t('What {name} is making', { name: agent.name })}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={pane === 'computer'}
                className={`btn small${pane === 'computer' ? ' on' : ''}`}
                onClick={() => setPane('computer')}
              >
                {t('{name}’s computer', { name: agent.name })}
              </button>
            </div>
          ) : (
            <h3>{t('What {name} is making', { name: agent.name })}</h3>
          )}
          {hasComputer && pane === 'computer' ? (
            <ComputerPane agent={agent} />
          ) : (
            <>
              {made.length > 1 && (
                <div className="screen-files">
                  {made.slice(-8).map((file) => (
                    <button
                      type="button"
                      key={file}
                      className={`btn small${file === shown ? ' on' : ''}`}
                      title={file}
                      onClick={() => setPicked(file)}
                    >
                      {fileName(file)}
                    </button>
                  ))}
                </div>
              )}
              {shown && base ? (
                <Result base={base} file={shown} version={version} />
              ) : (
                <p className="hint screen-empty">
                  {t(
                    'Nothing to show yet. When {name} writes a page, a document or a picture, it appears here as it is being made.',
                    {
                      name: agent.name,
                    },
                  )}
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
