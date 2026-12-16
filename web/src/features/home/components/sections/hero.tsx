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
import { CherryStudio } from '@lobehub/icons'
import { Link } from '@tanstack/react-router'
import { ArrowRight, BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

import { HeroTerminalDemo } from '../hero-terminal-demo'

interface HeroProps {
  className?: string
  isAuthenticated?: boolean
}

export function Hero(props: HeroProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const docsUrl =
    (status?.docs_link as string | undefined) || 'https://docs.newapi.pro'

  return (
    <section
      className={cn(
        'public-page-glow relative px-4 pt-32 pb-14 sm:px-6 sm:pt-36 sm:pb-20 lg:pt-40 lg:pb-24',
        props.className
      )}
    >
      <div className='mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-2 lg:gap-14'>
        <div className='min-w-0'>
          <p className='text-primary mb-5 text-sm font-medium'>
            {t('AI Application Infrastructure Foundation')}
          </p>
          <h1 className='text-[clamp(2rem,4vw,3.5rem)] leading-[1.18] font-semibold tracking-tight [text-wrap:balance]'>
            {t('Unified API Gateway for')}
            <br />
            <span className='text-primary'>{t('Vast Range of AI Models')}</span>
          </h1>
          <p className='text-muted-foreground mt-6 max-w-xl text-base leading-7'>
            {t(
              'Access a vast selection of models via a standard, unified API protocol. Power AI applications, manage digital assets, and connect the Future.'
            )}
          </p>
          <div className='mt-8 flex flex-wrap gap-3'>
            <Button
              className='h-12 px-6'
              render={
                <Link to={props.isAuthenticated ? '/dashboard' : '/sign-up'} />
              }
            >
              {props.isAuthenticated ? t('Go to Dashboard') : t('Get Started')}
              <ArrowRight aria-hidden='true' className='size-4' />
            </Button>
            <Button
              variant='outline'
              className='bg-card h-12 px-6'
              render={<Link to='/pricing' />}
            >
              {t('View Pricing')}
            </Button>
            <Button
              variant='ghost'
              className='h-12 px-4'
              render={
                docsUrl.startsWith('http') ? (
                  <a href={docsUrl} target='_blank' rel='noopener noreferrer' />
                ) : (
                  <Link to={docsUrl} />
                )
              }
            >
              <BookOpen aria-hidden='true' className='size-4' />
              {t('Docs')}
            </Button>
          </div>
          <div className='border-border/70 mt-9 border-t pt-5'>
            <p className='text-muted-foreground mb-1 text-xs font-medium'>
              {t('Supported Applications')}
            </p>
            <p className='text-muted-foreground mb-3 text-xs leading-relaxed'>
              {t(
                'Supports one-click configuration and perfectly adapts to NewAPI multi-protocol configuration.'
              )}
            </p>
            <div className='flex flex-wrap gap-2'>
              <Button
                variant='outline'
                className='bg-card min-h-11 px-4'
                render={
                  <a
                    href='https://cherry-ai.com'
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                <CherryStudio.Color size={20} />
                Cherry Studio
              </Button>
              <Button
                variant='outline'
                className='bg-card min-h-11 px-4'
                render={
                  <a
                    href='https://ccswitch.io'
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                CC Switch
              </Button>
            </div>
          </div>
        </div>
        <div className='min-w-0'>
          <HeroTerminalDemo />
        </div>
      </div>
    </section>
  )
}
