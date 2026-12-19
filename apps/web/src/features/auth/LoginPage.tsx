import { loginSchema } from "@recall/shared";
import type { SubmitEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { TextField } from "../../components/ui/TextField";
import { safeRedirectPath } from "../../lib/safeRedirect";
import { useLogin } from "./authApi";
import { AuthLayout } from "./AuthLayout";
import { useFormErrors } from "./useFormErrors";

export function LoginPage() {
  const login = useLogin();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeRedirectPath(searchParams.get("next"));
  const { formRef, validate, handleServerError, errorFor, formError } = useFormErrors(loginSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = validate({ email: form.get("email"), password: form.get("password") });
    if (!input) return;
    login.mutate(input, {
      onSuccess: () => void navigate(next, { replace: true }),
      onError: handleServerError,
    });
  }

  return (
    <AuthLayout title="Sign in">
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        {formError ? <ErrorAlert>{formError}</ErrorAlert> : null}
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
          autoComplete="current-password"
          required
          error={errorFor("password")}
        />
        <Button type="submit" isLoading={login.isPending} loadingText="Signing in…">
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-sm text-ink-muted">
        New to Recall?{" "}
        <Link
          to={next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`}
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}
