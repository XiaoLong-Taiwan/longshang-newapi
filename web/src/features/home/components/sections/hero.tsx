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

import { HeaderLogo } from '@/components/layout/components/header-logo'
import { useSystemConfig } from '@/hooks/use-system-config'

import type { HomeAccess } from '../../lib/home-access'
import type { HomeLayout } from '../../lib/home-layout'
import { HeroButtons } from '../hero-buttons'

export function Hero(props: { access: HomeAccess; layout: HomeLayout }) {
  const { t } = useTranslation()
  const { systemName, logo, logoLoaded, loading } = useSystemConfig()

  return (
    <section className='relative px-4 py-7 text-center sm:px-6 sm:py-14 lg:py-16'>
      <div className='mx-auto flex max-w-4xl flex-col items-center'>
        <div className='bg-card/90 border-border/70 mb-5 inline-flex max-w-full items-center gap-2.5 rounded-md border p-1.5 pr-3 text-sm font-semibold shadow-xs sm:mb-7'>
          <HeaderLogo
            src={logo}
            loading={loading}
            logoLoaded={logoLoaded}
            alt=''
            className='size-7 object-contain sm:size-8'
          />
          <span className='truncate'>{systemName}</span>
        </div>
        <h1 className='text-[clamp(2rem,5vw,4rem)] leading-[1.15] font-semibold tracking-tight text-balance [overflow-wrap:anywhere]'>
          {props.layout.title.trim() || (
            <>
              {t('One API gateway')}
              <br />
              <span className='text-primary'>{t('for your AI models')}</span>
            </>
          )}
        </h1>
        <p className='text-muted-foreground mt-4 max-w-2xl text-base leading-relaxed text-pretty [overflow-wrap:anywhere] whitespace-pre-line sm:mt-6 sm:text-lg'>
          {props.layout.description.trim() ||
            t(
              'Connect to AI models, compare prices and track usage with one API.'
            )}
        </p>
        <HeroButtons access={props.access} layout={props.layout} />
      </div>
    </section>
  )
}
