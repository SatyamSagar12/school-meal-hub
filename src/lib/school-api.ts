import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** School administration on the Cloudflare API (/api/*): staff accounts and account deletion. */

export interface SchoolMember {
  user_id: string;
  full_name: string;
  email: string;
  role: "admin" | "staff";
  created_at: string;
}

export interface SchoolInfo {
  id: string;
  name: string;
  role: "admin" | "staff";
  members: SchoolMember[];
  /** True for the app's owner (PLATFORM_ADMINS): shows the Platform page. */
  platform_admin?: boolean;
}

/** An API error with the server's code (e.g. "existing_user_can_join"). */
export class ApiCallError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = (import.meta.env["VITE_SUPABASE_URL"] as string).replace(/\/+$/, "");
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.session?.access_token ?? ""}`,
      ...(init.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
  if (!res.ok) throw new ApiCallError(body.message || "Something went wrong", body.code ?? "");
  return body as T;
}

export const schoolQuery = () =>
  queryOptions({
    queryKey: ["school"],
    queryFn: () => call<SchoolInfo>("/api/school"),
  });

export const addMember = (member: {
  full_name: string;
  email: string;
  password: string;
  role: "admin" | "staff";
  /** Confirmed: bring an existing login (only member of an empty school) into this school. */
  move_existing?: boolean;
}) =>
  call<{ ok: true; user_id: string; moved?: boolean }>("/api/school/members", {
    method: "POST",
    body: JSON.stringify(member),
  });

export const resetMemberPassword = (userId: string, password: string) =>
  call(`/api/school/members/${userId}/password`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });

export const setMemberRole = (userId: string, role: "admin" | "staff") =>
  call(`/api/school/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) });

export const removeMember = (userId: string) =>
  call(`/api/school/members/${userId}`, { method: "DELETE" });

export const deleteMyAccount = () =>
  call<{ ok: true; school_deleted: boolean }>("/api/account", { method: "DELETE" });

export const LEGACY_TABLES = [
  "students",
  "attendance",
  "class_attendance",
  "daily_expenses",
  "class_rates",
  "audit_logs",
] as const;

export interface LegacyPerson {
  full_name: string;
  email: string;
  role: "admin" | "staff";
}

/** Signs in to the old app and checks this school is empty; copies settings. */
export const startLegacyImport = (email: string, password: string) =>
  call<{ token: string; tables: Record<string, number>; people: LegacyPerson[] }>(
    "/api/import-legacy/start",
    { method: "POST", body: JSON.stringify({ email, password }) },
  );

/** Copies one page (200 rows) of one table. */
export const importLegacyChunk = (token: string, table: string, offset: number) =>
  call<{ imported: number; next: number | null }>("/api/import-legacy/chunk", {
    method: "POST",
    body: JSON.stringify({ token, table, offset }),
  });

export interface PlatformSchool {
  id: string;
  name: string;
  created_at: string;
  people: number;
  students: number;
  last_seen_at: string | null;
  last_meal_date: string | null;
  meal_days_30d: number;
  admin_name: string | null;
  admin_email: string | null;
}

export interface PlatformOverview {
  generated_at: string;
  totals: {
    schools: number;
    people: number;
    students: number;
    people_active_7d: number;
    schools_active_7d: number;
    schools_new_30d: number;
    meal_days: number;
    meal_days_today: number;
    meals_30d: number;
  };
  schools: PlatformSchool[];
  signups: { day: string; schools: number }[];
}

export const platformQuery = () =>
  queryOptions({
    queryKey: ["platform"],
    queryFn: () => call<PlatformOverview>("/api/platform/overview"),
    refetchInterval: 60_000,
  });
