import {
  AGENT_MODELS,
  type AgentModel,
  type AgentState,
  CLAUDE_EFFORTS,
  EFFORTS,
  type Effort,
  TOOL_TIERS,
  type ToolTier,
} from '@offivelle/protocol';
import { type ReactNode, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tx } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';
import { api, type CliInfo } from '../net/api.ts';
import { refreshSystem, useSystemInfo } from '../net/useSystem.ts';
import { openDialog, worldStore } from '../state/worldStore.ts';
import { Brand, PROVIDER_BRAND } from '../ui/Brand.tsx';
import { Icon } from '../ui/icons.tsx';
import { lookFor, usePeople } from '../world/people.ts';
import { LookPicker } from './LookPicker.tsx';
import { ClusterIcon } from './onboarding/brains.tsx';
import { agentVoice, canTalk, previewVoice, VOICE_CHOICES, voiceName } from './voice.ts';

type Patch = Parameters<typeof api.updateAgent>[1];

/** Saves a change for this agent right away; it applies from their next message. */
function useSave(agentId: string): [string | null, (patch: Patch) => Promise<boolean>] {
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Patch) => {
    setError(null);
    return api.updateAgent(agentId, patch).then(
      () => true,
      (e: Error) => {
        setError(e.message);
        return false;
      },
    );
  };
  return [error, save];
}

const EFFORT_LABEL: Record<string, string> = {
  low: tx('Low'),
  medium: tx('Medium'),
  high: tx('High'),
  xhigh: tx('Extra high'),
  max: tx('Max'),
  ultra: tx('Ultra'),
};
const effortLabel = (e: string) => {
  const label = EFFORT_LABEL[e];
  return label ? t(label) : `${e[0]?.toUpperCase() ?? ''}${e.slice(1)}`;
};

/**
 * Brain, model and effort — in the agent's settings, under the message box (the model pill), and
 * in the first-run setup (`pickBrain={false}`: the brain was just chosen, so only model and effort).
 */
export function BrainSettings({ agent, pickBrain = true }: { agent: AgentState; pickBrain?: boolean }) {
  const info = useSystemInfo();
  // Look again each time this opens: newly published models show up without a reload.
  useEffect(() => {
    void refreshSystem();
  }, []);
  const [error, save] = useSave(agent.id);
  const codex = agent.provider === 'codex';
  const local = agent.provider === 'ollama';
  // A local model runs on Ollama or on Offivelle Cluster (the makers' app for Macs with an Apple chip).
  const onCluster = local && agent.engine === 'cluster';
  const localInfo = info?.ollama;
  const localReady = !!localInfo?.running && (localInfo?.models.length ?? 0) > 0;
  const clusterInfo = info?.cluster;
  const clusterReady = !!clusterInfo?.running && clusterInfo.models.length > 0;
  const localModels = onCluster
    ? (clusterInfo?.models ?? []).map((m) => ({ id: m.id, size: m.mac, tools: true }))
    : (localInfo?.models ?? []);
  const codexInfo = info?.codex;
  const defaultModel = codexInfo?.defaults.model;
  const current = codex
    ? codexInfo?.models.find(
        (m) => m.id === (agent.model === 'default' || !agent.model ? defaultModel : agent.model),
      )
    : undefined;
  // Claude: the real models from Claude Code's own catalog (new ones appear when published).
  const claudeInfo = info?.claude;
  const claudeModels = claudeInfo?.models ?? [];
  const aliases = claudeInfo?.aliases ?? {};
  const claudeCurrent =
    agent.provider === 'claude'
      ? claudeModels.find((m) => m.id === (aliases[agent.model ?? ''] ?? agent.model))
      : undefined;
  const efforts: string[] = local
    ? ['default']
    : codex
      ? ['default', ...(current?.efforts ?? EFFORTS.filter((e) => e !== 'default'))]
      : claudeCurrent
        ? ['default', ...claudeCurrent.efforts]
        : [...CLAUDE_EFFORTS];
  const defaultEffortNote = codex ? (codexInfo?.defaults.effort ?? current?.defaultEffort) : undefined;

  return (
    <div className="agent-settings">
      {pickBrain && (
        <fieldset
          className="brain-pick"
          title={t('Which AI runs this agent — always through your own plan and login')}
        >
          <legend>{t('Brain')}</legend>
          {(
            [
              {
                id: 'claude',
                label: 'Claude',
                hint: t('Your Claude plan'),
                ok: true,
                on: agent.provider === 'claude',
                patch: { provider: 'claude' },
              },
              {
                id: 'codex',
                label: 'Codex',
                hint: codexInfo?.installed ? t('Your ChatGPT plan') : t('Not installed'),
                ok: !!codexInfo?.installed,
                on: agent.provider === 'codex',
                patch: { provider: 'codex' },
              },
              {
                id: 'ollama',
                label: t('Local'),
                hint: localInfo?.running
                  ? localInfo.models.length
                    ? t('Free, on this Mac')
                    : t('No models yet')
                  : t('Ollama not running'),
                ok: localReady || (local && !onCluster),
                on: local && !onCluster,
                patch: { provider: 'ollama', engine: 'ollama' },
              },
              ...(clusterInfo?.supported
                ? [
                    {
                      id: 'cluster',
                      label: 'Cluster',
                      hint: clusterInfo.running
                        ? clusterInfo.models.length
                          ? t('Free, on your Macs')
                          : t('No models yet')
                        : clusterInfo.installed
                          ? t('Offivelle Cluster not running')
                          : t('Not installed'),
                      ok: clusterReady || onCluster,
                      on: onCluster,
                      patch: { provider: 'ollama', engine: 'cluster' },
                    } as const,
                  ]
                : []),
            ] as const
          ).map((b) => (
            <button
              type="button"
              key={b.id}
              aria-pressed={b.on}
              disabled={!b.ok}
              title={b.hint}
              onClick={() => !b.on && void save(b.patch)}
            >
              {b.id === 'cluster' ? <ClusterIcon size={16} /> : <Brand id={PROVIDER_BRAND[b.id]} size={16} />}
              <span>
                {b.label}
                <small>{b.hint}</small>
              </span>
            </button>
          ))}
        </fieldset>
      )}
      <label
        title={
          codex
            ? t('Models your Codex offers right now')
            : t('Aliases always use the newest model of that family')
        }
      >
        {t('Model')}
        <select value={agent.model ?? 'default'} onChange={(e) => void save({ model: e.target.value })}>
          {local ? (
            <>
              <option value="default">{t('Best installed (tool-capable)')}</option>
              {localModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {m.size ? ` · ${m.size}` : ''}
                  {m.tools ? '' : ` · ${t('no tools')}`}
                </option>
              ))}
            </>
          ) : codex ? (
            <>
              <option value="default">
                {defaultModel ? t('Default ({model})', { model: defaultModel }) : t('Default')}
              </option>
              {codexInfo?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </>
          ) : claudeModels.length > 0 ? (
            <>
              <option value="default">{t("Default (Claude Code's choice)")}</option>
              <optgroup label={t('Always the newest')}>
                {Object.entries(aliases).map(([alias, id]) => (
                  <option key={alias} value={alias}>
                    {t('{name} — newest {alias}', {
                      name: claudeModels.find((m) => m.id === id)?.name ?? alias,
                      alias,
                    })}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('Models')}>
                {claudeModels
                  .filter((m) => m.section === 'main')
                  .map((m) => (
                    <option key={m.id} value={m.id} title={m.description}>
                      {m.name}
                      {m.description ? ` — ${m.description}` : ''}
                    </option>
                  ))}
              </optgroup>
              {claudeModels.some((m) => m.section !== 'main') && (
                <optgroup label={t('Older models')}>
                  {claudeModels
                    .filter((m) => m.section !== 'main')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </optgroup>
              )}
              {agent.model &&
                agent.model !== 'default' &&
                !(agent.model in aliases) &&
                !claudeModels.some((m) => m.id === agent.model) && (
                  <option value={agent.model}>{agent.model}</option>
                )}
            </>
          ) : (
            (Object.keys(AGENT_MODELS) as AgentModel[]).map((m) => (
              <option key={m} value={m} title={t(AGENT_MODELS[m].blurb)}>
                {t(AGENT_MODELS[m].label)}
              </option>
            ))
          )}
        </select>
      </label>
      <label title={t('How hard the model thinks before answering')}>
        {t('Effort')}
        <select
          value={agent.effort ?? 'default'}
          onChange={(e) => void save({ effort: e.target.value as Effort })}
        >
          {efforts.map((e) => (
            <option key={e} value={e}>
              {e === 'default'
                ? defaultEffortNote
                  ? t('Default ({effort})', { effort: effortLabel(defaultEffortNote) })
                  : t('Default')
                : effortLabel(e)}
            </option>
          ))}
        </select>
      </label>
      {codex && codexInfo?.installed && codexInfo.auth !== 'chatgpt' && (
        <span className="error">
          {tr('Codex isn’t signed in with ChatGPT — run {cmd} in Terminal.', {
            cmd: <code>codex login</code>,
          })}
        </span>
      )}
      {error && <span className="error">{error}</span>}
    </div>
  );
}

/** The apps (connectors) this agent can use; sharing is set per app in the Apps panel. */
function AppsFor({ agentId }: { agentId: string }) {
  const connections = useStore(worldStore, (s) => s.world.connections);
  const apps = Object.values(connections).filter(
    (c) => c.kind !== 'telegram' && c.status === 'connected' && (!c.agents || c.agents.includes(agentId)),
  );
  return (
    <div className="allow-list">
      {t('Apps:')}
      {apps.length === 0 ? (
        <span className="muted"> {t('none yet')}</span>
      ) : (
        apps.map((c) => (
          <span key={c.id} className="pill">
            {c.name}
          </span>
        ))
      )}
      <button type="button" className="link" onClick={() => openDialog('apps')}>
        {apps.length ? t('Manage') : t('Connect apps')}
      </button>
    </div>
  );
}

/** Where the agent works: its own folder, or its own git worktree of a project. */
function WorksIn({
  agent,
  repoRoot,
  save,
}: {
  agent: AgentState;
  repoRoot: string | undefined;
  save: (patch: Patch) => void;
}) {
  const current = agent.project ?? '';
  const [custom, setCustom] = useState(current && current !== repoRoot ? current : '');
  const mode = !current ? 'own' : current === repoRoot ? 'repo' : 'other';
  return (
    <label
      title={t(
        'A project gives the agent its own git worktree and branch (offivelle/<id>) — you review and merge',
      )}
    >
      {t('Works in')}
      <select
        value={mode}
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'own') save({ project: '' });
          else if (v === 'repo' && repoRoot) save({ project: repoRoot });
          else setCustom(custom || '~/');
        }}
      >
        <option value="own">{t('Its own folder')}</option>
        {repoRoot && <option value="repo">{t('Offivelle Bots repo (own branch)')}</option>}
        <option value="other">{t('Another git repo…')}</option>
      </select>
      {(mode === 'other' || (custom && mode !== 'repo')) && (
        <span className="with-button">
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="/Users/you/code/project"
          />
          <button type="button" className="btn small" onClick={() => save({ project: custom.trim() })}>
            {t('Use')}
          </button>
        </span>
      )}
    </label>
  );
}

/** One CLI's version, with the official one-click update when a newer version is out. */
function CliStatus({ cli, label, info }: { cli: 'claude' | 'codex'; label: string; info: CliInfo }) {
  const [updating, setUpdating] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const update = async () => {
    setUpdating(true);
    setNote(null);
    try {
      const r = await api.updateCli(cli);
      setNote(
        r.ok
          ? r.version
            ? t('Updated to {version}.', { version: r.version })
            : t('Updated.')
          : t('Update failed: {output}', { output: r.output.slice(-160) }),
      );
      await refreshSystem();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setUpdating(false);
    }
  };
  return (
    <span className="cli-status">
      {label} {info.installed ? (info.version ?? '?') : t('not installed')}
      {info.updateAvailable
        ? ` · ${t('{version} available', { version: info.latest ?? '' })}`
        : info.installed
          ? ` · ${t('up to date')}`
          : ''}
      {info.updateAvailable && (
        <button type="button" className="btn small" onClick={update} disabled={updating}>
          {updating ? t('Updating…') : t('Update')}
        </button>
      )}
      {note && <span className="note">{note}</span>}
    </span>
  );
}

/** Claude Code and Codex versions, each with its official one-click update. */
function SystemLine() {
  const info = useSystemInfo();
  if (!info) return null;
  return (
    <div className="system-line">
      <CliStatus cli="claude" label="Claude Code" info={info.claude} />
      <CliStatus cli="codex" label="Codex" info={info.codex} />
      {!info.codex.installed && (
        <span className="muted">
          {tr('Install Codex: {install} then {login}', {
            install: <code>npm i -g @openai/codex</code>,
            login: <code>codex login</code>,
          })}
        </span>
      )}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-panel edit-section">
      <h4>{title}</h4>
      {hint && <p className="edit-hint">{hint}</p>}
      {children}
    </section>
  );
}

/** Their voice in conversations (the Mac app's natural voices); choosing one plays it. */
function VoiceField({ agent }: { agent: AgentState }) {
  const people = usePeople();
  const [error, save] = useSave(agent.id);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const look = people.find((p) => p.id === lookFor(agent.id, agent.appearance, people))?.gender;
  const matching = agentVoice({ id: agent.id }, look);
  const hear = async (voice: string) => {
    setPlaying(true);
    setProblem(null);
    const played = await previewVoice(
      voice,
      // In English on purpose: the natural voices speak English (other languages would sound wrong).
      `Hi, I'm ${agent.name}. This is how I'll sound when we talk.`,
    );
    setPlaying(false);
    if (!played) setProblem(t("Couldn't play that voice — try again in a moment."));
  };
  return (
    <div className="agent-settings">
      <label>
        {t('Speaks as')}
        <select
          value={agent.voice ?? ''}
          onChange={(e) => {
            const voice = e.target.value;
            void save({ voice }).then((ok) => {
              if (ok) void hear(voice || matching);
            });
          }}
        >
          <option value="">{t('{voice} — matches their look', { voice: voiceName(matching) })}</option>
          {VOICE_CHOICES.map((g) => (
            <optgroup key={g.group} label={t(g.group)}>
              {g.voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn small"
        disabled={playing}
        onClick={() => void hear(agentVoice(agent, look))}
      >
        <Icon name="voice" size={14} /> {playing ? t('Playing…') : t('Hear it')}
      </button>
      {(error ?? problem) && <span className="error">{error ?? problem}</span>}
    </div>
  );
}

/** The name, saved when you leave the field or press Enter. */
function NameField({ agent }: { agent: AgentState }) {
  const [name, setName] = useState(agent.name);
  const [error, save] = useSave(agent.id);
  const commit = () => {
    const next = name.trim();
    if (!next) setName(agent.name);
    else if (next !== agent.name) void save({ name: next });
  };
  return (
    <div className="agent-settings">
      <label className="wide">
        <input
          aria-label={t('Name')}
          value={name}
          maxLength={32}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setName(agent.name);
          }}
        />
      </label>
      {error && <span className="error">{error}</span>}
    </div>
  );
}

/** Standing instructions: added to their role every time they work. */
function Instructions({ agent }: { agent: AgentState }) {
  const saved = agent.instructions ?? '';
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, save] = useSave(agent.id);
  const changed = text.trim() !== saved.trim();
  return (
    <div className="edit-instructions">
      <textarea
        value={text}
        rows={5}
        maxLength={6000}
        aria-label={t('Standing instructions for {name}', { name: agent.name })}
        placeholder={t(
          'Anything {name} should always keep in mind — e.g. “Answer in Spanish.” “Keep replies short.” “Our brand voice is warm and plain.”',
          { name: agent.name },
        )}
        onChange={(e) => {
          setText(e.target.value);
          setDone(false);
        }}
      />
      <div className="edit-actions">
        {error ? (
          <span className="error">{error}</span>
        ) : done && !changed ? (
          <span className="muted">{t('Saved — used from their next message.')}</span>
        ) : (
          <span className="muted">{text.length ? `${text.length} / 6000` : ''}</span>
        )}
        {changed && (
          <button type="button" className="btn small ghost" onClick={() => setText(saved)}>
            {t('Undo')}
          </button>
        )}
        <button
          type="button"
          className="btn small primary"
          disabled={!changed || busy}
          onClick={async () => {
            setBusy(true);
            if (await save({ instructions: text.trim() })) setDone(true);
            setBusy(false);
          }}
        >
          {busy ? t('Saving…') : t('Save')}
        </button>
      </div>
    </div>
  );
}

/** A computer of its own for this agent: on or off, and whether it asks before it clicks or types there. */
function OwnComputer({ agent, save }: { agent: AgentState; save: (patch: Patch) => void }) {
  const [runtime, setRuntime] = useState<{ ok: boolean; detail: string } | null>(null);
  const on = agent.computer === 'box' || agent.computer === 'box-ask';
  useEffect(() => {
    if (!on) return;
    api
      .computers()
      .then((r) => setRuntime(r.runtime))
      .catch(() => undefined);
  }, [on]);
  return (
    <fieldset className="own-computer wide">
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => save({ computer: e.target.checked ? 'box' : '' })}
        />{' '}
        {t('A computer of its own')}
      </label>
      <p className="edit-hint">
        {t(
          'A separate small machine with a web browser, for websites that need clicking and typing. Nothing of yours is in it: no files, no logins. You can watch its screen and take it over.',
        )}
      </p>
      {on && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={agent.computer === 'box-ask'}
              onChange={(e) => save({ computer: e.target.checked ? 'box-ask' : 'box' })}
            />{' '}
            {t('Ask me before it opens pages, clicks or types there')}
          </label>
          <p className="edit-hint">
            {t('Keep this on once you have signed in to something in its computer.')}
          </p>
          {runtime && !runtime.ok && <p className="error">{runtime.detail}</p>}
        </>
      )}
    </fieldset>
  );
}

/** Abilities, where they work, their apps and the actions you always allow. */
function Abilities({ agent }: { agent: AgentState }) {
  const info = useSystemInfo();
  const [error, save] = useSave(agent.id);
  return (
    <div className="agent-settings">
      <label>
        {t('Abilities')}
        <select
          value={agent.toolTier ?? 'talk'}
          onChange={(e) => void save({ toolTier: e.target.value as ToolTier })}
        >
          {(Object.keys(TOOL_TIERS) as ToolTier[]).map((tier) => (
            <option key={tier} value={tier}>
              {t(TOOL_TIERS[tier].label)}
            </option>
          ))}
        </select>
      </label>
      <WorksIn agent={agent} repoRoot={info?.repoRoot} save={(p) => void save(p)} />
      <p className="edit-hint wide">{t(TOOL_TIERS[(agent.toolTier as ToolTier) ?? 'talk']?.blurb ?? '')}</p>
      <AppsFor agentId={agent.id} />
      <OwnComputer agent={agent} save={(p) => void save(p)} />
      {agent.allow && agent.allow.length > 0 && (
        <div className="allow-list">
          {t('Always allowed:')}
          {agent.allow.map((sig) => (
            <span key={sig} className="pill">
              {sig}
              <button
                type="button"
                title={t('Ask again before “{action}”', { action: sig })}
                onClick={() => void save({ allow: (agent.allow ?? []).filter((x) => x !== sig) })}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {error && <span className="error">{error}</span>}
    </div>
  );
}

/**
 * Everything about one agent, in their own card: opened with the pencil (or by tapping their
 * picture). Each change is saved right away.
 */
export function AgentEditor({ agent, onDone }: { agent: AgentState; onDone: () => void }) {
  const people = usePeople();
  const [lookError, save] = useSave(agent.id);
  const managed = agent.kind === 'managed';
  // Natural voices are in the Mac app (Apple silicon).
  const [voices, setVoices] = useState(false);
  useEffect(() => {
    void canTalk().then(setVoices);
  }, []);
  return (
    <div className="agent-editor">
      <div className="edit-head">
        <h3 className="edit-title">{t('Edit {name}', { name: agent.name })}</h3>
        <button type="button" className="btn small primary" onClick={onDone}>
          <Icon name="check" size={14} /> {t('Done')}
        </button>
      </div>

      <Section title={t('Name')}>
        <NameField agent={agent} />
      </Section>

      <Section
        title={t('Look')}
        hint={t('How they appear in the office. Your own 3D characters are here too.')}
      >
        <LookPicker
          value={lookFor(agent.id, agent.appearance, people)}
          onChange={(id) => void save({ appearance: id })}
        />
        {lookError && <span className="error">{lookError}</span>}
      </Section>

      {voices && managed && (
        <Section title={t('Voice')} hint={t('How they sound when you talk with them. Made on this Mac.')}>
          <VoiceField agent={agent} />
        </Section>
      )}

      {managed ? (
        <>
          <Section
            title={t('Brain')}
            hint={t('Which AI thinks for them — always through your own plan and login.')}
          >
            <BrainSettings agent={agent} />
            <SystemLine />
          </Section>

          <Section title={t('What they can do')}>
            <Abilities agent={agent} />
          </Section>

          <Section
            title={t('Standing instructions')}
            hint={t('Added to their role every time they work. Used from their next message.')}
          >
            <Instructions agent={agent} />
          </Section>

          {agent.positionId === 'ceo' && (
            <button type="button" className="set-link-row" onClick={() => openDialog('company')}>
              <Icon name="building" size={15} />
              <span className="set-link-text">
                {t('Working style, daily budget and backup brain')}
                <small className="set-link-hint">{t('Company & CEO')}</small>
              </span>
              <Icon name="next" size={15} />
            </button>
          )}
        </>
      ) : (
        <p className="edit-hint">
          {t(
            '{name} runs outside Offivelle Bots (in their own app), so their brain and abilities are set there.',
            {
              name: agent.name,
            },
          )}
        </p>
      )}
    </div>
  );
}
