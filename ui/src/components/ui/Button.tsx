import { forwardRef, type ButtonHTMLAttributes } from 'react';
import clsx from 'clsx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--accent-btn-bg)] text-[var(--accent-btn-fg)] border border-transparent hover:opacity-92',
  secondary:
    'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-strong)] hover:bg-[var(--bg-raised)]',
  ghost:
    'bg-transparent text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]',
  danger:
    'bg-[var(--sem-negative-bg)] text-[var(--sem-negative)] border border-[var(--sem-negative)]/25 hover:bg-[var(--sem-negative)] hover:text-white',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-9 px-4 text-[13px] gap-2',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={clsx(
          'inline-flex items-center justify-center whitespace-nowrap font-medium',
          'rounded-[var(--radius-control)] cursor-pointer select-none',
          'transition-[color,background-color,border-color,opacity,transform] duration-150',
          'active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none',
          variantClasses[variant],
          sizeClasses[size],
          className
        )}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
