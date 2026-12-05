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
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message || "Something went wrong");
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
}) =>
  call<{ ok: true; user_id: string }>("/api/school/members", {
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
