/** What every connector (an MCP server, or one built into Offivelle Bots) offers the daemon. */
export interface DriverTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive?: boolean;
  /** Changes only the owner's own account and reaches no one else (e.g. saving a draft). */
  contained?: boolean;
}

/** A picture a tool gave back (a chart, a screenshot, a page of a PDF), as the agent's brain can look at it. */
export interface ToolImage {
  mimeType: string;
  /** Base64. */
  data: string;
}

export interface CallResult {
  text: string;
  isError?: boolean;
  /** Pictures in the answer, in the order the text names them ("[picture 1]"). */
  images?: ToolImage[];
}

export interface Driver {
  /** Connect and list the tools. Throws NeedsLogin when the owner has to sign in first. */
  start(): Promise<{ tools: DriverTool[]; account?: string }>;
  call(tool: string, args: Record<string, unknown>): Promise<CallResult>;
  close(): Promise<void>;
  /**
   * What one call really is, when a tool can be many things (Composio's "do actions"): the same
   * tool as a read or a change, named by what it would do. The owner is asked accordingly.
   */
  refine?(tool: DriverTool, args: Record<string, unknown>): DriverTool;
}

/** The service wants the owner to sign in (in the browser) before it can be used. */
export class NeedsLogin extends Error {
  constructor(readonly authUrl?: string) {
    super('needs sign-in');
  }
}

/** Keep tool descriptions short for agents (some servers ship pages of text). */
export function shortDescription(text: string | undefined, max = 1200): string {
  const t = (text ?? '').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
