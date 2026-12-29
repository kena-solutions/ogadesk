import { cn } from '@/lib/utils';

/** A grey placeholder block that pulses while the real content loads. */
export function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <div aria-hidden="true" className={cn('bg-muted animate-pulse rounded-md', className)} {...props} />;
}
