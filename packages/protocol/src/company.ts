import { z } from 'zod';
import { AppearanceState } from './appearance.ts';
import { Automation } from './automations.ts';
import { CEO_STYLES } from './catalog.ts';
import { Connection } from './connectors.ts';
import { Room } from './floorplan.ts';
import { InstalledItem } from './library.ts';
import { Member } from './members.ts';

/** A department is a team of agents with a home room. Facilities (lobby, lab…) are rooms, not departments. */
export const Department = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['team', 'facility']),
  accent: z.string(),
  /** Primary room. A department that outgrows it gets overflow rooms (rooms with its departmentId). */
  roomId: z.string(),
  charter: z.string().optional(),
});
export type Department = z.infer<typeof Department>;

export const Company = z.object({
  name: z.string(),
  /** What the business does, in the owner's words. The CEO reads this. */
  mission: z.string().optional(),
  /** False until the owner has completed the welcome screen. */
  onboarded: z.boolean(),
  /**
   * Daily limit in API-equivalent dollars for work agents start on their own (tasks, updates).
   * Reaching it pauses that work until tomorrow; the owner's own messages still go through.
   */
  dailyBudgetUsd: z.number().min(0).max(10_000).optional(),
  /**
   * When the Claude plan's limit is reached, Claude agents switch to this brain instead of
   * waiting ("none" = wait for the reset).
   */
  fallback: z.enum(['none', 'codex', 'ollama']).optional(),
  /** Nightly memory tidy-up by the CEO (one turn a night). */
  dream: z.boolean().optional(),
  /** System 1 — the fast local decision model: off, shadow (watch and log only), active (may only make things stricter). */
  system1: z.enum(['off', 'shadow', 'active']).optional(),
  /** The Ollama model System 1 uses; empty = the best installed one. */
  system1Model: z.string().max(80).optional(),
  /** Which questions System 1 answers (default: both). */
  system1Checks: z.array(z.enum(['risk', 'done'])).optional(),
  /** How sure it must be before it acts in active mode (default 0.7). */
  system1Confidence: z.number().min(0.5).max(0.99).optional(),
  /** How long work waits for its answer in active mode, in ms (default 8000). */
  system1WaitMs: z.number().int().min(500).max(20_000).optional(),
  /** Keep its model loaded between questions (faster answers, uses memory). */
  system1KeepLoaded: z.boolean().optional(),
  /**
   * How each brain is paid for: the owner's plan (default) or an API key billed per use (the
   * owner's opt-in; then the daily budget is a hard limit in real dollars).
   */
  billing: z
    .object({ claude: z.enum(['plan', 'api']).optional(), codex: z.enum(['plan', 'api']).optional() })
    .optional(),
  /** The owner's language (BCP-47, e.g. "es", "pt-BR"): agents answer in it. */
  language: z.string().max(35).optional(),
  /**
   * Hours a button on the phone (Telegram, a notification) can still approve (default 12, see
   * PHONE_APPROVAL_HOURS). Older ones are refused; the request keeps waiting for the Mac.
   */
  phoneApprovalHours: z.number().int().min(1).max(72).optional(),
  /**
   * High-risk requests (paying, deleting, pushing or publishing code, sending to people outside,
   * installing) approved on the phone wait for a confirm on the Mac. Absent = on.
   */
  phoneConfirmHighRisk: z.boolean().optional(),
});
export type Company = z.infer<typeof Company>;

/**
 * Phone buttons approve for 12 hours by default: long enough to answer in the morning what came
 * in the evening, short enough that a lost phone's old messages can't approve anything days later.
 */
export const PHONE_APPROVAL_HOURS = 12;

/**
 * A 3D object the owner had made (described or from a photo → image → 3D with free open
 * models: FLUX.1-schnell and Microsoft TRELLIS.2 on Hugging Face) and placed in a room.
 */
export const MadeProp = z.object({
  id: z.string(),
  name: z.string(),
  prompt: z.string().optional(),
  /** described / photo: made with AI · pack: from an art pack · file: the owner's own .glb. */
  source: z.enum(['described', 'photo', 'pack', 'file']),
  /** From an installed art pack: "<item id>/<object id>". */
  pack: z.string().optional(),
  roomId: z.string(),
  x: z.number(),
  z: z.number(),
  /** Yaw in degrees. */
  rot: z.number(),
  /** Real-world height in meters (the model is scaled to it). */
  height: z.number(),
  status: z.enum(['making', 'ready', 'failed']),
  /** What's happening now, while making ("Drawing the picture…"). */
  step: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.number(),
});
export type MadeProp = z.infer<typeof MadeProp>;

/** Payload of a `world.changed` event (`data.change`). */
export const WorldChange = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('appearance.update'),
    appearance: AppearanceState,
    agent: z.object({ id: z.string(), skin: z.string() }).optional(),
    /** Several agents at once (dressing the whole company). */
    agents: z.array(z.object({ id: z.string(), skin: z.string() })).optional(),
  }),
  z.object({ op: z.literal('department.upsert'), department: Department }),
  z.object({ op: z.literal('room.upsert'), room: Room }),
  z.object({ op: z.literal('room.remove'), roomId: z.string() }),
  z.object({ op: z.literal('company.update'), company: Company.partial() }),
  z.object({ op: z.literal('prop.upsert'), prop: MadeProp }),
  z.object({ op: z.literal('prop.remove'), propId: z.string() }),
  z.object({ op: z.literal('connection.upsert'), connection: Connection }),
  z.object({ op: z.literal('connection.remove'), connectionId: z.string() }),
  z.object({ op: z.literal('automation.upsert'), automation: Automation }),
  z.object({ op: z.literal('automation.remove'), automationId: z.string() }),
  z.object({ op: z.literal('library.upsert'), item: InstalledItem }),
  z.object({ op: z.literal('library.remove'), itemId: z.string() }),
  z.object({ op: z.literal('member.upsert'), member: Member }),
  z.object({ op: z.literal('member.remove'), memberId: z.string() }),
]);
export type WorldChange = z.infer<typeof WorldChange>;

const HEX = /^#[0-9a-fA-F]{6}$/;
/** A built-in look ("Business_Male_03") or one from an installed art pack ("pack:<item id>/<look id>"). */
const APPEARANCE = /^([A-Za-z0-9_]{1,40}|pack:[a-z0-9.-]{1,120}\/[A-Za-z0-9_]{1,40}|char:c-[0-9a-f]{8})$/;
const styleIds = Object.keys(CEO_STYLES) as [keyof typeof CEO_STYLES, ...Array<keyof typeof CEO_STYLES>];

/** POST /v1/departments — a custom department that is not in the catalog. */
export const CreateDepartment = z.object({
  name: z.string().trim().min(2).max(40),
  accent: z.string().regex(HEX).optional(),
  charter: z.string().trim().max(400).optional(),
});
export type CreateDepartment = z.infer<typeof CreateDepartment>;

/**
 * Model aliases resolve to the newest model of that family in the owner's Claude Code,
 * so agents always run the latest models. "default" = whatever the CLI defaults to.
 */
export const AGENT_MODELS = {
  default: { label: 'Default', blurb: 'Your Claude Code default' },
  opus: { label: 'Opus (latest)', blurb: 'Most capable — planning and hard problems' },
  fable: { label: 'Fable (latest)', blurb: 'Newest family' },
  sonnet: { label: 'Sonnet (latest)', blurb: 'Fast and strong — everyday work' },
  haiku: { label: 'Haiku (latest)', blurb: 'Fastest and lightest' },
} as const;
export type AgentModel = keyof typeof AGENT_MODELS;

export const EFFORTS = ['default', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type Effort = (typeof EFFORTS)[number];
/** Claude Code accepts low…max; Codex models may also offer "ultra". */
export const CLAUDE_EFFORTS: readonly Effort[] = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];

/** What an agent's runs may use. */
export const TOOL_TIERS = {
  talk: { label: 'Talk & research', blurb: 'Read files and search the web. Changes nothing.' },
  workspace: { label: 'Workspace', blurb: 'Also writes files — only inside its own folder.' },
  full: {
    label: 'Full (asks you first)',
    blurb: 'Also runs commands in its folder (tests, git commits…). Anything risky waits for your approval.',
  },
} as const;
export type ToolTier = keyof typeof TOOL_TIERS;

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...Array<keyof T & string>];

/**
 * POST /v1/agents — hire into a department (opened from the catalog if needed) for a position.
 * Custom departments have no catalog positions; pass `role` instead.
 */
export const CreateAgent = z
  .object({
    name: z.string().trim().min(1).max(32),
    departmentId: z.string(),
    positionId: z.string().optional(),
    role: z.string().trim().min(1).max(80).optional(),
    provider: z.enum(['claude', 'codex', 'ollama']).default('claude'),
    model: z
      .string()
      .regex(/^[\w.:/-]{1,80}$/)
      .optional(),
    effort: z.enum(EFFORTS).optional(),
    toolTier: z.enum(keys(TOOL_TIERS)).optional(),
    instructions: z.string().trim().max(6000).optional(),
    appearance: z.string().regex(APPEARANCE).optional(),
  })
  .refine((v) => v.positionId || v.role, { message: 'choose a position (or give a role)' });
export type CreateAgent = z.infer<typeof CreateAgent>;

/** PATCH /v1/agents/:id */
export const UpdateAgent = z.object({
  name: z.string().trim().min(1).max(32).optional(),
  style: z.enum(styleIds).optional(),
  /** A Claude alias (see AGENT_MODELS) or a Codex model id (e.g. "gpt-6-astra"); "default" = the CLI's default. */
  model: z
    .string()
    .regex(/^[\w.:/-]{1,80}$/)
    .optional(),
  provider: z.enum(['claude', 'codex', 'ollama']).optional(),
  /** For a local model: which program runs it (see AgentState.engine). */
  engine: z.enum(['ollama', 'cluster']).optional(),
  effort: z.enum(EFFORTS).optional(),
  toolTier: z.enum(keys(TOOL_TIERS)).optional(),
  instructions: z.string().trim().max(6000).optional(),
  /** A git repository to work in (on its own branch, in its own worktree); "" = its own folder. */
  project: z.string().trim().max(400).optional(),
  /** Actions the owner always allows for this agent (e.g. "pnpm install"); replaces the list. */
  allow: z.array(z.string().max(80)).max(50).optional(),
  /** Which person they look like (avatar id). */
  appearance: z.string().regex(APPEARANCE).optional(),
  /** Their natural voice (e.g. "bf_emma"); "" = one matching their look. */
  voice: z
    .string()
    .regex(/^([a-z]{2}_[a-z]{2,20})?$/)
    .optional(),
  /** Pause just this agent (why), or "" to resume them (resuming only on the Mac). */
  held: z.string().max(200).optional(),
  /**
   * Its own computer: "" = none, "box" = a separate small machine with a browser,
   * "box-ask" = the same, but it asks before it clicks or types (after the owner signed in there).
   */
  computer: z.enum(['', 'box', 'box-ask']).optional(),
});
export type UpdateAgent = z.infer<typeof UpdateAgent>;

/** PATCH /v1/company */
export const UpdateCompany = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  mission: z.string().trim().max(600).optional(),
  onboarded: z.boolean().optional(),
  /** 0 = no limit. */
  dailyBudgetUsd: z.number().min(0).max(10_000).optional(),
  fallback: z.enum(['none', 'codex', 'ollama']).optional(),
  dream: z.boolean().optional(),
  system1: z.enum(['off', 'shadow', 'active']).optional(),
  system1Model: z.string().max(80).optional(),
  system1Checks: z.array(z.enum(['risk', 'done'])).optional(),
  system1Confidence: z.number().min(0.5).max(0.99).optional(),
  system1WaitMs: z.number().int().min(500).max(20_000).optional(),
  system1KeepLoaded: z.boolean().optional(),
  billing: z
    .object({ claude: z.enum(['plan', 'api']).optional(), codex: z.enum(['plan', 'api']).optional() })
    .optional(),
  language: z
    .string()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .optional(),
  phoneApprovalHours: z.number().int().min(1).max(72).optional(),
  phoneConfirmHighRisk: z.boolean().optional(),
});
export type UpdateCompany = z.infer<typeof UpdateCompany>;

/**
 * POST /v1/setup/profile — "About you" on the first-run screens. Becomes the owner's company
 * brief (~/.offivelle/company/brief.md), which every agent reads.
 */
export const SetupProfile = z.object({
  ownerName: z.string().trim().max(60).optional(),
  companyName: z.string().trim().min(1).max(60).optional(),
  /** What you do, in a sentence or two. */
  business: z.string().trim().min(2).max(600),
  customers: z.string().trim().max(400).optional(),
  /** What you want in the next 30 days. */
  goal: z.string().trim().max(400).optional(),
  website: z.string().trim().max(200).optional(),
  /** How the company sounds ("friendly", "formal", …). */
  tone: z.string().trim().max(80).optional(),
  /** Personal use, not a business. */
  personal: z.boolean().optional(),
  language: z
    .string()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .optional(),
});
export type SetupProfile = z.infer<typeof SetupProfile>;

/** A first job the CEO finishes in one quick turn (world/starter-jobs.json). */
export const StarterJob = z.object({
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  /** Needs web search (not offered on a local model). */
  web: z.boolean().default(false),
  /** About how long it takes. */
  minutes: z.number().default(2),
});
export type StarterJob = z.infer<typeof StarterJob>;

/** POST /v1/props — describe it, or send a photo (base64). */
export const MakeProp = z
  .object({
    name: z.string().trim().min(1).max(60),
    prompt: z.string().trim().max(400).optional(),
    image: z
      .object({ mime: z.string().regex(/^image\/(png|jpeg|webp)$/), data: z.string().max(14_000_000) })
      .optional(),
    roomId: z.string().min(1),
    height: z.number().min(0.05).max(6).default(1),
  })
  .refine((v) => v.prompt || v.image, { message: 'describe it or add a photo' });
export type MakeProp = z.infer<typeof MakeProp>;

/** PATCH /v1/props/:id — move, turn, resize, rename. */
export const UpdateProp = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  roomId: z.string().optional(),
  x: z.number().optional(),
  z: z.number().optional(),
  rot: z.number().optional(),
  height: z.number().min(0.05).max(6).optional(),
});
export type UpdateProp = z.infer<typeof UpdateProp>;

/** Seed file shape (world/seed/default-company.json). */
export const CompanySeed = z.object({
  company: z.object({ name: z.string() }),
  departments: z.array(Department),
});
export type CompanySeed = z.infer<typeof CompanySeed>;

/**
 * A setup step that fixes why an agent couldn't run (sent as `data.fix` with the failure), so the
 * app can offer a button instead of Terminal instructions.
 */
export const SetupFix = z.enum(['claude-install', 'claude-login', 'codex-login', 'local-setup', 'api-key']);
export type SetupFix = z.infer<typeof SetupFix>;

/** A chat line between the owner and an agent; stored in `data.chat` of a `message` event. */
export const ChatMessage = z.object({
  /** "colleague" = another agent (named in `name`) — a task, a report, or a note from the daemon. */
  from: z.enum(['owner', 'agent', 'colleague']),
  name: z.string().optional(),
  content: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** POST /v1/agents/:id/chat — text and/or up to 4 images or documents (PDF, text, Word, Excel, PowerPoint; base64, ≤10 MB each). */
export const SendChat = z
  .object({
    content: z.string().trim().max(8000).default(''),
    attachments: z
      .array(
        z.object({
          name: z.string().min(1).max(120),
          mime: z
            .string()
            .regex(
              /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/[\w.+-]+|application\/(vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|msword|rtf|vnd\.oasis\.opendocument\.text))$/,
            ),
          data: z.string().max(14_000_000),
        }),
      )
      .max(4)
      .default([]),
    /** Said out loud (a voice conversation): the agent answers in short spoken sentences. */
    voice: z.boolean().optional(),
  })
  .refine((v) => v.content.length > 0 || v.attachments.length > 0, {
    message: 'say something or attach a file',
  });
export type SendChat = z.infer<typeof SendChat>;

/** A voice conversation with an agent opened or closed (its turns start sooner while open). */
export const VoiceMode = z.object({ on: z.boolean() }).strict();
export type VoiceMode = z.infer<typeof VoiceMode>;
