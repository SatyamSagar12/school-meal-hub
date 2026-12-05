// Tables the app reads and writes through the Supabase-style REST API.
// Column lists double as an allowlist: only these names ever reach SQL.

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

/** type: text | num | int | bool | json. `def` is a value or a function returning one. */
const t = (type, def) => ({ type, def });

const STAMPS = { created_at: t("text", now), updated_at: t("text", now) };

export const TABLES = {
  settings: {
    // One row per school; the app addresses it as `id = true`.
    key: ["school_id"],
    virtualId: true,
    columns: {
      school_name: t("text", "Government School"),
      academic_year: t("text", "2026-2027"),
      logo_url: t("text", null),
      rice_per_student_g: t("num", 100),
      dal_per_student_g: t("num", 20),
      veg_per_student_g: t("num", 50),
      budget_per_student: t("num", 6.78),
      masala_per_student: t("num", 1.2),
      fuel_per_student: t("num", 1),
      rice_per_student_g_upper: t("num", 150),
      dal_per_student_g_upper: t("num", 30),
      veg_per_student_g_upper: t("num", 75),
      budget_per_student_upper: t("num", 10.17),
      masala_per_student_upper: t("num", 1.8),
      fuel_per_student_upper: t("num", 1.5),
      ...STAMPS,
    },
    canInsert: false,
    canDelete: () => false,
  },
  students: {
    key: ["id"],
    conflict: { admission_no: "A student with this admission number already exists" },
    columns: {
      id: t("text", uuid),
      admission_no: t("text"),
      roll_no: t("text", null),
      name: t("text"),
      father_name: t("text", null),
      mother_name: t("text", null),
      gender: t("text", "male"),
      dob: t("text", null),
      class_name: t("text"),
      section: t("text", "A"),
      mobile: t("text", null),
      address: t("text", null),
      status: t("text", "active"),
      created_by: t("text", null),
      ...STAMPS,
    },
    canDelete: (role) => role === "admin",
  },
  attendance: {
    key: ["id"],
    columns: {
      id: t("text", uuid),
      attendance_date: t("text"),
      student_id: t("text"),
      class_name: t("text"),
      section: t("text"),
      status: t("text", "present"),
      marked_by: t("text", null),
      ...STAMPS,
    },
    canDelete: (role) => role === "admin",
  },
  class_attendance: {
    key: ["id"],
    columns: {
      id: t("text", uuid),
      attendance_date: t("text"),
      class_name: t("text"),
      section: t("text"),
      present_count: t("int", 0),
      enrolled_count: t("int", 0),
      marked_by: t("text", null),
      ...STAMPS,
    },
    canDelete: (role) => role === "admin",
  },
  daily_expenses: {
    key: ["id"],
    columns: {
      id: t("text", uuid),
      expense_date: t("text"),
      present_count: t("int", 0),
      present_primary: t("int", 0),
      present_upper: t("int", 0),
      rice_kg: t("num", 0),
      dal_kg: t("num", 0),
      veg_kg: t("num", 0),
      rice_kg_upper: t("num", 0),
      dal_kg_upper: t("num", 0),
      veg_kg_upper: t("num", 0),
      dal_rate: t("num", 0),
      veg_rate: t("num", 0),
      dal_cost: t("num", 0),
      veg_cost: t("num", 0),
      masala_cost: t("num", 0),
      fuel_cost: t("num", 0),
      misc_cost: t("num", 0),
      misc_note: t("text", null),
      total_expense: t("num", 0),
      budget: t("num", 0),
      credits_saved: t("num", 0),
      created_by: t("text", null),
      ...STAMPS,
    },
    canDelete: (role) => role === "admin",
  },
  class_rates: {
    key: ["id"],
    columns: {
      id: t("text", uuid),
      class_name: t("text"),
      section: t("text", ""),
      budget_per_student: t("num"),
      ...STAMPS,
    },
    canDelete: () => true,
  },
  audit_logs: {
    key: ["id"],
    columns: {
      id: t("text", uuid),
      user_id: t("text", null),
      action: t("text"),
      entity: t("text"),
      entity_id: t("text", null),
      details: t("json", null),
      created_at: t("text", now),
    },
    canUpdate: false,
    canDelete: () => false,
  },
};

/**
 * Read-only views over the account tables, shaped like the original Supabase
 * tables. They are limited to the caller's school like everything else.
 */
export const VIEWS = {
  profiles: {
    from: "users u JOIN memberships m ON m.user_id = u.id",
    columns: {
      id: { sql: "u.id", type: "text" },
      full_name: { sql: "u.full_name", type: "text" },
      email: { sql: "u.email", type: "text" },
      created_at: { sql: "u.created_at", type: "text" },
      updated_at: { sql: "u.updated_at", type: "text" },
    },
    schoolColumn: "m.school_id",
  },
  user_roles: {
    from: "memberships m",
    columns: {
      id: { sql: "m.user_id", type: "text" },
      user_id: { sql: "m.user_id", type: "text" },
      role: { sql: "m.role", type: "text" },
      created_at: { sql: "m.created_at", type: "text" },
    },
    schoolColumn: "m.school_id",
  },
};

export const defaultOf = (col) => (typeof col.def === "function" ? col.def() : col.def);
