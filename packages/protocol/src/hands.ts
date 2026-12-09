/**
 * Hands: what the team can do. A friendly map over everything that gives agents an ability —
 * their brain's own skills, Offivelle Bots' built-ins, connected apps, local models and Hugging Face
 * Spaces. Every hand resolves to one of those; a hand never duplicates them.
 */

/** Green reads, blue changes things, amber talks to people, red spends money. */
export type HandRisk = 'read' | 'write' | 'contact' | 'spend';
export type HandFamily = 'web' | 'see' | 'work' | 'voice' | 'make' | 'people' | 'money' | 'mind';

export interface HandProvider {
  id: string;
  name: string;
  /**
   * brain = the ChatGPT/Claude brain does it itself; builtin = part of Offivelle Bots; connector = an
   * app in the Apps panel (`ref` = its catalog id); ollama = a local model with this capability;
   * hf = a Hugging Face Space with the owner's token; later = planned.
   */
  via: 'brain' | 'builtin' | 'connector' | 'ollama' | 'hf' | 'later';
  ref?: string;
  privacy: 'device' | 'cloud';
  cost: 'free' | 'plan' | 'account' | 'paid';
  note?: string;
}

export interface Hand {
  id: string;
  name: string;
  /** What it lets an agent do, in a few plain words. */
  verb: string;
  family: HandFamily;
  /** An icon name from the web app's icon set. */
  icon: string;
  risk: HandRisk;
  providers: HandProvider[];
}

const BRAIN = (note?: string): HandProvider => ({
  id: 'brain',
  name: 'ChatGPT or Claude',
  via: 'brain',
  privacy: 'cloud',
  cost: 'plan',
  ...(note ? { note } : {}),
});

export const HANDS: readonly Hand[] = [
  {
    id: 'browse',
    name: 'Browse',
    verb: 'Open websites, read pages, fill in forms',
    family: 'web',
    icon: 'browser',
    risk: 'read',
    providers: [
      BRAIN('Reads pages it finds.'),
      {
        id: 'browser',
        name: 'Web browser',
        via: 'connector',
        ref: 'browser',
        privacy: 'device',
        cost: 'free',
        note: 'A real browser on this computer; also gives local agents the web.',
      },
    ],
  },
  {
    id: 'search',
    name: 'Search',
    verb: 'Look things up on the web',
    family: 'web',
    icon: 'search',
    risk: 'read',
    providers: [
      BRAIN(),
      {
        id: 'searxng',
        name: 'Private search for local agents',
        via: 'later',
        privacy: 'device',
        cost: 'free',
        note: 'Coming: web search without a cloud brain.',
      },
    ],
  },
  {
    id: 'read',
    name: 'Read papers',
    verb: 'Read PDFs, scans, Word, Excel and slides',
    family: 'see',
    icon: 'file',
    risk: 'read',
    providers: [
      BRAIN('Reads PDFs and images you give it.'),
      {
        id: 'convert',
        name: 'Office files and scans on this computer',
        via: 'later',
        privacy: 'device',
        cost: 'free',
        note: 'Coming: Word, Excel, PowerPoint and text from scans, on-device.',
      },
    ],
  },
  {
    id: 'see',
    name: 'See',
    verb: 'Look at images, screenshots and photos',
    family: 'see',
    icon: 'monitor',
    risk: 'read',
    providers: [
      BRAIN(),
      {
        id: 'vision',
        name: 'A local model that sees',
        via: 'ollama',
        ref: 'vision',
        privacy: 'device',
        cost: 'free',
        note: 'Qwen3 VL, Gemma 4 or Qwen 3.5 in Ollama.',
      },
    ],
  },
  {
    id: 'code',
    name: 'Build',
    verb: 'Write code, run it and test it in its own folder',
    family: 'work',
    icon: 'shell',
    risk: 'write',
    providers: [
      {
        id: 'workspace',
        name: 'Its own workspace',
        via: 'builtin',
        privacy: 'device',
        cost: 'free',
        note: 'Needs the Workspace or Full ability in the agent’s settings.',
      },
    ],
  },
  {
    id: 'remember',
    name: 'Remember',
    verb: 'Keep and find company knowledge',
    family: 'mind',
    icon: 'vault',
    risk: 'write',
    providers: [{ id: 'vault', name: 'Company memory', via: 'builtin', privacy: 'device', cost: 'free' }],
  },
  {
    id: 'reflex',
    name: 'Reflex',
    verb: 'Make quick yes/no calls in a second, for free',
    family: 'mind',
    icon: 'system1',
    risk: 'read',
    providers: [
      {
        id: 'ollama',
        name: 'A small local model',
        via: 'ollama',
        ref: 'tools',
        privacy: 'device',
        cost: 'free',
        note: 'Second opinion on commands and on “is this task done?”. It can only make things stricter.',
      },
      {
        id: 'laya',
        name: 'Laya / Kev decision models',
        via: 'later',
        privacy: 'device',
        cost: 'free',
        note: 'Coming: purpose-built decision models, in watch-only mode until they prove themselves.',
      },
    ],
  },
  {
    id: 'schedule',
    name: 'Repeat',
    verb: 'Turn repeating work into automations',
    family: 'work',
    icon: 'automations',
    risk: 'write',
    providers: [{ id: 'automations', name: 'Automations', via: 'builtin', privacy: 'device', cost: 'free' }],
  },
  {
    id: 'mail',
    name: 'Email',
    verb: 'Read and draft email (sending asks you)',
    family: 'people',
    icon: 'mail',
    risk: 'contact',
    providers: [
      { id: 'email', name: 'Your email', via: 'connector', ref: 'email', privacy: 'cloud', cost: 'account' },
    ],
  },
  {
    id: 'calendar',
    name: 'Calendar',
    verb: 'See your schedule and propose events',
    family: 'people',
    icon: 'calendar',
    risk: 'write',
    providers: [
      {
        id: 'calendar',
        name: 'Your calendar',
        via: 'connector',
        ref: 'calendar',
        privacy: 'cloud',
        cost: 'account',
      },
    ],
  },
  {
    id: 'phone',
    name: 'Reach you',
    verb: 'Message you and ask for approvals on your phone',
    family: 'people',
    icon: 'telegram',
    risk: 'contact',
    providers: [
      { id: 'telegram', name: 'Telegram', via: 'connector', ref: 'telegram', privacy: 'cloud', cost: 'free' },
    ],
  },
  {
    id: 'speak',
    name: 'Speak',
    verb: 'Read their answers out loud',
    family: 'voice',
    icon: 'voice',
    risk: 'read',
    providers: [
      { id: 'mac-voices', name: 'Your computer’s voices', via: 'builtin', privacy: 'device', cost: 'free' },
      {
        id: 'kokoro',
        name: 'Natural voices for each character',
        via: 'later',
        privacy: 'device',
        cost: 'free',
        note: 'Coming: Kokoro voices, on-device.',
      },
    ],
  },
  {
    id: 'listen',
    name: 'Listen',
    verb: 'Hear you, and turn recordings into text',
    family: 'voice',
    icon: 'mic',
    risk: 'read',
    providers: [
      {
        id: 'dictation',
        name: 'Talk to them (Speak button)',
        via: 'builtin',
        privacy: 'device',
        cost: 'free',
      },
      {
        id: 'whisper',
        name: 'Transcribe voice messages and recordings',
        via: 'later',
        privacy: 'device',
        cost: 'free',
        note: 'Coming: Whisper on this computer.',
      },
    ],
  },
  {
    id: 'draw',
    name: 'Draw',
    verb: 'Make pictures',
    family: 'make',
    icon: 'palette',
    risk: 'write',
    providers: [
      {
        id: 'flux',
        name: 'FLUX on Hugging Face',
        via: 'hf',
        privacy: 'cloud',
        cost: 'free',
        note: 'With your free Hugging Face account.',
      },
    ],
  },
  {
    id: 'build3d',
    name: 'Build 3D',
    verb: 'Turn a picture into a 3D object for the office',
    family: 'make',
    icon: 'make3d',
    risk: 'write',
    providers: [
      {
        id: 'trellis',
        name: 'TRELLIS on Hugging Face',
        via: 'hf',
        privacy: 'cloud',
        cost: 'free',
        note: 'With your free Hugging Face account.',
      },
    ],
  },
  {
    id: 'pay',
    name: 'Take payments',
    verb: 'Create invoices, payment links and refunds (asks you)',
    family: 'money',
    icon: 'spend',
    risk: 'spend',
    providers: [
      { id: 'stripe', name: 'Stripe', via: 'connector', ref: 'stripe', privacy: 'cloud', cost: 'account' },
      { id: 'paypal', name: 'PayPal', via: 'connector', ref: 'paypal', privacy: 'cloud', cost: 'account' },
      { id: 'square', name: 'Square', via: 'connector', ref: 'square', privacy: 'cloud', cost: 'account' },
    ],
  },
  {
    id: 'computer',
    name: 'Use the computer',
    verb: 'Click and type in other apps',
    family: 'work',
    icon: 'tools',
    risk: 'write',
    providers: [
      {
        id: 'computer-use',
        name: 'Computer use',
        via: 'later',
        privacy: 'device',
        cost: 'free',
        note: 'Coming, with an approval for every app it touches.',
      },
    ],
  },
  {
    id: 'call',
    name: 'Call & text customers',
    verb: 'Phone calls and text messages',
    family: 'people',
    icon: 'phone',
    risk: 'contact',
    providers: [
      {
        id: 'twilio',
        name: 'Twilio',
        via: 'later',
        privacy: 'cloud',
        cost: 'paid',
        note: 'Coming, with your own account and an approval before each call.',
      },
    ],
  },
];

export interface HandStatus {
  id: string;
  /** ready: works now · setup: one step away · too-big: this computer can't run it · soon: not built yet. */
  state: 'ready' | 'setup' | 'too-big' | 'soon';
  /** The provider that makes it work now (or the one to set up). */
  provider?: string;
  detail: string;
  /** The next step, when one helps. */
  action?: { kind: 'apps' | 'brains' | 'reflex' | 'huggingface' | 'pull'; label: string; model?: string };
}
