"""Tests automatiques du schéma FAMIVERSE (phase 2).

Lancement :  python -I famiverse/db/tests/test_schema.py
Crée une base temporaire en mémoire, applique les migrations et vérifie les règles d'intégrité.
"""
import pathlib
import sqlite3
import sys

MIGRATIONS = pathlib.Path(__file__).resolve().parent.parent / "migrations"
results = []


def check(name, fn):
    try:
        fn()
        results.append((True, name, ""))
    except AssertionError as e:
        results.append((False, name, str(e)))
    except Exception as e:  # noqa: BLE001
        results.append((False, name, f"{type(e).__name__}: {e}"))


def expect_error(db, sql, params=(), contains=None):
    try:
        db.execute(sql, params)
    except sqlite3.DatabaseError as e:
        if contains:
            assert contains in str(e), f"erreur inattendue: {e}"
        return
    raise AssertionError("l'opération aurait dû être refusée")


def open_db():
    db = sqlite3.connect(":memory:", isolation_level=None)
    db.execute("PRAGMA foreign_keys = ON")
    for f in sorted(MIGRATIONS.glob("*.sql")):
        db.executescript(f.read_text(encoding="utf-8"))
    return db


db = open_db()
q = lambda sql, p=(): db.execute(sql, p).fetchone()  # noqa: E731

# --- jeu de données de test ---------------------------------------------
db.execute("INSERT INTO family(name) VALUES ('Famille Test')")
db.execute("INSERT INTO user(family_id, role, admin_level, first_name, pin_hash) VALUES (1,'parent','super_admin','Papa','$scrypt$test')")
db.execute("INSERT INTO user(family_id, role, first_name, birth_date, pin_hash) VALUES (1,'child','Lina','2018-05-10','$argon2id$a')")
db.execute("INSERT INTO user(family_id, role, first_name, birth_date, pin_hash) VALUES (1,'child','Adam','2015-02-01','$argon2id$b')")
PARENT, LINA, ADAM = 1, 2, 3


def t_seed_counts():
    assert q("SELECT count(*) FROM age_band")[0] == 5
    assert q("SELECT count(*) FROM level")[0] == 10
    assert q("SELECT xp_threshold FROM level WHERE number=10")[0] == 3200
    assert q("SELECT count(*) FROM mission_template")[0] == 21
    assert q("SELECT count(*) FROM reward")[0] == 20
    assert q("SELECT count(*) FROM badge")[0] == 21
    bad = q("SELECT count(*) FROM mission_template WHERE json_extract(title,'$.ar') IS NULL OR json_extract(title,'$.fr') IS NULL")[0]
    assert bad == 0, f"{bad} missions sans traduction"


def t_balance_created():
    assert q("SELECT count(*) FROM child_balance")[0] == 2, "un solde par enfant, aucun pour le parent"


def t_child_needs_birthdate():
    expect_error(db, "INSERT INTO user(family_id, role, first_name, pin_hash) VALUES (1,'child','X','h')")


def t_mission_flow():
    db.execute("""INSERT INTO task(family_id, kind, title, coins, xp, start_date, created_by)
                  VALUES (1,'mission','{"fr":"Faire son lit","ar":"ترتيب سريره"}',10,15,'2026-12-03',?)""", (PARENT,))
    tid = q("SELECT last_insert_rowid()")[0]
    db.execute("INSERT INTO task_assignee(task_id, child_id) VALUES (?,?),(?,?)", (tid, LINA, tid, ADAM))
    db.execute("""INSERT INTO occurrence(task_id, child_id, scheduled_date, title_snapshot, coins_planned, xp_planned)
                  VALUES (?,?,'2026-12-03','{"fr":"Faire son lit"}',10,15)""", (tid, LINA))
    oid = q("SELECT last_insert_rowid()")[0]
    # doublon même enfant / même jour refusé
    expect_error(db, """INSERT INTO occurrence(task_id, child_id, scheduled_date, title_snapshot, coins_planned, xp_planned)
                        VALUES (?,?,'2026-12-03','{}',10,15)""", (tid, LINA))
    # validation sans valeurs figées refusée
    expect_error(db, "UPDATE occurrence SET status='validated' WHERE id=?", (oid,))
    # validation correcte (transaction comme le fera le serveur)
    db.execute("BEGIN")
    db.execute("UPDATE occurrence SET status='validated', coins_awarded=10, xp_awarded=15, decided_by=?, decided_at='2026-12-03T18:00:00Z' WHERE id=?", (PARENT, oid))
    db.execute("INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,source_id,actor_id) VALUES (?,'coins','credit',10,'occurrence',?,?)", (LINA, oid, PARENT))
    db.execute("INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,source_id,actor_id) VALUES (?,'xp','credit',15,'occurrence',?,?)", (LINA, oid, PARENT))
    db.execute("COMMIT")
    assert q("SELECT xp_total, coins_balance FROM child_balance WHERE child_id=?", (LINA,)) == (15, 10)
    # double récompense de la même occurrence refusée
    expect_error(db, "INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,source_id) VALUES (?,'coins','credit',10,'occurrence',?)", (LINA, oid))
    # occurrence validée figée
    expect_error(db, "UPDATE occurrence SET coins_awarded=999 WHERE id=?", (oid,), "occurrence_validated_is_final")
    # modifier la tâche ne change pas l'historique
    db.execute("UPDATE task SET coins=50, xp=80 WHERE id=?", (tid,))
    assert q("SELECT coins_awarded, xp_awarded FROM occurrence WHERE id=?", (oid,)) == (10, 15)


def t_no_negative_balance():
    expect_error(db, "INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,actor_id,reason) VALUES (?,'coins','debit',11,'adjustment',?,'test')", (LINA, PARENT), "CHECK")
    assert q("SELECT coins_balance FROM child_balance WHERE child_id=?", (LINA,))[0] == 10
    expect_error(db, "INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,actor_id,reason) VALUES (?,'xp','debit',16,'adjustment',?,'test')", (LINA, PARENT), "CHECK")


def t_adjustment_requires_reason_and_parent():
    expect_error(db, "INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,actor_id) VALUES (?,'coins','credit',5,'adjustment',?)", (ADAM, PARENT))
    expect_error(db, "INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,reason) VALUES (?,'coins','credit',5,'adjustment','bonus')", (ADAM,))
    db.execute("INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,actor_id,reason) VALUES (?,'coins','credit',120,'adjustment',?,'Aide exceptionnelle')", (ADAM, PARENT))
    assert q("SELECT coins_balance, coins_earned_total FROM child_balance WHERE child_id=?", (ADAM,)) == (120, 120)


def t_ledger_append_only():
    expect_error(db, "UPDATE ledger_entry SET amount=1000 WHERE id=1", contains="ledger_is_append_only")
    expect_error(db, "DELETE FROM ledger_entry WHERE id=1", contains="ledger_is_append_only")
    expect_error(db, "INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type) VALUES (?,'coins','debit',1,'correction')", (LINA,))


def t_reward_flow():
    rid = q("SELECT id FROM reward WHERE cost_coins=100")[0]  # Inviter un ami
    db.execute("INSERT INTO reward_request(reward_id, child_id, title_snapshot, cost_snapshot) VALUES (?,?,'{}',100)", (rid, ADAM))
    req = q("SELECT last_insert_rowid()")[0]
    assert q("SELECT coins_balance FROM child_balance WHERE child_id=?", (ADAM,))[0] == 120, "pas de débit avant acceptation"
    expect_error(db, "UPDATE reward_request SET status='accepted' WHERE id=?", (req,))  # pas de débit associé
    db.execute("BEGIN")
    db.execute("INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,source_id,actor_id) VALUES (?,'coins','debit',100,'reward_request',?,?)", (ADAM, req, PARENT))
    le = q("SELECT last_insert_rowid()")[0]
    db.execute("UPDATE reward_request SET status='accepted', ledger_entry_id=?, decided_by=? WHERE id=?", (le, PARENT, req))
    db.execute("COMMIT")
    assert q("SELECT coins_balance, coins_earned_total FROM child_balance WHERE child_id=?", (ADAM,)) == (20, 120)
    expect_error(db, "UPDATE reward_request SET status='refused' WHERE id=?", (req,), "reward_request_is_final")
    # demande trop chère : le débit échoue et rien ne change (transaction annulée)
    db.execute("INSERT INTO reward_request(reward_id, child_id, title_snapshot, cost_snapshot) VALUES (?,?,'{}',100)", (rid, ADAM))
    req2 = q("SELECT last_insert_rowid()")[0]
    db.execute("BEGIN")
    try:
        db.execute("INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,source_id,actor_id) VALUES (?,'coins','debit',100,'reward_request',?,?)", (ADAM, req2, PARENT))
        raise AssertionError("débit au-delà du solde accepté")
    except sqlite3.IntegrityError:
        db.execute("ROLLBACK")
    assert q("SELECT coins_balance FROM child_balance WHERE child_id=?", (ADAM,))[0] == 20
    assert q("SELECT status FROM reward_request WHERE id=?", (req2,))[0] == "pending"


def t_level_computation():
    db.execute("INSERT INTO ledger_entry(child_id,currency,direction,amount,source_type,actor_id,reason) VALUES (?,'xp','credit',240,'adjustment',?,'test')", (LINA, PARENT))
    xp = q("SELECT xp_total FROM child_balance WHERE child_id=?", (LINA,))[0]
    lvl = q("SELECT number FROM level WHERE xp_threshold <= ? ORDER BY xp_threshold DESC LIMIT 1", (xp,))[0]
    assert (xp, lvl) == (255, 3), f"xp={xp} niveau={lvl}"


def t_badges_unique_per_year():
    b = q("SELECT id FROM badge WHERE code='first_mission'")[0]
    db.execute("INSERT INTO child_badge(child_id,badge_id) VALUES (?,?)", (LINA, b))
    expect_error(db, "INSERT INTO child_badge(child_id,badge_id) VALUES (?,?)", (LINA, b))
    bd = q("SELECT id FROM badge WHERE code='birthday'")[0]
    db.execute("INSERT INTO child_badge(child_id,badge_id,context_year) VALUES (?,?,2026),(?,?,2027)", (LINA, bd, LINA, bd))


def t_archive_keeps_history():
    expect_error(db, "DELETE FROM user WHERE id=?", (LINA,), "user_archive_instead_of_delete")
    expect_error(db, "UPDATE user SET status='archived' WHERE id=?", (LINA,))  # date d'archivage obligatoire
    db.execute("UPDATE user SET status='archived', archived_at='2026-12-03T20:00:00Z' WHERE id=?", (LINA,))
    assert q("SELECT count(*) FROM ledger_entry WHERE child_id=?", (LINA,))[0] == 3
    assert q("SELECT xp_total FROM child_balance WHERE child_id=?", (LINA,))[0] == 255


def t_audit_append_only():
    db.execute("INSERT INTO audit_log(family_id, actor_id, action) VALUES (1,1,'test')")
    expect_error(db, "DELETE FROM audit_log", contains="audit_log_is_append_only")


def t_foreign_keys():
    expect_error(db, "INSERT INTO task_assignee(task_id, child_id) VALUES (9999, 2)", contains="FOREIGN KEY")


def t_auto_print_disabled_by_default():
    assert q("SELECT enabled FROM scheduled_job WHERE code='auto_print'")[0] == 0


def t_parent_roles():
    expect_error(db, "INSERT INTO user(family_id, role, first_name, pin_hash) VALUES (1,'parent','SansNiveau','h')", contains="user_admin_level_invalid")
    expect_error(db, "INSERT INTO user(family_id, role, admin_level, first_name, birth_date, pin_hash) VALUES (1,'child','admin','X','2018-01-01','h')", contains="user_admin_level_invalid")
    # le seul super administrateur ne peut être ni rétrogradé ni désactivé
    expect_error(db, "UPDATE user SET admin_level='admin' WHERE id=?", (PARENT,), "last_super_admin")
    expect_error(db, "UPDATE user SET status='disabled' WHERE id=?", (PARENT,), "last_super_admin")
    db.execute("INSERT INTO user(family_id, role, admin_level, first_name, pin_hash) VALUES (1,'parent','admin','Maman','h')")


def t_integrity():
    assert q("PRAGMA integrity_check")[0] == "ok"
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []


for name, fn in list(globals().items()):
    if name.startswith("t_") and callable(fn):
        check(name[2:], fn)

for ok, name, msg in results:
    print(("OK    " if ok else "ÉCHEC ") + name + (f"  -> {msg}" if msg else ""))
failed = sum(1 for r in results if not r[0])
print(f"\n{len(results) - failed}/{len(results)} tests réussis (SQLite {sqlite3.sqlite_version})")
sys.exit(1 if failed else 0)
