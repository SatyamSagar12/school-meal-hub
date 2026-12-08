import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { KeyRound, LockKeyhole, Trash2, UserCog, UserMinus, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { LegacyImport } from "@/components/legacy-import";
import { supabase } from "@/integrations/supabase/client";
import {
  addMember,
  ApiCallError,
  deleteMyAccount,
  removeMember,
  resetMemberPassword,
  schoolQuery,
  setMemberRole,
  type SchoolMember,
} from "@/lib/school-api";

/** Staff list, adding staff accounts and "delete my account", shown on the Settings page. */
export function SchoolAdmin({ myUserId }: { myUserId?: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: school } = useQuery(schoolQuery());
  const isAdmin = school?.role === "admin";
  const [resetFor, setResetFor] = useState<SchoolMember | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [removeFor, setRemoveFor] = useState<SchoolMember | null>(null);
  const [confirmDeleteMe, setConfirmDeleteMe] = useState(false);
  const [adding, setAdding] = useState(false);
  const [myPassword, setMyPassword] = useState("");
  const emptyStaff = { full_name: "", email: "", password: "", role: "staff" as "admin" | "staff" };
  const [staff, setStaff] = useState(emptyStaff);
  // Set when the email belongs to someone who registered their own empty school by mistake.
  const [joinPrompt, setJoinPrompt] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ["school"] });
  const onError = (e: Error) => toast.error(e.message);

  const add = useMutation({
    mutationFn: (moveExisting: boolean) => addMember({ ...staff, move_existing: moveExisting }),
    onSuccess: (r) => {
      toast.success(
        r.moved
          ? `${staff.full_name || staff.email} joined your school. They sign in with their own existing password.`
          : `${staff.full_name} can now sign in with ${staff.email}`,
      );
      setAdding(false);
      setJoinPrompt(null);
      setStaff(emptyStaff);
      refresh();
    },
    onError: (e: Error) => {
      if (e instanceof ApiCallError && e.code === "existing_user_can_join") {
        setAdding(false); // show the question on its own, not over the form
        setJoinPrompt(e.message);
      } else onError(e);
    },
  });
  const resetPassword = useMutation({
    mutationFn: () => resetMemberPassword(resetFor!.user_id, newPassword),
    onSuccess: () => {
      toast.success(`Password changed for ${resetFor?.full_name || resetFor?.email}`);
      setResetFor(null);
      setNewPassword("");
    },
    onError,
  });
  const changeRole = useMutation({
    mutationFn: (m: SchoolMember) =>
      setMemberRole(m.user_id, m.role === "admin" ? "staff" : "admin"),
    onSuccess: () => {
      toast.success("Role updated");
      refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => removeMember(removeFor!.user_id),
    onSuccess: () => {
      toast.success(`${removeFor?.full_name || removeFor?.email} removed from the school`);
      setRemoveFor(null);
      refresh();
    },
    onError,
  });
  const changeMine = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.updateUser({ password: myPassword });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast.success("Your password was changed");
      setMyPassword("");
    },
    onError,
  });
  const deleteMe = useMutation({
    mutationFn: deleteMyAccount,
    onSuccess: async (r) => {
      toast.success(r.school_deleted ? "Account and school deleted" : "Your account was deleted");
      qc.clear();
      await supabase.auth.signOut({ scope: "local" });
      navigate({ to: "/auth", replace: true });
    },
    onError,
  });

  return (
    <>
      <Card className="mt-4 p-5">
        <h2 className="text-sm font-semibold">School staff</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          {isAdmin
            ? "Create a login for each teacher or staff member of this school and tell them their email and password. They can change the password after signing in."
            : "Only your school admin can add or remove staff."}
        </p>

        {isAdmin && (
          <Button size="sm" className="mb-3" onClick={() => setAdding(true)}>
            <UserPlus className="mr-1.5 size-4" /> Add staff member
          </Button>
        )}

        <ul className="divide-y divide-border text-sm">
          {(school?.members ?? []).map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {m.full_name || m.email}
                  {m.user_id === myUserId && (
                    <span className="ml-1 text-xs text-muted-foreground">(you)</span>
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground">{m.email}</p>
              </div>
              <Badge variant={m.role === "admin" ? "default" : "secondary"}>{m.role}</Badge>
              {isAdmin && m.user_id !== myUserId && (
                <div className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Reset password for ${m.full_name || m.email}`}
                    onClick={() => setResetFor(m)}
                  >
                    <KeyRound className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Make ${m.full_name || m.email} ${m.role === "admin" ? "staff" : "admin"}`}
                    onClick={() => changeRole.mutate(m)}
                  >
                    <UserCog className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${m.full_name || m.email}`}
                    onClick={() => setRemoveFor(m)}
                  >
                    <UserMinus className="size-4 text-destructive" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      {isAdmin && <LegacyImport />}

      <Card className="mt-4 p-5">
        <h2 className="text-sm font-semibold">Change my password</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Choose a new password for your own login (at least 6 characters).
        </p>
        <div className="flex max-w-md gap-2">
          <Input
            aria-label="New password"
            type="password"
            autoComplete="new-password"
            placeholder="New password"
            value={myPassword}
            onChange={(e) => setMyPassword(e.target.value)}
          />
          <Button
            onClick={() => changeMine.mutate()}
            disabled={myPassword.length < 6 || changeMine.isPending}
          >
            <LockKeyhole className="mr-1.5 size-4" /> Change
          </Button>
        </div>
      </Card>

      <Card className="mt-4 border-destructive/30 p-5">
        <h2 className="text-sm font-semibold">Delete my account</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Permanently deletes your login. If you are the school&apos;s last member, the school and
          all of its records are deleted too.
        </p>
        <Button variant="outline" onClick={() => setConfirmDeleteMe(true)}>
          <Trash2 className="mr-1.5 size-4 text-destructive" /> Delete my account
        </Button>
      </Card>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add staff member</DialogTitle>
            <DialogDescription>
              They sign in to this school with the email and password you set here.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Input
              aria-label="Staff name"
              placeholder="Full name"
              value={staff.full_name}
              onChange={(e) => setStaff({ ...staff, full_name: e.target.value })}
            />
            <Input
              aria-label="Staff email"
              type="email"
              placeholder="Email"
              autoComplete="off"
              value={staff.email}
              onChange={(e) => setStaff({ ...staff, email: e.target.value })}
            />
            <Input
              aria-label="Staff password"
              type="text"
              placeholder="Password (at least 6 characters)"
              aria-describedby="staff-password-hint"
              autoComplete="off"
              value={staff.password}
              onChange={(e) => setStaff({ ...staff, password: e.target.value })}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={staff.role === "admin"}
                onChange={(e) => setStaff({ ...staff, role: e.target.checked ? "admin" : "staff" })}
              />
              Also make them an admin (can manage staff and delete records)
            </label>
            <p id="staff-password-hint" className="text-xs text-muted-foreground">
              Already registered with this email? Leave the password empty: they keep their own.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => add.mutate(false)}
              disabled={
                staff.full_name.trim().length < 2 ||
                !staff.email.includes("@") ||
                (staff.password.length > 0 && staff.password.length < 6) ||
                add.isPending
              }
            >
              {add.isPending ? "Adding…" : "Add staff member"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetFor} onOpenChange={(o) => !o && setResetFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              Set a new password for {resetFor?.full_name || resetFor?.email}. Tell them the new
              password; they are signed out everywhere.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="text"
            autoComplete="off"
            placeholder="New password (at least 6 characters)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetFor(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => resetPassword.mutate()}
              disabled={newPassword.length < 6 || resetPassword.isPending}
            >
              Set password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!joinPrompt} onOpenChange={(o) => !o && setJoinPrompt(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This email already has a login</AlertDialogTitle>
            <AlertDialogDescription>{joinPrompt}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => add.mutate(true)}>Add to my school</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!removeFor} onOpenChange={(o) => !o && setRemoveFor(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removeFor?.full_name || removeFor?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their login is deleted and they lose access immediately. The school&apos;s records
              stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDeleteMe} onOpenChange={setConfirmDeleteMe}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account permanently?</AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone. If you are the last member of your school, all of the
              school&apos;s students, attendance and expense records are deleted as well.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleteMe.mutate()}>Delete account</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
