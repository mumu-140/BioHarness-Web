import React from 'react';
import * as CollapsiblePrimitive from '@radix-ui/react-collapsible';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import * as HoverCardPrimitive from '@radix-ui/react-hover-card';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as SelectPrimitive from '@radix-ui/react-select';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { Check, ChevronDown, Loader2, X } from 'lucide-react';
import { cn } from '~/lib/cn';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost' | 'outline' | 'danger';
  size?: 'sm' | 'md' | 'icon';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'outline', size = 'md', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-[6px] font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45',
        variant === 'primary' &&
          'bg-[var(--bh-accent)] text-white hover:opacity-90',
        variant === 'outline' &&
          'border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] text-[var(--bh-text-secondary)] hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)]',
        variant === 'ghost' &&
          'text-[var(--bh-text-secondary)] hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)]',
        variant === 'danger' &&
          'border border-[var(--bh-red-soft)] text-[var(--bh-red)] hover:bg-[var(--bh-red-soft)]',
        size === 'sm' && 'h-7 px-2.5 text-[12.5px]',
        size === 'md' && 'h-8 px-3 text-[13px]',
        size === 'icon' && 'h-7 w-7 p-0 text-[13px]',
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

export function Badge({
  children,
  tone = 'muted',
  className,
}: {
  children: React.ReactNode;
  tone?: 'accent' | 'blue' | 'amber' | 'red' | 'purple' | 'muted';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-[5px] px-2 py-0.5 text-[12px] font-medium whitespace-nowrap',
        tone === 'accent' && 'bg-[var(--bh-accent-soft)] text-[var(--bh-accent)]',
        tone === 'blue' && 'bg-[var(--bh-blue-soft)] text-[var(--bh-blue)]',
        tone === 'amber' && 'bg-[var(--bh-amber-soft)] text-[var(--bh-amber)]',
        tone === 'red' && 'bg-[var(--bh-red-soft)] text-[var(--bh-red)]',
        tone === 'purple' && 'bg-[var(--bh-purple-soft)] text-[var(--bh-purple)]',
        tone === 'muted' && 'bg-[var(--bh-bg-hover)] text-[var(--bh-text-secondary)]',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden="true" className={cn('h-4 w-4 animate-spin', className)} />;
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'w-full rounded-[6px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] px-2.5 py-1.5 text-[13.5px] text-[var(--bh-text-primary)] placeholder:text-[var(--bh-text-muted)] transition-colors duration-150 focus:border-[var(--bh-accent)] focus:outline-none',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <SwitchPrimitive.Root
      aria-label={ariaLabel}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-[var(--bh-border-strong)] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45',
        checked ? 'bg-[var(--bh-accent)] border-transparent' : 'bg-[var(--bh-bg-active)]',
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'block h-3.5 w-3.5 rounded-full bg-white transition-transform duration-150',
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]',
        )}
      />
    </SwitchPrimitive.Root>
  );
}

/* Radix Dialog */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/35" />
      <DialogPrimitive.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 w-[92vw] max-w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)] p-5 text-[var(--bh-text-primary)] bh-popover-shadow',
          className,
        )}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <DialogPrimitive.Title className="text-[15px] font-semibold">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="mt-1 text-[13px] text-[var(--bh-text-secondary)]">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" aria-label="关闭弹窗">
              <X className="h-4 w-4" />
            </Button>
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/* Radix Sheet Drawer (supports left navigation drawer & right inspector / evidence drawer) */
export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;

export function SheetContent({
  title,
  subtitle,
  side = 'right',
  wide,
  widthClassName,
  bodyClassName,
  headerActions,
  children,
  testId,
}: {
  title: string;
  subtitle?: string;
  side?: 'left' | 'right';
  wide?: boolean;
  widthClassName?: string;
  bodyClassName?: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
      <DialogPrimitive.Content
        data-testid={testId}
        className={cn(
          'fixed top-0 z-50 flex h-full max-w-[92vw] flex-col bg-[var(--bh-bg-panel)] text-[var(--bh-text-primary)]',
          side === 'left'
            ? 'left-0 border-r border-[var(--bh-border-strong)]'
            : 'right-0 border-l border-[var(--bh-border-strong)]',
          widthClassName ?? (wide ? 'w-[960px]' : 'w-[680px]'),
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--bh-border)] px-4 py-3">
          <div className="min-w-0">
            <DialogPrimitive.Title className="truncate text-[14.5px] font-semibold">
              {title}
            </DialogPrimitive.Title>
            {subtitle && (
              <DialogPrimitive.Description className="truncate text-[12px] text-[var(--bh-text-muted)]">
                {subtitle}
              </DialogPrimitive.Description>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerActions}
            <DialogPrimitive.Close asChild>
              <Button variant="outline" size="sm" aria-label="关闭抽屉">
                关闭 (Esc)
              </Button>
            </DialogPrimitive.Close>
          </div>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto p-5', bodyClassName)}>{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/* Radix DropdownMenu */
export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export const DropdownMenuSeparator = ({ className }: { className?: string }) => (
  <DropdownPrimitive.Separator className={cn('my-1 h-px bg-[var(--bh-border)]', className)} />
);

export function DropdownMenuContent({
  children,
  align = 'end',
  className,
}: {
  children: React.ReactNode;
  align?: 'start' | 'center' | 'end';
  className?: string;
}) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        align={align}
        sideOffset={5}
        className={cn(
          'z-50 min-w-[192px] rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)] p-1 text-[13px] text-[var(--bh-text-primary)] bh-popover-shadow',
          className,
        )}
      >
        {children}
      </DropdownPrimitive.Content>
    </DropdownPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  children,
  onSelect,
  danger,
  disabled,
  className,
}: {
  children: React.ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <DropdownPrimitive.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        'flex cursor-pointer select-none items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 outline-none transition-colors duration-150 data-[highlighted]:bg-[var(--bh-bg-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        danger && 'text-[var(--bh-red)]',
        className,
      )}
    >
      {children}
    </DropdownPrimitive.Item>
  );
}

/* Radix Popover */
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({
  children,
  align = 'start',
  className,
}: {
  children: React.ReactNode;
  align?: 'start' | 'center' | 'end';
  className?: string;
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={6}
        className={cn(
          'z-50 w-64 rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)] p-2 text-[13px] text-[var(--bh-text-primary)] bh-popover-shadow',
          className,
        )}
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}

/* Radix Tabs */
export const Tabs = TabsPrimitive.Root;
export const TabsList = ({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) => (
  <TabsPrimitive.List
    className={cn('grid gap-1 border-b border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-2', className)}
    {...props}
  />
);
export const TabsTrigger = ({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) => (
  <TabsPrimitive.Trigger
    className={cn(
      'rounded-[6px] px-2 py-1.5 text-center text-[12.5px] font-medium text-[var(--bh-text-secondary)] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)] data-[state=active]:bg-[var(--bh-bg-active)] data-[state=active]:font-semibold data-[state=active]:text-[var(--bh-text-primary)]',
      className,
    )}
    {...props}
  />
);
export const TabsContent = TabsPrimitive.Content;

/* Radix Tooltip (thin wrapper over pinned @radix-ui/react-hover-card) */
export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  className,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const suppressedRef = React.useRef(false);
  const triggerElRef = React.useRef<HTMLElement | null>(null);

  const isTriggerHiddenByModal = () =>
    Boolean(triggerElRef.current?.closest('[aria-hidden="true"], [data-aria-hidden="true"]'));

  return (
    <HoverCardPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (next && (suppressedRef.current || isTriggerHiddenByModal())) {
          setOpen(false);
          return;
        }
        setOpen(next);
      }}
      openDelay={200}
      closeDelay={80}
    >
      <HoverCardPrimitive.Trigger
        asChild
        onPointerEnter={(e) => {
          triggerElRef.current = e.currentTarget;
          if (e.pointerType === 'touch') {
            suppressedRef.current = true;
            setOpen(false);
            return;
          }
          suppressedRef.current = false;
        }}
        onPointerDown={(e) => {
          triggerElRef.current = e.currentTarget;
          suppressedRef.current = true;
          setOpen(false);
        }}
        onClick={(e) => {
          triggerElRef.current = e.currentTarget;
          suppressedRef.current = true;
          setOpen(false);
        }}
        onFocus={(e) => {
          triggerElRef.current = e.currentTarget;
          if (suppressedRef.current || isTriggerHiddenByModal()) {
            setOpen(false);
          }
        }}
        onBlur={(e) => {
          setOpen(false);
          if (!e.currentTarget.closest('[aria-hidden="true"], [data-aria-hidden="true"]')) {
            suppressedRef.current = false;
          }
        }}
      >
        {children}
      </HoverCardPrimitive.Trigger>
      <HoverCardPrimitive.Portal>
        <HoverCardPrimitive.Content
          role="tooltip"
          side={side}
          align={align}
          sideOffset={6}
          className={cn(
            'z-50 max-w-[240px] rounded-[6px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)] px-2.5 py-1 text-[12px] leading-snug text-[var(--bh-text-primary)] bh-popover-shadow',
            className,
          )}
        >
          {content}
        </HoverCardPrimitive.Content>
      </HoverCardPrimitive.Portal>
    </HoverCardPrimitive.Root>
  );
}

/* Radix Collapsible */
export const Collapsible = CollapsiblePrimitive.Root;
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger;
export const CollapsibleContent = CollapsiblePrimitive.Content;

/* Radix Select */
export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      'inline-flex h-7 items-center justify-between gap-1.5 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] px-2.5 text-[12.5px] font-medium text-[var(--bh-text-secondary)] transition-colors duration-150 hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)] focus:border-[var(--bh-accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45',
      className,
    )}
    {...props}
  >
    <span className="truncate">{children}</span>
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = 'SelectTrigger';

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = 'popper', ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      position={position}
      sideOffset={6}
      className={cn(
        'z-50 max-h-[260px] min-w-[160px] overflow-hidden rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)] p-1 text-[var(--bh-text-primary)] bh-popover-shadow',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.Viewport className="p-0.5">{children}</SelectPrimitive.Viewport>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = 'SelectContent';

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      'relative flex w-full cursor-pointer select-none items-center rounded-[5px] py-1.5 pl-7 pr-2.5 text-[12.5px] text-[var(--bh-text-primary)] outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--bh-bg-hover)]',
      className,
    )}
    {...props}
  >
    <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
      <SelectPrimitive.ItemIndicator>
        <Check className="h-3.5 w-3.5 text-[var(--bh-accent)]" aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
    </span>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
));
SelectItem.displayName = 'SelectItem';

