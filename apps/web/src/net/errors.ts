import { t } from '../i18n/index.ts';

/**
 * What the owner reads when a request to the app's own service fails. The service's sentences
 * are passed on; what was never meant for people ("Failed to fetch", "request failed (500)")
 * becomes a plain sentence, with the original kept in `detail` for a problem report.
 */
export class ApiError extends Error {
  /** HTTP status, or 0 when the service could not be reached at all. */
  readonly status: number;
  /** A code the service gave for this failure, if any (`no-report-address`…). */
  readonly code?: string;
  /** The technical original, for "Copy details". */
  readonly detail: string;

  constructor(message: string, status: number, detail: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    if (code) this.code = code;
  }
}

/** The service didn't answer: it is starting, restarting, or the connection dropped. */
export function unreachable(cause: unknown): ApiError {
  return new ApiError(
    t('Offivelle Bots isn’t answering right now. It may be starting again; try in a moment.'),
    0,
    cause instanceof Error ? cause.message : String(cause),
  );
}

/** A reply that says "no": the service's own sentence if it gave one, else a plain one for the status. */
export function refused(status: number, body: { error?: unknown; code?: unknown }): ApiError {
  const said = typeof body.error === 'string' && body.error.trim() ? body.error.trim() : null;
  const code = typeof body.code === 'string' ? body.code : undefined;
  const plain =
    said ??
    (status === 401 || status === 403
      ? t('This window isn’t signed in to your world any more. Open it again from the Offivelle Bots app.')
      : status === 404
        ? t('That isn’t there any more. It may have been removed in the meantime.')
        : status === 413
          ? t('That is too big to send.')
          : status === 429
            ? t('Too many requests at once. Wait a moment and try again.')
            : status >= 500
              ? t('Something went wrong inside Offivelle Bots. Try again; if it keeps happening, report it.')
              : t('That didn’t work. Try again; if it keeps happening, report it.'));
  return new ApiError(plain, status, said ?? `request failed (${status})`, code);
}

/** `fetch` whose failures are already sentences for the owner. */
export async function ask(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, { credentials: 'same-origin', ...init });
  } catch (err) {
    throw unreachable(err);
  }
}
