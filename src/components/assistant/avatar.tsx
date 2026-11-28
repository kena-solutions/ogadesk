import { cn } from '@/lib/utils'

// The assistant's icon. A fixed mark (public/brand/oga-avatar.svg), independent of the name the admin gives it.
export const ASSISTANT_AVATAR_SRC = '/brand/oga-avatar.svg'

export function AssistantAvatar({ className, alt = '' }: { className?: string; alt?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={ASSISTANT_AVATAR_SRC} alt={alt} aria-hidden={alt ? undefined : true} className={cn('size-8 shrink-0 rounded-full', className)} draggable={false} />
  )
}
