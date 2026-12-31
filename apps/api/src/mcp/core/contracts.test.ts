import { expect, it } from "vitest";
import { tasksInput, taskDraft, noteInput, listInput } from "./contracts.js";

const timeZone = "Asia/Seoul";
const task = { date: "2026-12-31", title: "산책" };
const draft = (date: string, time: string) => taskDraft(tasksInput.parse({
  timeZone: "America/New_York", tasks: [{ ...task, date, time }],
}));

it("잘못된 날짜, 시간대, 추가 필드와 일괄 입력 한도를 검사한다", () => {
  for (const fields of [{ confirmed: true }, { userId: "other" }, { tasks: Array(21).fill(task) },
    { timeZone: "Mars/One" }, { tasks: [{ ...task, date: "2026-02-29" }] }]) {
    expect(tasksInput.safeParse({ timeZone, tasks: [task], ...fields }).success).toBe(false);
  }
  expect(noteInput.safeParse({ timeZone, note: { date: task.date, text: " " } }).success).toBe(false);
  expect(listInput.safeParse({ from: task.date, to: task.date, timeZone, incompleteOnly: true, userId: "x" }).success).toBe(false);
  expect(() => taskDraft({ timeZone, tasks: Array.from({ length: 16 }, (_, i) =>
    ({ ...task, date: "2026-12-" + (10 + i) })) })).toThrow();
});

it("자정은 시각 생략과 구분하고 DST 공백과 중복 시각은 거부한다", () => {
  expect(taskDraft({ timeZone, tasks: [task, { ...task, time: "00:00" }] }).tasks)
    .toEqual([task, { ...task, time: "00:00", scheduledAt: "2026-12-30T15:00:00.000Z" }]);
  expect(() => draft("2026-03-08", "02:30")).toThrow();
  expect(() => draft("2026-11-01", "01:30")).toThrow();
  expect(draft("2026-03-08", "03:30").tasks[0].scheduledAt).toBe("2026-03-08T07:30:00.000Z");
});
