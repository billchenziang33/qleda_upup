import { ArrowLeft, Check, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { deletePersonalTask, getLocalDateKey, getPersonalTaskCategory, loadUpcomingTestTasks, type PersonalTask } from "./personalTasks";
import { createTestSubtask, deleteTestSubtask, loadTestSubtasksBatch, updateTestSubtask, type TestSubtask } from "./testSubtasks";
import type { PersonalCalendarOwnerId } from "./personalCalendarOwners";

function termLabel(date: string) {
  const month = Number(date.slice(5, 7));
  const term = month <= 4 ? "Winter" : month <= 8 ? "Summer" : "Fall";
  return `${term} ${date.slice(0, 4)}`;
}

type SubtasksByTest = Record<string, TestSubtask[]>;

export function TestSchedulePage({ onBack, ownerId, ownerName }: { onBack: () => void; ownerId: PersonalCalendarOwnerId; ownerName: string }) {
  const [calendarTasks, setCalendarTasks] = useState<PersonalTask[]>([]);
  const [visibleFrom, setVisibleFrom] = useState(() => getLocalDateKey());
  const [subtasks, setSubtasks] = useState<SubtasksByTest>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [addingForTest, setAddingForTest] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [newSubtaskDate, setNewSubtaskDate] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<PersonalTask | null>(null);
  const [isDeletingTask, setIsDeletingTask] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setIsLoading(true);
      setError("");
      try {
        const today = getLocalDateKey();
        const semesterTasks = await loadUpcomingTestTasks(today, ownerId);
        if (cancelled) return;
        const uniqueTasks = new Map<string, PersonalTask>();
        semesterTasks.forEach((task) => {
          if (!task.isPriority && task.date >= today && getPersonalTaskCategory(task) === "test") uniqueTasks.set(task.id, task);
        });
        const tests = [...uniqueTasks.values()].sort((left, right) => left.date.localeCompare(right.date) || left.title.localeCompare(right.title));
        const loadedSubtasks = tests.length ? await loadTestSubtasksBatch(tests.map((test) => test.id), ownerId) : {};
        if (cancelled) return;
        setCalendarTasks(tests);
        setSubtasks(loadedSubtasks);
      } catch {
        if (!cancelled) setError("Test Schedule could not be loaded. Please try again.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [ownerId]);

  useEffect(() => {
    let timer: number;
    function updateDay() {
      window.clearTimeout(timer);
      const now = new Date();
      setVisibleFrom(getLocalDateKey(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(updateDay, midnight.getTime() - now.getTime());
    }
    updateDay();
    document.addEventListener("visibilitychange", updateDay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", updateDay);
    };
  }, []);

  const visibleTests = useMemo(() => calendarTasks.filter(task => task.date >= visibleFrom), [calendarTasks, visibleFrom]);
  const firstTerm = termLabel(visibleTests[0]?.date ?? visibleFrom);
  const lastTerm = termLabel(visibleTests.at(-1)?.date ?? visibleFrom);
  const pendingCount = visibleTests.filter(task => !task.completed).length;

  async function submitSubtask(testTaskId: string) {
    const title = newSubtaskTitle.trim();
    if (!title || !newSubtaskDate) return;
    setIsSaving(true);
    setError("");
    try {
      const saved = await createTestSubtask(testTaskId, title, newSubtaskDate, ownerId);
      setSubtasks((current) => ({ ...current, [testTaskId]: [...(current[testTaskId] ?? []), saved] }));
      setNewSubtaskTitle("");
      setNewSubtaskDate("");
      setAddingForTest(null);
    } catch {
      setError("The subtask could not be saved.");
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleSubtask(testTaskId: string, subtask: TestSubtask) {
    const previous = subtasks[testTaskId] ?? [];
    const next = { ...subtask, completed: !subtask.completed };
    setSubtasks((current) => ({ ...current, [testTaskId]: previous.map((item) => item.id === subtask.id ? next : item) }));
    try {
      const saved = await updateTestSubtask(subtask.id, { completed: next.completed }, ownerId);
      setSubtasks((current) => ({ ...current, [testTaskId]: (current[testTaskId] ?? []).map((item) => item.id === saved.id ? saved : item) }));
    } catch {
      setSubtasks((current) => ({ ...current, [testTaskId]: previous }));
      setError("The subtask completion could not be updated.");
    }
  }

  async function removeSubtask(testTaskId: string, subtask: TestSubtask) {
    const previous = subtasks[testTaskId] ?? [];
    setSubtasks((current) => ({ ...current, [testTaskId]: previous.filter((item) => item.id !== subtask.id) }));
    try {
      await deleteTestSubtask(subtask.id, ownerId);
    } catch {
      setSubtasks((current) => ({ ...current, [testTaskId]: previous }));
      setError("The subtask could not be deleted.");
    }
  }

  async function confirmDeleteTask() {
    if (!deleteCandidate || isDeletingTask) return;

    const task = deleteCandidate;
    const previousTasks = calendarTasks;
    setIsDeletingTask(true);
    setCalendarTasks((current) => current.filter((item) => item.id !== task.id));

    try {
      await deletePersonalTask(task.id, ownerId);
      setSubtasks((current) => {
        const next = { ...current };
        delete next[task.id];
        return next;
      });
      setDeleteCandidate(null);
    } catch {
      setCalendarTasks(previousTasks);
      setError("The test task could not be deleted. The calendar task was restored.");
    } finally {
      setIsDeletingTask(false);
    }
  }

  return <main className="test-schedule-shell">
    <header className="test-schedule-header">
      <button type="button" className="portal-return-button" onClick={onBack}><ArrowLeft size={16} />Back to Personal Workspace</button>
      <div><span>{ownerName} · Personal Test Planner</span><h1>Test Schedule</h1><p>{firstTerm === lastTerm ? firstTerm : `${firstTerm} / ${lastTerm}`} · {pendingCount} test{pendingCount === 1 ? "" : "s"} to review</p></div>
    </header>
    {error ? <p className="personal-workspace-error">{error}</p> : null}
    {isLoading ? <p className="personal-workspace-loading">Loading Test Schedule...</p> : null}
    {!isLoading && visibleTests.length === 0 ? <section className="test-schedule-empty"><h2>No Test tasks yet</h2><p>Add a calendar task with category Test to see it here.</p></section> : null}
    <section className="test-schedule-list">
      {visibleTests.map((testTask) => <article key={testTask.id} className={`test-schedule-card${testTask.completed ? " is-complete" : ""}`}>
        <div className="test-schedule-card-heading">
          <div><span className="test-schedule-category">Test</span><h2>{testTask.title}</h2><time>{testTask.date}</time></div>
          <div className="test-schedule-card-actions">
            <span className="test-schedule-status">{testTask.completed ? "Completed" : "Upcoming"}</span>
            <button type="button" className="delete-test-task" aria-label={`Delete test task ${testTask.title}`} title="Delete test task" onClick={() => setDeleteCandidate(testTask)}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        {testTask.description ? <p className="test-schedule-description">{testTask.description}</p> : null}
        <div className="test-subtask-list">
          {(subtasks[testTask.id] ?? []).map((subtask) => <div key={subtask.id} className={`test-subtask-row${subtask.completed ? " is-complete" : ""}`}>
            <button type="button" className="test-subtask-check" onClick={() => void toggleSubtask(testTask.id, subtask)} aria-label={`${subtask.completed ? "Mark incomplete" : "Mark complete"}: ${subtask.title}`}>{subtask.completed ? <Check size={15} /> : null}</button>
            <span>{subtask.title}</span>
            {subtask.date ? <time>{subtask.date}</time> : null}
            <button type="button" className="test-subtask-delete" onClick={() => void removeSubtask(testTask.id, subtask)} aria-label={`Delete subtask ${subtask.title}`}><Trash2 size={14} /></button>
          </div>)}
        </div>
        {addingForTest === testTask.id ? <div className="test-subtask-add-form">
          <input autoFocus aria-label="Subtask title" value={newSubtaskTitle} placeholder="Add a preparation task" onChange={(event) => setNewSubtaskTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void submitSubtask(testTask.id); } }} />
          <input type="date" value={newSubtaskDate} aria-label="Subtask date" onChange={(event) => setNewSubtaskDate(event.target.value)} />
          <button type="button" className="submit-button test-subtask-save" onClick={() => void submitSubtask(testTask.id)} disabled={isSaving || !newSubtaskTitle.trim() || !newSubtaskDate}>Save</button>
          <button type="button" className="test-subtask-cancel" onClick={() => { setAddingForTest(null); setNewSubtaskTitle(""); setNewSubtaskDate(""); }} aria-label="Cancel add subtask"><X size={16} /></button>
        </div> : <button type="button" className="test-subtask-add-button" onClick={() => { setAddingForTest(testTask.id); setNewSubtaskTitle(""); setNewSubtaskDate(""); }}><Plus size={15} />Add subtask</button>}
      </article>)}
    </section>
    {deleteCandidate ? <div className="modal-backdrop" role="presentation" onClick={() => !isDeletingTask && setDeleteCandidate(null)}>
      <div className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="test-task-delete-title" onClick={(event) => event.stopPropagation()}>
        <div className="form-header">
          <div><p className="eyebrow">Delete Test Task</p><h2 id="test-task-delete-title">Confirm delete this test task?</h2></div>
          <button type="button" className="icon-button" aria-label="Close delete confirmation" onClick={() => !isDeletingTask && setDeleteCandidate(null)} disabled={isDeletingTask}><X size={18} aria-hidden="true" /></button>
        </div>
        <p className="confirm-dialog-message">“{deleteCandidate.title}” will be removed from Test Schedule and the calendar.</p>
        {error ? <p className="form-error">{error}</p> : null}
        <div className="confirm-actions">
          <button type="button" className="ghost-action" onClick={() => setDeleteCandidate(null)} disabled={isDeletingTask}>Cancel</button>
          <button type="button" className="danger-action" onClick={() => void confirmDeleteTask()} disabled={isDeletingTask}>{isDeletingTask ? "Deleting..." : "Confirm delete"}</button>
        </div>
      </div>
    </div> : null}
  </main>;
}
