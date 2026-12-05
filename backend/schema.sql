-- Cloudflare D1 (SQLite) schema for Mid-Day Meal Manager.
-- Every data table carries school_id; the API adds it to every read and write
-- from the signed-in user's membership, so schools never see each other's data.
-- Apply with: wrangler d1 execute <db> --remote --file backend/schema.sql

CREATE TABLE IF NOT EXISTS schools (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT -- last sign-in or session refresh (about hourly while the app is open)
);

-- One school per user account.
CREATE TABLE IF NOT EXISTS memberships (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memberships_school ON memberships (school_id);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens (user_id);

CREATE TABLE IF NOT EXISTS settings (
  school_id TEXT PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
  school_name TEXT NOT NULL DEFAULT 'Government School',
  academic_year TEXT NOT NULL DEFAULT '2026-2027',
  logo_url TEXT,
  rice_per_student_g REAL NOT NULL DEFAULT 100,
  dal_per_student_g REAL NOT NULL DEFAULT 20,
  veg_per_student_g REAL NOT NULL DEFAULT 50,
  budget_per_student REAL NOT NULL DEFAULT 6.78,
  masala_per_student REAL NOT NULL DEFAULT 1.20,
  fuel_per_student REAL NOT NULL DEFAULT 1.00,
  rice_per_student_g_upper REAL NOT NULL DEFAULT 150,
  dal_per_student_g_upper REAL NOT NULL DEFAULT 30,
  veg_per_student_g_upper REAL NOT NULL DEFAULT 75,
  budget_per_student_upper REAL NOT NULL DEFAULT 10.17,
  masala_per_student_upper REAL NOT NULL DEFAULT 1.80,
  fuel_per_student_upper REAL NOT NULL DEFAULT 1.50,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_no TEXT NOT NULL,
  roll_no TEXT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  father_name TEXT,
  mother_name TEXT,
  gender TEXT NOT NULL DEFAULT 'male' CHECK (gender IN ('male', 'female', 'other')),
  dob TEXT,
  class_name TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT 'A',
  mobile TEXT,
  address TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'transferred')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (school_id, admission_no)
);
CREATE INDEX IF NOT EXISTS idx_students_class ON students (school_id, class_name, section);

CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  attendance_date TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_name TEXT NOT NULL,
  section TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'absent')),
  marked_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (school_id, attendance_date, student_id)
);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance (school_id, attendance_date);

CREATE TABLE IF NOT EXISTS class_attendance (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  attendance_date TEXT NOT NULL,
  class_name TEXT NOT NULL,
  section TEXT NOT NULL,
  present_count INTEGER NOT NULL DEFAULT 0 CHECK (present_count >= 0),
  enrolled_count INTEGER NOT NULL DEFAULT 0 CHECK (enrolled_count >= 0),
  marked_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (school_id, attendance_date, class_name, section)
);

CREATE TABLE IF NOT EXISTS daily_expenses (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  expense_date TEXT NOT NULL,
  present_count INTEGER NOT NULL DEFAULT 0,
  present_primary INTEGER NOT NULL DEFAULT 0,
  present_upper INTEGER NOT NULL DEFAULT 0,
  rice_kg REAL NOT NULL DEFAULT 0,
  dal_kg REAL NOT NULL DEFAULT 0,
  veg_kg REAL NOT NULL DEFAULT 0,
  rice_kg_upper REAL NOT NULL DEFAULT 0,
  dal_kg_upper REAL NOT NULL DEFAULT 0,
  veg_kg_upper REAL NOT NULL DEFAULT 0,
  dal_rate REAL NOT NULL DEFAULT 0,
  veg_rate REAL NOT NULL DEFAULT 0,
  dal_cost REAL NOT NULL DEFAULT 0,
  veg_cost REAL NOT NULL DEFAULT 0,
  masala_cost REAL NOT NULL DEFAULT 0,
  fuel_cost REAL NOT NULL DEFAULT 0,
  misc_cost REAL NOT NULL DEFAULT 0,
  misc_note TEXT,
  total_expense REAL NOT NULL DEFAULT 0,
  budget REAL NOT NULL DEFAULT 0,
  credits_saved REAL NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (school_id, expense_date)
);

CREATE TABLE IF NOT EXISTS class_rates (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_name TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '',
  budget_per_student REAL NOT NULL CHECK (budget_per_student >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (school_id, class_name, section)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (school_id, created_at);
