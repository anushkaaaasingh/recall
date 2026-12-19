import type { FieldErrors } from "@recall/shared";
import { toFieldErrors } from "@recall/shared";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { ApiClientError } from "../../lib/api";

/**
 * Client-side validation with the same shared schema the API uses, plus mapping
 * of server errors into field and form-level messages.
 */
export function useFormErrors<S extends z.ZodType>(schema: S) {
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed submit renders its errors, move focus to the first invalid
  // field so keyboard and screen-reader users land on what needs fixing.
  useEffect(() => {
    if (focusRequest === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusRequest]);

  function validate(values: unknown): z.output<S> | null {
    setFormError(null);
    const result = schema.safeParse(values);
    if (result.success) {
      setFieldErrors({});
      return result.data;
    }
    setFieldErrors(toFieldErrors(result.error));
    setFocusRequest((n) => n + 1);
    return null;
  }

  function handleServerError(err: unknown) {
    if (err instanceof ApiClientError) {
      setFieldErrors(err.fieldErrors ?? {});
      setFormError(err.message);
      if (err.fieldErrors) setFocusRequest((n) => n + 1);
    } else {
      setFormError("Something went wrong. Please try again.");
    }
  }

  const errorFor = (field: string) => fieldErrors[field]?.[0];

  return { formRef, validate, handleServerError, errorFor, formError };
}
