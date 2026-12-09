import { CEO_STYLES, type CeoStyle, type StarterJob } from '@offivelle/protocol';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../../i18n/index.ts';
import { api } from '../../net/api.ts';
import { closeDialog, focusRoom, selectAgent, worldStore } from '../../state/worldStore.ts';
import { Icon } from '../../ui/icons.tsx';
import { lookFor, portraitUrl, usePeople } from '../../world/people.ts';
import { BrainSettings } from '../AgentEditor.tsx';
import { AppsBody } from '../ConnectorsPanel.tsx';
import { HandsBody } from '../hands/HandsPanel.tsx';
import { LookPicker } from '../LookPicker.tsx';
import { Modal } from '../Modal.tsx';
import {
  BRAINS,
  type Brain,
  BrainCards,
  brainReady,
  ConnectBrain,
  ENGINE,
  isLocal,
  LocalApps,
  PROVIDER,
  useSetup,
} from './brains.tsx';
import { DeviceCheck } from './DeviceCheck.tsx';
import { dismissOnboarding } from './dismissed.ts';
import { startFirstJob } from './FirstJob.tsx';

export type Step = 'device' | 'brain' | 'connect' | 'apps' | 'hands' | 'about' | 'ceo' | 'job';
/** The steps in order, with the short names on the step bar. */
export const STEPS: Array<[Step, string]> = [
  ['device', tx('Your computer')],
  ['brain', tx('Your AI')],
  ['connect', tx('Connect')],
  ['apps', tx('Apps')],
  ['hands', tx('Abilities')],
  ['about', tx('About you')],
  ['ceo', tx('Your CEO')],
  ['job', tx('First job')],
];
/** The apps offered first while setting up (the rest are one tap away). */
const FEATURED_APPS = ['telegram', 'composio', 'email', 'calendar', 'notion', 'github', 'stripe'] as const;
const SAVED = 'mw-onboarding';

/** Where setup was left (for "Continue setup"). */
export function load(): { step: Step; brain: Brain | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as { step?: Step; brain?: Brain };
    const brain = BRAINS.find((b) => b.id === saved.brain)?.id ?? null;
    return { step: saved.step ?? 'device', brain };
  } catch {
    return { step: 'device', brain: null };
  }
}

function save(step: Step, brain: Brain | null) {
  try {
    localStorage.setItem(SAVED, JSON.stringify({ step, brain }));
  } catch {
    // private window: the steps simply start over after a reload
  }
}

const LANGUAGES: Array<[string, string]> = [
  ['en', 'English'],
  ['es', 'Español'],
  ['pt-BR', 'Português (Brasil)'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['it', 'Italiano'],
  ['nl', 'Nederlands'],
  ['tr', 'Türkçe'],
  ['ru', 'Русский'],
  ['ar', 'العربية'],
  ['hi', 'हिन्दी'],
  ['id', 'Bahasa Indonesia'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['zh-CN', '中文（简体）'],
];

function browserLanguage(): string {
  const want = navigator.language || 'en';
  return (
    LANGUAGES.find(([code]) => code.toLowerCase() === want.toLowerCase())?.[0] ??
    LANGUAGES.find(([code]) => code.split('-')[0] === want.split('-')[0])?.[0] ??
    'en'
  );
}

/** "About you": what the business is — becomes the company brief every agent reads. */
function AboutYou({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const [ownerName, setOwnerName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [business, setBusiness] = useState('');
  const [customers, setCustomers] = useState('');
  const [goal, setGoal] = useState('');
  const [website, setWebsite] = useState('');
  const [personal, setPersonal] = useState(false);
  // Anonymous counts: off unless the owner ticks it, and they can see exactly what is sent.
  const [counts, setCounts] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [language, setLanguage] = useState(browserLanguage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setupProfile({
        business,
        language,
        personal,
        ...(ownerName.trim() ? { ownerName: ownerName.trim() } : {}),
        ...(companyName.trim() ? { companyName: companyName.trim() } : {}),
        ...(customers.trim() ? { customers: customers.trim() } : {}),
        ...(goal.trim() ? { goal: goal.trim() } : {}),
        ...(website.trim() ? { website: website.trim() } : {}),
      });
      // Their answer is remembered either way, so they aren't asked again.
      await api.setUsage(counts).catch(() => undefined);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={submit}>
      <p className="lead">
        {t('Tell your team about you — every agent reads this. You can change it any time.')}
      </p>
      <div className="two">
        <label>
          {t('Your first name')}
          <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} autoComplete="given-name" />
        </label>
        <label>
          {personal ? t('Name for your world') : t('Company name')}{' '}
          <span className="hint">{t('optional')}</span>
          <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={personal} onChange={(e) => setPersonal(e.target.checked)} />
        {t('This is for me personally, not a business')}
      </label>
      <label>
        {personal ? t('What do you do, and what do you want help with?') : t('What does your business do?')}
        <textarea
          required
          minLength={2}
          rows={3}
          value={business}
          onChange={(e) => setBusiness(e.target.value)}
          placeholder={
            personal
              ? t('e.g. I’m a designer building a portfolio and looking for freelance clients.')
              : t('e.g. We sell handmade candles online and want more customers in Europe.')
          }
        />
      </label>
      <div className="two">
        <label>
          {personal ? t('Who is it for?') : t('Who are your customers?')}{' '}
          <span className="hint">{t('optional')}</span>
          <input value={customers} onChange={(e) => setCustomers(e.target.value)} />
        </label>
        <label>
          {t('Your goal for the next 30 days')} <span className="hint">{t('optional')}</span>
          <input value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
      </div>
      <div className="two">
        <label>
          {t('Website')} <span className="hint">{t('optional')}</span>
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="example.com" />
        </label>
        <label>
          {t('Your team writes to you in')}
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={counts} onChange={(e) => setCounts(e.target.checked)} />
        {t('Help improve Offivelle Bots by sending anonymous counts once a day')}{' '}
        <button
          type="button"
          className="link"
          onClick={() =>
            preview
              ? setPreview(null)
              : void api
                  .usage()
                  .then((u) => setPreview(JSON.stringify(u.preview, null, 2)))
                  .catch(() => undefined)
          }
        >
          {preview ? t('Hide') : t('What is sent?')}
        </button>
      </label>
      {preview && (
        <div className="hint">
          {t(
            'Only counts — never your messages, files, names or keys. This exact text, nothing more (the id is random, made when you say yes):',
          )}
          <pre className="usage-preview">{preview}</pre>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" onClick={onBack}>
          <Icon name="back" size={14} /> {t('Back')}
        </button>
        <button type="submit" className="btn primary" disabled={busy || business.trim().length < 2}>
          {busy ? t('Saving…') : t('Continue')}
        </button>
      </footer>
    </form>
  );
}

/** "Your CEO": how your main contact looks, what they are called, and how they work. */
function YourCeo({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const ceo = useStore(worldStore, (s) => Object.values(s.world.agents).find((a) => a.positionId === 'ceo'));
  const people = usePeople();
  const [name, setName] = useState(ceo && ceo.name !== 'CEO' ? ceo.name : 'Nora');
  const [style, setStyle] = useState<CeoStyle>((ceo?.style as CeoStyle | undefined) ?? 'coach');
  const [look, setLook] = useState<string>(ceo ? lookFor(ceo.id, ceo.appearance, people) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The people list arrives after the first paint: start from the CEO's current look.
  useEffect(() => {
    if (!look && ceo && people.length) setLook(lookFor(ceo.id, ceo.appearance, people));
  }, [look, ceo, people]);
  const person = people.find((p) => p.id === look);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ceo) return onDone();
    setBusy(true);
    setError(null);
    try {
      await api.updateAgent(ceo.id, {
        name: name.trim() || 'Nora',
        style,
        ...(look && look !== ceo.appearance ? { appearance: look } : {}),
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form your-ceo" onSubmit={submit}>
      <p className="lead">
        {t(
          'Your CEO is your main contact: you talk to them, and they lead the team. Choose how they look and work.',
        )}
      </p>
      <div className="ceo-preview">
        {person ? (
          <img src={portraitUrl(person.id)} alt="" width={96} height={96} />
        ) : (
          <span className="ceo-preview-empty">
            <Icon name="team" size={32} />
          </span>
        )}
        <label>
          {t('Name your CEO')}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>
      </div>
      <fieldset>
        <legend>{t('How they look')}</legend>
        <LookPicker value={look} onChange={setLook} />
      </fieldset>
      <fieldset>
        <legend>{t('How should your CEO work?')}</legend>
        <div className="styles">
          {(Object.keys(CEO_STYLES) as CeoStyle[]).map((id) => (
            <button
              type="button"
              key={id}
              className={`style${id === style ? ' on' : ''}`}
              onClick={() => setStyle(id)}
            >
              <strong>{t(CEO_STYLES[id].label)}</strong>
              <span>{t(CEO_STYLES[id].blurb)}</span>
            </button>
          ))}
        </div>
      </fieldset>
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" onClick={onBack}>
          <Icon name="back" size={14} /> {t('Back')}
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? t('Saving…') : t('Continue')}
        </button>
      </footer>
    </form>
  );
}

/** "A first job": the CEO does one alone, in a minute or two, while you watch. */
function FirstJobPicker({
  jobs,
  brain,
  onBack,
}: {
  jobs: StarterJob[];
  brain: Brain | null;
  onBack: () => void;
}) {
  const ceo = useStore(worldStore, (s) => Object.values(s.world.agents).find((a) => a.positionId === 'ceo'));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const withoutWeb = jobs.filter((j) => !isLocal(brain) || !j.web);
  // A local model can't search the web; if that leaves nothing, offer them all rather than a dead end.
  const offered = withoutWeb.length > 0 ? withoutWeb : jobs;
  /** No first job now: the company counts as set up and the owner goes straight to the CEO. */
  const skip = async () => {
    setBusy('skip');
    setError(null);
    try {
      await api.updateCompany({ onboarded: true });
      save('brain', null);
      closeDialog();
      focusRoom('ceo');
      if (ceo) selectAgent(ceo.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };
  const pick = async (job: StarterJob) => {
    setBusy(job.id);
    setError(null);
    try {
      const task = await api.starterJob(job.id, note.trim() || undefined);
      await api.updateCompany({ onboarded: true });
      save('brain', null);
      startFirstJob(task.id);
      closeDialog();
      focusRoom('ceo');
      if (ceo) selectAgent(ceo.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };
  return (
    <div className="form">
      <p className="lead">
        {ceo
          ? t('Give {name} a first job. It takes a minute or two — watch it happen in the CEO office.', {
              name: ceo.name,
            })
          : t('Give your CEO a first job. It takes a minute or two — watch it happen in the CEO office.')}
      </p>
      <div className="job-cards">
        {offered.map((job) => (
          <button
            type="button"
            key={job.id}
            className="job-card"
            disabled={busy !== null}
            onClick={() => void pick(job)}
          >
            <strong>{t(job.title)}</strong>
            <span className="hint">
              {job.web
                ? t('about {minutes} min · searches the web', { minutes: job.minutes })
                : t('about {minutes} min', { minutes: job.minutes })}
            </span>
            {busy === job.id && <span className="hint">{t('Starting…')}</span>}
          </button>
        ))}
      </div>
      <label>
        {t('Anything to add?')}{' '}
        <span className="hint">{t('optional — e.g. your website, a product, a city')}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {offered.length === 0 && (
        <p className="hint">
          {t('No ready-made jobs were found. You can give your CEO any job in the chat.')}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" className="btn ghost" disabled={busy !== null} onClick={onBack}>
          <Icon name="back" size={14} /> {t('Back')}
        </button>
        <button type="button" className="btn ghost" disabled={busy !== null} onClick={() => void skip()}>
          {t('Skip for now')}
        </button>
      </footer>
    </div>
  );
}

/**
 * First run: your computer → choose a brain → connect it (and its model) → your apps → what your
 * team can do → about you → a first job. No Terminal, ever.
 */
export function Onboarding() {
  const initial = useMemo(load, []);
  const [step, setStep] = useState<Step>(initial.step);
  const [brain, setBrain] = useState<Brain | null>(initial.brain);
  const { status, error, refresh } = useSetup();
  const ceo = useStore(worldStore, (s) => Object.values(s.world.agents).find((a) => a.positionId === 'ceo'));
  useEffect(() => save(step, brain), [step, brain]);

  const ready = !!(status && brain && brainReady(status, brain));
  // Once the brain works, the CEO thinks with it (then its model can be chosen here).
  const provider = brain ? PROVIDER[brain] : undefined;
  // A local model: Ollama or Offivelle Cluster runs it.
  const engine = brain ? ENGINE[brain] : undefined;
  useEffect(() => {
    if (!ready || !provider || !ceo) return;
    if (ceo.provider !== provider || (engine && (ceo.engine ?? 'ollama') !== engine))
      void api.updateAgent(ceo.id, { provider, ...(engine ? { engine } : {}) }).catch(() => undefined);
  }, [ready, provider, engine, ceo]);
  const brainName = BRAINS.find((b) => b.id === brain)?.name;
  const title =
    step === 'device'
      ? t('Welcome to Offivelle Bots')
      : step === 'brain'
        ? t('Choose your AI')
        : step === 'connect'
          ? brainName
            ? t('Connect {name}', { name: t(brainName) })
            : t('Connect your brain')
          : step === 'apps'
            ? t('Your apps')
            : step === 'hands'
              ? t("Your team's hands")
              : step === 'about'
                ? t('About you')
                : step === 'ceo'
                  ? t('Your CEO')
                  : t('A first job');
  const at = STEPS.findIndex(([s]) => s === step);
  return (
    <Modal
      help="first-run-setup"
      title={title}
      onClose={() => {
        dismissOnboarding();
        closeDialog();
      }}
      wide
    >
      <ol className="setup-steps named" aria-label={t('Setup steps')}>
        {STEPS.map(([s, label], i) => (
          <li key={s} className={s === step ? 'on' : at > i ? 'done' : ''}>
            {/* Earlier steps can be opened again; later ones come in order. */}
            <button
              type="button"
              disabled={i > at || (s === 'connect' && !brain)}
              aria-current={s === step ? 'step' : undefined}
              onClick={() => setStep(s)}
            >
              {t(label)}
            </button>
          </li>
        ))}
      </ol>
      <div className="setup-later">
        <button
          type="button"
          className="btn ghost small"
          title={t('Setup waits at this step. “Continue setup” in Getting started brings you back here.')}
          onClick={() => {
            // A pause, not goodbye: Getting started keeps a "Continue setup" button until it is done.
            dismissOnboarding(true);
            closeDialog();
          }}
        >
          {t('Finish later')}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {step === 'device' && <DeviceCheck onContinue={() => setStep('brain')} apps={<LocalApps />} />}
      {step === 'brain' && (
        <div className="form">
          <p className="lead">
            {t(
              'Your own AI company lives here — a CEO and a team you can watch at work. Now choose the AI they think with. You can add the others later.',
            )}
          </p>
          <BrainCards
            status={status}
            chosen={brain}
            onChoose={(b) => {
              setBrain(b);
              setStep('connect');
            }}
          />
          <p className="hint">
            {t('You sign in on the AI’s own website. Offivelle Bots never sees your password.')}
          </p>
          <footer>
            <button type="button" className="btn ghost" onClick={() => setStep('device')}>
              <Icon name="back" size={14} /> {t('Back')}
            </button>
          </footer>
        </div>
      )}
      {step === 'connect' && brain && (
        <div className="form">
          {status ? (
            <ConnectBrain brain={brain} status={status} refresh={() => void refresh()} />
          ) : (
            <p>{t('Checking…')}</p>
          )}
          {ready && ceo && ceo.provider === provider && (!engine || (ceo.engine ?? 'ollama') === engine) && (
            <section className="setup-model">
              <h4>{t("Your CEO's model")}</h4>
              <p className="hint">{t('The default is a good start. You can choose for each agent later.')}</p>
              <BrainSettings agent={ceo} pickBrain={false} />
            </section>
          )}
          <footer>
            <button type="button" className="btn ghost" onClick={() => setStep('brain')}>
              <Icon name="back" size={14} /> {t('Back')}
            </button>
            <button type="button" className="btn primary" disabled={!ready} onClick={() => setStep('apps')}>
              {t('Continue')}
            </button>
          </footer>
        </div>
      )}
      {step === 'apps' && (
        <div className="form">
          <AppsBody featured={FEATURED_APPS} />
          <footer>
            <button type="button" className="btn ghost" onClick={() => setStep('connect')}>
              <Icon name="back" size={14} /> {t('Back')}
            </button>
            <button type="button" className="btn primary" onClick={() => setStep('hands')}>
              {t('Continue')}
            </button>
          </footer>
        </div>
      )}
      {step === 'hands' && (
        <div className="form">
          <HandsBody
            route={(kind) => {
              if (kind === 'apps') setStep('apps');
              else if (kind === 'brains') setStep('brain');
              else return false;
              return true;
            }}
          />
          <footer>
            <button type="button" className="btn ghost" onClick={() => setStep('apps')}>
              <Icon name="back" size={14} /> {t('Back')}
            </button>
            <button type="button" className="btn primary" onClick={() => setStep('about')}>
              {t('Continue')}
            </button>
          </footer>
        </div>
      )}
      {step === 'about' && <AboutYou onDone={() => setStep('ceo')} onBack={() => setStep('hands')} />}
      {step === 'ceo' && <YourCeo onDone={() => setStep('job')} onBack={() => setStep('about')} />}
      {step === 'job' && (
        <FirstJobPicker jobs={status?.starterJobs ?? []} brain={brain} onBack={() => setStep('ceo')} />
      )}
    </Modal>
  );
}

/** Set up or fix a brain later (Settings, or a "Fix" button in a chat). */
/** The three brains with their status; pick one to connect or fix it (also in Settings → Brains). */
export function BrainsBody() {
  const { status, error, refresh } = useSetup();
  const [open, setOpen] = useState<Brain | null>(null);
  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="form">
        <BrainCards status={status} chosen={open} onChoose={setOpen} />
        {open && status && <ConnectBrain brain={open} status={status} refresh={() => void refresh()} />}
        <details className="device-later">
          <summary>{t('Your computer and the free models that fit it')}</summary>
          <DeviceCheck />
        </details>
      </div>
    </>
  );
}

export function BrainsPanel() {
  return (
    <Modal
      help="choosing-an-ai"
      title={t('Brains — the AI your team thinks with')}
      icon="brains"
      onClose={closeDialog}
      wide
    >
      <BrainsBody />
    </Modal>
  );
}
