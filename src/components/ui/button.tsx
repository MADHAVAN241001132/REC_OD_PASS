import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rec-purple disabled:pointer-events-none disabled:opacity-50 min-h-[44px] px-4 py-2',
  {
    variants: {
      variant: {
        default: 'bg-primary-container text-white hover:bg-primary shadow-sm',
        accent: 'bg-secondary-container text-on-secondary-fixed hover:bg-rec-gold font-bold shadow-sm',
        outline: 'border-[1.5px] border-primary-container bg-transparent text-primary-container hover:bg-rec-lavender',
        secondary: 'bg-rec-lavender text-primary-container hover:bg-primary-fixed',
        ghost: 'hover:bg-surface-container text-text-primary',
        destructive: 'bg-status-rejected text-white hover:bg-[#b71c1c]',
      },
      size: {
        default: 'min-h-[44px] px-4 py-2',
        sm: 'min-h-[36px] px-3 py-1.5 text-xs',
        lg: 'min-h-[48px] px-6 py-3 text-base',
        icon: 'h-11 w-11 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
