import { isThreadSkin } from '@offivelle/protocol';
import { useSyncExternalStore } from 'react';

/** One Rocketbox person the world can show (scripts/build-avatars.ts writes the list). */
export interface Person {
  id: string;
  label?: string;
  collection?: 'tailored' | 'everyday';
  /** A derived look (e.g. "Strong"): only worn when chosen, never handed out by default. */
  variant?: string;
  gender: 'female' | 'male';
  height?: number;
  portrait: string | null;
}

const FALLBACK: Person[] = [{ id: 'Business_Female_01', gender: 'female', portrait: null }];
let people: Person[] = FALLBACK;
/** The list has arrived (or failed): until then nobody's look is known, so no model is fetched. */
let ready = false;
const listeners = new Set<() => void>();

fetch('/assets/avatars/index.json?v=2')
  .then((r) => (r.ok ? (r.json() as Promise<Person[]>) : FALLBACK))
  .then((list) => {
    if (Array.isArray(list) && list.length > 0) people = list;
  })
  .catch(() => undefined)
  .finally(() => {
    ready = true;
    for (const l of listeners) l();
  });

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Whether the list of people has loaded (agents' looks are known). */
export function usePeopleReady(): boolean {
  return useSyncExternalStore(subscribe, () => ready);
}

export function usePeople(): Person[] {
  return useSyncExternalStore(subscribe, () => people);
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Which person an agent looks like: the owner's choice, else a stable pick from its id
 * (the CEO keeps the first look, so nobody changes face by surprise).
 */
export function lookFor(agentId: string, appearance: string | undefined, list: Person[]): string {
  if (isThreadSkin(appearance) || appearance?.startsWith('char:')) return appearance as string;
  if (appearance && list.some((p) => p.id === appearance)) return appearance;
  const pool = list.filter((p) => !p.variant);
  if (agentId === 'ceo' || pool.length === 0) return pool[0]?.id ?? 'Business_Female_01';
  return pool[hash(agentId) % pool.length]?.id ?? 'Business_Female_01';
}

// Bump with rebuilt art so existing browser caches pick up the new models and portraits.
export const avatarUrl = (id: string) => `/assets/avatars/${id}.glb?v=3`;
export const portraitUrl = (id: string) => `/assets/avatars/${id}.png?v=2`;
