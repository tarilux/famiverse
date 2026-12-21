-- 0038 : pause partielle (décision de Papa du 21 déc. 2026, pour des examens).
-- Une pause peut garder certaines missions ou habitudes : celles listées ici continuent pendant la pause.
-- Une pause sans aucune ligne ici reste une pause totale (comme avant).
CREATE TABLE pause_keep (
  pause_id INTEGER NOT NULL REFERENCES pause(id) ON DELETE CASCADE,
  task_id  INTEGER NOT NULL REFERENCES task(id),
  PRIMARY KEY (pause_id, task_id)
);
CREATE INDEX idx_pause_keep_task ON pause_keep(task_id);
