import { existsSync, readFileSync } from 'node:fs';
import { join, normalize, relative } from 'node:path';
import {
  AutomationTrigger,
  describeTrigger,
  EFFORTS,
  findPosition,
  type WorldState,
} from '@offivelle/protocol';
import { z } from 'zod';
import { catalog, createAgent, createDepartment, ensureDepartment, HttpError } from '../company.ts';
import type { EventLog } from '../event-log.ts';
import type { Hub } from '../hub.ts';
import type { Office } from '../office.ts';
import type { Vault } from '../vault.ts';
import type { LibraryHandler } from './manager.ts';

/**
 * Company templates ("a company in a box"): departments, the people to hire with their
 * standing instructions, automations (each still approved on its own, with its script) and
 * company memories — one install, all shown first.
 */

const When = z.enum(['hour', 'day', 'week', 'month', 'file', 'webhook', 'manual']);

export const TemplateSpec = z.object({
  departments: z
    .array(
      z
        .object({
          /** A department from Offivelle Bots' catalog (e.g. "marketing")… */
          id: z.string().max(40).optional(),
          /** …or a new one. */
          name: z.string().trim().min(2).max(40).optional(),
          charter: z.string().max(400).optional(),
        })
        .refine((d) => d.id || d.name, 'a department needs an id or a name'),
    )
    .max(10)
    .default([]),
  hires: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(32),
        /** A catalog department id, or the name of a department above. */
        department: z.string().max(40),
        position: z.string().max(60).optional(),
        role: z.string().trim().max(80).optional(),
        brain: z.enum(['claude', 'codex', 'ollama']).default('claude'),
        model: z
          .string()
          .regex(/^[\w.:/-]{1,80}$/)
          .optional(),
        effort: z.enum(EFFORTS).optional(),
        abilities: z.enum(['talk', 'workspace', 'full']).default('workspace'),
        /** Standing instructions, or a Markdown file in the template. */
        instructions: z.string().max(6000).optional(),
        instructionsFile: z.string().max(200).optional(),
        look: z
          .string()
          .regex(/^[A-Za-z0-9_]{1,40}$/)
          .optional(),
      }),
    )
    .max(20)
    .default([]),
  automations: z
    .array(
      z.object({
        name: z.string().max(80),
        description: z.string().max(2000),
        files: z.array(z.string().max(200)).min(1).max(20),
        command: z.string().max(300),
        when: When,
        at: z.string().max(5).optional(),
        weekday: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']).optional(),
        day: z.number().int().min(1).max(28).optional(),
        internet: z.boolean().optional(),
        saveTo: z.string().max(200).optional(),
        /** Who looks after it: a hire's name above, or "ceo". */
        by: z.string().max(32).default('ceo'),
      }),
    )
    .max(10)
    .default([]),
  memories: z
    .array(z.object({ title: z.string().trim().min(1).max(120), file: z.string().max(200) }))
    .max(20)
    .default([]),
});
export type TemplateSpec = z.infer<typeof TemplateSpec>;

function inside(dir: string, rel: string): string {
  const p = normalize(join(dir, rel));
  const r = relative(dir, p);
  if (!r || r.startsWith('..')) throw new HttpError(400, `the template points outside itself: ${rel}`);
  if (!existsSync(p)) throw new HttpError(400, `the template is missing ${rel}`);
  return p;
}

function trigger(a: TemplateSpec['automations'][number]): AutomationTrigger {
  return AutomationTrigger.parse(
    a.when === 'hour' || a.when === 'day' || a.when === 'week' || a.when === 'month'
      ? {
          kind: 'schedule',
          every: a.when,
          ...(a.at ? { at: a.at } : a.when === 'hour' ? { at: '00' } : {}),
          ...(a.weekday ? { weekday: a.weekday } : {}),
          ...(a.day ? { day: a.day } : {}),
        }
      : { kind: a.when },
  );
}

/** The department a template means: a catalog id, or one of its own (new) departments by name. */
function departmentRef(state: WorldState, ref: string): { id?: string; name: string; open: boolean } {
  const entry = catalog.departments.find((d) => d.id === ref);
  if (entry) return { id: entry.id, name: entry.name, open: !!state.departments[entry.id] };
  const existing = Object.values(state.departments).find((d) => d.name.toLowerCase() === ref.toLowerCase());
  return existing ? { id: existing.id, name: existing.name, open: true } : { name: ref, open: false };
}

export function templateHandler(deps: {
  log: EventLog;
  hub: Hub;
  office: Office;
  vault?: Vault;
}): LibraryHandler<TemplateSpec> {
  return {
    kind: 'template',
    spec: TemplateSpec,

    plan(spec, { state, dir }) {
      const steps: string[] = [];
      const warnings: string[] = [];
      for (const d of spec.departments) {
        const ref = departmentRef(state, d.id ?? d.name ?? '');
        steps.push(
          ref.open ? `Uses your ${ref.name} department` : `Opens the ${ref.name} department (a new room)`,
        );
      }
      for (const h of spec.hires) {
        const dept = departmentRef(state, h.department);
        const title = h.position
          ? (findPosition(catalog, dept.id ?? '', h.position)?.position.title ?? h.position)
          : h.role;
        if (h.position && dept.id && !findPosition(catalog, dept.id, h.position)) {
          throw new HttpError(400, `“${h.position}” is not a position in ${dept.name}`);
        }
        const brain = h.brain === 'codex' ? 'Codex' : h.brain === 'ollama' ? 'a local model' : 'Claude';
        steps.push(
          `Hires ${h.name} — ${title ?? 'team member'}, ${dept.name} · ${brain} · abilities: ${
            h.abilities === 'full' ? 'full (commands ask you)' : h.abilities
          }`,
        );
        if (h.instructionsFile) inside(dir, h.instructionsFile);
      }
      if (spec.hires.length > 0) {
        steps.push('Agents use your plan only while they work; idle agents cost nothing.');
      }
      if (spec.hires.some((h) => h.abilities === 'full')) {
        warnings.push('Some hires get Full abilities: they run commands (risky ones still wait for you).');
      }
      for (const a of spec.automations) {
        for (const f of a.files) inside(dir, f);
        steps.push(
          `Proposes the automation “${a.name}” — ${describeTrigger(trigger(a)).toLowerCase()} (you approve its script separately)`,
        );
      }
      for (const m of spec.memories) {
        inside(dir, m.file);
        steps.push(`Adds the company memory “${m.title}”`);
      }
      if (steps.length === 0) steps.push('Nothing to set up');
      // The words each person will follow and the notes that join the memory, in full, to read first.
      const read: Array<{ title: string; text: string }> = [];
      for (const h of spec.hires) {
        const words = h.instructionsFile
          ? readFileSync(inside(dir, h.instructionsFile), 'utf8').slice(0, 6000)
          : (h.instructions ?? '');
        if (words.trim()) read.push({ title: `${h.name}: standing instructions`, text: words });
      }
      for (const m of spec.memories) {
        read.push({ title: `Memory: ${m.title}`, text: readFileSync(inside(dir, m.file), 'utf8') });
      }
      return { steps, warnings, read };
    },

    async install(spec, { dir, manifest }) {
      const { log, hub, office, vault } = deps;
      const made: Record<string, string[]> = { departments: [], agents: [], automations: [], memories: [] };
      for (const d of spec.departments) {
        const ref = departmentRef(log.state, d.id ?? d.name ?? '');
        if (ref.open) continue;
        if (ref.id) ensureDepartment(log, hub, ref.id);
        else createDepartment(log, hub, { name: ref.name, ...(d.charter ? { charter: d.charter } : {}) });
        const opened = departmentRef(log.state, d.id ?? d.name ?? '');
        if (opened.id) made.departments?.push(opened.id);
      }
      const byName = new Map<string, string>();
      for (const h of spec.hires) {
        const dept = departmentRef(log.state, h.department);
        if (!dept.id)
          throw new HttpError(400, `the template hires into “${h.department}”, which it doesn't open`);
        const instructions = h.instructionsFile
          ? readFileSync(inside(dir, h.instructionsFile), 'utf8').slice(0, 6000)
          : h.instructions;
        const res = createAgent(log, hub, {
          name: h.name,
          departmentId: dept.id,
          ...(h.position ? { positionId: h.position } : {}),
          ...(h.role ? { role: h.role } : {}),
          provider: h.brain,
          ...(h.model ? { model: h.model } : {}),
          ...(h.effort ? { effort: h.effort } : {}),
          toolTier: h.abilities,
          ...(instructions ? { instructions } : {}),
          ...(h.look ? { appearance: h.look } : {}),
        });
        made.agents?.push(res.id);
        byName.set(h.name.toLowerCase(), res.id);
      }
      for (const a of spec.automations) {
        const who =
          byName.get(a.by.toLowerCase()) ??
          (log.state.agents[a.by.toLowerCase()]?.kind === 'managed' ? a.by.toLowerCase() : undefined) ??
          Object.values(log.state.agents).find((x) => x.positionId === 'ceo')?.id;
        if (!who) throw new HttpError(400, `no one to look after “${a.name}”`);
        const auto = office.requestAutomation(
          who,
          {
            name: a.name,
            description: a.description,
            files: a.files,
            command: a.command,
            trigger: trigger(a),
            ...(a.internet ? { internet: true } : {}),
            ...(a.saveTo ? { saveTo: a.saveTo } : {}),
          },
          dir,
        );
        made.automations?.push(auto.id);
      }
      if (vault) {
        for (const m of spec.memories) {
          const body = readFileSync(inside(dir, m.file), 'utf8');
          const path = await vault.create(
            `Memory/${m.title.replace(/[\\/:*?"<>|]/g, '-')}.md`,
            `---\ntype: memory\nsource: ${JSON.stringify(`${manifest.name} ${manifest.version}`)}\n---\n\n${body.trim()}\n`,
            `Memory from ${manifest.name}`,
          );
          made.memories?.push(path);
        }
      }
      return { made };
    },

    async uninstall(item, { state }) {
      const kept: string[] = [];
      for (const id of item.made.automations ?? []) {
        const a = state.automations[id];
        if (!a) continue;
        try {
          deps.office.automations?.remove(id);
        } catch {
          kept.push(`automation “${a.name}”`);
        }
      }
      const people = (item.made.agents ?? []).map((id) => state.agents[id]?.name).filter(Boolean);
      if (people.length)
        kept.push(
          `${people.join(', ')} (your agents stay — let them go in their settings if you don't need them)`,
        );
      if ((item.made.memories ?? []).length) kept.push(`${item.made.memories?.length} company memories`);
      if ((item.made.departments ?? []).length) kept.push('the departments it opened');
      return { kept };
    },
  };
}
