/**
 * What a task row shows in a list.
 *
 * The Add Activity form (components/tasks/task-form.tsx) writes the text the user
 * typed into `description` and sets `title` to null — see the comment there. Tasks
 * that predate that change, and seeded ones, carry `title` instead. A list that
 * reads only one of the two shows a blank row for half the tasks in the table,
 * which is what /tasks did until this helper existed. Read both, in the same
 * order the lead/deal Timeline uses, so every surface agrees.
 */

export interface TaskRowLike {
  title?: string | null;
  description?: string | null;
  activity_type?: string | null;
  contact?: { id?: string; name?: string | null; company?: string | null; phone?: string | null } | null;
  deal?: { id?: string; title?: string | null } | null;
  lead?: { id?: string; name?: string | null } | null;
}

/** The text to print in a task list's Title column. Never empty. */
export function taskRowLabel(task: TaskRowLike): string {
  const text = task.description?.trim() || task.title?.trim() || task.activity_type?.trim();
  return text || "No description";
}

export interface TaskRowLink {
  kind: "contact" | "deal" | "lead";
  label: string;
  href: string;
}

/**
 * The records a task is linked to. The form offers Customer, Deal AND Lead, so a
 * list that renders only the first two shows "-" on a task that is plainly linked.
 */
export function taskRowLinks(task: TaskRowLike, customerLabel: (c: NonNullable<TaskRowLike["contact"]>) => string): TaskRowLink[] {
  const links: TaskRowLink[] = [];
  if (task.contact) {
    links.push({ kind: "contact", label: customerLabel(task.contact), href: `/contacts/${task.contact.id ?? ""}` });
  }
  if (task.deal) {
    links.push({ kind: "deal", label: task.deal.title?.trim() || "Deal", href: `/deals/${task.deal.id ?? ""}` });
  }
  if (task.lead) {
    links.push({ kind: "lead", label: task.lead.name?.trim() || "Lead", href: `/leads/${task.lead.id ?? ""}` });
  }
  return links;
}
