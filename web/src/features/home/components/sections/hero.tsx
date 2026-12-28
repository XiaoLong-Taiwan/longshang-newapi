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
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Card } from '@/components/ui/card'

import type { HomeAccess } from '../../lib/home-access'
import type { HomeLayout } from '../../lib/home-layout'
import { HeroButtons } from '../hero-buttons'

export function Hero(props: {
  access: HomeAccess
  layout: HomeLayout
  language?: string
}) {
  const { t } = useTranslation(undefined, { lng: props.language || undefined })
  const headingId = useId()

  return (
    <div className='pb-2'>
      <Card
        role='region'
        aria-labelledby={headingId}
        className='@container/hero relative isolate gap-0 py-0'
      >
        <div className='relative z-10 min-w-0 px-4 pt-5 pb-1 text-center @md/hero:px-6 @md/hero:pt-8 @3xl/hero:w-[56%] @3xl/hero:max-w-[60rem] @3xl/hero:py-[clamp(2.5rem,5cqw,5rem)] @3xl/hero:pr-0 @3xl/hero:pl-[clamp(2rem,5cqw,7rem)] @3xl/hero:text-left'>
          <h1
            id={headingId}
            className='font-serif text-[clamp(1.8rem,8.5cqw,3rem)] leading-[1.25] font-semibold text-balance [overflow-wrap:anywhere] @3xl/hero:text-[clamp(2.25rem,4.85cqw,4.5rem)]'
          >
            {props.layout.title.trim() || (
              <>
                {t('One API gateway')}{' '}
                <span className='text-primary block'>
                  {t('for your AI models')}
                </span>
              </>
            )}
          </h1>
          <p className='text-muted-foreground mx-auto mt-2 max-w-lg text-sm leading-relaxed text-pretty [overflow-wrap:anywhere] whitespace-pre-line @md/hero:mt-4 @md/hero:text-base @3xl/hero:mx-0 @5xl/hero:text-lg'>
            {props.layout.description.trim() ||
              t(
                'Connect to AI models, compare prices and track usage with one API.'
              )}
          </p>
          <HeroButtons
            access={props.access}
            layout={props.layout}
            language={props.language}
          />
        </div>
        <div
          aria-hidden
          className='home-landscape pointer-events-none h-[clamp(5.5rem,29cqw,13rem)] mask-t-from-80% bg-cover bg-position-[72%_32%] @3xl/hero:absolute @3xl/hero:inset-y-0 @3xl/hero:right-0 @3xl/hero:h-auto @3xl/hero:max-h-none @3xl/hero:w-full @3xl/hero:max-w-[112rem] @3xl/hero:mask-t-from-100% @3xl/hero:mask-l-from-45% @3xl/hero:mask-l-to-76% [@media(max-height:620px)]:max-h-16'
        />
      </Card>
    </div>
  )
}
