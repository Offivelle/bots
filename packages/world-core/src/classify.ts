import type { Activity } from '@offivelle/protocol';

const TEST_RE =
  /(^|[\s;&|(])(vitest|jest|pytest|mocha|playwright\s+test|cargo\s+test|go\s+test|(pnpm|npm|yarn|bun)\s+(run\s+)?(test|e2e)\b)/;
const GIT_PUSH_RE = /(^|[\s;&|(])(git\s+push|gh\s+pr\s+(create|merge))\b/;
const GIT_RE = /(^|[\s;&|(])(git|gh)\s+/;

/** What kind of work a tool call represents. The world director turns this into a place and a pose. */
export function classifyTool(toolName: string, input: Record<string, unknown> | undefined): Activity {
  switch (toolName) {
    case 'Read':
    case 'NotebookRead':
    case 'LSP':
      return 'read';
    case 'Grep':
    case 'Glob':
    case 'ToolSearch':
      return 'search';
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'edit';
    case 'WebFetch':
    case 'WebSearch':
      return 'web';
    case 'Agent':
    case 'Task':
      return 'delegate';
    case 'AskUserQuestion':
    case 'ExitPlanMode':
      return 'wait';
    case 'TodoWrite':
    case 'EnterPlanMode':
    case 'Skill':
      return 'think';
    case 'Bash': {
      const cmd = typeof input?.command === 'string' ? input.command : '';
      if (TEST_RE.test(cmd)) return 'test';
      if (GIT_RE.test(cmd)) return 'git';
      return 'shell';
    }
  }
  // Offivelle Bots' own company tools: handing out work is delegation; the rest is bookkeeping.
  if (/^mcp__(offivelle|myworld)__(assign_task|cancel_task|hire)$/.test(toolName)) return 'delegate';
  // Connected apps (`<connection>__<tool>` on the company server): outside services.
  if (/^mcp__(offivelle|myworld)__[a-z][a-z0-9_]*__/.test(toolName)) return 'mcp';
  if (/^mcp__(offivelle|myworld)__/.test(toolName)) return 'think';
  if (toolName.startsWith('mcp__claude-in-chrome__')) return 'web';
  if (toolName.startsWith('mcp__')) return 'mcp';
  return 'think';
}

/** Extra hint for the director: is this a "ship it" action that sends the agent to the mailroom? */
export function isDispatch(toolName: string, input: Record<string, unknown> | undefined): boolean {
  if (toolName !== 'Bash') return false;
  const cmd = typeof input?.command === 'string' ? input.command : '';
  return GIT_PUSH_RE.test(cmd);
}
