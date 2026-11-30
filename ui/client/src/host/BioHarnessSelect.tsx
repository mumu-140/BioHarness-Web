/**
 * A native select drawn as a quiet pill with a line chevron (not upstream LibreChat code).
 * Native keeps keyboard, screen reader and mobile pickers exactly as the platform provides.
 */
import React, { forwardRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '~/utils';

type Props = React.SelectHTMLAttributes<HTMLSelectElement> & {
  quiet?: boolean;
  block?: boolean;
  wrapperClassName?: string;
};

const BioHarnessSelect = forwardRef<HTMLSelectElement, Props>(function BioHarnessSelect(
  { quiet = false, block = false, className, wrapperClassName, children, ...rest },
  ref,
) {
  return (
    <span className={cn('relative min-w-0', block ? 'flex w-full' : 'inline-flex', wrapperClassName)}>
      <select
        ref={ref}
        {...rest}
        className={cn('bh-select-pill', quiet && 'bh-select-pill--quiet', block && 'w-full max-w-none', className)}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="text-text-tertiary pointer-events-none absolute end-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
        strokeWidth={2.25}
      />
    </span>
  );
});

export default BioHarnessSelect;
