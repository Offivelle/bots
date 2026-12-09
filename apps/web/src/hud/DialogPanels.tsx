import { CEO_STYLES, type CeoStyle } from '@offivelle/protocol';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { DemoInvite } from '../demo/DemoParts.tsx';
import { DEMO } from '../demo/mode.ts';
import { t } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api } from '../net/api.ts';
import { useSystemInfo } from '../net/useSystem.ts';
import {
  closeDialog,
  focusRoom,
  openDialog,
  openSettings,
  selectAgent,
  type WorldStore,
  worldStore,
} from '../state/worldStore.ts';
import { Brand } from '../ui/Brand.tsx';
import { Icon } from '../ui/icons.tsx';
import { Markdown } from '../ui/Markdown.tsx';
import { catalog, suggestName } from '../world/catalog.ts';
import { lookFor, usePeople } from '../world/people.ts';
import { AutomationsPanel } from './AutomationsPanel.tsx';
import { Collections } from './Collections.tsx';
import { ConnectorsPanel } from './ConnectorsPanel.tsx';
import { HandsPanel } from './hands/HandsPanel.tsx';
import { ImportPanel } from './import/ImportPanel.tsx';
import { LookPicker } from './LookPicker.tsx';
import { LibraryPanel } from './library/LibraryPanel.tsx';
import { Modal } from './Modal.tsx';
import { MapPanel } from './map/MapPanel.tsx';
import { BrainsPanel, Onboarding } from './onboarding/Onboarding.tsx';
import { PropsPanel } from './PropsPanel.tsx';
import { ReportDialog } from './Report.tsx';
import { System1Panel } from './System1Panel.tsx';
import { BotScreen } from './screen/Screen.tsx';
import { SettingsDialog } from './settings/Settings.tsx';
import { ShareDialog } from './share/Share.tsx';
import { Approvals, Tasks, VaultPanel } from './Work.tsx';

const SWATCHES = ['#6d8fb3', '#b0766a', '#8a9a5b', '#9a7bb0', '#4f8f8b', '#c08a3e', '#7a7f9a', '#a35d6a'];

function AddDepartment() {
  const [name, setName] = useState('');
  const [charter, setCharter] = useState('');
  const [accent, setAccent] = useState(SWATCHES[0] as string);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { room } = await api.createDepartment({ name, accent, ...(charter ? { charter } : {}) });
      closeDialog();
      // Wait one tick for the room to arrive over the WebSocket, then fly there.
      setTimeout(() => focusRoom(room.id), 150);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal help="hiring" title={t('Add a department')} icon="plus" onClose={closeDialog}>
      <form onSubmit={submit} className="form">
        <label>
          {t('Name')}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('e.g. Legal, Finance, Design')}
          />
        </label>
        <label>
          {t('What does this team do?')} <span className="hint">{t('optional')}</span>
          <textarea
            value={charter}
            onChange={(e) => setCharter(e.target.value)}
            rows={3}
            placeholder={t('Review contracts and keep the company compliant.')}
          />
        </label>
        <fieldset>
          <legend>{t('Color')}</legend>
          <div className="swatches">
            {SWATCHES.map((c) => (
              <button
                type="button"
                key={c}
                className={`swatch${c === accent ? ' on' : ''}`}
                style={{ background: c }}
                onClick={() => setAccent(c)}
                aria-label={t('color {hex}', { hex: c })}
              />
            ))}
          </div>
        </fieldset>
        <p className="hint">{t('A new room is built along the corridor, with six desks.')}</p>
        {error && <p className="error">{error}</p>}
        <footer>
          <button type="button" className="btn ghost" onClick={closeDialog}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={busy || name.trim().length < 2}>
            {busy ? t('Building…') : t('Build the room')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function HireAgent() {
  const departments = useStore(worldStore, (s) => s.world.departments);
  const agentNames = useStore(
    worldStore,
    useShallow((s) => Object.values(s.world.agents).map((a) => a.name)),
  );
  // Catalog departments first (open or not), then custom departments the owner created.
  const options = useMemo(() => {
    const fromCatalog = catalog.departments.map((d) => ({
      id: d.id,
      name: departments[d.id]?.name ?? d.name,
      accent: departments[d.id]?.accent ?? d.accent,
      charter: d.charter,
      positions: d.positions,
      open: !!departments[d.id],
    }));
    const custom = Object.values(departments)
      .filter((d) => !catalog.departments.some((c) => c.id === d.id))
      .map((d) => ({
        id: d.id,
        name: d.name,
        accent: d.accent,
        charter: d.charter ?? '',
        positions: [],
        open: true,
      }));
    return [...fromCatalog, ...custom];
  }, [departments]);

  const [deptId, setDeptId] = useState('engineering');
  const dept = options.find((d) => d.id === deptId) ?? options[0];
  const [positionId, setPositionId] = useState<string | null>(null);
  const [role, setRole] = useState('');
  const [name, setName] = useState(() => suggestName(agentNames));
  const [provider, setProvider] = useState<'claude' | 'codex' | 'ollama'>('claude');
  const people = usePeople();
  const [look, setLook] = useState<string | null>(null);
  // Until the owner picks, suggest a look from the name (changes as they type).
  const shownLook = look ?? lookFor(`hire-${name}`, undefined, people);
  const system = useSystemInfo();
  const codexReady = !!system?.codex.installed;
  const localReady = !!system?.ollama?.running && (system?.ollama?.models.length ?? 0) > 0;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const position = dept?.positions.find((p) => p.id === positionId) ?? null;
  const ready = !!dept && !!name.trim() && (dept.positions.length > 0 ? !!position : !!role.trim());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!dept) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.hireAgent({
        name: name.trim(),
        departmentId: dept.id,
        ...(position ? { positionId: position.id } : { role: role.trim() }),
        provider,
        appearance: shownLook,
      });
      closeDialog();
      // The new room (if any) and the agent arrive over the WebSocket; then fly there.
      setTimeout(() => {
        focusRoom(res.roomId);
        selectAgent(res.id);
      }, 200);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal help="hiring" title={t('Hire an agent')} icon="hire" onClose={closeDialog} wide>
      <form onSubmit={submit} className="form hire">
        <div className="hire-columns">
          <fieldset className="dept-list">
            <legend>{t('Department')}</legend>
            <div className="scroll">
              {options.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  className={`dept${d.id === dept?.id ? ' on' : ''}`}
                  onClick={() => {
                    setDeptId(d.id);
                    setPositionId(null);
                  }}
                >
                  <span className="dot" style={{ background: d.accent }} />
                  <span className="name">{d.name}</span>
                  {!d.open && <span className="tag">{t('new room')}</span>}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="positions">
            <legend>{t('Position')}</legend>
            {dept?.charter && <p className="hint">{dept.charter}</p>}
            {dept && dept.positions.length > 0 ? (
              <div className="scroll">
                {dept.positions.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className={`position${p.id === positionId ? ' on' : ''}`}
                    onClick={() => setPositionId(p.id)}
                  >
                    <strong>{p.title}</strong>
                    <span>{p.summary}</span>
                  </button>
                ))}
              </div>
            ) : (
              <label>
                {t('Role')}
                <input
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder={t('e.g. Menu planner')}
                />
              </label>
            )}
          </fieldset>
        </div>
        <div className="hire-bottom">
          <label className="grow">
            {t('Name')}
            <span className="with-button">
              <input value={name} onChange={(e) => setName(e.target.value)} />
              <button
                type="button"
                className="btn ghost icon small"
                title={t('Suggest a name')}
                aria-label={t('Suggest a name')}
                onClick={() => setName(suggestName(agentNames))}
              >
                <Icon name="dice" size={15} />
              </button>
            </span>
          </label>
          <fieldset>
            <legend>{t('Brain')}</legend>
            <div className="choices">
              <button
                type="button"
                className={`choice${provider === 'claude' ? ' on' : ''}`}
                onClick={() => setProvider('claude')}
                title={t('Runs on your Claude plan (Claude Code)')}
              >
                <Brand id="claude" size={14} /> Claude
              </button>
              <button
                type="button"
                className={`choice${provider === 'codex' ? ' on' : ''}${codexReady ? '' : ' off'}`}
                onClick={() => codexReady && setProvider('codex')}
                disabled={!codexReady}
                title={
                  codexReady
                    ? t('Runs on your ChatGPT plan (Codex)')
                    : t('Install Codex first: {cmd}', { cmd: 'npm i -g @openai/codex' })
                }
              >
                <Brand id="codex" size={14} /> Codex
              </button>
              <button
                type="button"
                className={`choice${provider === 'ollama' ? ' on' : ''}${localReady ? '' : ' off'}`}
                onClick={() => localReady && setProvider('ollama')}
                disabled={!localReady}
                title={
                  localReady
                    ? t('Runs free on this Mac with a local model (Ollama) — best for simple work')
                    : t('Open Ollama and pull a model first (e.g. {cmd})', { cmd: 'ollama pull gpt-oss:20b' })
                }
              >
                <Brand id="ollama" size={14} /> {t('Local')}
              </button>
            </div>
          </fieldset>
        </div>
        <div className="look-row">
          <span className="look-label">{t('Look')}</span>
          <LookPicker value={shownLook} onChange={setLook} />
        </div>
        <p className="hint">
          {dept && !dept.open
            ? t('Hiring opens the {department} department — a new room is built for it.', {
                department: dept.name,
              })
            : t('They get the first free desk; a full department gets a new room.')}{' '}
          {t('Change their brain, model and effort any time from their chat.')}
        </p>
        {error && <p className="error">{error}</p>}
        <footer>
          <button type="button" className="btn ghost" onClick={closeDialog}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={busy || !ready}>
            {busy
              ? t('Hiring…')
              : position
                ? name.trim()
                  ? t('Hire {name} as {position}', { name: name.trim(), position: position.title })
                  : t('Hire them as {position}', { position: position.title })
                : t('Hire')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/**
 * First run: name the company, say what it does, and meet the CEO (employee #1).
 * With `edit`, the same form changes these details later (company name in the top bar, Company &amp; CEO on the CEO card).
 */
function Welcome({ edit = false }: { edit?: boolean }) {
  const company = useStore(worldStore, (s) => s.world.company);
  const ceo = useStore(worldStore, (s) => Object.values(s.world.agents).find((a) => a.positionId === 'ceo'));
  const [companyName, setCompanyName] = useState(company.name);
  const [mission, setMission] = useState(company.mission ?? '');
  const [ceoName, setCeoName] = useState(ceo && ceo.name !== 'CEO' ? ceo.name : 'Nora');
  const [style, setStyle] = useState<CeoStyle>((ceo?.style as CeoStyle | undefined) ?? 'coach');
  const [budget, setBudget] = useState(company.dailyBudgetUsd ? String(company.dailyBudgetUsd) : '');
  const [fallback, setFallback] = useState<'none' | 'codex' | 'ollama'>(company.fallback ?? 'none');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const later = () => {
    closeDialog();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (ceo) await api.updateAgent(ceo.id, { name: ceoName.trim(), style });
      const dailyBudgetUsd = budget.trim() ? Math.max(0, Number(budget)) : 0;
      await api.updateCompany({
        name: companyName.trim(),
        mission: mission.trim(),
        onboarded: true,
        ...(Number.isFinite(dailyBudgetUsd) ? { dailyBudgetUsd } : {}),
        ...(edit ? { fallback } : {}),
      });
      closeDialog();
      if (!edit) {
        setTimeout(() => {
          focusRoom('ceo');
          if (ceo) selectAgent(ceo.id);
        }, 200);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      help="your-ceo"
      title={edit ? t('Company & CEO') : t('Welcome to your world')}
      icon="building"
      onClose={later}
      wide
    >
      <form onSubmit={submit} className="form">
        {!edit && (
          <p className="lead">
            {tr(
              'Your company runs here. You mostly talk to your {ceo}: tell them your goals, and they plan the work, hire the right people and report back. Anything risky still comes to you for approval.',
              { ceo: <strong>{t('CEO')}</strong> },
            )}
          </p>
        )}
        <div className="two">
          <label>
            {t('Company name')}
            <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
          </label>
          <label>
            {t("Your CEO's name")}
            <input value={ceoName} onChange={(e) => setCeoName(e.target.value)} />
          </label>
        </div>
        <label>
          {t('What does your business do?')} <span className="hint">{t('your CEO reads this')}</span>
          <textarea
            value={mission}
            onChange={(e) => setMission(e.target.value)}
            rows={edit ? 5 : 3}
            placeholder={t('e.g. We sell handmade candles online and want more customers in Europe.')}
          />
        </label>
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
                <strong>{CEO_STYLES[id].label}</strong>
                <span>{CEO_STYLES[id].blurb}</span>
              </button>
            ))}
          </div>
        </fieldset>
        {edit && (
          <label>
            {t('Daily budget for work agents start on their own')}{' '}
            <span className="hint">
              {t(
                'API-equivalent $ — you pay your plan, this just keeps background work in check. Empty = no limit.',
              )}
            </span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder={t('e.g. 10')}
            />
          </label>
        )}
        {edit && (
          <label>
            {t("When your Claude plan's limit is reached")}{' '}
            <span className="hint">{t('agents can keep working on another brain until it resets')}</span>
            <select value={fallback} onChange={(e) => setFallback(e.target.value as typeof fallback)}>
              <option value="none">{t('Wait for the reset')}</option>
              <option value="codex">{t('Switch to Codex (your ChatGPT plan)')}</option>
              <option value="ollama">{t('Switch to a local model (free, on this Mac)')}</option>
            </select>
          </label>
        )}
        {edit && (
          <p className="hint">
            <button type="button" className="link" onClick={() => openDialog('brains')}>
              <Icon name="brains" size={14} /> {t('Brains — connect ChatGPT, Claude or a free local model')}
            </button>{' '}
            <button type="button" className="link" onClick={() => openDialog('system1')}>
              <Icon name="system1" size={14} /> {t('System 1 — fast local decisions')}
            </button>
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <footer>
          <button type="button" className="btn ghost" onClick={later}>
            {edit ? t('Cancel') : t('Later')}
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={busy || !companyName.trim() || !ceoName.trim()}
          >
            {busy
              ? t('Saving…')
              : edit
                ? t('Save')
                : ceoName.trim()
                  ? t('Meet {name}', { name: ceoName.trim() })
                  : t('Meet your CEO')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/** The CEO's company brief (world/company/BRIEF.md), shown as the CEO reads it. */
function Brief() {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch('/v1/company/brief', { credentials: 'same-origin' })
      .then(async (res) =>
        res.ok
          ? setText(await res.text())
          : setError(t('could not load the brief ({status})', { status: String(res.status) })),
      )
      .catch((e: Error) => setError(e.message));
  }, []);
  return (
    <Modal
      help="your-ceo"
      title={t('Company brief — what your CEO reads')}
      icon="file"
      onClose={closeDialog}
      wide
    >
      {error && <p className="error">{error}</p>}
      {text === null && !error ? (
        <p className="hint">{t('Loading…')}</p>
      ) : (
        <div className="brief markdown">
          <Markdown>{text ?? ''}</Markdown>
        </div>
      )}
    </Modal>
  );
}

/** Open the world on your phone: QR code with the sign-in link (phone mode only). */
/** The old phone window: Settings → Phone now (Wi-Fi, Tailscale, notifications). */
function Phone() {
  useEffect(() => openSettings('phone'), []);
  return null;
}

/** Every window of the app; this file loads the first time one opens. */
/** In the web demo, these windows work; the others invite the visitor to get the app. */
const IN_DEMO = new Set<string>(['share', 'settings', 'tasks', 'screen']);

export default function DialogPanel({ dialog }: { dialog: NonNullable<WorldStore['dialog']> }) {
  if (DEMO && !IN_DEMO.has(dialog)) return <DemoInvite />;
  if (dialog === 'collections') return <Collections />;
  if (dialog === 'department') return <AddDepartment />;
  if (dialog === 'hire') return <HireAgent />;
  if (dialog === 'welcome' || dialog === 'onboarding') return <Onboarding />;
  if (dialog === 'brains') return <BrainsPanel />;
  if (dialog === 'company') return <Welcome edit />;
  if (dialog === 'brief') return <Brief />;
  if (dialog === 'phone') return <Phone />;
  if (dialog === 'approvals') return <Approvals />;
  if (dialog === 'tasks') return <Tasks />;
  if (dialog === 'vault') return <VaultPanel />;
  if (dialog === 'props') return <PropsPanel />;
  if (dialog === 'system1') return <System1Panel />;
  if (dialog === 'apps') return <ConnectorsPanel />;
  if (dialog === 'automations') return <AutomationsPanel />;
  if (dialog === 'hands') return <HandsPanel />;
  if (dialog === 'library') return <LibraryPanel />;
  if (dialog === 'share') return <ShareDialog />;
  if (dialog === 'import') return <ImportPanel />;
  if (dialog === 'report') return <ReportDialog />;
  if (dialog === 'screen') return <BotScreen />;
  if (dialog === 'map') return <MapPanel />;
  if (dialog === 'settings') return <SettingsDialog />;
  return null;
}
