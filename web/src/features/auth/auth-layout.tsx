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
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/components/language-switcher'
import { ThemeSwitch } from '@/components/theme-switch'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'

type AuthLayoutProps = {
  children: React.ReactNode
}

export function AuthLayout({ children }: AuthLayoutProps) {
  const { t } = useTranslation()
  const { systemName, logo, loading } = useSystemConfig()

  return (
    <div className='public-page-glow relative flex min-h-svh max-w-none flex-col bg-[radial-gradient(circle_at_top,hsl(var(--primary)/.12),transparent_42%)] px-4'>
      <header className='mx-auto flex w-full max-w-7xl items-center justify-between gap-3 pt-[max(1rem,env(safe-area-inset-top))] sm:pt-6'>
        <Link
          to='/'
          className='flex min-h-11 min-w-0 items-center gap-2 transition-opacity hover:opacity-80'
        >
          <div className='relative h-8 w-8'>
            {loading ? (
              <Skeleton className='absolute inset-0 rounded-full' />
            ) : (
              <img
                src={logo}
                alt={t('Logo')}
                className='h-8 w-8 rounded-full object-cover'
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
      <main className='flex flex-1 items-center justify-center py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:py-12'>
        <div className='bg-card/95 border-border/70 flex w-full max-w-[480px] flex-col justify-center space-y-4 rounded-[18px] border px-5 py-8 shadow-[var(--surface-shadow),0_24px_80px_hsl(var(--primary)/.08)] backdrop-blur sm:p-10 [&_button[type=submit]]:min-h-12 [&_input]:min-h-12 [&_input]:rounded-[18px]'>
          {children}
        </div>
      </main>
    </div>
  )
}
