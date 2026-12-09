import type { Layout, Scheme } from './scenes.ts';

/** A request waiting for the owner's OK, as the page's cards show it. */
export interface Request {
  name: string;
  role: string;
  /** The request's title, as the phone's notification shows it ("Sam wants to publish …"). */
  title: string;
  /** The same without the name ("wants to publish …"). */
  what: string;
  /** Their own words about it. */
  why: string;
}

/**
 * Between the page (page.ts: the scroll, the words, the cards; always loaded) and the live office
 * (office.tsx: loaded only when the visitor's device can show it).
 */
export interface Bridge {
  /** Scroll progress: 0 = scene 1 fills the screen … 7 = scene 8. Read every frame. */
  progress(): number;
  /** The scene the visitor is in, 1–8. */
  scene(): number;
  layout(): Layout;
  scheme(): Scheme;
  /** The office can be seen: the tab is open and the visitor hasn't scrolled past the scenes. */
  visible(): boolean;
  /** Pictures of the office (?still): the camera holds still and people stand at their places. */
  still: boolean;
  onScene(listener: (scene: number) => void): void;
  onLayout(listener: () => void): void;
  onScheme(listener: () => void): void;
  onApprove(listener: () => void): void;
  /** From the office: it is drawn and can fade in over the still picture. */
  ready(): void;
  /** From the office: the request now waiting for an OK (null: none). */
  request(request: Request | null): void;
}
