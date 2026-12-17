-- 0032 : une validation faite par erreur peut être annulée (7 jours). La mission revient « en attente » et peut être
-- validée à nouveau : une occurrence peut donc avoir plusieurs crédits, dont les anciens sont annulés par un mouvement
-- correctif. La règle « un seul crédit à la fois » est vérifiée par le serveur (statut de la mission).
DROP INDEX IF EXISTS uq_ledger_occurrence;
CREATE INDEX IF NOT EXISTS idx_ledger_source ON ledger_entry(source_type, source_id);

-- Une occurrence validée reste figée, sauf l'annulation de la validation : retour « en attente » (submitted),
-- valeurs gagnées effacées, tout le reste inchangé.
DROP TRIGGER trg_occurrence_validated_frozen;
CREATE TRIGGER trg_occurrence_validated_frozen
BEFORE UPDATE ON occurrence
WHEN OLD.status = 'validated' AND NOT (
  NEW.status = 'submitted' AND NEW.coins_awarded IS NULL AND NEW.xp_awarded IS NULL
  AND NEW.child_id = OLD.child_id AND NEW.task_id = OLD.task_id AND NEW.scheduled_date = OLD.scheduled_date
  AND NEW.title_snapshot = OLD.title_snapshot AND NEW.coins_planned = OLD.coins_planned AND NEW.xp_planned = OLD.xp_planned
)
BEGIN
  SELECT RAISE(ABORT, 'occurrence_validated_is_final');
END;
