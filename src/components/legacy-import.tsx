import { useQueryClient } from "@tanstack/react-query";
import { DatabaseBackup } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  importLegacyChunk,
  LEGACY_TABLES,
  startLegacyImport,
  type LegacyPerson,
} from "@/lib/school-api";

const LABELS: Record<string, string> = {
  students: "Students",
  attendance: "Attendance",
  class_attendance: "Class attendance",
  daily_expenses: "Daily expenses",
  class_rates: "Class rates",
  audit_logs: "Activity log",
};

/** Admin-only card on Settings: copy everything from the old (Lovable) app into this school. */
export function LegacyImport() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [step, setStep] = useState("");
  const [result, setResult] = useState<{
    counts: Record<string, number>;
    people: LegacyPerson[];
  } | null>(null);

  async function run() {
    setRunning(true);
    setResult(null);
    try {
      setStep("Signing in to the old app…");
      const { token, tables, people } = await startLegacyImport(email.trim(), password);
      const all = Object.values(tables).reduce((a, b) => a + b, 0);
      setTotal(all);
      setDone(0);
      const counts: Record<string, number> = {};
      let progress = 0;
      for (const table of LEGACY_TABLES) {
        counts[table] = 0;
        let offset: number | null = 0;
        while (offset !== null) {
          setStep(`Copying ${LABELS[table].toLowerCase()}…`);
          const r = await importLegacyChunk(token, table, offset);
          counts[table] += r.imported;
          progress += r.next === null ? (tables[table] ?? 0) - offset : 200;
          setDone(Math.min(progress, all));
          offset = r.next;
        }
      }
      setPassword("");
      setResult({ counts, people });
      await qc.invalidateQueries();
      toast.success(`Imported ${counts.students} students and their records from the old app`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRunning(false);
      setStep("");
    }
  }

  return (
    <Card className="mt-4 p-5">
      <h2 className="text-sm font-semibold">Import from the old app</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        Copies students, attendance, expenses, class rates, the activity log and meal settings from
        the earlier version of this app into this school. Use the email and password of the{" "}
        <strong>old</strong> app. Works once, into a school that has no records yet.
      </p>
      {!result && (
        <div className="flex max-w-md flex-col gap-2">
          <Input
            aria-label="Old app email"
            type="email"
            placeholder="Old app email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={running}
          />
          <Input
            aria-label="Old app password"
            type="password"
            placeholder="Old app password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={running}
          />
          <Button
            onClick={run}
            disabled={running || !email.includes("@") || password.length < 6}
            className="self-start"
          >
            <DatabaseBackup className="mr-1.5 size-4" />
            {running ? "Importing…" : "Import my old data"}
          </Button>
          {running && (
            <div className="space-y-1">
              <Progress value={total ? (done / total) * 100 : 5} />
              <p className="text-xs text-muted-foreground">
                {step} {total ? `${done} of ${total} records` : ""}
              </p>
            </div>
          )}
        </div>
      )}
      {result && (
        <div className="space-y-2 text-sm">
          <p className="font-medium">Import finished</p>
          <ul className="text-xs text-muted-foreground">
            {LEGACY_TABLES.map((t) => (
              <li key={t}>
                {LABELS[t]}: {result.counts[t]}
              </li>
            ))}
          </ul>
          {result.people.length > 0 && (
            <p className="text-xs text-muted-foreground">
              People in the old app:{" "}
              {result.people
                .map((p) => `${p.full_name || p.email} (${p.email}, ${p.role})`)
                .join("; ")}
              . Add the ones who still need access with “Add staff member” above.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
