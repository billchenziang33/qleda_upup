import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { getLocalDateKey, getPersonalTaskCategory, getThreeWeekDates, getThreeWeekLabel, type PersonalTask } from "./personalTasks";

const weekdayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function PersonalCalendarPlanner({ weekStart, tasks, onWeekChange, onCreateForDate, onViewDate, onEditTask, onDeleteTask }: {
  weekStart: string;
  tasks: PersonalTask[];
  onWeekChange: (direction: -1 | 1 | "today") => void;
  onCreateForDate: (date: string) => void;
  onViewDate: (date: string) => void;
  onEditTask: (task: PersonalTask) => void;
  onDeleteTask: (task: PersonalTask) => void;
}) {
  const tasksByDate = new Map<string, PersonalTask[]>();
  tasks.forEach((task) => tasksByDate.set(task.date, [...(tasksByDate.get(task.date) ?? []), task]));
  const today = getLocalDateKey();
  const visibleDates = getThreeWeekDates(weekStart);

  return <section className="personal-calendar-card">
    <div className="personal-section-heading"><div><span>Personal Planner</span><h1>{getThreeWeekLabel(weekStart)}</h1></div><div className="personal-calendar-controls">
      <button className="icon-button" type="button" onClick={() => onWeekChange(-1)} aria-label="Previous week"><ChevronLeft size={18} /></button>
      <button className="personal-today-button" type="button" onClick={() => onWeekChange("today")}>Today</button>
      <button className="icon-button" type="button" onClick={() => onWeekChange(1)} aria-label="Next week"><ChevronRight size={18} /></button>
    </div></div>
    <div className="personal-calendar-weekdays">{weekdayLabels.map((label) => <span key={label}>{label}</span>)}</div>
    <div className="personal-calendar-grid">{visibleDates.map((date) => {
      const dayTasks = tasksByDate.get(date) ?? [];
      return <section key={date} className={`personal-calendar-day${date === today ? " is-today" : ""}`} onDoubleClick={() => onViewDate(date)} title="Double-click to view this day's tasks">
        <div className="personal-calendar-date" onDoubleClick={() => onViewDate(date)} title="Double-click the date to view this day's tasks"><span>{Number(date.slice(-2))}</span><button className="personal-calendar-add" type="button" onClick={(event) => { event.stopPropagation(); onCreateForDate(date); }} aria-label={`Create a task for ${date}`}><Plus size={14} /></button></div>
        <div className="personal-calendar-task-list">{dayTasks.map((task) => <div key={task.id} className="personal-calendar-task-row">
          <button type="button" className={`personal-calendar-task category-${getPersonalTaskCategory(task)} ${task.completed ? "is-complete" : ""}`} onClick={(event) => { event.stopPropagation(); onEditTask(task); }}>{task.title}</button>
          <button type="button" className="personal-calendar-delete" onClick={(event) => { event.stopPropagation(); onDeleteTask(task); }} aria-label={`Delete ${task.title}`} title="Delete task"><Trash2 size={12} /></button>
        </div>)}</div>
      </section>;
    })}</div>
  </section>;
}
