import type { InputHTMLAttributes } from 'react';

interface FormFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  unit?: string;
  helper?: string;
  error?: string;
}

export function FormField({ id, label, unit, helper, error, className = '', ...rest }: FormFieldProps) {
  const errorId = `${id}-error`;
  const helperId = `${id}-helper`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-base font-medium text-ink">
        {label}
        {unit ? <span className="ml-1.5 text-sm font-normal text-ink-soft">({unit})</span> : null}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : helper ? helperId : undefined}
        className={`min-h-[48px] rounded-input border bg-surface px-3 py-2 text-base text-ink ${
          error ? 'border-triage-red' : 'border-line'
        } ${className}`}
        {...rest}
      />
      {helper && !error ? (
        <p id={helperId} className="text-sm text-ink-soft">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-sm font-medium text-triage-red">
          {error}
        </p>
      ) : null}
    </div>
  );
}
