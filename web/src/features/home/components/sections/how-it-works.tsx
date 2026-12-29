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
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type HomeGuideStep =
  | {
      label: string
      to:
        | '/pricing'
        | '/sign-in'
        | '/sign-up'
        | '/keys'
        | '/playground'
        | '/dashboard'
    }
  | { label: string; href: string }

export function HowItWorks(props: {
  steps: HomeGuideStep[]
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const steps = props.steps.slice(0, 3)
  if (!steps.length) return props.children ?? null
  const split = Boolean(props.children)
  return (
    <section
      className={cn(
        'py-8 sm:py-10',
        split ? '@container/guide' : '@container/steps'
      )}
    >
      <div
        className={cn(
          'grid min-w-0 items-center gap-7',
          split &&
            '@4xl/guide:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @4xl/guide:gap-12'
        )}
      >
        <div className={cn('min-w-0 max-lg:px-3', !split && 'text-center')}>
          <AnimateInView
            as='h2'
            className='text-2xl font-semibold tracking-tight sm:text-3xl'
          >
            {steps.length === 3
              ? t('Three steps to get started')
              : t('Getting started')}
          </AnimateInView>
          <ol
            className={cn(
              'mt-5 grid gap-3',
              !split && '@3xl/steps:grid-cols-3'
            )}
          >
            {steps.map((step, index) => (
              <AnimateInView
                as='li'
                key={step.label}
                className='min-w-0'
                delay={(index + 1) * 80}
              >
                <h3 className='flex min-w-0 items-center gap-2'>
                  <span
                    className='bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-md font-mono text-sm font-semibold'
                    aria-hidden
                  >
                    0{index + 1}
                  </span>
                  <Button
                    className='h-auto min-h-11 justify-start px-1 text-left wrap-anywhere whitespace-normal'
                    variant='link'
                    render={
                      'href' in step ? (
                        <a href={step.href} />
                      ) : (
                        <Link to={step.to} />
                      )
                    }
                  >
                    {step.label}
                  </Button>
                </h3>
              </AnimateInView>
            ))}
          </ol>
        </div>
        {split && (
          <AnimateInView className='min-w-0' threshold={0} delay={120}>
            {props.children}
          </AnimateInView>
        )}
      </div>
    </section>
  )
}
