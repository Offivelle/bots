import type { AgentEvent, WorldState } from '@offivelle/protocol';
import { initialWorldState, migrateState, reduce } from '@offivelle/world-core';
import { createStore } from 'zustand/vanilla';
import { initialQuality, type Quality, rememberQuality } from '../world/quality.ts';
import type { Caption } from '../world/tour.ts';

export type Connection = 'connecting' | 'live' | 'offline' | 'unauthorized';

/**
 * Free: the owner moves the camera. Follow: it stays with the selected person (or waits for one
 * to be picked). Tour: it goes where the action is by itself, like a TV director.
 */
export type CameraMode = 'free' | 'follow' | 'tour';

const FEED_MAX = 150;

export interface WorldStore {
  connection: Connection;
  world: WorldState;
  /** Most recent events, oldest first. */
  feed: AgentEvent[];
  selectedAgentId: string | null;
  /** The selected agent's card shows their settings (name, look, brain…) instead of the chat. */
  editingAgent: boolean;
  /** Replies being written right now, per agent: the text so far (see ServerMessage `writing`). */
  writing: Record<string, string>;
  /** null = overview camera. */
  focusRoomId: string | null;
  /** Bumped to (re)apply the camera even when focusRoomId did not change. */
  cameraNonce: number;
  camera: CameraMode;
  /** The camera mode started by itself (nobody touched anything for a while); any input ends it. */
  autopilot: boolean;
  /** What the Tour is showing, for its caption. */
  caption: Caption | null;
  dialog:
    | 'department'
    | 'hire'
    | 'welcome'
    | 'company'
    | 'brief'
    | 'phone'
    | 'approvals'
    | 'tasks'
    | 'vault'
    | 'props'
    | 'system1'
    | 'apps'
    /** Scripts that repeat agents' work with no AI. */
    | 'automations'
    /** First run: choose a brain, connect it, about you, a first job. */
    | 'onboarding'
    /** Set up or fix a brain (Claude, ChatGPT, local) — from settings or a "Fix" button. */
    | 'brains'
    /** Appearance, the world's graphics, brains, company, the Mac app (⌘,). */
    | 'collections'
    | 'settings'
    /** Hands: what the team can do, and Reflex's tuning. */
    | 'hands'
    /** A picture or a timelapse of the office to share. */
    | 'share'
    /** Bring another assistant's memory over (Muse, OpenClaw, Hermes). */
    | 'import'
    /** Report a problem or send an idea to the makers. */
    | 'report'
    /** The Map: everything the company knows about and how it hangs together, as a picture. */
    | 'map'
    /** The selected agent's Screen: its steps in plain words and the thing it is making. */
    | 'screen'
    /** The Library: company templates, art packs, tools, skills, programs and apps to install. */
    | 'library'
    | null;
  /** Replay mode: the world shows the past; live events keep arriving into `live`. */
  replay: {
    seq: number;
    first: number;
    last: number;
    playing: boolean;
    speed: number;
    loading: boolean;
  } | null;
  /** The live world and feed, held aside while replaying. */
  live: { world: WorldState; feed: AgentEvent[] } | null;
  /** The owner's terminal panel (Builder / shell in the source code) is shown. */
  terminalOpen: boolean;
  /** A made object waiting for the owner to click where it goes. */
  placingPropId: string | null;
  /** Graphics quality (remembered per browser). */
  quality: Quality;
}

/**
 * World state lives outside React. The WebSocket feeds it, the 3D scene reads it every
 * frame without re-rendering, and the HUD subscribes to the slices it shows.
 */
export const worldStore = createStore<WorldStore>(() => ({
  connection: 'connecting',
  world: initialWorldState(),
  feed: [],
  selectedAgentId: null,
  editingAgent: false,
  writing: {},
  focusRoomId: null,
  cameraNonce: 0,
  camera: 'free',
  autopilot: false,
  caption: null,
  dialog: null,
  replay: null,
  live: null,
  terminalOpen: false,
  placingPropId: null,
  quality: initialQuality(),
}));

export function setQuality(quality: Quality): void {
  rememberQuality(quality);
  worldStore.setState({ quality });
}

export function openDialog(dialog: NonNullable<WorldStore['dialog']>): void {
  worldStore.setState({ dialog });
}

/** Settings, at one section (e.g. "phone"); the window remembers it while open. */
export function openSettings(section?: string): void {
  if (section) {
    try {
      sessionStorage.setItem('mw-settings-section', section);
    } catch {
      // not remembered: Settings opens at its first section
    }
  }
  worldStore.setState({ dialog: 'settings' });
}

/** The owner's terminal (Builder / shell in the source code). */
export function openOwnerTerminal(): void {
  worldStore.setState({ terminalOpen: true });
}

export function closeDialog(): void {
  worldStore.setState({ dialog: null });
}

export function applySnapshot(state: WorldState, recent: AgentEvent[]): void {
  state = migrateState(state);
  if (worldStore.getState().replay) {
    worldStore.setState({ live: { world: state, feed: recent.slice(-FEED_MAX) } });
    return;
  }
  worldStore.setState({ world: state, feed: recent.slice(-FEED_MAX) });
}

/** An agent's reply as far as it has been written; empty when it is done. */
export function applyWriting(agentId: string, text: string): void {
  const { writing } = worldStore.getState();
  if (!text) {
    if (writing[agentId] === undefined) return;
    const left = { ...writing };
    delete left[agentId];
    worldStore.setState({ writing: left });
  } else worldStore.setState({ writing: { ...writing, [agentId]: text } });
}

/**
 * Folds a batch through the same reducer the daemon uses. Returns the seq to resubscribe
 * from when a gap is detected (events must arrive strictly in order).
 */
export function applyEvents(items: AgentEvent[]): number | null {
  const replaying = worldStore.getState().live;
  let { world, feed } = replaying ?? worldStore.getState();
  const added: AgentEvent[] = [];
  let gapFrom: number | null = null;
  for (const ev of items) {
    if (ev.seq <= world.seq) continue;
    if (ev.seq !== world.seq + 1) {
      gapFrom = world.seq;
      break;
    }
    world = reduce(world, ev);
    added.push(ev);
  }
  if (added.length > 0) {
    // A finished reply, or the end of a turn, replaces what was being written.
    const { writing } = worldStore.getState();
    const over = added.filter(
      (e) => (e.kind === 'message' || e.kind === 'turn.ended') && writing[e.agentId] !== undefined,
    );
    if (over.length > 0) {
      const left = { ...writing };
      for (const e of over) delete left[e.agentId];
      worldStore.setState({ writing: left });
    }
    feed = [...feed, ...added].slice(-FEED_MAX);
    if (replaying) {
      // Keep the live world current behind the replay; let the timeline grow.
      const r = worldStore.getState().replay;
      worldStore.setState({ live: { world, feed }, ...(r ? { replay: { ...r, last: world.seq } } : {}) });
    } else {
      worldStore.setState({ world, feed });
    }
  }
  return gapFrom;
}

export function focusRoom(roomId: string | null): void {
  worldStore.setState((s) => ({
    focusRoomId: roomId,
    camera: 'free',
    autopilot: false,
    caption: null,
    cameraNonce: s.cameraNonce + 1,
  }));
}

/**
 * Opens an agent's card (null closes it). While following, the camera moves on to whoever is
 * selected; closing the card (or clicking the empty floor) ends Follow.
 */
export function selectAgent(agentId: string | null, follow = false): void {
  worldStore.setState((s) => ({
    selectedAgentId: agentId,
    editingAgent: false,
    camera: agentId && follow ? 'follow' : !agentId && s.camera === 'follow' ? 'free' : s.camera,
  }));
}

/** Open an agent's card on their settings: name, look, brain, abilities, instructions. */
export function editAgent(agentId: string): void {
  worldStore.setState((s) => ({
    selectedAgentId: agentId,
    editingAgent: true,
    camera: s.camera === 'follow' ? 'free' : s.camera,
    dialog: null,
  }));
}

export function setEditingAgent(editing: boolean): void {
  worldStore.setState((s) => ({ editingAgent: s.selectedAgentId ? editing : false }));
}

/** Free, Follow or Tour, chosen by the owner (it ends autopilot). Leaving a mode leaves the camera where it is. */
export function setCamera(camera: CameraMode): void {
  if (camera === 'follow') {
    followSomeone();
    return;
  }
  worldStore.setState((s) => ({ camera, autopilot: false, caption: camera === 'tour' ? s.caption : null }));
}

/**
 * Follow the selected person. With nobody selected, the one the Tour is showing — or, if there
 * is none, the next person clicked.
 */
function followSomeone(): void {
  worldStore.setState((s) => {
    const id = s.selectedAgentId ?? (s.camera === 'tour' ? (s.caption?.agentId ?? null) : null);
    return {
      camera: 'follow',
      autopilot: false,
      caption: null,
      selectedAgentId: id,
      editingAgent: id === s.selectedAgentId ? s.editingAgent : false,
    };
  });
}

export function toggleFollow(): void {
  setCamera(worldStore.getState().camera === 'follow' ? 'free' : 'follow');
}
