import { PlatformLogo } from '@/components/platform-logo'
import {
  sidebarIconPresets,
  sidebarIconSchema,
  type SidebarIconColor,
} from '@/lib/custom-sidebar-links'
import { socialIcons } from '@/lib/monochrome-icons'
import { cn } from '@/lib/utils'

/** Social SVGs from Simple Icons, https://github.com/simple-icons/simple-icons (CC0-1.0). */
export function CustomSidebarIcon(props: {
  name: string
  color?: SidebarIconColor
  loading?: 'eager' | 'lazy'
  className?: string
}) {
  const icon = sidebarIconSchema.safeParse(props.name)
  if (!icon.success || !icon.data) return null
  const legacyName = /^\/icons\/social\/([a-z-]+)-(?:black|white)\.svg$/.exec(
    icon.data
  )?.[1]
  const name =
    legacyName && Object.hasOwn(socialIcons, legacyName)
      ? legacyName
      : icon.data
  const preset = sidebarIconPresets[name]
  if (preset && 'icon' in preset) {
    return (
      <preset.icon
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
  const color =
    props.color === 'original' && (preset || icon.data.startsWith('/'))
      ? 'auto'
      : props.color
  return (
    <PlatformLogo
      src={preset?.image ?? icon.data}
      loading={props.loading ?? 'eager'}
      className={cn('size-4', props.className)}
      imageClassName={cn({
        'brightness-0 dark:invert': !color || color === 'auto',
        'brightness-0': color === 'black',
        'brightness-0 invert': color === 'white',
      })}
    />
  )
}
