import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  type AgentEvent,
  type AgentState,
  Approval,
  OWNER,
  Task,
  type WorldState,
} from '@offivelle/protocol';
import { agentBranch, paths } from '@offivelle/runtime';
import { agentFile } from './agent-files.ts';
import type { EventLog } from './event-log.ts';
import type { Hub } from './hub.ts';
import { note } from './notes.ts';
import { noteName, type Vault } from './vault.ts';

/** YAML front matter: properties Obsidian (and its Bases views) can sort and filter on. */
function frontMatter(props: Record<string, string | undefined>): string {
  const lines = Object.entries(props)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return `---\n${lines.join('\n')}\n---\n\n`;
}

const localDay = (ts: number) => new Date(ts).toLocaleDateString('sv'); // YYYY-MM-DD, local time
const localTime = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Keeps the Offivelle Bots vault in step with the world: a daily journal, a note per finished task
 * (with the files the agent made), agent profiles, and memories the owner approved.
 */
export class Scribe {
  private readonly profileTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly log: EventLog,
    hub: Hub,
    private readonly vault: Vault,
  ) {
    vault.ensure(log.state.company.name);
    hub.subscribe((ev) => this.on(ev));
    for (const a of Object.values(log.state.agents)) if (a.kind === 'managed') this.writeProfile(a.id);
  }

  private get state(): WorldState {
    return this.log.state;
  }

  private name(id: string): string {
    return id === OWNER ? 'You' : (this.state.agents[id]?.name ?? id);
  }

  private link(agentId: string): string {
    const a = this.state.agents[agentId];
    return a ? `[[Agents/${noteName(a.name)}|${a.name}]]` : this.name(agentId);
  }

  private journal(ts: number, line: string, why: string) {
    const day = localDay(ts);
    void this.vault
      .append(`Journal/${day}.md`, `- ${localTime(ts)} ${line}`, `# ${day}\n\n`, why)
      // A full disk or a folder that can't be written: the company runs on, and a report says why.
      .catch((err) => note('company memory', err));
  }

  private on(ev: AgentEvent) {
    switch (ev.kind) {
      case 'agent.registered':
      case 'agent.updated':
        this.scheduleProfile(ev.agentId);
        if (ev.kind === 'agent.registered' && this.state.agents[ev.agentId]?.kind === 'managed') {
          this.journal(
            ev.ts,
            `🪪 ${this.link(ev.agentId)} joined as ${String(ev.data?.role ?? 'an agent')}`,
            'New hire',
          );
        }
        break;
      case 'task.state': {
        const parsed = Task.safeParse(ev.data?.task);
        if (parsed.success) this.onTask(parsed.data, ev.ts);
        break;
      }
      case 'approval.resolved': {
        const parsed = Approval.safeParse(ev.data?.approval);
        if (parsed.success) this.onDecision(parsed.data, ev.ts);
        break;
      }
      case 'killswitch':
        if (ev.data?.engaged === true)
          this.journal(ev.ts, '⏻ **Kill switch** — every agent stopped', 'Kill switch');
        break;
    }
  }

  private onTask(task: Task, ts: number) {
    const who = this.link(task.assigneeId);
    if (task.status === 'queued' && ts - task.createdAt < 2000) {
      this.journal(ts, `📋 ${this.name(task.createdBy)} → ${who}: “${task.title}”`, `Task: ${task.title}`);
      return;
    }
    if (task.status === 'failed') {
      this.journal(ts, `⚠️ ${who} couldn't finish “${task.title}”`, `Task failed: ${task.title}`);
      return;
    }
    if (task.status === 'cancelled') {
      this.journal(ts, `⏹ “${task.title}” was cancelled`, `Task cancelled: ${task.title}`);
      return;
    }
    if (task.status === 'done') void this.deliverable(task, ts);
  }

  /** Where an agent's files are: its project worktree, or its own folder. */
  /** A file the agent named as its work: only one that really lies in its own folders. */
  private agentFile(agent: AgentState | undefined, file: string): string | null {
    return agentFile(agent, file);
  }

  private async deliverable(task: Task, ts: number) {
    const agent = this.state.agents[task.assigneeId];
    const dept = noteName(this.state.departments[agent?.departmentId ?? '']?.name ?? 'General');
    const title = `${localDay(ts)} ${noteName(task.title)}`;
    const dir = `Deliverables/${dept}/${title}`;
    const files: string[] = [];
    for (const f of task.files ?? []) {
      const src = this.agentFile(agent, f);
      const copied = src ? await this.vault.copyIn(src, dir, `Deliverable: ${task.title}`) : null;
      files.push(copied ? `- [[${copied}]]` : `- \`${f}\` (in ${agent?.name ?? 'the agent'}'s folder)`);
    }
    const body = [
      frontMatter({
        type: 'deliverable',
        agent: agent?.name,
        department: this.state.departments[agent?.departmentId ?? '']?.name,
        asked_by: task.createdBy === OWNER ? 'owner' : this.name(task.createdBy),
        date: localDay(ts),
        task: task.id,
      }),
      `# ${task.title}`,
      '',
      `- **By:** ${this.link(task.assigneeId)}${agent ? ` — ${agent.role}` : ''}`,
      `- **Asked by:** ${task.createdBy === OWNER ? 'you' : this.link(task.createdBy)}`,
      `- **Finished:** ${localDay(ts)} ${localTime(ts)}`,
      `- **Task:** ${task.id}`,
      ...(task.detail ? ['', '## The ask', task.detail] : []),
      '',
      '## Result',
      task.result ?? '(no summary)',
      ...(files.length ? ['', '## Files', ...files] : []),
      '',
    ].join('\n');
    const note = await this.vault.create(`${dir}.md`, body, `Deliverable: ${task.title}`);
    this.journal(
      ts,
      `✅ ${this.link(task.assigneeId)} finished “${task.title}” → [[${note.replace(/\.md$/, '')}|deliverable]]`,
      `Done: ${task.title}`,
    );
  }

  private onDecision(a: Approval, ts: number) {
    if (a.kind === 'hire' && a.status === 'approved') {
      this.journal(ts, `✔︎ You approved: ${a.title}`, a.title);
    }
    if (a.kind === 'memory' && a.status === 'approved' && a.memory) {
      const body = [
        frontMatter({ type: 'memory', by: this.name(a.requestedBy), date: localDay(ts) }),
        `# ${a.memory.title}`,
        '',
        a.memory.note,
        '',
        '---',
        `Proposed by ${this.link(a.requestedBy)} · approved ${localDay(ts)}${a.reason ? ` · why: ${a.reason}` : ''}`,
        '',
      ].join('\n');
      void this.vault
        .create(`Memory/${noteName(a.memory.title)}.md`, body, `Memory: ${a.memory.title}`)
        .then((path) =>
          this.journal(ts, `🧠 New memory: [[${path.replace(/\.md$/, '')}|${a.memory?.title}]]`, 'Memory'),
        );
    }
  }

  /** Profiles change in bursts (rename, settings): write once things settle. */
  private scheduleProfile(agentId: string) {
    const existing = this.profileTimers.get(agentId);
    if (existing) clearTimeout(existing);
    const t = setTimeout(() => {
      this.profileTimers.delete(agentId);
      this.writeProfile(agentId);
    }, 1500);
    t.unref?.();
    this.profileTimers.set(agentId, t);
  }

  private writeProfile(agentId: string) {
    const a = this.state.agents[agentId];
    if (a?.kind !== 'managed') return;
    const dept = this.state.departments[a.departmentId]?.name ?? a.departmentId;
    const brain = a.provider === 'codex' ? 'Codex' : a.provider === 'ollama' ? 'Local (Ollama)' : 'Claude';
    const body = [
      frontMatter({
        type: 'agent',
        role: a.role,
        department: dept,
        brain,
        model: a.model,
        abilities: a.toolTier ?? 'talk',
      }),
      `# ${a.name}`,
      '',
      `- **Role:** ${a.role}`,
      `- **Department:** ${dept}`,
      `- **Brain:** ${a.provider === 'codex' ? 'Codex (ChatGPT plan)' : a.provider === 'ollama' ? (a.engine === 'cluster' ? 'Local model (Offivelle Cluster)' : 'Local model (Ollama)') : 'Claude (Claude plan)'}${a.model && a.model !== 'default' ? ` · ${a.model}` : ''}${a.effort && a.effort !== 'default' ? ` · effort ${a.effort}` : ''}`,
      `- **Abilities:** ${a.toolTier ?? 'talk'}`,
      ...(a.project ? [`- **Works in:** ${a.project} (branch ${agentBranch(a.id)})`] : []),
      ...(a.allow?.length ? [`- **Always allowed:** ${a.allow.join(', ')}`] : []),
      `- **Agent id:** ${a.id}`,
      ...(a.instructions ? ['', '## Standing instructions', a.instructions] : []),
      '',
    ].join('\n');
    void this.vault
      .replace(`Agents/${noteName(a.name)}.md`, body, `Profile: ${a.name}`)
      .catch((err) => note('company memory', err));
  }
}
