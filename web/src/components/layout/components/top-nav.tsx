/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Link, useRouterState } from '@tanstack/react-router'
import { Ellipsis, LockKeyhole } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

import { visibleLinks } from '../lib/nav-width'
import type { TopNavLink } from '../types'

const linkLabelClassName =
  'inline-flex items-center text-sm font-medium lg:text-base'

type TopNavProps = {
  links: TopNavLink[]
  landmark?: boolean
  onSelectLink?: (
    event: React.MouseEvent<HTMLAnchorElement>,
    link: TopNavLink
  ) => void
}

export function TopNav({ links, onSelectLink, landmark }: TopNavProps) {
  const { t } = useTranslation()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const active = links.findIndex(
    (link) =>
      link.isActive ||
      (!link.external &&
        (pathname === link.href ||
          (link.href !== '/' && pathname.startsWith(`${link.href}/`))))
  )
  const container = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const [sizes, setSizes] = useState<{ widths: number[]; space: number }>({
    widths: [],
    space: 0,
  })
  const labelKey = JSON.stringify(
    links.map((link) => [link.title, link.requiresAuth])
  )
  useLayoutEffect(() => {
    const parent = container.current
    const measure = labels.current
    if (!parent || !measure) return
    const update = () =>
      setSizes({
        space: parent.clientWidth,
        widths: Array.from(
          measure.children,
          (el) => (el as HTMLElement).offsetWidth + 5
        ),
      })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(parent)
    observer.observe(measure)
    return () => observer.disconnect()
  }, [labelKey])
  const shown =
    sizes.widths.length === links.length
      ? visibleLinks(sizes.widths, sizes.space, active, 44)
      : links.map((_, index) => index)
  const linkElement = (link: TopNavLink, index: number, menu: boolean) => {
    const content = (
      <>
        {link.title}
        {link.requiresAuth && (
          <LockKeyhole className='ms-1 size-3.5 shrink-0' aria-hidden />
        )}
      </>
    )
    const attrs = {
      'aria-current': index === active ? ('page' as const) : undefined,
      'aria-disabled': link.disabled,
      title: link.requiresAuth ? t('Sign in required') : undefined,
      onClick: (e: React.MouseEvent<HTMLAnchorElement>) =>
        onSelectLink?.(e, link),
      className: cn(
        linkLabelClassName,
        'rounded-lg hover:bg-accent hover:text-accent-foreground',
        menu
          ? 'w-full py-2 wrap-anywhere'
          : 'shrink-0 whitespace-nowrap px-3 min-h-10',
        index === active
          ? 'bg-accent text-accent-foreground'
          : 'text-muted-foreground',
        link.disabled && 'pointer-events-none opacity-50'
      ),
    }
    return link.external ? (
      <a
        key={`${link.title}-${link.href}`}
        href={link.href}
        target='_blank'
        rel='noopener noreferrer'
        tabIndex={link.disabled ? -1 : undefined}
        {...attrs}
      >
        {content}
      </a>
    ) : (
      <Link
        key={`${link.title}-${link.href}`}
        to={link.href}
        disabled={link.disabled}
        {...attrs}
      >
        {content}
      </Link>
    )
  }
  return (
    <div
      ref={container}
      role={landmark ? 'navigation' : undefined}
      className='relative hidden min-w-10 flex-1 items-center justify-end gap-1 lg:flex'
    >
      <div
        className='pointer-events-none invisible absolute inset-0 overflow-hidden'
        aria-hidden
      >
        <div ref={labels} className='flex w-max whitespace-nowrap'>
          {links.map((link) => (
            <span
              className={cn(linkLabelClassName, 'px-3')}
              key={`${link.title}-${link.href}`}
            >
              {link.title}
              {link.requiresAuth && <LockKeyhole className='ms-1 size-3.5' />}
            </span>
          ))}
        </div>
      </div>
      {shown.map((index) => linkElement(links[index], index, false))}
      {shown.length < links.length && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            render={
              <Button
                variant='ghost'
                size='icon'
                aria-label={t('More')}
                className='size-10 shrink-0'
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='max-w-[min(24rem,90vw)]'>
            {links.map((link, index) =>
              shown.includes(index) ? null : (
                <DropdownMenuItem
                  disabled={link.disabled}
                  key={`${link.title}-${link.href}`}
                  render={linkElement(link, index, true)}
                />
              )
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
