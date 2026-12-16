-- 0004 : le total « pièces gagnées depuis le début » tient compte des ajustements annulés.
-- Annuler un ajout de pièces (mouvement correctif) retire aussi ces pièces du total gagné.

DROP TRIGGER trg_ledger_apply;

CREATE TRIGGER trg_ledger_apply
AFTER INSERT ON ledger_entry
BEGIN
  UPDATE child_balance SET
    xp_total = xp_total + CASE WHEN NEW.currency = 'xp'
                 THEN (CASE NEW.direction WHEN 'credit' THEN NEW.amount ELSE -NEW.amount END) ELSE 0 END,
    coins_balance = coins_balance + CASE WHEN NEW.currency = 'coins'
                 THEN (CASE NEW.direction WHEN 'credit' THEN NEW.amount ELSE -NEW.amount END) ELSE 0 END,
    coins_earned_total = coins_earned_total
      + CASE WHEN NEW.currency = 'coins' AND NEW.direction = 'credit'
               AND NEW.source_type IN ('occurrence','adjustment','badge') THEN NEW.amount ELSE 0 END
      - CASE WHEN NEW.currency = 'coins' AND NEW.direction = 'debit' AND NEW.source_type = 'correction'
               AND (SELECT c.direction = 'credit' AND c.source_type IN ('occurrence','adjustment','badge')
                    FROM ledger_entry c WHERE c.id = NEW.corrects_entry_id) THEN NEW.amount ELSE 0 END,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
  WHERE child_id = NEW.child_id;
  SELECT RAISE(ABORT, 'ledger_child_without_balance') WHERE changes() = 0;
END;

-- Recalcul des totaux existants à partir du registre (source de vérité).
UPDATE child_balance SET coins_earned_total = (
  SELECT COALESCE(SUM(CASE
           WHEN l.direction = 'credit' AND l.source_type IN ('occurrence','adjustment','badge') THEN l.amount
           WHEN l.direction = 'debit' AND l.source_type = 'correction'
                AND EXISTS (SELECT 1 FROM ledger_entry c WHERE c.id = l.corrects_entry_id AND c.direction = 'credit'
                            AND c.source_type IN ('occurrence','adjustment','badge')) THEN -l.amount
           ELSE 0 END), 0)
  FROM ledger_entry l WHERE l.child_id = child_balance.child_id AND l.currency = 'coins');
