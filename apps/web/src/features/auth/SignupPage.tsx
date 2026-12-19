import { PASSWORD_MIN_LENGTH, signupSchema } from "@recall/shared";
import type { SubmitEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { TextField } from "../../components/ui/TextField";
import { safeRedirectPath } from "../../lib/safeRedirect";
import { useSignup } from "./authApi";
import { AuthLayout } from "./AuthLayout";
import { useFormErrors } from "./useFormErrors";

const FIELDS = ["name", "email", "password"] as const;

export function SignupPage() {
  const signup = useSignup();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeRedirectPath(searchParams.get("next"));
  const { formRef, validate, handleServerError, errorFor, formError } = useFormErrors(signupSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = validate(Object.fromEntries(FIELDS.map((f) => [f, form.get(f)])));
    if (!input) return;
    signup.mutate(input, {
      onSuccess: () => void navigate(next, { replace: true }),
      onError: handleServerError,
    });
  }

  return (
    <AuthLayout title="Create your account">
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        {formError ? <ErrorAlert>{formError}</ErrorAlert> : null}
        <TextField label="Name" name="name" autoComplete="name" required error={errorFor("name")} />
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          error={errorFor("email")}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          hint={`At least ${String(PASSWORD_MIN_LENGTH)} characters.`}
          error={errorFor("password")}
        />
        <Button type="submit" isLoading={signup.isPending} loadingText="Creating account…">
          Create account
        </Button>
      </form>
      <p className="mt-6 text-sm text-ink-muted">
        Already have an account?{" "}
        <Link
          to={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`}
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
