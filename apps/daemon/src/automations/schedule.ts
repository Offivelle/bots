import { type AutomationTrigger, WEEKDAYS } from '@offivelle/protocol';

/** When a scheduled automation runs next, strictly after `after` (local time of this Mac). */
export function nextRun(trigger: AutomationTrigger, after: Date = new Date()): number | undefined {
  if (trigger.kind !== 'schedule') return undefined;
  const parts = (trigger.at ?? '09:00').split(':').map(Number);
  const [hour, minute] = parts.length === 2 ? (parts as [number, number]) : [0, parts[0] ?? 0];
  const h = Math.min(23, Math.max(0, hour));
  const m = Math.min(59, Math.max(0, minute));
  const t = new Date(after.getTime());
  t.setSeconds(0, 0);
  switch (trigger.every) {
    case 'hour': {
      t.setMinutes(m);
      if (t.getTime() <= after.getTime()) t.setHours(t.getHours() + 1);
      return t.getTime();
    }
    case 'day': {
      t.setHours(h, m);
      if (t.getTime() <= after.getTime()) t.setDate(t.getDate() + 1);
      return t.getTime();
    }
    case 'week': {
      const want = WEEKDAYS.indexOf(trigger.weekday ?? 'mon');
      t.setHours(h, m);
      let add = (want - t.getDay() + 7) % 7;
      if (add === 0 && t.getTime() <= after.getTime()) add = 7;
      t.setDate(t.getDate() + add);
      return t.getTime();
    }
    case 'month': {
      const day = trigger.day ?? 1;
      t.setDate(day);
      t.setHours(h, m);
      if (t.getTime() <= after.getTime()) {
        t.setDate(1);
        t.setMonth(t.getMonth() + 1);
        t.setDate(day);
      }
      return t.getTime();
    }
  }
}
