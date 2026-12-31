import type { SVGProps } from 'react'
import type { SimpleIcon } from 'simple-icons'

import { cn } from '@/lib/utils'

/** Branded buttons use the same path as the sidebar, tinted with currentColor. */
export function MonochromeBrandIcon({
  icon,
  children,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { icon: SimpleIcon }) {
  return (
    <svg
      role='img'
      aria-label={icon.title}
      viewBox='0 0 24 24'
      xmlns='http://www.w3.org/2000/svg'
      width='24'
      height='24'
      className={cn('fill-current', className)}
      {...props}
    >
      {children}
      <path d={icon.path} />
    </svg>
  )
}
