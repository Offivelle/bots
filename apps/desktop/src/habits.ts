/**
 * Two small manners of the desktop app, kept apart from the windows so they can be checked:
 * staying awake while the team works, and offering once to move into the Applications folder.
 */

/** Keeps the computer from going to sleep; `start` returns a number to stop it with. */
export interface Blocker {
  start(): number;
  stop(id: number): void;
}

/**
 * The computer stays awake exactly while someone on the team is working and the owner has
 * switched this on. The screen may still turn off; only sleep is held back, and as soon as the
 * work is done (or the switch is turned off) the computer may sleep again.
 */
export class Awake {
  private id: number | null = null;

  constructor(private readonly blocker: Blocker) {}

  get on(): boolean {
    return this.id !== null;
  }

  /** Call whenever the switch or the number of working agents may have changed. */
  set(wanted: boolean, working: number): void {
    const hold = wanted && working > 0;
    if (hold && this.id === null) this.id = this.blocker.start();
    else if (!hold && this.id !== null) {
      this.blocker.stop(this.id);
      this.id = null;
    }
  }
}

/**
 * Whether to offer "Move to Applications" at start. Only the packaged Mac app, only when it is
 * somewhere else (Downloads, the desktop), and only once: after "Not now" it is not asked again.
 * The exception is a copy started straight from its disk image, which can't update itself or
 * keep anything: that is asked every time.
 */
export function offerMove(o: {
  packaged: boolean;
  platform: string;
  inApplications: boolean;
  /** Where the app is running from. */
  path: string;
  asked: boolean;
  /** A test run with nobody to answer. */
  unattended: boolean;
}): boolean {
  if (!o.packaged || o.platform !== 'darwin' || o.inApplications || o.unattended) return false;
  return !o.asked || o.path.startsWith('/Volumes/');
}
