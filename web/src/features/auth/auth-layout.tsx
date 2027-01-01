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
import { ArrowUpRight, Code2, Layers3, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AuthPageIcon } from '@/components/auth-page-icon'
import { LanguageSwitcher } from '@/components/language-switcher'
import { ThemeSwitch } from '@/components/theme-switch'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'
import { cn } from '@/lib/utils'

type AuthHeadingProps = {
  kind: React.ComponentProps<typeof AuthPageIcon>['kind']
  title: string
}

export function AuthHeading(props: AuthHeadingProps) {
  return (
    <h1 className='flex min-w-0 items-center gap-3 text-left text-2xl font-semibold tracking-tight sm:text-3xl'>
      <IconBadge
        size='lg'
        tone='primary'
        className='sm:size-12 sm:[&>svg]:size-6'
      >
        <AuthPageIcon kind={props.kind} className='size-5 sm:size-6' />
      </IconBadge>
      <span className='min-w-0 wrap-anywhere'>{props.title}</span>
    </h1>
  )
}

type AuthLayoutProps = {
  children: React.ReactNode
  alignIntroWithHeading?: boolean
}

export function AuthLayout(props: AuthLayoutProps) {
  const { t } = useTranslation()
  const { systemName, logo, loading } = useSystemConfig()

  return (
    <div className='bg-background relative isolate flex min-h-svh flex-col px-4 sm:px-8'>
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_left,color-mix(in_srgb,var(--primary)_9%,transparent),transparent_60%)]'
      />
      <header className='mx-auto flex w-full max-w-7xl items-center justify-between gap-3 pt-[max(1rem,env(safe-area-inset-top))] sm:pt-6'>
        <Link
          to='/'
          className='flex min-h-11 min-w-0 items-center gap-2 transition-opacity hover:opacity-80'
        >
          <div className='relative h-8 w-8'>
            {loading ? (
              <Skeleton className='absolute inset-0 rounded-md' />
            ) : (
              <img
                src={logo}
                referrerPolicy='no-referrer'
                alt={t('Logo')}
                className='h-8 w-8 rounded-md object-cover'
              />
            )}
          </div>
          {loading ? (
            <Skeleton className='h-6 w-24' />
          ) : (
            <span className='truncate text-lg font-semibold'>{systemName}</span>
          )}
        </Link>
        <div className='flex shrink-0 items-center gap-1'>
          <LanguageSwitcher />
          <ThemeSwitch />
        </div>
      </header>
      <main
        className={cn(
          'mx-auto grid w-full max-w-6xl flex-1 items-center gap-14 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))] lg:grid-cols-[1.05fr_1fr]',
          props.alignIntroWithHeading
            ? 'lg:content-center lg:items-start lg:pt-8'
            : 'lg:py-16'
        )}
      >
        <section
          aria-label={t('Account access')}
          className='auth-access-panel bg-card border-border/70 mx-auto w-full max-w-[500px] min-w-0 rounded-md border px-4 py-6 shadow-[var(--surface-shadow)] sm:p-10'
        >
          {props.children}
        </section>
        <aside
          className={cn(
            'hidden min-w-0 lg:order-first lg:block',
            props.alignIntroWithHeading && 'lg:pt-10'
          )}
        >
          <p className='text-primary mb-6 text-sm font-medium'>
            {t('AI Application Infrastructure Foundation')}
          </p>
          <h2 className='max-w-lg text-5xl leading-[1.15] font-semibold tracking-tight'>
            {t('Unified API Gateway for')}
            <br />
            <span className='text-primary'>{t('Vast Range of AI Models')}</span>
          </h2>
          <p className='text-muted-foreground mt-6 max-w-md text-base leading-8'>
            {t(
              'Access a vast selection of models via a standard, unified API protocol. Power AI applications, manage digital assets, and connect the Future.'
            )}
          </p>
          <div className='mt-10 space-y-5'>
            <div className='flex items-center gap-4'>
              <div className='bg-primary/10 text-primary flex size-12 shrink-0 items-center justify-center rounded-md'>
                <Layers3 aria-hidden='true' className='size-5' />
              </div>
              <p className='text-sm font-medium'>
                {t('Multi-protocol Compatible')}
              </p>
            </div>
            <div className='flex items-center gap-4'>
              <div className='bg-primary/10 text-primary flex size-12 shrink-0 items-center justify-center rounded-md'>
                <ShieldCheck aria-hidden='true' className='size-5' />
              </div>
              <p className='text-sm font-medium'>{t('Secure & Reliable')}</p>
            </div>
            <div className='flex items-center gap-4'>
              <div className='bg-primary/10 text-primary flex size-12 shrink-0 items-center justify-center rounded-md'>
                <Code2 aria-hidden='true' className='size-5' />
              </div>
              <p className='text-sm font-medium'>{t('Developer Friendly')}</p>
            </div>
          </div>
          <Button
            variant='link'
            className='mt-8 px-0'
            render={<Link to='/pricing' />}
          >
            {t('View Pricing')}
            <ArrowUpRight aria-hidden='true' className='size-4' />
          </Button>
        </aside>
      </main>
    </div>
  )
}
