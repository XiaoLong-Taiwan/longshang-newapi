import { HugeiconsIcon } from '@hugeicons/react'

import { PlatformLogo } from '@/components/platform-logo'
import {
  sidebarIconPresets,
  sidebarIconSchema,
  type SidebarIconColor,
} from '@/lib/custom-sidebar-links'
import { cn } from '@/lib/utils'

/** Social SVGs from Simple Icons, https://github.com/simple-icons/simple-icons (CC0-1.0). */
export function CustomSidebarIcon(props: {
  name: string
  color?: SidebarIconColor
  className?: string
}) {
  const icon = sidebarIconSchema.safeParse(props.name)
  if (!icon.success || !icon.data) return null
  const preset = sidebarIconPresets[icon.data]
  if (preset?.icon) {
    return (
      <HugeiconsIcon
        icon={preset.icon}
        aria-hidden='true'
        className={cn(
          'size-4 shrink-0',
          props.color === 'black' && 'text-black',
          props.color === 'white' && 'text-white',
          props.className
        )}
      />
    )
  }
  let source = icon.data
  if (preset) {
    const variant = props.color === 'white' ? 'white' : 'black'
    source = `/icons/social/${icon.data}-${variant}.svg`
  }
  const color =
    props.color === 'original' && source.startsWith('/') ? 'auto' : props.color
  return (
    <PlatformLogo
      src={source}
      className={cn('size-4', props.className)}
      imageClassName={cn({
        'brightness-0 dark:invert': !color || color === 'auto',
        'brightness-0': color === 'black',
        'brightness-0 invert': color === 'white',
      })}
    />
  )
}
