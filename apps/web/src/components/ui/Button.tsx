import type { ButtonHTMLAttributes, Ref } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
  /** Shows a busy state and blocks repeat submits while a request runs. */
  isLoading?: boolean;
  loadingText?: string;
  ref?: Ref<HTMLButtonElement>;
};

const VARIANTS = {
  primary: "bg-accent text-accent-ink hover:bg-accent-hover",
  secondary: "border border-border bg-surface text-ink hover:bg-canvas",
  danger: "bg-danger text-white hover:bg-danger/90",
} as const;

export function Button({
  variant = "primary",
  isLoading = false,
  loadingText,
  disabled,
  className = "",
  children,
  type = "button",
  ...rest
}: Props) {
  return (
    <button
      type={type}
      disabled={disabled ?? isLoading}
      aria-busy={isLoading || undefined}
      className={`inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {isLoading ? (loadingText ?? children) : children}
    </button>
  );
}

/** Link styled like a button, for navigation actions. */
export const buttonClasses = (variant: keyof typeof VARIANTS = "primary") =>
  `inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-semibold transition-colors ${VARIANTS[variant]}`;
