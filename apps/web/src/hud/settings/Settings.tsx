import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  LANGUAGES,
  type LanguageCode,
  language,
  languageSetting,
  setLanguage,
  t,
  tx,
} from '../../i18n/index.ts';
import { api, type UsageStatus } from '../../net/api.ts';
import {
  type AccentId,
  type ColorMode,
  choosePreset,
  type DecorChoice,
  type GlassLook,
  resetSettings,
  type Settings as SettingsState,
  setSetting,
  setTweak,
  settingsStore,
  type ThemeId,
  type TimeOfDay,
  tweaked,
  worldPreset,
} from '../../state/settings.ts';
import { closeDialog, editAgent, openDialog, worldStore } from '../../state/worldStore.ts';
import { ACCENTS, lookStore, THEMES } from '../../ui/appearance.ts';
import { Brand, PROVIDER_BRAND } from '../../ui/Brand.tsx';
import { Icon, type IconName } from '../../ui/icons.tsx';
import { refractionSupported } from '../../ui/refraction.ts';
import { lookFor, portraitUrl, usePeople } from '../../world/people.ts';
import { QUALITY, type Quality } from '../../world/quality.ts';
import { Modal } from '../Modal.tsx';
import { BrainsBody } from '../onboarding/Onboarding.tsx';
import { ApiKeys } from './ApiKeys.tsx';
import { PeoplePane } from './PeoplePane.tsx';
import { PhonePane } from './PhonePane.tsx';
import './settings.css';
import { DEMO } from '../../demo/mode.ts';
import { AppMark } from '../../ui/AppMark.tsx';
import { PasswordsPane } from './PasswordsPane.tsx';

type Section =
  | 'appearance'
  | 'world'
  | 'team'
  | 'brains'
  | 'phone'
  | 'company'
  | 'app'
  | 'people'
  | 'data'
  | 'passwords'
  | 'privacy'
  | 'about';

const SECTIONS: {
  id: Section;
  label: string;
  icon: IconName;
  tile: string;
  /** Words people might search for. */
  words: string;
  desktop?: boolean;
}[] = [
  {
    id: 'appearance',
    label: tx('Appearance'),
    icon: 'palette',
    tile: '#0a84ff',
    words:
      'theme dark light color accent glass transparency text size motion contrast minimap activity language translation',
  },
  {
    id: 'world',
    label: tx('World'),
    icon: 'box',
    tile: '#30d158',
    words:
      'graphics quality shadows effects decorations sharpness time day night labels names bubbles celebrations confetti briefing morning camera tour follow autopilot captions idle',
  },
  {
    id: 'team',
    label: tx('Team'),
    icon: 'team',
    tile: '#ff375f',
    words: 'agents people edit name look character avatar brain model effort abilities instructions hire',
  },
  {
    id: 'brains',
    label: tx('Brains'),
    icon: 'brains',
    tile: '#bf5af2',
    words: 'ai claude chatgpt codex local ollama',
  },
  {
    id: 'phone',
    label: tx('Phone'),
    icon: 'phone',
    tile: '#30b0c7',
    words: 'phone iphone android mobile wifi tailscale notifications push install app qr home screen approve',
  },
  {
    id: 'company',
    label: tx('Company'),
    icon: 'building',
    tile: '#ff9f0a',
    words: 'ceo budget brief apps connectors automations memory vault system 1',
  },
  {
    id: 'app',
    label: tx('Mac app'),
    icon: 'monitor',
    tile: '#8e8e93',
    words: 'login startup notifications updates',
    desktop: true,
  },
  {
    id: 'people',
    label: tx('People & activity'),
    icon: 'team',
    tile: '#5ac8fa',
    words:
      'people members invite colleague partner role viewer manager admin remove link activity log audit who changed history',
  },
  {
    id: 'data',
    label: tx('Your data'),
    icon: 'file',
    tile: '#34c759',
    words: 'backup backups restore go back copy save data safe lost undo history folder',
  },
  {
    id: 'passwords',
    label: tx('Passwords'),
    icon: 'lock',
    tile: '#ff9f0a',
    words: 'passwords logins sign in safe vault website account username keychain',
  },
  {
    id: 'privacy',
    label: tx('Privacy'),
    icon: 'lock',
    tile: '#5e5ce6',
    words: 'privacy usage anonymous counts data telemetry analytics improve',
  },
  {
    id: 'about',
    label: tx('About'),
    icon: 'info',
    tile: '#636366',
    words: 'version license shortcuts keys credits',
  },
];

/** The web demo has no company to set up: only the look and the world. */
const IN_DEMO: Section[] = ['appearance', 'world', 'about'];

const SECTION_KEY = 'mw-settings-section';

function rememberedSection(): Section {
  try {
    const s = sessionStorage.getItem(SECTION_KEY);
    if (s && SECTIONS.some((x) => x.id === s)) return s as Section;
  } catch {
    // no session storage: start at the top
  }
  return 'appearance';
}

/* ── Building blocks (System Settings style) ─────────────────────────── */

export function Group({ title, children, foot }: { title?: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <section className="set-group">
      {title && <h3>{title}</h3>}
      <div className="set-box">{children}</div>
      {foot && <p className="set-foot">{foot}</p>}
    </section>
  );
}

export function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      {children && <div className="set-control">{children}</div>}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      aria-label={label}
      aria-checked={checked}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled = false,
}: {
  value: T;
  options: { value: T; label: string; icon?: IconName }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <fieldset className={`seg${disabled ? ' disabled' : ''}`} aria-label={label}>
      {options.map((o) => (
        <button
          type="button"
          key={String(o.value)}
          aria-pressed={o.value === value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

function Slider({
  value,
  min,
  max,
  step,
  onChange,
  label,
  left,
  right,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  label: string;
  left: ReactNode;
  right: ReactNode;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="set-slider">
      <span className="end">{left}</span>
      <input
        type="range"
        className="slider"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--pct': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="end">{right}</span>
    </div>
  );
}

/* ── Appearance ──────────────────────────────────────────────────────── */

const MODES: { id: ColorMode; label: string }[] = [
  { id: 'auto', label: tx('Auto') },
  { id: 'light', label: tx('Light') },
  { id: 'dark', label: tx('Dark') },
];

const THEME_ART: Record<ThemeId, { bg: string; glass: string; accent: string; text: string }> = {
  golden: {
    bg: 'linear-gradient(150deg, #4a4032, #1d1a16)',
    glass: 'rgb(52 56 66 / 0.72)',
    accent: '#e9b44c',
    text: '#f5f5f7',
  },
  ocean: {
    bg: 'linear-gradient(150deg, #1d3a63, #0b1220)',
    glass: 'rgb(30 52 86 / 0.72)',
    accent: '#0a84ff',
    text: '#eaf4ff',
  },
  mac: {
    bg: 'linear-gradient(120deg, #e8e8ed 50%, #2c2c2e 50%)',
    glass: 'rgb(128 128 132 / 0.55)',
    accent: 'conic-gradient(#0a84ff, #bf5af2, #ff375f, #ff9f0a, #30d158, #0a84ff)',
    text: '#ffffff',
  },
};

function ThemeCard({ id, on }: { id: ThemeId; on: boolean }) {
  const art = THEME_ART[id];
  return (
    <button
      type="button"
      className={`theme-card${on ? ' on' : ''}`}
      aria-pressed={on}
      onClick={() => setSetting('theme', id)}
    >
      <span className="theme-art" style={{ background: art.bg }}>
        <span className="theme-bar" style={{ background: art.glass, color: art.text }}>
          <i />
          <b style={{ background: art.accent }} />
        </span>
        <span className="theme-panel" style={{ background: art.glass }} />
      </span>
      <strong>{t(THEMES[id].name)}</strong>
      <small>{t(THEMES[id].blurb)}</small>
    </button>
  );
}

const ACCENT_ORDER: AccentId[] = [
  'theme',
  'system',
  'blue',
  'purple',
  'pink',
  'red',
  'orange',
  'yellow',
  'green',
  'graphite',
];

function accentName(id: AccentId, theme: ThemeId): string {
  if (id === 'theme') return t('{theme} (theme)', { theme: t(THEMES[theme].name) });
  if (id === 'system') return t('Same as my Mac');
  return t(ACCENTS[id].name);
}

function AccentPicker({ s }: { s: SettingsState }) {
  const scheme = useStore(lookStore, (l) => l.scheme);
  const themeAccent = THEMES[s.theme].accent?.[scheme] ?? ACCENTS.blue[scheme];
  return (
    <fieldset className="accents" aria-label={t('Accent color')}>
      {ACCENT_ORDER.map((id) => {
        const fill =
          id === 'theme'
            ? themeAccent
            : id === 'system'
              ? 'conic-gradient(#0a84ff, #bf5af2, #ff375f, #ff9f0a, #ffd60a, #30d158, #0a84ff)'
              : ACCENTS[id][scheme];
        return (
          <button
            type="button"
            key={id}
            aria-pressed={s.accent === id}
            className={`accent-dot${s.accent === id ? ' on' : ''}`}
            style={{ background: fill }}
            title={accentName(id, s.theme)}
            aria-label={accentName(id, s.theme)}
            onClick={() => setSetting('accent', id)}
          />
        );
      })}
    </fieldset>
  );
}

/** The app's language (the agents answer in the company's language, set in Company & CEO). */
function LanguageRow() {
  const setting = languageSetting();
  const shown = LANGUAGES.find((l) => l.code === language())?.name ?? 'English';
  return (
    <Row label={t('Language')} hint={t('Your agents answer in the language of your company brief.')}>
      <select
        className="set-select"
        aria-label={t('Language')}
        value={setting}
        onChange={(e) => setLanguage(e.target.value as LanguageCode | 'auto')}
      >
        <option value="auto">{t('Automatic ({language})', { language: shown })}</option>
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </Row>
  );
}

function AppearancePane({ s }: { s: SettingsState }) {
  return (
    <>
      <Group>
        <LanguageRow />
      </Group>
      <Group>
        <fieldset className="mode-thumbs" aria-label={t('Appearance')}>
          {MODES.map((m) => (
            <button
              type="button"
              key={m.id}
              aria-pressed={s.mode === m.id}
              className={`mode-thumb${s.mode === m.id ? ' on' : ''}`}
              onClick={() => setSetting('mode', m.id)}
            >
              <span className={`mode-art ${m.id}`}>
                {(m.id === 'auto' ? (['light', 'dark'] as const) : [m.id]).map((half) => (
                  <span key={half} className={`mode-half ${half}`}>
                    <i className="bar" />
                    <i className="side" />
                    <i className="sheet" />
                  </span>
                ))}
              </span>
              {t(m.label)}
            </button>
          ))}
        </fieldset>
        <Row label={t('Accent color')} hint={accentName(s.accent, s.theme)}>
          <AccentPicker s={s} />
        </Row>
      </Group>

      <Group title={t('Theme')}>
        <div className="theme-cards">
          {(Object.keys(THEMES) as ThemeId[]).map((id) => (
            <ThemeCard key={id} id={id} on={s.theme === id} />
          ))}
        </div>
      </Group>

      <Group
        title="Liquid Glass"
        foot={t(
          'Clear shows more of your office through every panel. Tinted is calmer and easier to read over a busy world.',
        )}
      >
        <fieldset className="glass-thumbs" aria-label={t('Glass style')}>
          {(['clear', 'tinted'] as GlassLook[]).map((g) => (
            <button
              type="button"
              key={g}
              aria-pressed={s.glass === g}
              className={`glass-thumb${s.glass === g ? ' on' : ''}`}
              onClick={() => setSetting('glass', g)}
            >
              <span className={`glass-art ${g}`}>
                <i />
              </span>
              {g === 'clear' ? t('Clear') : t('Tinted')}
            </button>
          ))}
        </fieldset>
        <Row label={t('Transparency')}>
          <Slider
            label={t('Transparency')}
            min={0}
            max={1}
            step={0.05}
            value={s.transparency}
            onChange={(v) => setSetting('transparency', v)}
            left={t('More opaque')}
            right={t('Clearer')}
          />
        </Row>
        <Row label={t('Light follows the pointer')} hint={t('Glass catches the light where your mouse is')}>
          <Switch
            label={t('Light follows the pointer')}
            checked={s.highlights}
            disabled={s.reduceMotion}
            onChange={(v) => setSetting('highlights', v)}
          />
        </Row>
        <Row
          label={t('Lens edges')}
          hint={
            refractionSupported
              ? t('The edges of panels bend the world behind them (High and Ultra graphics)')
              : t('Needs Chrome, Edge or the Offivelle Bots Mac app')
          }
        >
          <Switch
            label={t('Lens edges')}
            checked={s.refraction && refractionSupported}
            disabled={!refractionSupported}
            onChange={(v) => setSetting('refraction', v)}
          />
        </Row>
      </Group>

      <Group title={t('Text')}>
        <Row label={t('Text size')}>
          <Slider
            label={t('Text size')}
            min={0.9}
            max={1.25}
            step={0.05}
            value={s.textScale}
            onChange={(v) => setSetting('textScale', v)}
            left={<span className="a-small">A</span>}
            right={<span className="a-big">A</span>}
          />
        </Row>
      </Group>

      <Group title={t('Accessibility')}>
        <Row label={t('Reduce motion')} hint={t('No springs, fades or camera flights')}>
          <Switch
            label={t('Reduce motion')}
            checked={s.reduceMotion}
            onChange={(v) => setSetting('reduceMotion', v)}
          />
        </Row>
        <Row label={t('Reduce transparency')} hint={t('Solid panels instead of glass')}>
          <Switch
            label={t('Reduce transparency')}
            checked={s.reduceTransparency}
            onChange={(v) => setSetting('reduceTransparency', v)}
          />
        </Row>
        <Row label={t('Increase contrast')} hint={t('Stronger edges and text')}>
          <Switch
            label={t('Increase contrast')}
            checked={s.increaseContrast}
            onChange={(v) => setSetting('increaseContrast', v)}
          />
        </Row>
      </Group>

      <Group title={t('On screen')}>
        <Row label={t('Map of the office')}>
          <Switch
            label={t('Map of the office')}
            checked={s.showMinimap}
            onChange={(v) => setSetting('showMinimap', v)}
          />
        </Row>
        <Row label={t('Activity')} hint={t('What your team is doing, live, at the bottom')}>
          <Switch label={t('Activity')} checked={s.showFeed} onChange={(v) => setSetting('showFeed', v)} />
        </Row>
        <Row
          label={t('Work counters in the top bar')}
          hint={t('Idle agents, tool calls, lines written and today’s cost')}
        >
          <Switch
            label={t('Work counters in the top bar')}
            checked={s.showCounters}
            onChange={(v) => setSetting('showCounters', v)}
          />
        </Row>
      </Group>

      <div className="set-actions">
        <button type="button" className="btn small" onClick={() => resetSettings('appearance')}>
          {t('Restore defaults')}
        </button>
      </div>
    </>
  );
}

/* ── World ───────────────────────────────────────────────────────────── */

const TIMES: { value: TimeOfDay; label: string }[] = [
  { value: 'live', label: tx('Live') },
  { value: 'morning', label: tx('Morning') },
  { value: 'noon', label: tx('Noon') },
  { value: 'sunset', label: tx('Sunset') },
  { value: 'night', label: tx('Night') },
];

const AUTOPILOT: { value: number; label: string }[] = [
  { value: 0, label: tx('Off') },
  { value: 30, label: tx('30 s') },
  { value: 60, label: tx('1 min') },
  { value: 120, label: tx('2 min') },
  { value: 300, label: tx('5 min') },
];

function WorldPane({ s }: { s: SettingsState }) {
  const quality = useStore(worldStore, (w) => w.quality);
  const p = worldPreset(quality);
  const custom = tweaked();
  return (
    <>
      <Group title={t('Character skins & office themes')}>
        <Row label="Common Thread" hint={t('Preview, collect and equip matching characters and offices.')}>
          <button type="button" className="btn" onClick={() => openDialog('collections')}>
            {t('Browse collections')}
          </button>
        </Row>
      </Group>
      <Group
        title={t('Graphics quality')}
        foot={
          custom ? t('Custom: your own choices below, starting from this level.') : t(QUALITY[quality].blurb)
        }
      >
        <Row label={t('Quality')}>
          <Seg<Quality>
            label={t('Graphics quality')}
            value={quality}
            options={(Object.keys(QUALITY) as Quality[]).map((q) => ({
              value: q,
              label: t(QUALITY[q].label),
            }))}
            onChange={choosePreset}
          />
        </Row>
        <Row
          label={t('Adjust automatically')}
          hint={t('Steps down when the world stutters, back up when there’s room')}
        >
          <Switch
            label={t('Adjust automatically')}
            checked={s.autoQuality}
            onChange={(v) => setSetting('autoQuality', v)}
          />
        </Row>
      </Group>

      <Group
        title={t('Details')}
        foot={
          custom ? (
            <button type="button" className="link" onClick={() => choosePreset(quality)}>
              {t('Use the {quality} settings again', { quality: t(QUALITY[quality].label) })}
            </button>
          ) : undefined
        }
      >
        <Row
          label={t('Lighting effects')}
          hint={t('Soft shadows in corners, a gentle glow and film-like color')}
        >
          <Switch
            label={t('Lighting effects')}
            checked={p.effects}
            onChange={(v) => setTweak('effects', v)}
          />
        </Row>
        <Row label={t('Shadows')}>
          <Switch label={t('Shadows')} checked={p.shadows} onChange={(v) => setTweak('shadows', v)} />
        </Row>
        <Row label={t('Shadow detail')}>
          <Seg<number>
            label={t('Shadow detail')}
            value={p.shadowMap}
            disabled={!p.shadows}
            options={[
              { value: 1024, label: t('Soft') },
              { value: 2048, label: t('Standard') },
              { value: 4096, label: t('Sharp') },
            ]}
            onChange={(v) => setTweak('shadowMap', v)}
          />
        </Row>
        <Row label={t('Decorations')} hint={t('Books, plants, clocks and the objects you make')}>
          <Seg<DecorChoice>
            label={t('Decorations')}
            value={p.decor}
            options={[
              { value: 'never', label: t('Off') },
              { value: 'rooms', label: t('In rooms') },
              { value: 'always', label: t('Everywhere') },
            ]}
            onChange={(v) => setTweak('decor', v)}
          />
        </Row>
        <Row label={t('Decorations cast shadows')}>
          <Switch
            label={t('Decorations cast shadows')}
            checked={p.decorShadows}
            disabled={p.decor === 'never' || !p.shadows}
            onChange={(v) => setTweak('decorShadows', v)}
          />
        </Row>
        <Row label={t('Sharpness')} hint={t('Retina draws every pixel on high-resolution screens')}>
          <Seg<number>
            label={t('Sharpness')}
            value={p.dpr}
            options={[
              { value: 1, label: t('Standard') },
              { value: 1.5, label: t('Sharp') },
              { value: 2, label: 'Retina' },
            ]}
            onChange={(v) => setTweak('dpr', v)}
          />
        </Row>
      </Group>

      <Group
        title={t('Time of day')}
        foot={t('Live follows your clock: morning sun, evening light and the office lamps at night.')}
      >
        <Row label={t('Lighting')}>
          <Seg<TimeOfDay>
            label={t('Time of day')}
            value={s.timeOfDay}
            options={TIMES.map((o) => ({ ...o, label: t(o.label) }))}
            onChange={(v) => setSetting('timeOfDay', v)}
          />
        </Row>
      </Group>

      <Group title={t('Labels')}>
        <Row label={t('Room names')}>
          <Switch
            label={t('Room names')}
            checked={s.roomLabels}
            onChange={(v) => setSetting('roomLabels', v)}
          />
        </Row>
        <Row label={t('Area names')} hint={t('Desks, meeting table, sofa corner…')}>
          <Switch
            label={t('Area names')}
            checked={s.zoneLabels}
            onChange={(v) => setSetting('zoneLabels', v)}
          />
        </Row>
        <Row label={t('People’s names')}>
          <Switch
            label={t('People’s names')}
            checked={s.agentLabels}
            onChange={(v) => setSetting('agentLabels', v)}
          />
        </Row>
        <Row label={t('What they’re doing')} hint={t('A line under each name')}>
          <Switch
            label={t('What they’re doing')}
            checked={s.doingLabels}
            disabled={!s.agentLabels}
            onChange={(v) => setSetting('doingLabels', v)}
          />
        </Row>
      </Group>

      <Group
        title={t('Camera')}
        foot={t(
          'Tour moves the camera to where the action is, like a TV director. Press T to start it, Esc to stop.',
        )}
      >
        <Row label={t('Tour when you step away')} hint={t('After this long with no mouse, keys or touch')}>
          <Seg<number>
            label={t('Tour when you step away')}
            value={s.autopilotDelay}
            options={AUTOPILOT.map((o) => ({ ...o, label: t(o.label) }))}
            onChange={(v) => setSetting('autopilotDelay', v)}
          />
        </Row>
        <Row label={t('Captions')} hint={t('Who you’re watching and what they’re doing')}>
          <Switch label={t('Captions')} checked={s.captions} onChange={(v) => setSetting('captions', v)} />
        </Row>
        <Row label={t('Quiet screen during autopilot')} hint={t('Bars and panels fade until you’re back')}>
          <Switch
            label={t('Quiet screen during autopilot')}
            checked={s.quietAutopilot}
            disabled={!s.autopilotDelay}
            onChange={(v) => setSetting('quietAutopilot', v)}
          />
        </Row>
      </Group>

      <Group title={t('Life in the office')}>
        <Row
          label={t('Speech bubbles')}
          hint={t('What people say floats over their heads for a few seconds')}
        >
          <Switch
            label={t('Speech bubbles')}
            checked={s.bubbles}
            onChange={(v) => setSetting('bubbles', v)}
          />
        </Row>
        <Row label={t('Celebrations')} hint={t('Confetti, a wave and a notice when a task is finished')}>
          <Switch
            label={t('Celebrations')}
            checked={s.celebrations}
            onChange={(v) => setSetting('celebrations', v)}
          />
        </Row>
        <Row
          label={t('Explain every job in plain words')}
          hint={t(
            'When a job ends, the agent says in everyday words what it did (on its screen). Uses a little of your plan each time. Off: press “Explain simply” when you want it.',
          )}
        >
          <Switch
            label={t('Explain every job in plain words')}
            checked={s.explain === 'always'}
            onChange={(v) => setSetting('explain', v ? 'always' : 'ask')}
          />
        </Row>
        <Row label={t('Morning briefing')} hint={t('Your CEO sums up what happened while you were away')}>
          <Switch
            label={t('Morning briefing')}
            checked={s.briefing}
            onChange={(v) => setSetting('briefing', v)}
          />
        </Row>
      </Group>

      <div className="set-actions">
        <button type="button" className="btn small" onClick={() => resetSettings('world')}>
          {t('Restore defaults')}
        </button>
      </div>
    </>
  );
}

/* ── Team ────────────────────────────────────────────────────────────── */

/** Everyone in the company; tapping one opens their card on Edit (name, look, brain…). */
function TeamPane() {
  const agents = useStore(
    worldStore,
    useShallow((s) =>
      Object.values(s.world.agents).sort(
        (a, b) =>
          Number(b.positionId === 'ceo') - Number(a.positionId === 'ceo') ||
          Number(b.kind === 'managed') - Number(a.kind === 'managed') ||
          a.name.localeCompare(b.name),
      ),
    ),
  );
  const people = usePeople();
  return (
    <>
      <Group foot={t('You can also tap anyone in the office, then the pencil on their card.')}>
        {agents.map((a) => {
          const look = lookFor(a.id, a.appearance, people);
          const portrait = people.find((p) => p.id === look)?.portrait ? look : null;
          return (
            <button
              type="button"
              key={a.id}
              className="set-row set-link"
              onClick={() => editAgent(a.id)}
              aria-label={t('Edit {name}', { name: a.name })}
            >
              <span className="set-face">
                {portrait ? <img src={portraitUrl(portrait)} alt="" /> : a.name.slice(0, 1)}
              </span>
              <span className="set-label">
                <span>{a.name}</span>
                <small>{a.role}</small>
              </span>
              {a.provider !== 'unknown' && <Brand id={PROVIDER_BRAND[a.provider]} size={15} />}
              <Icon name="edit" size={15} className="i-muted" />
            </button>
          );
        })}
      </Group>
      <div className="set-actions">
        <button type="button" className="btn small" onClick={() => openDialog('hire')}>
          <Icon name="hire" size={14} /> {t('Hire someone')}
        </button>
      </div>
    </>
  );
}

/* ── Company ─────────────────────────────────────────────────────────── */

function CompanyPane() {
  const go = (d: Parameters<typeof openDialog>[0]) => () => openDialog(d);
  const rows: { label: string; hint: string; icon: IconName; open: () => void }[] = [
    {
      label: t('Company & CEO'),
      hint: t('Name, your CEO, daily budget, the backup brain'),
      icon: 'building',
      open: go('company'),
    },
    {
      label: t('Company brief'),
      hint: t('What your CEO knows about the business'),
      icon: 'file',
      open: go('brief'),
    },
    {
      label: t('Apps & connectors'),
      hint: t('Email, calendar, Notion, GitHub, Telegram…'),
      icon: 'apps',
      open: go('apps'),
    },
    {
      label: t('Automations'),
      hint: t('Work that repeats with no AI'),
      icon: 'automations',
      open: go('automations'),
    },
    { label: t('Company memory'), hint: t('The vault (Obsidian)'), icon: 'vault', open: go('vault') },
    {
      label: t('Bring what your other AI knows'),
      hint: t('Its personality, what it knew about you, its memories'),
      icon: 'download',
      open: go('import'),
    },
    { label: t('System 1'), hint: t('Fast local decisions'), icon: 'system1', open: go('system1') },
  ];
  return (
    <Group>
      {rows.map((r) => (
        <button type="button" key={r.label} className="set-row set-link" onClick={r.open}>
          <span className="set-icon">
            <Icon name={r.icon} size={15} />
          </span>
          <span className="set-label">
            <span>{r.label}</span>
            <small>{r.hint}</small>
          </span>
          <Icon name="next" size={15} className="i-muted" />
        </button>
      ))}
    </Group>
  );
}

/* ── Mac app (only inside the desktop app) ───────────────────────────── */

interface AppPrefs {
  openAtLogin: boolean;
  notifications: boolean;
  keepAwake?: boolean;
  version: string;
}

type Bridge = {
  appPrefs?: () => Promise<AppPrefs>;
  setAppPref?: (key: 'openAtLogin' | 'notifications' | 'keepAwake', value: boolean) => Promise<AppPrefs>;
  checkForUpdates?: () => Promise<string>;
  /** A downloaded update waiting for a restart (its version), or null. */
  updateReady?: () => Promise<string | null>;
  onUpdateReady?: (cb: (version: string) => void) => () => void;
  restartToUpdate?: () => Promise<void>;
};

function AppPane() {
  const bridge = window.offivelle as Bridge | undefined;
  const [prefs, setPrefs] = useState<AppPrefs | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    const b = window.offivelle as Bridge | undefined;
    void b?.appPrefs?.().then(setPrefs);
    void b?.updateReady?.().then(setReady);
    return b?.onUpdateReady?.(setReady);
  }, []);
  const set = (key: 'openAtLogin' | 'notifications' | 'keepAwake', value: boolean) =>
    void bridge?.setAppPref?.(key, value).then(setPrefs);
  return (
    <>
      <Group>
        <Row
          label={t('Open at login')}
          hint={t('Your company keeps working from the moment your Mac starts')}
        >
          <Switch
            label={t('Open at login')}
            checked={!!prefs?.openAtLogin}
            disabled={!prefs}
            onChange={(v) => set('openAtLogin', v)}
          />
        </Row>
        <Row
          label={t('Stay awake while your team works')}
          hint={t(
            'Your computer does not go to sleep in the middle of a job. The screen may still turn off, and it sleeps as usual once everyone is done.',
          )}
        >
          <Switch
            label={t('Stay awake while your team works')}
            checked={!!prefs?.keepAwake}
            disabled={!prefs}
            onChange={(v) => set('keepAwake', v)}
          />
        </Row>
        <Row label={t('Notifications')} hint={t('When someone needs your OK, and when work is done')}>
          <Switch
            label={t('Notifications')}
            checked={!!prefs?.notifications}
            disabled={!prefs}
            onChange={(v) => set('notifications', v)}
          />
        </Row>
      </Group>
      <Group title={t('Updates')} foot={ready ? undefined : (update ?? undefined)}>
        {ready && (
          <Row
            label={t('Offivelle Bots {version} is ready', { version: ready })}
            hint={t('Your team picks up where it left off after the restart')}
          >
            <button
              type="button"
              className="btn small primary"
              onClick={() => void bridge?.restartToUpdate?.()}
            >
              {t('Restart to update')}
            </button>
          </Row>
        )}
        <Row label={`Offivelle Bots ${prefs?.version ?? __APP_VERSION__}`}>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setUpdate(t('Checking…'));
              void bridge
                ?.checkForUpdates?.()
                .then(setUpdate)
                .catch(() => setUpdate(t('Could not check right now.')));
            }}
          >
            {t('Check for updates')}
          </button>
        </Row>
      </Group>
    </>
  );
}

/* ── Privacy ─────────────────────────────────────────────────────────── */

const APP_KIND = { desktop: tx('The Mac app'), source: tx('From source') } as const;
const OS_NAME = { mac: 'Mac', windows: 'Windows', linux: 'Linux' } as const;
const BRAIN_NAME = { claude: 'Claude', codex: 'ChatGPT (Codex)', ollama: tx('Local') } as const;

/** Anonymous usage counts: off unless the owner says yes; shows exactly what would be sent. */
/**
 * A department as one file to give to someone else (or to keep): its people, their roles and
 * standing instructions. The file is made on this computer and saved where the owner chooses.
 */
function ExportTeam() {
  const departments = useStore(worldStore, (s) => s.world.departments);
  const agents = useStore(worldStore, (s) => s.world.agents);
  const teams = useMemo(
    () =>
      Object.values(departments)
        .filter((d) => Object.values(agents).some((a) => a.kind === 'managed' && a.departmentId === d.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [departments, agents],
  );
  const [picked, setPicked] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const id = picked || teams[0]?.id || '';
  const save = () => {
    setError(null);
    setSaved(null);
    void api
      .teamFile(id)
      .then(({ fileName, text }) => {
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.click();
        URL.revokeObjectURL(url);
        setSaved(fileName);
      })
      .catch((e: Error) => setError(e.message));
  };
  if (teams.length === 0) return null;
  return (
    <Group
      title={t('Share a team')}
      foot={t(
        'The file holds the team’s people, roles and standing instructions. It never holds keys, conversations, the files your agents made, your company memory or which AI model each uses. Someone else opens it in their Library with “Open a team file”.',
      )}
    >
      <Row
        label={t('Export a team as one file')}
        hint={saved ? t('Saved as {file}', { file: saved }) : undefined}
      >
        <select value={id} aria-label={t('Which team')} onChange={(e) => setPicked(e.target.value)}>
          {teams.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn small" onClick={save}>
          {t('Export')}
        </button>
      </Row>
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
    </Group>
  );
}

/** Bytes as a size a person reads. */
function sizeWords(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Your data: the copies the app makes of the whole company by itself (once a day, the newest 14
 * are kept), a button to make one now, and a way back to any of them.
 */
function DataPane() {
  const [list, setList] = useState<{
    dir: string;
    backups: Array<{ name: string; bytes: number; at: number }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [going, setGoing] = useState<'restarting' | 'next-start' | null>(null);
  const connection = useStore(worldStore, (s) => s.connection);
  const load = () =>
    api
      .backups()
      .then(setList)
      .catch((e: Error) => setError(e.message));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the pane opens
  useEffect(() => void load(), []);
  // Back with the backup's data: everything on screen is from before, so start the page afresh.
  const wasOff = useRef(false);
  useEffect(() => {
    if (going !== 'restarting') return;
    if (connection !== 'live') wasOff.current = true;
    else if (wasOff.current) window.location.reload();
  }, [going, connection]);
  const make = () => {
    setBusy(true);
    setError(null);
    api
      .backupNow()
      .then(load)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  const goBack = (name: string) => {
    setBusy(true);
    setError(null);
    api
      .restoreBackup(name)
      .then((r) => setGoing(r.restarts ? 'restarting' : 'next-start'))
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        setBusy(false);
        setAsking(null);
      });
  };
  return (
    <>
      <Group
        foot={t(
          'A copy of your whole company (the team, every conversation, tasks, approvals) is made by itself once a day; the newest 14 are kept on this computer. Your company memory (the notes) keeps its own history.',
        )}
      >
        <Row label={t('Back up now')} hint={t('Before trying something you are not sure about')}>
          <button type="button" className="btn small" disabled={busy || !!going} onClick={make}>
            {t('Back up now')}
          </button>
        </Row>
      </Group>
      {going && (
        <p className="setup-warn" role="status">
          {going === 'restarting'
            ? t('Going back to that backup. Offivelle Bots restarts by itself; this takes a few seconds.')
            : t('Close Offivelle Bots and open it again to finish going back to that backup.')}
        </p>
      )}
      {error && (
        <p className="setup-warn" role="alert">
          {error}
        </p>
      )}
      <ExportTeam />
      <h3 className="backup-title">{t('Backups')}</h3>
      {!list ? null : list.backups.length === 0 ? (
        <p className="hint">
          {t('No backup yet. The first one is made within a minute of opening the app.')}
        </p>
      ) : (
        <ul className="backup-list">
          {list.backups.map((b) => (
            <li key={b.name}>
              <span>
                <strong>{new Date(b.at).toLocaleString()}</strong>
                <span className="muted"> · {sizeWords(b.bytes)}</span>
                {b.name.startsWith('world-before-restore-') && (
                  <span className="muted"> · {t('how it was before you went back')}</span>
                )}
              </span>
              {asking === b.name ? (
                <span className="row">
                  <span className="muted">
                    {t('Everything since then is set aside (it stays in this list). Go back?')}
                  </span>
                  <button
                    type="button"
                    className="btn small danger"
                    disabled={busy}
                    onClick={() => goBack(b.name)}
                  >
                    {t('Yes, go back')}
                  </button>
                  <button
                    type="button"
                    className="btn small ghost"
                    disabled={busy}
                    onClick={() => setAsking(null)}
                  >
                    {t('No')}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy || !!going}
                  onClick={() => setAsking(b.name)}
                >
                  {t('Go back to this')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list && (
        <p className="hint">
          {t('They are in this folder on your computer:')} <code>{list.dir}</code>
        </p>
      )}
    </>
  );
}

/** Crash reports: off until the owner says yes; here the answer can be given or changed. */
function CrashReports() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.crashes>> | null>(null);
  useEffect(() => {
    void api
      .crashes()
      .then(setStatus)
      .catch(() => undefined);
  }, []);
  if (!status) return null;
  return (
    <Group
      foot={
        status.canSend
          ? t(
              'When the app runs into an error it could not handle, only the error itself is sent (where in the program it happened, the app’s version, the kind of computer): no messages, files, names or keys.',
            )
          : t('This copy of Offivelle Bots has no address to send reports to, so nothing can be sent.')
      }
    >
      <Row label={t('Send crash reports')} hint={t('Helps the makers fix what broke for you')}>
        <Switch
          label={t('Send crash reports')}
          checked={status.choice === 'on'}
          disabled={!status.canSend}
          onChange={(v) =>
            void api
              .chooseCrashReports(v ? 'on' : 'off')
              .then((r) => setStatus({ ...status, choice: r.choice, waiting: [] }))
              .catch(() => undefined)
          }
        />
      </Row>
    </Group>
  );
}

function PrivacyPane() {
  const [status, setStatus] = useState<UsageStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState(false);
  useEffect(() => {
    api
      .usage()
      .then(setStatus)
      .catch((e: Error) => setError(e.message));
  }, []);
  const choose = (enabled: boolean) => {
    setError(null);
    api
      .setUsage(enabled)
      .then(setStatus)
      .catch((e: Error) => setError(e.message));
  };
  const p = status?.preview;
  return (
    <>
      <Group
        foot={t(
          'One small message a day with the counts below — never your messages, files, names, keys, folders or internet address. Turning it off deletes what this computer sent.',
        )}
      >
        <Row label={t('Help improve Offivelle Bots')} hint={t('Send anonymous counts once a day')}>
          <Switch
            label={t('Help improve Offivelle Bots')}
            checked={!!status?.enabled}
            disabled={!status}
            onChange={choose}
          />
        </Row>
        {status?.lastSent && <Row label={t('Last sent')} hint={status.lastSent} />}
      </Group>
      <CrashReports />
      {p && (
        <Group title={t('What is sent')}>
          <Row label={t('Offivelle Bots version')} hint={p.version} />
          <Row label={t('How it runs')} hint={t(APP_KIND[p.app])} />
          <Row
            label={t('Computer')}
            hint={`${OS_NAME[p.os]} · ${p.arch === 'arm64' ? 'Apple silicon / ARM' : 'Intel / x64'}`}
          />
          <Row
            label={t('Brains your team uses')}
            hint={p.brains.map((b) => t(BRAIN_NAME[b])).join(', ') || t('None yet')}
          />
          <Row label={t('Team size')} hint={t('{band} agents', { band: p.agents })} />
          <Row label={t('Work finished in the last day')} hint={t('{band} tasks', { band: p.jobs })} />
          <Row
            label={t('Install number')}
            hint={
              status?.enabled
                ? t('A random number for this install, not linked to you')
                : t('Made only if you say yes')
            }
          />
          <Row label={t('The exact message')}>
            <button type="button" className="btn small" onClick={() => setRaw((v) => !v)}>
              {raw ? t('Hide') : t('Show')}
            </button>
          </Row>
          {raw && <pre className="set-code">{JSON.stringify(p, null, 2)}</pre>}
        </Group>
      )}
      {error && (
        <p className="error">
          {/forbidden|owner/i.test(error) ? t('Only the owner can change this.') : error}
        </p>
      )}
    </>
  );
}

/* ── About ───────────────────────────────────────────────────────────── */

const KEYS: [string, string][] = [
  ['1 – 9', tx('Go to a room')],
  ['Esc', tx('Stop following or the tour, then back to the whole office')],
  ['N', tx('Next person waiting for you')],
  ['F', tx('Follow the selected person')],
  ['T', tx('Tour: the camera goes where the action is')],
  ['⌘ ,', tx('Settings')],
];

function AboutPane() {
  return (
    <>
      <div className="about-head">
        <AppMark size={64} className="app-mark" />
        <div>
          <strong>Offivelle Bots</strong>
          <span>{t('Version {version}', { version: __APP_VERSION__ })}</span>
          <small>{t('Your AI company, live in 3D. Free and open source (Apache-2.0).')}</small>
        </div>
      </div>
      <Group title={t('Help')}>
        <Row label={t('Report a problem or send an idea')} hint={t('You see everything before it is sent.')}>
          <button type="button" className="btn small" onClick={() => openDialog('report')}>
            {t('Write')}
          </button>
        </Row>
      </Group>
      <Group title={t('Keyboard')}>
        {KEYS.map(([k, what]) => (
          <Row key={k} label={t(what)}>
            <kbd>{k}</kbd>
          </Row>
        ))}
      </Group>
      <Group
        title={t('Made with')}
        foot={t(
          'three.js, React Three Fiber, React, Lucide icons (ISC), Electron, Fastify, SQLite, and the Claude and Codex command-line tools you sign in to yourself.',
        )}
      >
        <Row
          label={t('Your data')}
          hint={t('Everything stays on this computer. Offivelle Bots never sees your AI passwords.')}
        />
      </Group>
    </>
  );
}

/* ── The window ──────────────────────────────────────────────────────── */

export function SettingsDialog() {
  const s = useStore(settingsStore);
  // The Mac app section only exists inside the Mac app.
  const desktop = !!window.offivelle?.desktop;
  const [section, setSection] = useState<Section>(rememberedSection);
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SECTIONS.filter((x) => (!x.desktop || desktop) && (!DEMO || IN_DEMO.includes(x.id))).filter(
      (x) =>
        !q ||
        t(x.label).toLowerCase().includes(q) ||
        x.label.toLowerCase().includes(q) ||
        x.words.includes(q),
    );
  }, [query, desktop]);
  useEffect(() => {
    try {
      sessionStorage.setItem(SECTION_KEY, section);
    } catch {
      // not remembered
    }
  }, [section]);
  // Searching jumps to the first match, like System Settings.
  useEffect(() => {
    const first = shown[0];
    if (query && first && !shown.some((x) => x.id === section)) setSection(first.id);
  }, [query, shown, section]);
  const current = SECTIONS.find((x) => x.id === section) ?? SECTIONS[0];

  return (
    <Modal
      help="settings"
      title={t('Settings')}
      icon="settings"
      onClose={closeDialog}
      wide
      className="settings-sheet"
    >
      <div className="settings">
        <nav className="set-side" aria-label={t('Settings sections')}>
          <label className="set-search">
            <Icon name="search" size={14} />
            <input
              type="search"
              placeholder={t('Search')}
              aria-label={t('Search settings')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {shown.map((x) => (
            <button
              type="button"
              key={x.id}
              className={`set-nav${x.id === section ? ' on' : ''}`}
              aria-current={x.id === section ? 'page' : undefined}
              onClick={() => setSection(x.id)}
            >
              <span className="set-tile" style={{ background: x.tile }}>
                <Icon name={x.icon} size={14} strokeWidth={2} />
              </span>
              {t(x.label)}
            </button>
          ))}
          {shown.length === 0 && <p className="hint">{t('No results')}</p>}
        </nav>
        <div className="set-pane">
          <h2 className="set-title">{current && t(current.label)}</h2>
          {section === 'appearance' && <AppearancePane s={s} />}
          {section === 'world' && <WorldPane s={s} />}
          {section === 'team' && <TeamPane />}
          {section === 'brains' && (
            <>
              <BrainsBody />
              <ApiKeys />
            </>
          )}
          {section === 'phone' && <PhonePane />}
          {section === 'company' && <CompanyPane />}
          {section === 'app' && <AppPane />}
          {section === 'people' && <PeoplePane />}
          {section === 'data' && <DataPane />}
          {section === 'passwords' && <PasswordsPane />}
          {section === 'privacy' && <PrivacyPane />}
          {section === 'about' && <AboutPane />}
        </div>
      </div>
    </Modal>
  );
}
