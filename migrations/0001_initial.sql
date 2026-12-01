CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  increment INTEGER NOT NULL CHECK (increment BETWEEN 1 AND 100000),
  scale INTEGER NOT NULL CHECK (scale BETWEEN 1 AND 60),
  icon TEXT NOT NULL,
  position INTEGER NOT NULL
) STRICT;

CREATE TABLE goal_targets (
  goal_id TEXT NOT NULL REFERENCES goals(id),
  effective_week TEXT NOT NULL CHECK (strftime('%w', effective_week) IS '1'),
  target INTEGER NOT NULL CHECK (target BETWEEN 0 AND 100000),
  PRIMARY KEY (goal_id, effective_week)
) STRICT;

CREATE TABLE activity (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 100000),
  original_amount INTEGER NOT NULL CHECK (original_amount BETWEEN 1 AND 100000),
  activity_date TEXT NOT NULL CHECK (date(activity_date, '+0 days') IS activity_date),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE INDEX activity_by_date ON activity(activity_date, created_at) WHERE deleted_at IS NULL;

INSERT INTO goals VALUES
  ('applications', 'Targeted job applications', 'applications', 1, 1, 'briefcase', 10),
  ('interviews', 'Informational interviews', 'interviews', 1, 1, 'message', 20),
  ('workouts', 'Workout sessions', 'sessions', 1, 1, 'activity', 30),
  ('chinese', 'Chinese study', 'hours', 30, 60, 'book', 40),
  ('date', 'Date with Joann', 'dates', 1, 1, 'heart', 50);

INSERT INTO goal_targets VALUES
  ('applications', '1969-12-29', 7),
  ('interviews', '1969-12-29', 1),
  ('workouts', '1969-12-29', 3),
  ('chinese', '1969-12-29', 420),
  ('date', '1969-12-29', 1);
