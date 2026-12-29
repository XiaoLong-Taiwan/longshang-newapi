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
import { ArrowRight } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'
import { IconBadge } from '@/components/ui/icon-badge'
import { Item, ItemContent, ItemDescription } from '@/components/ui/item'
import { cn } from '@/lib/utils'

export type HomeGuideStep = {
  label: string
  description: string
} & (
  | {
      to:
        | '/pricing'
        | '/sign-in'
        | '/sign-up'
        | '/keys'
        | '/playground'
        | '/dashboard'
    }
  | { href: string }
)

export function HowItWorks(props: {
  steps: HomeGuideStep[]
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const id = useId()
  const steps = props.steps.slice(0, 3)
  if (!steps.length) return props.children ?? null
  const split = Boolean(props.children) && steps.length === 3
  return (
    <section
      className={cn(
        'py-8 sm:py-10',
        split ? '@container/guide' : '@container/steps'
      )}
    >
      <div
        className={cn(
          'grid min-w-0 grid-cols-1 items-stretch gap-7',
          split &&
            '@4xl/guide:grid-cols-[minmax(0,3fr)_minmax(0,5fr)] @4xl/guide:gap-6 @6xl/guide:gap-8'
        )}
      >
        <div
          className={cn(
            'flex min-w-0 flex-col max-lg:px-3',
            !split && 'text-center'
          )}
        >
          <AnimateInView
            as='h2'
            className='text-2xl font-semibold tracking-tight text-balance wrap-anywhere sm:text-3xl'
          >
            {steps.length === 3
              ? t('Three steps to get started')
              : t('Getting started')}
          </AnimateInView>
          <ol
            className={cn(
              'mt-5 grid gap-3',
              split
                ? '@4xl/guide:flex-1 @4xl/guide:auto-rows-fr'
                : '@3xl/steps:auto-cols-fr @3xl/steps:grid-flow-col',
              steps.length === 1 && 'mx-auto w-full max-w-lg'
            )}
          >
            {steps.map((step, index) => (
              <AnimateInView
                as='li'
                key={step.label}
                className='min-w-0'
                delay={(index + 1) * 80}
              >
                <Item
                  variant='outline'
                  render={
                    'href' in step ? (
                      <a href={step.href} />
                    ) : (
                      <Link to={step.to} />
                    )
                  }
                  aria-label={step.label}
                  aria-describedby={`${id}-step-${index}`}
                  className='bg-card text-card-foreground hover:border-primary/50 focus-visible:border-primary h-full flex-nowrap gap-3 p-3 text-left shadow-xs @5xl/guide:gap-4 @5xl/guide:p-4 @7xl/guide:gap-5 @7xl/guide:p-5'
                >
                  <IconBadge
                    size='lg'
                    tone='primary'
                    className='font-mono font-semibold @5xl/guide:size-12 @5xl/guide:text-lg'
                  >
                    0{index + 1}
                  </IconBadge>
                  <ItemContent className='min-w-0 wrap-anywhere @5xl/guide:gap-2'>
                    <h3 className='group-hover/item:text-primary group-focus-visible/item:text-primary text-base font-semibold transition-colors @5xl/guide:text-lg'>
                      {step.label}
                    </h3>
                    <ItemDescription
                      id={`${id}-step-${index}`}
                      className='line-clamp-none text-balance @6xl/guide:text-base'
                    >
                      {step.description}
                    </ItemDescription>
                  </ItemContent>
                  <ArrowRight
                    aria-hidden
                    className='text-primary size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover/item:translate-x-0.5 @5xl/guide:size-5'
                  />
                </Item>
              </AnimateInView>
            ))}
          </ol>
        </div>
        {props.children && (
          <AnimateInView className='min-w-0' threshold={0} delay={120}>
            {props.children}
          </AnimateInView>
        )}
      </div>
    </section>
  )
}
