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
import { useSystemConfigStore } from '@/stores/system-config-store'

import type { HomeAccess } from '../../lib/home-access'
import type { HomeLayout } from '../../lib/home-layout'
import { HeroButtons } from '../hero-buttons'

export function Hero(props: { access: HomeAccess; layout: HomeLayout }) {
  const { t } = useTranslation()
  const headingId = useId()
  const systemName = useSystemConfigStore((state) => state.config.systemName)

  return (
    <div className='pb-2'>
      <Card
        role='region'
        aria-labelledby={headingId}
        className='@container/hero relative isolate gap-0 py-0'
      >
        <div className='relative z-10 px-5 pt-8 pb-2 text-center @3xl/hero:w-[56%] @3xl/hero:py-[5cqw] @3xl/hero:pr-0 @3xl/hero:pl-[5cqw] @3xl/hero:text-left'>
          <p className='text-primary mb-4 flex items-center justify-center gap-3 text-sm font-semibold tracking-wider before:h-px before:w-8 before:shrink-0 before:bg-current @3xl/hero:justify-start'>
            <span className='truncate'>{systemName}</span>
          </p>
          <h1
            id={headingId}
            className='font-serif text-[clamp(1.8rem,8.5cqw,3rem)] leading-[1.25] font-semibold text-balance [overflow-wrap:anywhere] @3xl/hero:text-[4.85cqw]'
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
          <p className='text-muted-foreground mx-auto mt-4 max-w-lg text-base leading-relaxed text-pretty [overflow-wrap:anywhere] whitespace-pre-line @3xl/hero:mx-0 @5xl/hero:text-lg'>
            {props.layout.description.trim() ||
              t(
                'Connect to AI models, compare prices and track usage with one API.'
              )}
          </p>
          <HeroButtons access={props.access} layout={props.layout} />
        </div>
        <div
          aria-hidden
          className='home-landscape pointer-events-none h-[clamp(9rem,45cqw,15rem)] mask-t-from-80% bg-cover bg-position-[72%_42%] @3xl/hero:absolute @3xl/hero:inset-0 @3xl/hero:h-auto @3xl/hero:mask-t-from-100% @3xl/hero:mask-l-from-45% @3xl/hero:mask-l-to-76%'
        />
      </Card>
    </div>
  )
}
