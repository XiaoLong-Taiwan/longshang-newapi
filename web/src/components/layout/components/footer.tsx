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
import { Link } from '@tanstack/react-router'
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { HtmlContent } from '@/components/html-content'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { cn } from '@/lib/utils'

import type { TopNavLink } from '../types'
import { NavLinkItem } from './nav-link-item'

interface FooterLink {
  text: string
  href: string
}

interface FooterColumnProps {
  title: string
  links: FooterLink[]
}

interface FooterProps {
  logo?: string
  name?: string
  columns?: FooterColumnProps[]
  copyright?: string
  className?: string
}

function FooterLinkItem(props: {
  link: FooterLink | TopNavLink
  className?: string
}) {
  const { t } = useTranslation()
  const item = props.link
  const link =
    'text' in item
      ? {
          title: t(item.text),
          href: item.href,
          external: item.href.startsWith('http'),
        }
      : item

  return (
    <NavLinkItem
      link={link}
      className={cn('text-sm duration-200', props.className)}
    />
  )
}

function FooterNavigation() {
  const { t } = useTranslation()
  const links = useTopNavLinks().filter(
    (link) =>
      !link.disabled &&
      !link.requiresAuth &&
      link.href !== '/' &&
      link.href !== '/dashboard'
  )
  if (!links.length) return null

  return (
    <nav
      aria-label={t('Footer')}
      className='flex min-w-0 flex-wrap items-center justify-center sm:gap-x-1 md:justify-end'
    >
      {links.map((link) => (
        <FooterLinkItem
          key={link.title}
          link={link}
          className='hover:text-primary hover:bg-primary/5 focus-visible:text-primary inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 py-2 text-center font-medium wrap-anywhere sm:px-3'
        />
      ))}
    </nav>
  )
}

// Renders User Agreement / Privacy Policy links inline with the parent's
// copyright row when either is configured in System Settings → Site. Emits
// fragmented siblings so the parent flex container's gap controls spacing.
function LegalLinks(props: { leadingSeparator?: boolean }) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const items: { key: string; label: string; href: string }[] = []
  if (status?.user_agreement_enabled) {
    items.push({
      key: 'user-agreement',
      label: t('User Agreement'),
      href: '/user-agreement',
    })
  }
  if (status?.privacy_policy_enabled) {
    items.push({
      key: 'privacy-policy',
      label: t('Privacy Policy'),
      href: '/privacy-policy',
    })
  }
  if (items.length === 0) {
    return null
  }
  return (
    <>
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {(props.leadingSeparator || index > 0) && (
            <span
              aria-hidden='true'
              className={cn(
                'text-muted-foreground/30',
                index === 0 && 'max-lg:hidden'
              )}
            >
              ·
            </span>
          )}
          <Link
            to={item.href}
            className='hover:text-foreground transition-colors duration-200'
          >
            {item.label}
          </Link>
        </Fragment>
      ))}
    </>
  )
}

// inline=true returns just the inner span for composition in a parent flex
// row. inline=false wraps in a centered div (default).
function ProjectAttribution(props: { currentYear: number; inline?: boolean }) {
  const { t } = useTranslation()
  const content = (
    <span className='min-w-0 text-center [overflow-wrap:anywhere]'>
      &copy; {props.currentYear}{' '}
      <a
        href='https://github.com/QuantumNous/new-api'
        target='_blank'
        rel='noopener noreferrer'
        className='text-foreground/70 hover:text-foreground font-medium transition-colors'
      >
        {t('New API')}
      </a>
      . Frontend design and development by New API contributors.{' '}
      <a
        href='https://github.com/XiaoLong-Taiwan/longshang-newapi'
        target='_blank'
        rel='noopener noreferrer'
        className='text-foreground/70 hover:text-foreground inline-block max-w-full font-medium transition-colors'
      >
        XiaoLong-Taiwan/longshang-newapi
      </a>
    </span>
  )
  if (props.inline) {
    return content
  }
  return (
    <div className='text-muted-foreground min-w-0 text-center text-xs leading-5'>
      {content}
    </div>
  )
}

export function Footer(props: FooterProps) {
  const { t } = useTranslation()
  const {
    systemName,
    logo: systemLogo,
    footerHtml,
    demoSiteEnabled,
  } = useSystemConfig()

  const displayLogo = systemLogo || props.logo || '/logo.png'
  const displayName = systemName || props.name || 'New API'
  const isDemoSiteMode = Boolean(demoSiteEnabled)
  const [currentYear] = useState(() => new Date().getFullYear())

  const fallbackColumns = useMemo<FooterColumnProps[]>(
    () => [
      {
        title: t('footer.columns.about.title'),
        links: [
          {
            text: t('footer.columns.about.links.aboutProject'),
            href: 'https://docs.newapi.pro/wiki/project-introduction/',
          },
          {
            text: t('footer.columns.about.links.contact'),
            href: 'https://docs.newapi.pro/support/community-interaction/',
          },
          {
            text: t('footer.columns.about.links.features'),
            href: 'https://docs.newapi.pro/wiki/features-introduction/',
          },
        ],
      },
      {
        title: t('footer.columns.docs.title'),
        links: [
          {
            text: t('footer.columns.docs.links.quickStart'),
            href: 'https://docs.newapi.pro/getting-started/',
          },
          {
            text: t('footer.columns.docs.links.installation'),
            href: 'https://docs.newapi.pro/installation/',
          },
          {
            text: t('footer.columns.docs.links.apiDocs'),
            href: 'https://docs.newapi.pro/api/',
          },
        ],
      },
      {
        title: t('footer.columns.related.title'),
        links: [
          {
            text: t('footer.columns.related.links.oneApi'),
            href: 'https://github.com/songquanpeng/one-api',
          },
          {
            text: t('footer.columns.related.links.midjourney'),
            href: 'https://github.com/novicezk/midjourney-proxy',
          },
          {
            text: t('footer.columns.related.links.newApiKeyTool'),
            href: 'https://github.com/Calcium-Ion/new-api-key-tool',
          },
        ],
      },
    ],
    [t]
  )

  const displayColumns = props.columns ?? fallbackColumns

  if (footerHtml) {
    return (
      <footer
        className={cn(
          'border-border/40 relative z-10 border-t',
          props.className
        )}
      >
        <div className='public-page-frame py-5'>
          <div className='bg-muted/20 border-border/50 flex flex-col items-center justify-between gap-4 rounded-2xl border px-4 py-4 backdrop-blur-sm sm:px-5 lg:flex-row'>
            <HtmlContent
              variant='embedded'
              content={footerHtml}
              className='custom-footer text-muted-foreground max-w-full min-w-0 text-center text-sm wrap-anywhere lg:text-left'
            />
            <div className='border-border/60 text-muted-foreground/45 flex w-full min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t pt-4 text-xs lg:w-auto lg:justify-end lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5'>
              <LegalLinks />
              <ProjectAttribution currentYear={currentYear} inline />
            </div>
          </div>
        </div>
      </footer>
    )
  }

  return (
    <footer
      className={cn('border-border/40 relative z-10 border-t', props.className)}
    >
      <div className='public-page-frame py-6 md:py-9'>
        <div
          className={cn(
            'flex flex-col justify-between max-lg:px-3 md:flex-row',
            isDemoSiteMode ? 'gap-10 md:gap-16' : 'items-center gap-3 md:gap-8'
          )}
        >
          {/* Brand column */}
          <div
            className={cn(
              'min-w-0 wrap-anywhere',
              !isDemoSiteMode && 'max-md:text-center md:max-w-[45%]'
            )}
          >
            <Link
              to='/'
              aria-label={displayName}
              className='hover:text-primary inline-flex max-w-full items-center gap-2.5 transition-colors'
            >
              <img
                src={displayLogo}
                alt={displayName}
                className='size-8 shrink-0 rounded-md object-contain'
              />
              <span className='min-w-0 text-base font-semibold tracking-tight'>
                {displayName}
              </span>
            </Link>
            <p className='text-muted-foreground mt-1 text-sm leading-relaxed text-balance'>
              {t('Powerful API Management Platform')}
            </p>
          </div>

          {/* Links columns */}
          {isDemoSiteMode ? (
            <div className='grid min-w-0 grid-cols-1 gap-6 wrap-anywhere sm:grid-cols-3 lg:gap-16'>
              {displayColumns.map((column) => (
                <div key={column.title}>
                  <p className='text-muted-foreground/50 mb-3 text-xs font-medium tracking-wider uppercase'>
                    {t(column.title)}
                  </p>
                  <ul className='space-y-2.5'>
                    {column.links.map((link) => (
                      <li key={link.href}>
                        <FooterLinkItem link={link} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <FooterNavigation />
          )}
        </div>

        {/* Copyright + optional legal links inline on the left, project
            attribution on the right; wraps on narrow screens. */}
        <div className='border-border/60 mt-5 flex flex-col items-center justify-between gap-x-6 gap-y-2 border-t pt-5 wrap-anywhere max-lg:px-3 lg:flex-row'>
          <div className='text-muted-foreground flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs leading-5 lg:justify-start lg:text-left'>
            <span className='w-full lg:w-auto'>
              &copy; {currentYear} {displayName}.{' '}
              {props.copyright ?? t('footer.defaultCopyright')}
            </span>
            <LegalLinks leadingSeparator />
          </div>
          <ProjectAttribution currentYear={currentYear} />
        </div>
      </div>
    </footer>
  )
}
