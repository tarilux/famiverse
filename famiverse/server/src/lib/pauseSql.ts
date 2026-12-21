/**
 * Condition SQL : une pause couvre cet enfant, ce jour et cette tâche.
 * Pause partielle (0038, décision de Papa du 21 déc. 2026) : les tâches listées dans pause_keep continuent pendant la pause.
 */
export function pauseCoversSql(child: string, date: string, task: string): string {
  return `EXISTS (SELECT 1 FROM pause p JOIN pause_child pc ON pc.pause_id = p.id
    WHERE pc.child_id = ${child} AND ${date} BETWEEN p.date_from AND p.date_to
      AND NOT EXISTS (SELECT 1 FROM pause_keep k WHERE k.pause_id = p.id AND k.task_id = ${task}))`;
}
