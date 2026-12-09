import type { InstallPlan } from '@offivelle/protocol';
import { type ReactNode, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { t, tp } from '../../i18n/index.ts';
import { tr } from '../../i18n/rich.tsx';
import { openDialog, worldStore } from '../../state/worldStore.ts';
import { Icon, type IconName } from '../../ui/icons.tsx';
import { LibraryError, libraryApi } from './api.ts';
import { ContainerToolCard } from './ContainerToolCard.tsx';
import {
  actionsOf,
  type Draft,
  draftForPlan,
  formatBytes,
  installChoice,
  kindInfo,
  licenseVerdict,
  missingOptions,
} from './model.ts';
import { KindTile, LicenseTag, TrustBadge } from './parts.tsx';
import { SettingsForm } from './SettingsForm.tsx';
import { libraryStore, type SheetSource, showLibrary } from './store.ts';

/** "Before you install": everything the check found, in plain words, then the owner's settings. */
export function Sheet({ source }: { source: SheetSource }) {
  const [plan, setPlan] = useState<InstallPlan | null>(source.from === 'approval' ? null : source.plan);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (source.from !== 'approval') return;
    libraryApi
      .plan(source.planId)
      .then(setPlan)
      .catch((e: Error) =>
        setLoadError(
          e instanceof LibraryError && e.status === 410
            ? t(
                'This check expired (checks are kept for an hour). Decline the request; the agent can ask again.',
              )
            : e.message,
        ),
      );
  }, [source]);

  // An update came from the installed list; it goes back there.
  const fromInstalled = source.from !== 'approval' && !!source.plan.changes;
  const back = () =>
    source.from === 'approval'
      ? openDialog('approvals')
      : showLibrary({ at: fromInstalled ? 'installed' : 'browse' });
  const top = (
    <>
      <button type="button" className="link lib-back" onClick={back}>
        <Icon name="back" size={14} />{' '}
        {source.from === 'approval' ? t('Approvals') : fromInstalled ? t('Installed') : t('Library')}
      </button>
      {source.from === 'approval' && <Asked source={source} />}
    </>
  );
  return (
    <div className="lib-sheet">
      {plan ? (
        <PlanSheet plan={plan} source={source} top={top} onCancel={back} />
      ) : (
        <>
          <div className="lib-scroll">
            {top}
            {loadError ? (
              <p className="error">{loadError}</p>
            ) : (
              <p className="hint">{t('Loading the check…')}</p>
            )}
          </div>
          {source.from === 'approval' && loadError && <DeclineOnly approvalId={source.approvalId} />}
        </>
      )}
    </div>
  );
}

function Asked({ source }: { source: Extract<SheetSource, { from: 'approval' }> }) {
  const name = useStore(worldStore, (s) => s.world.agents[source.requestedBy]?.name ?? t('An agent'));
  return (
    <blockquote className="lib-ask">
      {source.reason
        ? tr('{name} asks to install this: “{reason}”', { name: <b>{name}</b>, reason: source.reason })
        : tr('{name} asks to install this.', { name: <b>{name}</b> })}
    </blockquote>
  );
}

/** The check expired: the request can still be declined (the agent can ask again). */
function DeclineOnly({ approvalId }: { approvalId: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <footer className="lib-sheet-foot">
      {error && <p className="error">{error}</p>}
      <span className="lib-grow" />
      <button
        type="button"
        className="btn"
        onClick={() =>
          libraryApi
            .decide(approvalId, 'deny')
            .then(() => openDialog('approvals'))
            .catch((e: Error) => setError(e.message))
        }
      >
        {t('Decline the request')}
      </button>
    </footer>
  );
}

const ACCESS_ICON: Array<[RegExp, IconName]> = [
  [/internet/i, 'web'],
  [/programs/i, 'shell'],
  [/files/i, 'file'],
  [/connected app/i, 'apps'],
  [/nothing beyond/i, 'check'],
];

function PlanSheet({
  plan,
  source,
  top,
  onCancel,
}: {
  plan: InstallPlan;
  source: SheetSource;
  top: ReactNode;
  onCancel: () => void;
}) {
  const m = plan.manifest;
  const installed = useStore(worldStore, (s) => s.world.installed[m.id]);
  const requester = useStore(worldStore, (s) =>
    source.from === 'approval' ? s.world.agents[source.requestedBy] : undefined,
  );
  const catalog = useStore(libraryStore, (s) => s.catalog);
  // From a link (or an agent's link): nobody may use it until the owner chooses.
  const fromInternet =
    source.from === 'link' || (source.from === 'approval' && !catalog?.some((e) => e.manifest.id === m.id));
  const update = !!plan.changes && !!installed;
  const [draft, setDraft] = useState<Draft>(() =>
    draftForPlan(plan, {
      fromInternet,
      ...(requester ? { requestedBy: requester.id } : {}),
      ...(update && installed ? { installed } : {}),
    }),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = missingOptions(draft, m.options, true);
  const actions = actionsOf(plan);
  const caution = m.caution && plan.warnings[0] === m.caution;
  const verdict = licenseVerdict(plan.license.spdx, plan.license.osi);
  const site = m.homepage ?? m.publisher.url;

  const install = async () => {
    setBusy(true);
    setError(null);
    const choice = installChoice(draft, m.kind, m.options);
    try {
      if (source.from === 'approval') {
        const decided = await libraryApi.decide(source.approvalId, 'approve', choice);
        // On the phone an install is high risk: it waits for a confirm on the Mac.
        if (decided.status === 'pending') {
          showLibrary(
            { at: 'installed' },
            { text: t('Approved here. {item} installs once you confirm it on the Mac.', { item: m.name }) },
          );
          return;
        }
        showLibrary(
          { at: 'installed' },
          {
            text: requester
              ? t('Approved. Installing {item} now — {name} hears back when it’s done.', {
                  item: m.name,
                  name: requester.name,
                })
              : t('Approved. Installing {item} now — the agent who asked hears back when it’s done.', {
                  item: m.name,
                }),
          },
        );
      } else {
        const item = await libraryApi.install(plan.planId, choice.settings, choice.secrets);
        showLibrary({ at: 'installed' }, { text: doneText(item.name, item.version, m.kind, update) });
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const decline = async () => {
    if (source.from !== 'approval') return;
    setBusy(true);
    try {
      await libraryApi.decide(source.approvalId, 'deny');
      openDialog('approvals');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="lib-scroll lib-sheet-body">
        {top}
        <div className="lib-sheet-head">
          <KindTile kind={m.kind} size={46} />
          <div>
            <p className="lib-eyebrow">{update ? t('Before you update') : t('Before you install')}</p>
            <h3>
              {m.name} <span className="lib-ver">{m.version}</span>
            </h3>
            <p className="lib-summary">{m.summary}</p>
            <div className="lib-meta">
              <span>{t(kindInfo(m.kind).one)}</span>
              {m.category && <span>· {m.category}</span>}
              <TrustBadge trust={plan.trust} />
            </div>
          </div>
        </div>
        {m.description && m.description !== m.summary && <p className="lib-desc">{m.description}</p>}

        {plan.warnings.length > 0 ? (
          <section className="lib-warnings" aria-label={t('Look closely')}>
            <h4>
              <Icon name="error" size={15} /> {t('Look closely')}
            </h4>
            <ul>
              {plan.warnings.map((w, i) => (
                <li key={w} className={caution && i === 0 ? 'caution' : undefined}>
                  {caution && i === 0 && <b>{t('From its publisher:')} </b>}
                  {w}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <p className="lib-allclear">
            <Icon name="done" size={15} className="i-good" /> {t('Nothing needs a closer look.')}
          </p>
        )}

        {plan.changes && (
          <section className="lib-changes">
            <h4>{t('What changed since {version}', { version: plan.changes.from })}</h4>
            {plan.changes.permissions.length > 0 ? (
              <ul className="lib-perm-changes">
                {plan.changes.permissions.map((p) => (
                  <li key={p}>
                    <Icon name="error" size={13} /> It {p}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="lib-foot">{t('It asks for nothing new.')}</p>
            )}
            {plan.changes.files.length > 0 ? (
              <details>
                <summary>{tp(plan.changes.files.length, '{n} file changed', '{n} files changed')}</summary>
                <ul className="lib-files">
                  {plan.changes.files.map((f) => (
                    <li key={f}>
                      <code>{f}</code>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <p className="lib-foot">{t('No files changed.')}</p>
            )}
          </section>
        )}

        <dl className="lib-facts">
          <div>
            <dt>{t('Who made it')}</dt>
            <dd>
              {site ? (
                <a href={site} target="_blank" rel="noopener noreferrer">
                  {m.publisher.name} <Icon name="external" size={12} />
                </a>
              ) : (
                m.publisher.name
              )}{' '}
              <TrustBadge trust={plan.trust} />
              <small>{plan.trustWhy}</small>
            </dd>
          </div>
          <div>
            <dt>{t('License')}</dt>
            <dd>
              <LicenseTag spdx={plan.license.spdx} verdict={verdict} />
              {verdict.explain && <small>{verdict.explain}</small>}
            </dd>
          </div>
          <div>
            <dt>{t('Exact version')}</dt>
            <dd>
              <span className="lib-pinned">{plan.pinned}</span>
              <small>{t('What was checked is exactly what installs. It never updates by itself.')}</small>
            </dd>
          </div>
          <div>
            <dt>{t('Size')}</dt>
            <dd>
              {plan.bytes > 0
                ? formatBytes(plan.bytes)
                : m.source.type === 'pypi' || m.source.type === 'oci'
                  ? t('Downloaded while installing')
                  : t('No files')}
            </dd>
          </div>
          <div className="lib-wide">
            <dt>{t('Runs while installing')}</dt>
            <dd>
              {plan.installScripts.length ? (
                <>
                  <ul className="lib-files">
                    {plan.installScripts.map((s) => (
                      <li key={s}>
                        <code>{s}</code>
                      </li>
                    ))}
                  </ul>
                  <small>{t('Offivelle Bots does not run these for you.')}</small>
                </>
              ) : (
                t('Nothing. No scripts run while it installs.')
              )}
            </dd>
          </div>
        </dl>

        <section className="lib-group">
          <h4>{t('What it may do')}</h4>
          <ul className="lib-access">
            {plan.access.map((a) => (
              <li key={a}>
                <Icon name={ACCESS_ICON.find(([re]) => re.test(a))?.[1] ?? 'info'} size={14} /> {a}
              </li>
            ))}
          </ul>
        </section>

        {m.kind === 'app' && m.spec.runs === 'container' && <ContainerToolCard />}

        <section className="lib-group">
          <h4>{t('What installing does')}</h4>
          <ol className="lib-steps">
            {plan.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>

        {plan.read && plan.read.length > 0 && (
          <section className="lib-group">
            <h4>{t('Read before installing')}</h4>
            <p className="hint">{t('These are the words your agents will be told to follow, in full.')}</p>
            {plan.read.map((r) => (
              <details key={r.title} className="lib-read">
                <summary>{r.title}</summary>
                <pre>{r.text}</pre>
              </details>
            ))}
          </section>
        )}

        {plan.review && (
          <section className="lib-ai">
            <h4>
              <Icon name="spark" size={14} /> {t('AI summary — can be fooled')}
            </h4>
            <p>{plan.review}</p>
            <small>
              {t('An agent read the code and wrote this. It can only add warnings, never remove them.')}
            </small>
          </section>
        )}

        <section className="lib-group lib-yours">
          <h3 className="lib-section-title">{t('Your settings')}</h3>
          <SettingsForm
            kind={m.kind}
            draft={draft}
            onChange={setDraft}
            actions={actions}
            options={m.options}
            wantsNetwork={m.permissions.network}
            installing
            fromInternet={fromInternet && !update}
          />
        </section>
      </div>
      <footer className="lib-sheet-foot">
        {(error || missing.length > 0) && (
          <p className={error ? 'error' : 'hint'}>
            {error ?? t('Fill in: {fields}', { fields: missing.join(', ') })}
          </p>
        )}
        <span className="lib-grow" />
        {source.from === 'approval' ? (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void decline()}>
            {t('Decline')}
          </button>
        ) : (
          <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
            {t('Cancel')}
          </button>
        )}
        <button
          type="button"
          className="btn primary"
          disabled={busy || missing.length > 0}
          onClick={() => void install()}
        >
          {busy
            ? update
              ? t('Updating…')
              : t('Installing…')
            : source.from === 'approval'
              ? t('Approve and install')
              : update
                ? t('Update to {version}', { version: m.version })
                : t('Install')}
        </button>
      </footer>
    </>
  );
}

function doneText(
  name: string,
  version: string,
  kind: InstallPlan['manifest']['kind'],
  update: boolean,
): string {
  if (update) return t('Updated {name} {version}.', { name, version });
  if (kind === 'template')
    return t(
      'Installed {name} {version}. The new people are at their desks; anything that needs your OK is in Approvals.',
      { name, version },
    );
  if (kind === 'pack')
    return t('Installed {name} {version}. Its looks and objects are ready to use.', { name, version });
  return t('Installed {name} {version}.', { name, version });
}
