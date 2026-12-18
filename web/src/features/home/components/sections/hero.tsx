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
        'relative overflow-hidden px-4 pt-28 pb-16 sm:px-6 sm:pt-36 sm:pb-24 lg:pt-40 lg:pb-28',
        props.className
      )}
    >
      <div
        aria-hidden='true'
        className='bg-primary/10 pointer-events-none absolute -top-32 left-1/2 size-[32rem] -translate-x-1/2 rounded-full blur-3xl'
      />
      <div className='mx-auto grid max-w-6xl items-center gap-12 text-center lg:gap-16'>
        <div className='mx-auto max-w-4xl min-w-0'>
          <p className='text-primary mb-6 text-sm font-medium'>
            {t('AI Application Infrastructure Foundation')}
          </p>
          <h1 className='text-[clamp(2.5rem,5vw,4.5rem)] leading-[1.05] font-semibold tracking-[-0.04em] [text-wrap:balance]'>
            {t('Unified API Gateway for')}
            <br />
            <span className='text-primary'>{t('Vast Range of AI Models')}</span>
          </h1>
          <p className='text-muted-foreground mx-auto mt-7 max-w-2xl text-base leading-8 sm:text-lg'>
            {t(
              'Access Claude, ChatGPT, Gemini and DeepSeek through compatible API routes.'
            )}
          </p>
          <div className='mt-9 flex flex-wrap justify-center gap-3'>
            <Button
              className='shadow-primary/20 h-12 rounded-[18px] px-6 shadow-lg'
              render={
                <Link to={props.isAuthenticated ? '/dashboard' : '/sign-up'} />
              }
            >
              {props.isAuthenticated ? t('Go to Dashboard') : t('Get Started')}
              <ArrowRight aria-hidden='true' className='size-4' />
            </Button>
            <Button
              variant='outline'
              className='bg-card h-12 rounded-[18px] px-6'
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
          <div className='border-border/70 mx-auto mt-10 max-w-3xl border-t pt-6'>
            <p className='text-muted-foreground mb-1 text-xs font-medium'>
              {t('Supported Applications')}
            </p>
            <p className='text-muted-foreground mb-3 text-xs leading-relaxed'>
              {t(
                'Supports one-click configuration and perfectly adapts to NewAPI multi-protocol configuration.'
              )}
            </p>
            <div className='flex flex-wrap justify-center gap-2.5'>
              <Button
                variant='outline'
                className='bg-card min-h-11 rounded-[18px] px-4'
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
      </div>
      <div className='mx-auto mt-12 max-w-4xl'>
        <HeroTerminalDemo />
      </div>
    </section>
  )
}
