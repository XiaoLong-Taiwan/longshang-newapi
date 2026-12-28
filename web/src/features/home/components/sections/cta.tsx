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
import { useTranslation } from 'react-i18next'

import type { HomeAccess } from '../../lib/home-access'
import type { HomeLayout } from '../../lib/home-layout'
import { HeroButtons } from '../hero-buttons'

export function CTA(props: {
  access: HomeAccess
  layout: HomeLayout
  language?: string
}) {
  const { t } = useTranslation(undefined, { lng: props.language || undefined })
  if (
    props.access.primary !== '/sign-up' ||
    !props.layout.buttons.register.enabled
  ) {
    return null
  }

  return (
    <section className='@container/cta py-8 sm:py-10'>
      <div className='border-primary/15 bg-primary/5 rounded-md border px-5 py-8 text-center @4xl/cta:flex @4xl/cta:items-center @4xl/cta:justify-between @4xl/cta:gap-8 @4xl/cta:px-9 @4xl/cta:text-left'>
        <h2 className='text-2xl font-semibold tracking-tight text-balance @4xl/cta:max-w-1/2 @4xl/cta:shrink-0 @4xl/cta:text-3xl'>
          {t('Ready to simplify')} {t('your AI integration?')}
        </h2>
        <HeroButtons
          access={props.access}
          layout={props.layout}
          language={props.language}
        />
      </div>
    </section>
  )
}
