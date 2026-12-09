import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { t, tp, tx } from '../../i18n/index.ts';
import { tr } from '../../i18n/rich.tsx';
import { api, type SetupJob, type SetupStatus, type ToolCompat } from '../../net/api.ts';
import { openDialog } from '../../state/worldStore.ts';
import { Brand, type BrandId } from '../../ui/Brand.tsx';
import { Icon } from '../../ui/icons.tsx';
import { TerminalView } from '../OwnerTerminal.tsx';
import { bestLocal, useDevice } from './DeviceCheck.tsx';
import { clusterModelLink, huggingFaceModel } from './hfModel.ts';
import './onboarding.css';

/**
 * The ways to give the company a brain, shown as equals: ChatGPT, Claude, Ollama, and (on a Mac
 * with an Apple chip) Offivelle Cluster, the makers' own local-AI app.
 */
export type Brain = 'chatgpt' | 'claude' | 'local' | 'cluster';

/** Which agent provider each brain is (both local apps run a local model). */
export const PROVIDER = { chatgpt: 'codex', claude: 'claude', local: 'ollama', cluster: 'ollama' } as const;

/** For a local model: which program runs it. */
export const ENGINE: Partial<Record<Brain, 'ollama' | 'cluster'>> = { local: 'ollama', cluster: 'cluster' };

/** A local model: no web research. */
export const isLocal = (b: Brain | null | undefined) => b === 'local' || b === 'cluster';

/** Offivelle Cluster's own icon (an app icon already, so no tile around it). */
export const CLUSTER_ICON = '/icons/offivelle-cluster.svg';

export function ClusterIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <img
      src={CLUSTER_ICON}
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={`cluster-icon ${className}`.trim()}
    />
  );
}

export const BRAINS: Array<{
  id: Brain;
  name: string;
  /** The company's own logo, or (Offivelle Cluster) its app icon. */
  logo: BrandId | 'cluster';
  who: string;
  cost: string;
}> = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    logo: 'chatgpt',
    who: tx('If you pay for ChatGPT (Plus, Pro or Business).'),
    cost: tx('Uses your ChatGPT plan — nothing extra to pay.'),
  },
  {
    id: 'claude',
    name: 'Claude',
    logo: 'claude',
    who: tx('If you pay for Claude (Pro or Max).'),
    cost: tx('Uses your Claude plan — nothing extra to pay.'),
  },
  {
    id: 'local',
    name: 'Ollama',
    logo: 'ollama',
    who: tx('Free, on this computer'),
    cost: tx('Private. Slower, no web research, a one-time download.'),
  },
  {
    id: 'cluster',
    name: 'Offivelle Cluster',
    logo: 'cluster',
    who: tx('Our free app for local AI on Macs with an Apple chip.'),
    cost: tx('Private. Can join several of your Macs into one bigger AI. No web research.'),
  },
];

export function brainReady(s: SetupStatus, brain: Brain): boolean {
  if (brain === 'chatgpt') return s.brains.codex.installed && s.brains.codex.auth === 'chatgpt';
  if (brain === 'claude')
    return !!s.brains.claude.auth?.loggedIn && s.brains.claude.auth.authMethod === 'claude.ai';
  // The free local AI needs three things: Ollama (or Offivelle Cluster) running, a model that can
  // use tools, and the helper program that lets it (Codex, which needs no account for this).
  if (brain === 'cluster') {
    const c = s.brains.cluster;
    return !!c?.running && c.models.length > 0 && s.brains.codex.installed;
  }
  return s.brains.ollama.running && localModels(s).length > 0 && s.brains.codex.installed;
}

/** The downloaded local models an agent can work with. */
export function localModels(s: SetupStatus): string[] {
  return s.brains.ollama.toolModels ?? s.brains.ollama.models;
}

/** GET /v1/setup, refreshed every `everyMs` (0 = only on demand). */
export function useSetup(everyMs = 0) {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    () =>
      api
        .setup()
        .then((s) => {
          setStatus(s);
          setError(null);
          return s;
        })
        .catch((e: Error) => {
          setError(e.message);
          return null;
        }),
    [],
  );
  useEffect(() => {
    void refresh();
    if (!everyMs) return;
    const t = setInterval(() => void refresh(), everyMs);
    return () => clearInterval(t);
  }, [refresh, everyMs]);
  return { status, error, refresh };
}

/** Follow a setup job until it ends. */
function useJob(start: SetupJob | null): SetupJob | null {
  const [job, setJob] = useState<SetupJob | null>(start);
  useEffect(() => setJob(start), [start]);
  useEffect(() => {
    if (job?.status !== 'running') return;
    const t = setTimeout(() => {
      api
        .setupJob(job.id)
        .then(setJob)
        .catch(() => undefined);
    }, 700);
    return () => clearTimeout(t);
  }, [job]);
  return job;
}

function Progress({ job, label }: { job: SetupJob; label: string }) {
  const pct = Math.round((job.progress ?? 0) * 100);
  return (
    <div className="setup-progress">
      <div className="setup-progress-head">
        <span>{label}</span>
        {job.progress !== undefined && job.status === 'running' && <span className="muted">{pct}%</span>}
      </div>
      <div className={`bar${job.progress === undefined ? ' busy' : ''}`}>
        <span style={{ width: job.progress === undefined ? undefined : `${Math.max(4, pct)}%` }} />
      </div>
      {job.lines.length > 0 && job.status === 'running' && <p className="hint mono">{job.lines.at(-1)}</p>}
    </div>
  );
}

function Failed({ job, retry }: { job: SetupJob; retry: () => void }) {
  return (
    <div className="setup-failed">
      <p className="error">{t("That didn't work: {error}", { error: job.error ?? t('unknown error') })}</p>
      <button type="button" className="btn" onClick={retry}>
        {t('Try again')}
      </button>
    </div>
  );
}

/** ChatGPT: OpenAI's Codex agent (fetched now if needed), then "Sign in with ChatGPT". */
function ConnectChatGPT({ status, refresh }: { status: SetupStatus; refresh: () => void }) {
  const codex = status.brains.codex;
  const [installStart, setInstallStart] = useState<SetupJob | null>(null);
  const [loginStart, setLoginStart] = useState<SetupJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const install = useJob(installStart);
  const login = useJob(loginStart);
  const startInstall = useCallback(
    () =>
      api
        .installCodex()
        .then(setInstallStart)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    if (install?.status === 'done' || login?.status === 'done') refresh();
  }, [install?.status, login?.status, refresh]);

  if (error) return <p className="error">{error}</p>;
  if (!codex.installed) {
    if (install?.status === 'failed') return <Failed job={install} retry={() => void startInstall()} />;
    return install ? (
      <Progress
        job={install}
        label={t("Getting ChatGPT ready — downloading OpenAI's Codex agent (about 130 MB)…")}
      />
    ) : (
      // Asked, not started by itself: it is a download.
      <div>
        <p>
          {t(
            'ChatGPT works through a small free program from OpenAI (Codex). It is downloaded once, about 130 MB, and then you sign in with your ChatGPT account.',
          )}
        </p>
        <button type="button" className="btn primary" onClick={() => void startInstall()}>
          {t('Get it (about 130 MB)')}
        </button>
      </div>
    );
  }
  if (codex.auth === 'chatgpt')
    return (
      <>
        <p className="setup-ok">
          <Icon name="done" size={15} /> {t('Connected to your ChatGPT plan.')}
        </p>
        {install?.status === 'running' ? (
          <Progress job={install} label={t('Updating OpenAI’s Codex agent…')} />
        ) : install?.status === 'failed' ? (
          <Failed job={install} retry={() => void startInstall()} />
        ) : (
          codex.update && (
            <p className="hint">
              {t(
                'This version of Offivelle Bots comes with a newer Codex agent ({version}). You stay signed in.',
                { version: codex.update },
              )}{' '}
              <button type="button" className="btn small" onClick={() => void startInstall()}>
                {t('Update it')}
              </button>
            </p>
          )
        )}
      </>
    );
  if (login?.status === 'failed')
    return <Failed job={login} retry={() => void api.codexLogin().then(setLoginStart)} />;
  if (login?.status === 'running' && login.result?.code) {
    return (
      <div className="device-code">
        <p>
          1.{' '}
          <a href={login.result.url} target="_blank" rel="noreferrer" className="btn primary">
            {t('Open the ChatGPT sign-in page')}
          </a>
        </p>
        <p>2. {t('Enter this code there:')}</p>
        <div className="code-row">
          <code className="big-code">{login.result.code}</code>
          <button
            type="button"
            className="btn small"
            onClick={() => void navigator.clipboard?.writeText(login.result?.code ?? '')}
          >
            {t('Copy')}
          </button>
        </div>
        <p className="hint">
          {t('Waiting for you to finish on chatgpt.com… (the code works for 15 minutes)')}
        </p>
      </div>
    );
  }
  return (
    <div>
      {codex.auth === 'apikey' && (
        <p className="hint">
          {t('Codex is signed in with an API key. Offivelle Bots only uses your ChatGPT plan.')}
        </p>
      )}
      <button
        type="button"
        className="btn primary"
        disabled={login?.status === 'running'}
        onClick={() =>
          void api
            .codexLogin()
            .then(setLoginStart)
            .catch((e: Error) => setError(e.message))
        }
      >
        {t('Sign in with ChatGPT')}
      </button>
      <p className="hint">{t('You sign in on chatgpt.com. Offivelle Bots never sees your password.')}</p>
    </div>
  );
}

/** Claude: Anthropic's own installer (with the owner's OK), then Claude Code's own sign-in. */
function ConnectClaude({ status, refresh }: { status: SetupStatus; refresh: () => void }) {
  const claude = status.brains.claude;
  const [installStart, setInstallStart] = useState<SetupJob | null>(null);
  const [terminal, setTerminal] = useState<string | null>(null);
  /** The sign-in opened in a window of its own (Windows): nothing to show here but what to do. */
  const [outside, setOutside] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const install = useJob(installStart);
  useEffect(() => {
    if (install?.status === 'done') refresh();
  }, [install?.status, refresh]);
  // While signing in, look every 2 s.
  useEffect(() => {
    if (!terminal && !outside) return;
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [terminal, outside, refresh]);
  const signIn = () =>
    void api
      .claudeLogin(90, 14)
      .then((t) => (t.id ? setTerminal(t.id) : setOutside(true)))
      .catch((e: Error) => setError(e.message));

  const signedIn = !!claude.auth?.loggedIn && claude.auth.authMethod === 'claude.ai';
  if (error) return <p className="error">{error}</p>;
  if (!claude.installed) {
    if (install?.status === 'failed')
      return <Failed job={install} retry={() => void api.installClaude().then(setInstallStart)} />;
    if (install) return <Progress job={install} label={t('Installing Claude Code…')} />;
    return (
      <div className="consent">
        <p>
          {tr(
            "Offivelle Bots will install {app}, Anthropic's official app, with Anthropic's own installer ({installer}). It goes in your user folder and keeps itself up to date.",
            {
              app: <strong>Claude Code</strong>,
              installer: (
                <span className="mono">
                  {status.machine.platform === 'win32' ? 'claude.ai/install.ps1' : 'claude.ai/install.sh'}
                </span>
              ),
            },
          )}
        </p>
        <button
          type="button"
          className="btn primary"
          onClick={() =>
            void api
              .installClaude()
              .then(setInstallStart)
              .catch((e: Error) => setError(e.message))
          }
        >
          {t('Install Claude Code')}
        </button>
      </div>
    );
  }
  if (signedIn) {
    const plan = claude.auth?.subscriptionType;
    return (
      <div>
        <p className="setup-ok">
          <Icon name="done" size={15} />{' '}
          {plan
            ? t('Signed in to Claude ({plan} plan).', { plan: `${plan[0]?.toUpperCase()}${plan.slice(1)}` })
            : t('Signed in to Claude.')}
        </p>
        <p className="hint">
          {t(
            'Your team’s work counts toward your Claude plan’s usage limits. When they run out, Offivelle Bots pauses background work instead of billing you extra.',
          )}
        </p>
      </div>
    );
  }
  if (terminal)
    return (
      <div className="signin-terminal">
        <p className="hint">
          {t(
            'Your browser opens claude.ai — sign in with your Claude account. If the page shows a code, paste it in the box below and press Enter.',
          )}
        </p>
        <TerminalView id={terminal} active />
      </div>
    );
  if (outside)
    return (
      <div>
        <p>
          {t(
            'A window opened for signing in, and your browser opens claude.ai — sign in with your Claude account. If the page shows a code, paste it into that window and press Enter.',
          )}
        </p>
        <p className="hint">{t('This screen continues by itself once you are signed in.')}</p>
        <button type="button" className="btn" onClick={signIn}>
          {t('Open the sign-in window again')}
        </button>
      </div>
    );
  return (
    <div>
      {claude.auth?.loggedIn && (
        <p className="hint">
          {t(
            'Claude Code is signed in to an Anthropic Console (API) account, which would bill API usage. Sign in with your Claude subscription instead.',
          )}
        </p>
      )}
      <button type="button" className="btn primary" onClick={signIn}>
        {t('Sign in to Claude')}
      </button>
      <p className="hint">{t('You sign in on claude.ai. Offivelle Bots never sees your login.')}</p>
    </div>
  );
}

/** Without the device check: a model by memory size alone. */
export function recommendedModel(ramGb: number): { id: string; gb: number } {
  if (ramGb >= 32) return { id: 'gpt-oss:20b', gb: 13 };
  if (ramGb >= 16) return { id: 'qwen3:8b', gb: 5.2 };
  return { id: 'qwen3:4b', gb: 2.6 };
}

/** Free and local: Ollama (the owner installs it once), then a model that fits this computer. */
/**
 * The last step of the free local AI: the helper program that lets a local model use tools
 * (OpenAI's open-source Codex agent; for a local model it needs no account and sends nothing out).
 */
function LocalHelper({ refresh, model }: { refresh: () => void; model: string }) {
  const [start, setStart] = useState<SetupJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJob(start);
  const add = useCallback(
    () =>
      api
        .installCodex()
        .then(setStart)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    if (job?.status === 'done') refresh();
  }, [job?.status, refresh]);
  if (job?.status === 'failed') return <Failed job={job} retry={() => void add()} />;
  if (job) return <Progress job={job} label={t('Adding the helper (about 130 MB)…')} />;
  return (
    <div>
      <p className="setup-ok">
        <Icon name="done" size={15} /> {t('{model} is downloaded.', { model })}
      </p>
      <p>
        {t(
          'One more piece: a small helper program lets the model use tools, so your team can write files and do real work. It is free, open source, needs no account, and nothing leaves this computer.',
        )}
      </p>
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn primary" onClick={() => void add()}>
        {t('Add the helper (about 130 MB)')}
      </button>
    </div>
  );
}

function ConnectLocal({ status, refresh }: { status: SetupStatus; refresh: () => void }) {
  const ollama = status.brains.ollama;
  const [pullStart, setPullStart] = useState<SetupJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pull = useJob(pullStart);
  const { report } = useDevice();
  const best = bestLocal(report);
  // Every model that fits this computer and can use tools, best first; or one from Hugging Face.
  const choices = (report?.advice ?? []).filter(
    (a) => (a.fit === 'fits' || a.fit === 'tight') && a.model.capabilities.includes('tools'),
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [hfLink, setHfLink] = useState('');
  const hfModel = huggingFaceModel(hfLink);
  const chosen = choices.find((a) => a.model.id === picked);
  const model = hfModel
    ? { id: hfModel, gb: 0 }
    : chosen
      ? { id: chosen.model.id, gb: Math.round(chosen.model.sizeGb * 10) / 10 }
      : best
        ? { id: best.model.id, gb: Math.round(best.model.sizeGb * 10) / 10 }
        : recommendedModel(status.machine.ramGb);
  // Once a model is here, time it, so later advice uses this computer's real speed.
  useEffect(() => {
    if (pull?.status === 'done') void api.benchmarkModel(model.id).catch(() => undefined);
  }, [pull?.status, model.id]);
  useEffect(() => {
    if (pull?.status === 'done') refresh();
  }, [pull?.status, refresh]);
  // Waiting for the owner to install or open Ollama.
  useEffect(() => {
    if (ollama.running) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [ollama.running, refresh]);

  if (error) return <p className="error">{error}</p>;
  if (!ollama.installed)
    return (
      <div>
        <p>
          {tr(
            'The free brain runs on {app}, a free app for local AI. Install it, open it, and come back — this page notices by itself.',
            { app: <strong>Ollama</strong> },
          )}
        </p>
        <a className="btn primary" href="https://ollama.com/download" target="_blank" rel="noreferrer">
          {t('Get Ollama (free)')}
        </a>
      </div>
    );
  if (!ollama.running) return <p>{t('Open the Ollama app to start it — this page notices by itself.')}</p>;
  const usable = localModels(status);
  if (usable.length > 0) {
    if (status.brains.codex.installed)
      return (
        <p className="setup-ok">
          <Icon name="done" size={15} /> {t('{model} is ready on this computer.', { model: usable[0] ?? '' })}
        </p>
      );
    // The model is here; the last piece is the helper that lets it use tools.
    return <LocalHelper refresh={refresh} model={usable[0] ?? ''} />;
  }
  if (pull?.status === 'failed')
    return <Failed job={pull} retry={() => void api.pullModel(model.id).then(setPullStart)} />;
  if (pull) return <Progress job={pull} label={t('Downloading {model}…', { model: model.id })} />;
  return (
    <div>
      <p>
        {tr(
          !best
            ? t('For your computer ({ram} GB memory) the best fit is {model}.', { ram: status.machine.ramGb })
            : best.label === 'small'
              ? t('For your computer ({ram} GB memory) the best fit is {model} — basic, but it runs.', {
                  ram: status.machine.ramGb,
                })
              : tp(
                  best.tokensPerSec,
                  'For your computer ({ram} GB memory) the best fit is {model} — about {n} word a second.',
                  'For your computer ({ram} GB memory) the best fit is {model} — about {n} words a second.',
                  { ram: status.machine.ramGb },
                ),
          { model: <strong>{best?.model.name ?? model.id}</strong> },
        )}
      </p>
      {report?.verdict === 'cloud' && (
        <p className="hint">
          {t('Local AI will be slow on this computer. ChatGPT or Claude will work much better.')}
        </p>
      )}
      {choices.length > 1 && (
        <label>
          {t('Or choose another model that fits this computer')}
          <select value={picked ?? best?.model.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
            {choices.map((a) => (
              <option key={a.model.id} value={a.model.id}>
                {tp(
                  a.tokensPerSec,
                  '{name} · {size} GB · about {n} word a second',
                  '{name} · {size} GB · about {n} words a second',
                  {
                    name: a.model.name,
                    size: Math.round(a.model.sizeGb * 10) / 10,
                  },
                )}
              </option>
            ))}
          </select>
        </label>
      )}
      <details className="hf-model" open={hfLink.length > 0}>
        <summary>{t('Use a model from Hugging Face')}</summary>
        <label>
          {t('Its address on huggingface.co, or owner/name')}
          <input
            value={hfLink}
            onChange={(e) => setHfLink(e.target.value)}
            placeholder="https://huggingface.co/unsloth/Qwen3-8B-GGUF"
            spellCheck={false}
          />
        </label>
        <p className="hint">
          {hfLink && !hfModel
            ? t('That is not a Hugging Face model address.')
            : t(
                'It must be a GGUF model (most models have a GGUF version on Hugging Face). Add :Q4_K_M at the end to choose a size. Not every model can use tools.',
              )}
        </p>
      </details>
      <button
        type="button"
        className="btn primary"
        disabled={hfLink.length > 0 && !hfModel}
        onClick={() =>
          void api
            .pullModel(model.id)
            .then(setPullStart)
            .catch((e: Error) => setError(e.message))
        }
      >
        {hfModel
          ? t('Download {model}', { model: hfModel.replace(/^hf\.co\//, '') })
          : (chosen ?? best)?.downloadMin && model.id === (chosen ?? best)?.model.id
            ? t('Download it (about {size} GB, ~{minutes} min)', {
                size: model.gb,
                minutes: (chosen ?? best)?.downloadMin ?? 0,
              })
            : t('Download it (about {size} GB)', { size: model.gb })}
      </button>
    </div>
  );
}

/**
 * A model for Offivelle Cluster by this Mac's memory: mlx-community's 4-bit builds, which can use
 * tools. Offivelle Cluster's own window suggests more, for all of the owner's Macs together.
 */
export function clusterSuggestion(ramGb: number): { link: string; gb: number } {
  // A team's instructions are long: leave room for them (Cluster refuses a turn that doesn't fit).
  if (ramGb >= 48) return { link: 'mlx-community/Qwen3-14B-4bit', gb: 8.3 };
  if (ramGb >= 16) return { link: 'mlx-community/Qwen3-8B-4bit', gb: 4.6 };
  return { link: 'mlx-community/Qwen3-4B-4bit', gb: 2.3 };
}

/** Install Offivelle Cluster with one click (its own installer); the job to follow. */
function useClusterInstall(refresh: () => void) {
  const [start, setStart] = useState<SetupJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJob(start);
  useEffect(() => {
    if (job?.status === 'done') refresh();
  }, [job?.status, refresh]);
  const install = useCallback(() => {
    setError(null);
    api
      .installCluster()
      .then(setStart)
      .catch((e: Error) => setError(e.message));
  }, []);
  return { job, error, install };
}

/** Offivelle Cluster: installed with one click, started, a model on the owner's Macs, the helper. */
function ConnectCluster({ status, refresh }: { status: SetupStatus; refresh: () => void }) {
  const cluster = status.brains.cluster;
  const { job: install, error: installError, install: startInstall } = useClusterInstall(refresh);
  const [modelStart, setModelStart] = useState<SetupJob | null>(null);
  const [wanted, setWanted] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const model = useJob(modelStart);
  useEffect(() => {
    if (model?.status === 'done') refresh();
  }, [model?.status, refresh]);
  // Waiting for it to start (after installing, or for the owner to open it).
  const running = !!cluster?.running;
  useEffect(() => {
    if (running) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [running, refresh]);
  // Which of the owner's Macs gets the model: the one with the most free memory, unless chosen.
  const macs = cluster?.macs ?? [];
  const [macUrl, setMacUrl] = useState<string | null | undefined>(undefined);
  const mac = macs.find((m) => m.url === macUrl) ?? macs[0];
  const download = (id: string) => {
    setWanted(id);
    setError(null);
    api
      .clusterModel(id, mac?.url)
      .then(setModelStart)
      .catch((e: Error) => setError(e.message));
  };

  if (!cluster?.supported) return <p>{t('Offivelle Cluster runs only on a Mac with an Apple chip.')}</p>;
  if (!cluster.installed && !running) {
    if (install?.status === 'failed') return <Failed job={install} retry={startInstall} />;
    if (install) return <Progress job={install} label={t('Installing Offivelle Cluster…')} />;
    return (
      <div className="consent">
        <p>
          {tr(
            '{app} is our free app for local AI. It runs models on your own Macs with an Apple chip, and can join several of them into one bigger AI. Nothing leaves your Macs.',
            { app: <strong>Offivelle Cluster</strong> },
          )}
        </p>
        {installError && <p className="error">{installError}</p>}
        <button type="button" className="btn primary" onClick={startInstall}>
          {t('Install Offivelle Cluster (free)')}
        </button>
        <p className="hint">
          {t('One click: it installs and starts by itself. About 4 GB to download, 5–15 minutes.')}
        </p>
      </div>
    );
  }
  if (!running) return <p>{t('Open Offivelle Cluster to start it — this page notices by itself.')}</p>;
  // The model the team will think with (the daemon's own pick), on which of the owner's Macs.
  const first = cluster.models.find((m) => m.id === cluster.best) ?? cluster.models[0];
  if (first) {
    if (status.brains.codex.installed)
      return (
        <p className="setup-ok">
          <Icon name="done" size={15} />{' '}
          {first.mac
            ? t('{model} is ready on {mac}.', { model: first.id, mac: first.mac })
            : t('{model} is ready on this computer.', { model: first.id })}
        </p>
      );
    return <LocalHelper refresh={refresh} model={first.id} />;
  }
  if (model?.status === 'failed') return <Failed job={model} retry={() => download(wanted)} />;
  if (model) return <Progress job={model} label={t('Downloading {model}…', { model: wanted })} />;
  const suggestion = clusterSuggestion(mac?.memoryGb || status.machine.ramGb);
  const typed = clusterModelLink(link);
  return (
    <div>
      <p className="setup-ok">
        <Icon name="done" size={15} /> {t('Offivelle Cluster is running.')}
      </p>
      {macs.length > 1 && (
        <label>
          {t('Put it on')}
          <select value={mac?.url ?? ''} onChange={(e) => setMacUrl(e.target.value || null)}>
            {macs.map((m) => (
              <option key={m.url ?? 'this'} value={m.url ?? ''}>
                {m.freeGb !== undefined
                  ? t('{mac} · {ram} GB memory, {free} GB free', {
                      mac: m.name,
                      ram: m.memoryGb,
                      free: m.freeGb,
                    })
                  : t('{mac} · {ram} GB memory', { mac: m.name, ram: m.memoryGb })}
              </option>
            ))}
          </select>
        </label>
      )}
      <p>
        {mac && macs.length > 1
          ? tr(
              t('For {mac} ({ram} GB memory) a good start is {model}.', { mac: mac.name, ram: mac.memoryGb }),
              {
                model: <strong>{suggestion.link.split('/')[1]}</strong>,
              },
            )
          : tr(t('For this Mac ({ram} GB memory) a good start is {model}.', { ram: status.machine.ramGb }), {
              model: <strong>{suggestion.link.split('/')[1]}</strong>,
            })}
      </p>
      <details className="hf-model" open={link.length > 0}>
        <summary>{t('Use a model from Hugging Face')}</summary>
        <label>
          {t('Its address on huggingface.co, or owner/name')}
          <input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://huggingface.co/mlx-community/Qwen3-8B-4bit"
            spellCheck={false}
          />
        </label>
        <p className="hint">
          {link && !typed
            ? t('That is not a Hugging Face model address.')
            : t('It must be an MLX model (most are from mlx-community). Not every model can use tools.')}
        </p>
      </details>
      {error && <p className="error">{error}</p>}
      <button
        type="button"
        className="btn primary"
        disabled={link.length > 0 && !typed}
        onClick={() => download(typed ?? suggestion.link)}
      >
        {typed
          ? t('Download {model}', { model: typed })
          : t('Download it (about {size} GB)', { size: suggestion.gb })}
      </button>
      <p className="hint">{t('Offivelle Cluster’s own window suggests more models for all your Macs.')}</p>
    </div>
  );
}

/**
 * Step 1: the free local-AI apps on this computer — Ollama, and on a Mac with an Apple chip
 * Offivelle Cluster — found by themselves, with what to do next for each.
 */
export function LocalApps() {
  const { status, refresh } = useSetup(4000);
  const again = useCallback(() => void refresh(), [refresh]);
  const { job, error, install } = useClusterInstall(again);
  if (!status) return null;
  const o = status.brains.ollama;
  const c = status.brains.cluster;
  const state = (a: { installed: boolean; running: boolean }) =>
    a.running ? t('Found, running') : a.installed ? t('Found, not running') : t('Not installed');
  const row = (
    icon: ReactNode,
    name: string,
    a: { installed: boolean; running: boolean },
    action: ReactNode,
  ) => (
    <li className={a.installed || a.running ? 'found' : ''}>
      {icon}
      <span className="local-app-name">
        <strong>{name}</strong>
        <span className="hint">{state(a)}</span>
      </span>
      {action}
    </li>
  );
  return (
    <section className="local-apps">
      <h4 className="device-sub">{t('Free local AI apps on this computer')}</h4>
      <ul aria-label={t('Free local AI apps on this computer')}>
        {row(
          <Brand id="ollama" tile size={36} />,
          'Ollama',
          o,
          !o.installed && (
            <a className="btn small" href="https://ollama.com/download" target="_blank" rel="noreferrer">
              {t('Get Ollama (free)')}
            </a>
          ),
        )}
        {c?.supported &&
          row(
            <ClusterIcon size={36} />,
            'Offivelle Cluster',
            c,
            !c.installed &&
              !c.running &&
              (job?.status === 'running' ? (
                <span className="hint">{t('Installing…')}</span>
              ) : (
                <button type="button" className="btn small" onClick={install}>
                  {t('Install (free)')}
                </button>
              )),
          )}
      </ul>
      {job?.status === 'failed' && (
        <p className="error">{t("That didn't work: {error}", { error: job.error ?? t('unknown error') })}</p>
      )}
      {error && <p className="error">{error}</p>}
      <p className="hint">{t('Optional. In the next step you choose the AI your team thinks with.')}</p>
    </section>
  );
}

export function ConnectBrain({
  brain,
  status,
  refresh,
}: {
  brain: Brain;
  status: SetupStatus;
  refresh: () => void;
}) {
  // Claude runs on Claude Code; ChatGPT and the local brain both run through Codex.
  const tool = brain === 'claude' ? status.compat?.claude : status.compat?.codex;
  return (
    <>
      {brain === 'chatgpt' ? (
        <ConnectChatGPT status={status} refresh={refresh} />
      ) : brain === 'claude' ? (
        <ConnectClaude status={status} refresh={refresh} />
      ) : brain === 'cluster' ? (
        <ConnectCluster status={status} refresh={refresh} />
      ) : (
        <ConnectLocal status={status} refresh={refresh} />
      )}
      {tool?.state === 'broken' && (
        <OutOfStep name={brain === 'claude' ? 'Claude Code' : 'Codex'} tool={tool} />
      )}
      {brain !== 'local' && brain !== 'cluster' && brainReady(status, brain) && <TestBrain brain={brain} />}
    </>
  );
}

/**
 * "Test it": one tiny real question, so the owner knows the brain really answers before giving
 * it work (a sign-in can look fine and the first job still fail).
 */
function TestBrain({ brain }: { brain: 'claude' | 'chatgpt' }) {
  const name = brain === 'claude' ? 'Claude' : 'ChatGPT';
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; seconds: number; why?: string } | null>(null);
  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await api.testBrain(PROVIDER[brain]));
    } catch (err) {
      setResult({ ok: false, seconds: 0, why: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="brain-test">
      <button type="button" className="btn small" disabled={busy} onClick={() => void test()}>
        {busy ? t('Asking {brain}…', { brain: name }) : t('Test it')}
      </button>
      {!busy && !result && (
        <span className="hint">
          {t(
            'Asks {brain} one tiny question, to see that it really answers. Uses a few words of your plan.',
            {
              brain: name,
            },
          )}
        </span>
      )}
      {result?.ok && (
        <span className="brain-test-ok" role="status">
          {t('{brain} answered in {seconds} seconds. It is ready for work.', {
            brain: name,
            seconds: result.seconds,
          })}
        </span>
      )}
      {result && !result.ok && (
        <span className="error" role="alert">
          {result.why}
        </span>
      )}
    </div>
  );
}

/**
 * The installed tool has changed and no longer accepts something Offivelle Bots passes to it:
 * say so here, before the owner finds out from a job that fails.
 */
function OutOfStep({ name, tool }: { name: string; tool: ToolCompat }) {
  return (
    <div className="setup-warn" role="alert">
      <strong>
        {t('{tool} {version} has changed in a way this version of Offivelle Bots doesn’t know yet.', {
          tool: name,
          version: tool.version ?? '',
        })}
      </strong>
      <p>
        {t(
          'Your team’s work may fail until Offivelle Bots is updated. Check for an update, and tell us so we can fix it quickly.',
        )}
      </p>
      <p className="hint">
        {t('What it no longer accepts: {options}', { options: tool.missing.join(', ') })}
      </p>
      <button type="button" className="btn small" onClick={() => openDialog('report')}>
        {t('Report this')}
      </button>
    </div>
  );
}

/** The brains as equal cards (nothing pre-selected); Offivelle Cluster only where it runs. */
export function BrainCards({
  status,
  chosen,
  onChoose,
}: {
  status: SetupStatus | null;
  chosen?: Brain | null;
  onChoose: (b: Brain) => void;
}) {
  const { report } = useDevice();
  const local = bestLocal(report);
  return (
    <div className="brain-cards">
      {BRAINS.filter((b) => b.id !== 'cluster' || status?.brains.cluster?.supported).map((b) => (
        <button
          type="button"
          key={b.id}
          className={`brain-card${chosen === b.id ? ' on' : ''}`}
          onClick={() => onChoose(b.id)}
        >
          {b.logo === 'cluster' ? (
            <ClusterIcon size={48} className="brain-mark" />
          ) : (
            <Brand id={b.logo} tile size={48} className="brain-mark" />
          )}
          <strong>{t(b.name)}</strong>
          <span>{t(b.who)}</span>
          <span className="hint">{t(b.cost)}</span>
          {(b.id === 'cluster'
            ? !!(status?.brains.cluster?.installed || status?.brains.cluster?.running)
            : b.id === 'local' && !!status?.brains.ollama.installed) && (
            <span className="hint">{t('Found on this computer')}</span>
          )}
          {b.id === 'local' && report && (
            <span className="hint">
              {local
                ? t('Best for your computer: {model}', { model: local.model.name })
                : t('Too slow on this computer — choose ChatGPT or Claude.')}
            </span>
          )}
          {status && brainReady(status, b.id) && <span className="ready-chip">{t('Ready')}</span>}
        </button>
      ))}
    </div>
  );
}
