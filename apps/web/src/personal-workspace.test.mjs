import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("./", import.meta.url);
const [page, calendar, priority, editor, styles, hero, app, schedule, subtasks, owners] = await Promise.all([
  readFile(new URL("./PersonalWorkspacePage.tsx", root), "utf8"),
  readFile(new URL("./PersonalCalendarPlanner.tsx", root), "utf8"),
  readFile(new URL("./PriorityTodoPanel.tsx", root), "utf8"),
  readFile(new URL("./PersonalTaskEditor.tsx", root), "utf8"),
  readFile(new URL("./styles.css", root), "utf8"),
  readFile(new URL("./CurtainBrandHero.tsx", root), "utf8"),
  readFile(new URL("./App.tsx", root), "utf8"),
  readFile(new URL("./TestSchedulePage.tsx", root), "utf8"),
  readFile(new URL("./testSubtasks.ts", root), "utf8"),
  readFile(new URL("./personalCalendarOwners.ts", root), "utf8")
]);

test("personal workspace keeps calendar, priorities, and responsive styling separate", () => {
  assert.match(page, /PersonalCalendarPlanner/);
  assert.match(page, /PriorityTodoPanel/);
  assert.match(calendar, /personal-calendar-day/);
  assert.match(calendar, /onDeleteTask/);
  assert.match(calendar, /personal-calendar-delete/);
  assert.match(calendar, /onViewDate/);
  assert.match(calendar, /onDoubleClick/);
  assert.match(calendar, /getThreeWeekDates/);
  assert.match(calendar, /dayTasks\.map/);
  assert.match(priority, /priority-todo-panel/);
  assert.match(priority, /onCreateTask/);
  assert.match(priority, /Add task/);
  assert.match(page, /getPersonalWorkspace/);
  assert.match(page, /setCalendarTasks\(calendar\)/);
  assert.match(page, /setPriorityTasks\(priority\)/);
  assert.match(page, /点击以刷新 Task/);
  assert.match(page, /refresh\(weekStart\)/);
  assert.match(styles, /\.personal-refresh-button/);
  assert.match(page, /isPriority/);
  assert.match(page, /deleteCandidate/);
  assert.match(page, /确认删除这个任务/);
  assert.match(page, /confirmDelete/);
  assert.match(page, /dayDetailsDate/);
  assert.match(page, /personal-day-details/);
  assert.match(page, /onClick=\{\(\) => requestDelete\(task\)\}/);
  assert.match(page, /personal-day-details-delete/);
  assert.match(page, /personal-day-details-check/);
  assert.match(page, /toggleTask\(task\)/);
  assert.match(calendar, /category-\$\{getPersonalTaskCategory\(task\)\}/);
  assert.match(editor, /categoryOptions/);
  assert.match(editor, /Category/);
  assert.match(page, /categoryLabels/);
  assert.match(styles, /category-homework/);
  assert.match(styles, /category-test/);
  assert.match(styles, /category-extracurricular/);
  assert.match(styles, /\.personal-day-details-check/);
  assert.match(priority, /No priority tasks yet/);
  assert.match(page, /openCreate\("", true\)/);
  assert.match(editor, /date: task\?\.date \?\? date/);
  assert.match(editor, /PersonalTaskEditor/);
  assert.match(styles, /\.personal-workspace-grid/);
  assert.match(styles, /grid-template-rows: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@media \(max-width: 980px\)/);
  assert.match(page, /TestSchedulePage/);
  assert.match(page, /view=test-schedule/);
  assert.match(page, /Test Schedule/);
  assert.match(page, /ownerId/);
  assert.match(page, /ownerName/);
  assert.match(schedule, /loadUpcomingTestTasks\(today, ownerId\)/);
  assert.doesNotMatch(schedule, /Fall 2026|const semesterMonths/);
  assert.match(schedule, /getPersonalTaskCategory\(task\) === "test"/);
  assert.match(schedule, /Add subtask/);
  assert.match(schedule, /test-subtask-save/);
  assert.match(schedule, /test-subtask-cancel/);
  assert.match(schedule, /toggleSubtask/);
  assert.match(schedule, /deleteTestSubtask/);
  assert.match(schedule, /deletePersonalTask/);
  assert.match(schedule, /delete-test-task/);
  assert.match(schedule, /Confirm delete/);
  assert.match(subtasks, /loadTestSubtasksBatch/);
  assert.match(schedule, /loadTestSubtasksBatch\(tests\.map\(\(test\) => test\.id\), ownerId\)/);
  assert.match(page, /if \(!isTestScheduleView\) void refresh\(weekStart\)/);
  assert.match(owners, /id: "bill", name: "Bill"/);
  assert.doesNotMatch(owners, /Kevin|Lan|Monica/);
  assert.match(owners, /\?\? personalCalendarOwners\[0\]/);
  assert.doesNotMatch(app, /PersonalCalendarSelector|owner-selector/);
  assert.doesNotMatch(app, /VITE_BILL_CALENDAR_PASSWORD/);
  assert.doesNotMatch(styles, /personal-owner-selector|personal-owner-password/);
});

test("winter long press uses the five-second calendar threshold without removing wind controls", async () => {
  assert.match(hero, /onSecretLongPress/);
  const motion = await readFile(new URL("./winterSceneMotion.ts", root), "utf8");
  assert.match(motion, /export const WINTER_CALENDAR_LONG_PRESS_MS = 5000;/);
  assert.match(hero, /secretLongPressTimerRef\.current = window\.setTimeout\([\s\S]+?, WINTER_CALENDAR_LONG_PRESS_MS\)/);
  assert.match(hero, /onPointerUp/);
  assert.match(hero, /onPointerLeave/);
  assert.match(hero, /onPointerCancel/);
  assert.match(hero, /setFanPressed\(true\)/);
  assert.match(hero, /setFanPressed\(false\)/);
  assert.equal((app.match(/onSecretLongPress=\{openBillCalendar\}/g) ?? []).length, 2);
  assert.match(app, /\?personal=1&owner=bill/);
});

test("calendar refresh uses one bounded date read and keeps the legacy month API", async () => {
  const api = await readFile(new URL("./api.ts", root), "utf8");
  const tasks = await readFile(new URL("./personalTasks.ts", root), "utf8");
  assert.match(api, /getPersonalTasksInRange\(startDate: string, endDate: string/);
  assert.match(api, /getPersonalTasks\(month\?: string, scope/);
  assert.match(tasks, /loadCalendarTasksInRange\(startDate: string, endDate: string/);
  assert.match(page, /getPersonalWorkspace\(dates\[0\], dates\[dates\.length - 1\]/);
  assert.doesNotMatch(page, /getMonthKeysForDates\(getThreeWeekDates/);
});

test("manual task refresh shows a transient success or failure indicator beside the button", () => {
  assert.match(page, /refresh\(weekStart, true\)/);
  assert.match(page, /setRefreshResult\("success"\)/);
  assert.match(page, /setRefreshResult\("failure"\)/);
  assert.match(page, /personal-refresh-result/);
  assert.match(page, /Check size=\{18\}/);
  assert.match(page, /<X size=\{18\}/);
  assert.match(page, /setTimeout\([\s\S]*?10000\)/);
  assert.match(styles, /\.personal-refresh-result\.is-success/);
  assert.match(styles, /\.personal-refresh-result\.is-failure/);
});

test("Test Schedule subtasks require a date and send it with the selected calendar owner", async () => {
  const api = await readFile(new URL("./api.ts", root), "utf8");
  assert.match(schedule, /newSubtaskDate/);
  assert.match(schedule, /type="date"/);
  assert.match(schedule, /disabled=\{isSaving \|\| !newSubtaskTitle\.trim\(\) \|\| !newSubtaskDate\}/);
  assert.match(schedule, /createTestSubtask\(testTaskId, title, newSubtaskDate, ownerId\)/);
  assert.match(schedule, /subtask\.date \? <time>/);
  assert.match(api, /createPersonalTestSubtask\(input: \{ testTaskId: string; title: string; date: string \}/);
  assert.match(api, /JSON\.stringify\(\{ \.\.\.input, owner: ownerId \}\)/);
});

test("Test Schedule batches subtask reads and skips unused workspace reads", async () => {
  const api = await readFile(new URL("./api.ts", root), "utf8");
  assert.match(api, /getPersonalTestSubtasksBatch\(testTaskIds: string\[\]/);
  assert.match(api, /new URLSearchParams\(\{ testTaskIds: testTaskIds\.slice\(i, i \+ 100\)\.join\(","\), owner: ownerId \}\)/);
  assert.match(schedule, /loadTestSubtasksBatch\(tests\.map\(\(test\) => test\.id\), ownerId\)/);
  assert.doesNotMatch(schedule, /Promise\.all\(tests\.map/);
  assert.match(page, /if \(!isTestScheduleView\) void refresh\(weekStart\)/);
});
