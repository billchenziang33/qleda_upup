import { createPersonalTestSubtask, deletePersonalTestSubtask, getPersonalTestSubtasks, getPersonalTestSubtasksBatch, updatePersonalTestSubtask } from "./api";
import type { PersonalTestSubtask } from "./personalTasks";
import type { PersonalCalendarOwnerId } from "./personalCalendarOwners";

export type TestSubtask = PersonalTestSubtask;

export function loadTestSubtasks(testTaskId: string, ownerId: PersonalCalendarOwnerId = "bill") {
  return getPersonalTestSubtasks(testTaskId, ownerId);
}

export function loadTestSubtasksBatch(testTaskIds: string[], ownerId: PersonalCalendarOwnerId = "bill") {
  return getPersonalTestSubtasksBatch(testTaskIds, ownerId);
}

export function createTestSubtask(testTaskId: string, title: string, date: string, ownerId: PersonalCalendarOwnerId = "bill") {
  return createPersonalTestSubtask({ testTaskId, title, date }, ownerId);
}

export function updateTestSubtask(subtaskId: string, input: { title?: string; completed?: boolean; date?: string }, ownerId: PersonalCalendarOwnerId = "bill") {
  return updatePersonalTestSubtask(subtaskId, input, ownerId);
}

export function deleteTestSubtask(subtaskId: string, ownerId: PersonalCalendarOwnerId = "bill") {
  return deletePersonalTestSubtask(subtaskId, ownerId);
}
