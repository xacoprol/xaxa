import { cn } from "@/lib/utils";
import { ButtonHTMLAttributes, forwardRef } from "react";

type Variant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "teal"
  | "emerald"
  | "amber"
  | "sky"
  | "rose";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "bg-navy text-white hover:bg-navy-800 focus-visible:ring-navy",
  secondary:
    "bg-white text-navy border border-stone-200 hover:bg-stone-50 focus-visible:ring-navy/30",
  ghost: "bg-transparent text-stone-600 hover:bg-stone-100 focus-visible:ring-navy/30",
  danger:
    "bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600",
  teal: "bg-teal text-white hover:bg-teal-600 focus-visible:ring-teal",
  emerald:
    "bg-teal text-white hover:bg-teal-600 focus-visible:ring-teal",
  amber:
    "bg-amber-600 text-white hover:bg-amber-700 focus-visible:ring-amber-600",
  sky: "bg-sky-600 text-white hover:bg-sky-700 focus-visible:ring-sky-600",
  rose: "bg-rose-600 text-white hover:bg-rose-700 focus-visible:ring-rose-600",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-5 text-base",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "primary",
      size = "md",
      loading,
      disabled,
      children,
      ...props
    },
    ref
  ) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
        "disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {loading && (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      )}
      {children}
    </button>
  )
);
Button.displayName = "Button";
