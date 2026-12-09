import { type DeviceReport, HANDS, type Hand, type HandProvider, type HandStatus } from '@offivelle/protocol';

/**
 * Whether each hand works right now, and the one step that would make it work. Everything is
 * derived from what already exists (brains, connected apps, local models, settings), so there
 * is no second place to keep in sync.
 */
export interface HandsInput {
  /** ChatGPT or Claude is signed in (their own skills count as hands). */
  cloudBrain: boolean;
  /** Catalog ids of connected apps. */
  connected: string[];
  huggingface: boolean;
  vault: boolean;
  /** Local models in Ollama, with what they can do. */
  installed: Array<{ id: string; vision?: boolean; tools?: boolean }>;
  device?: DeviceReport;
  system1: 'off' | 'shadow' | 'active';
}

type Found = Omit<HandStatus, 'id'>;
const RANK: Record<HandStatus['state'], number> = { ready: 0, setup: 1, 'too-big': 2, soon: 3 };
/** Between two "one step away" options, offer the most concrete step first. */
const STEP: Record<NonNullable<HandStatus['action']>['kind'], number> = {
  pull: 0,
  reflex: 1,
  apps: 2,
  huggingface: 3,
  brains: 4,
};
const order = (a: Found, b: Found) =>
  RANK[a.state] - RANK[b.state] ||
  (a.action ? STEP[a.action.kind] : 9) - (b.action ? STEP[b.action.kind] : 9);

function provider(hand: Hand, p: HandProvider, s: HandsInput): Found {
  switch (p.via) {
    case 'brain':
      return s.cloudBrain
        ? { state: 'ready', provider: p.name, detail: 'built into your AI brain.' }
        : {
            state: 'setup',
            provider: p.name,
            detail: 'Comes with ChatGPT or Claude.',
            action: { kind: 'brains', label: 'Connect ChatGPT or Claude' },
          };
    case 'builtin':
      if (p.id === 'vault' && !s.vault)
        return { state: 'setup', provider: p.name, detail: 'Company memory is switched off.' };
      return { state: 'ready', provider: p.name, detail: p.note ?? 'Built into Offivelle Bots.' };
    case 'connector': {
      const on = !!p.ref && s.connected.includes(p.ref);
      return on
        ? { state: 'ready', provider: p.name, detail: `${p.name} is connected.` }
        : {
            state: 'setup',
            provider: p.name,
            detail: p.note ?? `Connect ${p.name} in Apps.`,
            action: { kind: 'apps', label: `Connect ${p.name}` },
          };
    }
    case 'hf':
      return s.huggingface
        ? { state: 'ready', provider: p.name, detail: p.note ?? 'Hugging Face is connected.' }
        : {
            state: 'setup',
            provider: p.name,
            detail: 'Needs a free Hugging Face account.',
            action: { kind: 'huggingface', label: 'Connect Hugging Face' },
          };
    case 'ollama': {
      if (hand.id === 'reflex') {
        const model = s.installed.find((m) => m.tools);
        if (!model) {
          const fits = s.device?.advice.some((a) => a.fit === 'fits' && a.model.quality >= 1.5);
          return s.device && !fits
            ? { state: 'too-big', provider: p.name, detail: 'Local models are too slow on this computer.' }
            : {
                state: 'setup',
                provider: p.name,
                detail: 'Needs a small free model on this computer.',
                action: { kind: 'brains', label: 'Get a free local model' },
              };
        }
        return s.system1 === 'off'
          ? {
              state: 'setup',
              provider: p.name,
              detail: 'Ready to switch on — start in watch-only mode.',
              action: { kind: 'reflex', label: 'Set up Reflex' },
            }
          : {
              state: 'ready',
              provider: p.name,
              detail:
                s.system1 === 'shadow'
                  ? 'Watching only: it never acts yet.'
                  : 'On: it may make things stricter.',
              action: { kind: 'reflex', label: 'Tune' },
            };
      }
      // A local model with this capability (e.g. vision).
      const have = s.installed.find((m) => (p.ref === 'vision' ? m.vision : m.tools));
      if (have) return { state: 'ready', provider: have.id, detail: `${have.id} on this computer.` };
      const pick = s.device?.advice
        .filter(
          (a) => a.fit === 'fits' && a.model.capabilities.includes(p.ref as 'vision') && a.model.reviewed,
        )
        .sort((a, b) => b.score - a.score)[0];
      if (pick)
        return {
          state: 'setup',
          provider: pick.model.name,
          detail: `${pick.model.name} fits this computer (${pick.model.sizeGb.toFixed(1)} GB download).`,
          action: { kind: 'pull', label: `Download ${pick.model.name}`, model: pick.model.id },
        };
      return s.device
        ? { state: 'too-big', provider: p.name, detail: 'No local model for this fits this computer.' }
        : { state: 'setup', provider: p.name, detail: p.note ?? '' };
    }
    case 'later':
      return { state: 'soon', provider: p.name, detail: p.note ?? 'Coming soon.' };
  }
}

/** Each hand's status: the best of its providers (works now > one step away > too big > coming). */
export function handsStatus(s: HandsInput): HandStatus[] {
  return HANDS.map((hand) => {
    const found = hand.providers.map((p) => provider(hand, p, s)).sort(order)[0] as Found;
    return { id: hand.id, ...found };
  });
}
