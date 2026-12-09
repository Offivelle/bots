/**
 * The Map: everything the company knows about, and how it hangs together. People and their
 * tasks, the notes in the company memory, the files agents made, the pieces inside those files,
 * and the apps that are connected. Agents ask it instead of opening files one by one; the owner
 * looks at it as a picture.
 */

export const MAP_KINDS = ['agent', 'department', 'task', 'note', 'file', 'piece', 'app'] as const;
export type MapKind = (typeof MAP_KINDS)[number];

export interface MapNode {
  /** Stable across builds: `<kind>:<what>`, e.g. `note:Memory/Brand voice.md`. */
  id: string;
  kind: MapKind;
  /** What a person calls it: a name, a title, a file's own name. */
  label: string;
  /** One line more: a role, a task's state, the folder a file is in. */
  about?: string;
  /** What it belongs to (a department, a memory folder, an agent's folder): the cluster it is drawn in. */
  group: string;
  /** How many links it has: the most connected things matter most. */
  links: number;
}

export const MAP_LINKS = [
  'works_in',
  'does',
  'asked_for',
  'made',
  'made_for',
  'links_to',
  'uses',
  'has',
  'may_use',
] as const;
export type MapLinkKind = (typeof MAP_LINKS)[number];

export interface MapLink {
  from: string;
  to: string;
  kind: MapLinkKind;
  /** True: read from the record itself. False: worked out from the text, so it may be wrong. */
  sure: boolean;
}

export interface CompanyMap {
  nodes: MapNode[];
  links: MapLink[];
  builtAt: number;
  /** Left out to keep the map a size that can be drawn and read (the least connected first). */
  leftOut: number;
}
