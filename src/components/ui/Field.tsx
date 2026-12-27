"use client";

import { useId, type InputHTMLAttributes, type ReactNode } from "react";

export const inputClass = "h-11 w-full rounded-bahi border border-ink-faint bg-paper-raised px-3 text-[15px] text-ink placeholder:text-ink-faint-text focus-visible:border-ink";

/** Label above, hint and error below, tied together for screen readers. */
export function Field({ label, hint, error, className = "", ...input }: { label: string; hint?: ReactNode; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const about = [hint ? `${id}-h` : "", error ? `${id}-e` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[13.5px] font-semibold text-ink">
        {label}
      </label>
      <input id={id} aria-describedby={about} aria-invalid={error ? true : undefined} className={inputClass} {...input} />
      {hint ? (
        <p id={`${id}-h`} className="mt-1.5 text-[12.5px] text-ink-soft">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-e`} role="alert" className="mt-1.5 text-[13px] text-blocked-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}
