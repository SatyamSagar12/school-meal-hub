import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  Building2,
  CalendarCheck,
  GraduationCap,
  UserPlus,
  Users,
  Utensils,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHeader } from "@/components/app-shell";
import { StatCard } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { platformQuery, type PlatformSchool } from "@/lib/school-api";

export const Route = createFileRoute("/_authenticated/platform")({
  head: () => ({ meta: [{ title: "Platform — Mid-Day Meal Manager" }] }),
  component: PlatformPage,
});

const DAY = 24 * 60 * 60 * 1000;

function ago(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60 * 60 * 1000) return `${Math.max(1, Math.round(ms / 60000))} min ago`;
  if (ms < DAY) return `${Math.round(ms / 3600000)} h ago`;
  const days = Math.round(ms / DAY);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

function status(s: PlatformSchool): {
  label: string;
  variant: "default" | "secondary" | "outline";
} {
  const seen = s.last_seen_at ? Date.now() - new Date(s.last_seen_at).getTime() : Infinity;
  if (seen < 7 * DAY) return { label: "Active", variant: "default" };
  if (seen < 30 * DAY) return { label: "Quiet", variant: "secondary" };
  return { label: "Inactive", variant: "outline" };
}

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

function PlatformPage() {
  const { data, isLoading, error } = useQuery(platformQuery());
  const [search, setSearch] = useState("");

  const chart = useMemo(() => {
    const byDay = new Map((data?.signups ?? []).map((d) => [d.day, d.schools]));
    return Array.from({ length: 30 }, (_, i) => {
      const day = new Date(Date.now() - (29 - i) * DAY).toISOString().slice(0, 10);
      return { day: shortDay(day), schools: byDay.get(day) ?? 0 };
    });
  }, [data]);

  const schools = (data?.schools ?? []).filter((s) =>
    `${s.name} ${s.admin_name ?? ""} ${s.admin_email ?? ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const t = data?.totals;

  if (error) {
    return (
      <>
        <PageHeader title="Platform" description="Usage across all schools" />
        <Card className="p-6 text-sm text-muted-foreground">{(error as Error).message}</Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Platform"
        description={`Usage across all schools${data ? ` · updated ${ago(data.generated_at)}` : ""}`}
      />

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Schools"
          value={t?.schools ?? 0}
          icon={Building2}
          loading={isLoading}
          hint={`${t?.schools_new_30d ?? 0} new in 30 days`}
        />
        <StatCard
          label="Active schools (7 days)"
          value={t?.schools_active_7d ?? 0}
          icon={Activity}
          tone="success"
          loading={isLoading}
          hint={
            t?.schools
              ? `${Math.round((t.schools_active_7d / t.schools) * 100)}% of all schools`
              : undefined
          }
        />
        <StatCard
          label="People with logins"
          value={t?.people ?? 0}
          icon={Users}
          tone="info"
          loading={isLoading}
          hint={`${t?.people_active_7d ?? 0} used the app this week`}
        />
        <StatCard
          label="Students enrolled"
          value={(t?.students ?? 0).toLocaleString("en-IN")}
          icon={GraduationCap}
          loading={isLoading}
        />
        <StatCard
          label="Meal days recorded"
          value={(t?.meal_days ?? 0).toLocaleString("en-IN")}
          icon={CalendarCheck}
          loading={isLoading}
          hint={`${t?.meal_days_today ?? 0} schools recorded today`}
        />
        <StatCard
          label="Meals served (30 days)"
          value={(t?.meals_30d ?? 0).toLocaleString("en-IN")}
          icon={Utensils}
          tone="warning"
          loading={isLoading}
          hint="Students present on recorded days"
        />
      </section>

      <Card className="mt-4 p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <UserPlus className="size-4" /> New schools, last 30 days
        </h2>
        {isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ left: -24, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border" />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} interval={4} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar
                  dataKey="schools"
                  name="New schools"
                  fill="var(--color-chart-1)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card className="mt-4 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">All schools ({data?.schools.length ?? 0})</h2>
          <Input
            aria-label="Search schools"
            placeholder="Search school, admin or email"
            className="max-w-xs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : schools.length === 0 ? (
          <p className="text-sm text-muted-foreground">No schools yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">School</th>
                  <th className="py-2 pr-3 font-medium">Admin</th>
                  <th className="py-2 pr-3 text-right font-medium">People</th>
                  <th className="py-2 pr-3 text-right font-medium">Students</th>
                  <th className="py-2 pr-3 text-right font-medium">Meal days (30 d)</th>
                  <th className="py-2 pr-3 font-medium">Last used</th>
                  <th className="py-2 font-medium">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {schools.map((s) => {
                  const st = status(s);
                  return (
                    <tr key={s.id}>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{s.name}</span>
                          <Badge variant={st.variant}>{st.label}</Badge>
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        <div>{s.admin_name || "—"}</div>
                        <div className="text-xs text-muted-foreground">{s.admin_email}</div>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.people}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.students}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.meal_days_30d}</td>
                      <td className="py-2 pr-3">{ago(s.last_seen_at)}</td>
                      <td className="py-2 text-muted-foreground">{s.created_at.slice(0, 10)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
