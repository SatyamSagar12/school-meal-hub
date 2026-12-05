import { zodResolver } from "@hookform/resolvers/zod";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { UtensilsCrossed } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { publicOrigin } from "@/lib/native";
import { signInSchema, signUpSchema } from "@/lib/schemas";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Mid-Day Meal Manager" },
      {
        name: "description",
        content:
          "Secure staff sign-in for the school mid-day meal, attendance and expenditure management system.",
      },
      { property: "og:title", content: "Sign in — Mid-Day Meal Manager" },
      {
        property: "og:description",
        content: "Secure staff sign-in for the school mid-day meal management system.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);

  const signInForm = useForm<z.input<typeof signInSchema>>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });
  const signUpForm = useForm<z.input<typeof signUpSchema>>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { full_name: "", school_name: "", email: "", password: "" },
  });

  async function onSignIn(values: z.output<typeof signInSchema>) {
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword(values);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Welcome back");
    navigate({ to: "/dashboard", replace: true });
  }

  async function onSignUp(values: z.output<typeof signUpSchema>) {
    setBusy(true);
    const { error } = await supabase.auth.signUp({
      email: values.email,
      password: values.password,
      options: {
        emailRedirectTo: `${publicOrigin()}/dashboard`,
        data: { full_name: values.full_name, school_name: values.school_name },
      },
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`${values.school_name} is registered. Welcome!`);
    navigate({ to: "/dashboard", replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-secondary px-4 py-10">
      <div className="fade-up w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="brand-gradient flex size-12 items-center justify-center rounded-2xl text-primary-foreground shadow-float">
            <UtensilsCrossed className="size-6" />
          </span>
          <h1 className="mt-3 text-xl font-semibold">Mid-Day Meal Manager</h1>
          <p className="text-sm text-muted-foreground">School attendance, meals & expenditure</p>
        </div>

        <Card className="p-6 shadow-float">
          {forgot ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">Forgot your password?</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Ask your school&apos;s admin to set a new password for you in{" "}
                  <span className="font-medium text-foreground">Settings → School staff</span>. If
                  you are the admin and cannot sign in, contact support.
                </p>
              </div>
              <Button type="button" className="w-full" onClick={() => setForgot(false)}>
                Back to sign in
              </Button>
            </div>
          ) : (
            <Tabs value={mode} onValueChange={(v) => setMode(v as "signin" | "signup")}>
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="signin">Sign in</TabsTrigger>
                <TabsTrigger value="signup">Register school</TabsTrigger>
              </TabsList>

              <TabsContent value="signin" className="mt-5">
                <Form {...signInForm}>
                  <form onSubmit={signInForm.handleSubmit(onSignIn)} className="space-y-4">
                    <FormField
                      control={signInForm.control}
                      name="email"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Email</FormLabel>
                          <FormControl>
                            <Input type="email" autoComplete="email" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={signInForm.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Password</FormLabel>
                          <FormControl>
                            <Input type="password" autoComplete="current-password" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <Button type="submit" className="w-full" disabled={busy}>
                      {busy ? "Signing in…" : "Sign in"}
                    </Button>
                    <button
                      type="button"
                      className="w-full text-center text-sm text-primary hover:underline"
                      onClick={() => setForgot(true)}
                    >
                      Forgot password?
                    </button>
                  </form>
                </Form>
              </TabsContent>

              <TabsContent value="signup" className="mt-5">
                <Form {...signUpForm}>
                  <form onSubmit={signUpForm.handleSubmit(onSignUp)} className="space-y-4">
                    <p className="text-xs text-muted-foreground">
                      Registers a new school. You become its admin and can add your staff in
                      Settings.
                    </p>
                    <FormField
                      control={signUpForm.control}
                      name="school_name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>School name</FormLabel>
                          <FormControl>
                            <Input autoComplete="organization" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={signUpForm.control}
                      name="full_name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Full name</FormLabel>
                          <FormControl>
                            <Input autoComplete="name" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={signUpForm.control}
                      name="email"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Email</FormLabel>
                          <FormControl>
                            <Input type="email" autoComplete="email" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={signUpForm.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Password</FormLabel>
                          <FormControl>
                            <Input type="password" autoComplete="new-password" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <Button type="submit" className="w-full" disabled={busy}>
                      {busy ? "Registering…" : "Register school"}
                    </Button>
                  </form>
                </Form>
              </TabsContent>
            </Tabs>
          )}
        </Card>

        <p className="mt-5 text-center text-xs text-muted-foreground">
          <Link to="/" className="hover:underline">
            ← Back to home
          </Link>
        </p>
      </div>
    </div>
  );
}
