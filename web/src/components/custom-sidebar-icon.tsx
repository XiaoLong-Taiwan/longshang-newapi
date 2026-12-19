import { sidebarIconSchema } from '@/lib/custom-sidebar-links'
import { cn } from '@/lib/utils'

/** Social SVGs from Simple Icons, https://github.com/simple-icons/simple-icons (CC0-1.0). */
export function CustomSidebarIcon(props: {
  name: string
  color?: 'auto' | 'black' | 'white'
  className?: string
}) {
  const builtin = /^(discord|telegram|qq|wechat|whatsapp|github)$/.test(
    props.name
  )
  if (!props.name || !sidebarIconSchema.safeParse(props.name).success) {
    return null
  }
  let source = props.name
  if (builtin) {
    const variant = props.color === 'white' ? 'white' : 'black'
    source = `/icons/social/${props.name}-${variant}.svg`
  }
  return (
    <img
      src={source}
      alt=''
      aria-hidden='true'
      referrerPolicy='no-referrer'
      className={cn(
        'size-4 shrink-0 object-contain',
        {
          'brightness-0 dark:invert': !props.color || props.color === 'auto',
          'brightness-0': props.color === 'black',
          'brightness-0 invert': props.color === 'white',
        },
        props.className
      )}
    />
  )
}
