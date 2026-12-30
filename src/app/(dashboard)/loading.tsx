import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown the moment a menu item is clicked, while the server answers. It also lets Next prefetch every page in the
 * app up to this point, which it skips for pages rendered on demand that have no loading screen.
 */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}
