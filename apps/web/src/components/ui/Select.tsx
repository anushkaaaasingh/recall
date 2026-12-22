import { useId, type SelectHTMLAttributes } from "react";

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> & { label: string };

export function Select({ label, className = "", children, ...rest }: Props) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        className="min-h-11 rounded-md border border-border bg-surface px-3 text-base text-ink"
        {...rest}
      >
        {children}
      </select>
    </div>
  );
}
