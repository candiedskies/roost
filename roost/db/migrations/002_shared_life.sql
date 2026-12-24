-- Preserve each generated charge's attribution when someone edits the bill.
ALTER TABLE bill_charges ADD COLUMN payer_user_id INTEGER REFERENCES users(id);
ALTER TABLE bill_charges ADD COLUMN bill_name TEXT;
UPDATE bill_charges SET
  payer_user_id = (SELECT payer_user_id FROM bills WHERE id = bill_id),
  bill_name = (SELECT name FROM bills WHERE id = bill_id);

-- The current assignee is the round-robin cursor. IDs are stable across departures.
ALTER TABLE chores ADD COLUMN rotating INTEGER NOT NULL DEFAULT 0 CHECK (rotating IN (0, 1));

CREATE TRIGGER cancel_stale_swaps AFTER UPDATE OF assigned_user_id, archived ON chores
WHEN OLD.assigned_user_id IS NOT NEW.assigned_user_id OR NEW.archived = 1
BEGIN
  UPDATE chore_swaps SET status = 'cancelled', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  WHERE chore_id = NEW.id AND status = 'proposed';
END;

CREATE TRIGGER transfer_departing_chores AFTER UPDATE OF left_at ON users
WHEN OLD.left_at IS NULL AND NEW.left_at IS NOT NULL
BEGIN
  UPDATE chores SET assigned_user_id = CASE WHEN rotating = 1 THEN COALESCE(
    (SELECT min(id) FROM users WHERE left_at IS NULL AND id > NEW.id),
    (SELECT min(id) FROM users WHERE left_at IS NULL)
  ) END, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  WHERE assigned_user_id = NEW.id AND archived = 0;
  UPDATE chore_swaps SET status = 'cancelled', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  WHERE status = 'proposed' AND NEW.id IN (from_user_id, to_user_id);
END;

ALTER TABLE journal_entries ADD COLUMN visibility TEXT NOT NULL DEFAULT 'shared'
  CHECK (visibility IN ('shared', 'private'));
ALTER TABLE memories ADD COLUMN photo_data TEXT;
ALTER TABLE together_ideas ADD COLUMN event_id INTEGER REFERENCES calendar_events(id) ON DELETE SET NULL;

-- Previously the last writer owned the single weekly note. Preserve it as their reply.
ALTER TABLE checkins RENAME TO old_checkins;
CREATE TABLE checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_start TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  challenge TEXT NOT NULL DEFAULT '',
  next_week TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (week_start, created_by)
);
INSERT INTO checkins (id, week_start, note, created_by, created_at, updated_at)
SELECT id, week_start, note, created_by, created_at, updated_at FROM old_checkins;
DROP TABLE old_checkins;
