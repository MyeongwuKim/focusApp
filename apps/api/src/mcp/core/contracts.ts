import { z } from "zod";

export type Access = { accountId: string; grantId: string; scopes: string[] };
export type Task = { title: string; date: string; time?: string; scheduledAt?: string };
export type Note = { date: string; text: string };
export type Draft = { timeZone: string; tasks: Task[]; note?: Note };

export const zone = z.string().max(80).refine(value => {
  if (!/^[A-Za-z]/.test(value)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
  catch { return false; }
});
const date = z.iso.date().refine(value => value >= "1000-01-01");
const note = z.strictObject({
  date, text: z.string().max(8000).refine(text => !!text.trim() && !text.includes("\0")),
});
const task = z.strictObject({
  date, title: z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]+$/),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
});
const repeatOf = z.uuid().optional().describe("Prior receipt ID only for an explicitly requested additional copy.");
export const noteInput = z.strictObject({ timeZone: zone, note, repeatOf });
export const tasksInput = z.strictObject({
  timeZone: zone, tasks: z.array(task).min(1).max(20), note: note.optional(), repeatOf,
});
export const listInput = z.strictObject({
  from: date, to: date, timeZone: zone, incompleteOnly: z.boolean(), cursor: z.string().max(2048).optional(),
});

/** 현지 시각 전후의 두 UTC 오프셋을 대조한다. DST 전환으로 후보가 없거나 둘이면 다시 묻는다. */
function schedule(item: Task, fmt: Intl.DateTimeFormat): Task {
  if (!item.time) return item;
  const target = Date.parse(item.date + "T" + item.time + ":00Z");
  const wallTime = (ms: number) => {
    const p = Object.fromEntries(fmt.formatToParts(ms).map(part => [part.type, part.value]));
    return Date.parse(p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":00Z");
  };
  const offsets = new Set([target - 86400000, target, target + 86400000].map(ms => wallTime(ms) - ms));
  const matches = [...offsets].map(offset => target - offset).filter(ms => wallTime(ms) === target);
  if (matches.length !== 1) throw new Error("Ambiguous or invalid local time");
  return { ...item, scheduledAt: new Date(matches[0]).toISOString() };
}

export function taskDraft(input: z.infer<typeof tasksInput>): Draft {
  const { timeZone, tasks, note } = input;
  if (new Set(tasks.map(t => t.date)).size > 15) throw new Error("Too many dates");
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23",
    hour: "2-digit", minute: "2-digit",
  });
  return { timeZone, tasks: tasks.map(item => schedule(item, format)), ...(note && { note }) };
}
