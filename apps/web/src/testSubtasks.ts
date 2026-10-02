import { createPersonalTestSubtask, deletePersonalTestSubtask, getPersonalTestSubtasks, updatePersonalTestSubtask } from "./api";
import type { PersonalTestSubtask } from "./personalTasks";
import type { PersonalCalendarOwnerId } from "./personalCalendarOwners";

export type TestSubtask = PersonalTestSubtask;

export function loadTestSubtasks(testTaskId: string, ownerId: PersonalCalendarOwnerId = "bill") {
  return getPersonalTestSubtasks(testTaskId, ownerId);
}

export function createTestSubtask(testTaskId: string, title: string, ownerId: PersonalCalendarOwnerId = "bill") {
  return createPersonalTestSubtask({ testTaskId, title }, ownerId);
}

export function updateTestSubtask(subtaskId: string, input: { title?: string; completed?: boolean }, ownerId: PersonalCalendarOwnerId = "bill") {
  return updatePersonalTestSubtask(subtaskId, input, ownerId);
}

export function deleteTestSubtask(subtaskId: string, ownerId: PersonalCalendarOwnerId = "bill") {
  return deletePersonalTestSubtask(subtaskId, ownerId);
}
