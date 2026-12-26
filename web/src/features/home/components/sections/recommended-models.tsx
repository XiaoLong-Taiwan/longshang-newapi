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
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { ModelCard } from '@/features/pricing/components/model-card'
import type { PricingModel } from '@/features/pricing/types'

export function RecommendedModels(props: {
  models: PricingModel[]
  priceRate: number
  usdExchangeRate: number
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const openDetails = (modelId: string) => {
    void navigate({ to: '/pricing/$modelId', params: { modelId } })
  }

  return (
    <section className='px-4 py-8 sm:px-6 sm:py-12'>
      <div className='mx-auto max-w-6xl'>
        <div className='mb-5 flex flex-wrap items-center justify-between gap-3'>
          <h2 className='text-2xl font-semibold tracking-tight sm:text-3xl'>
            {t('Recommended models')}
          </h2>
          <Button variant='outline' render={<Link to='/pricing' />}>
            {t('Model Square')} <ArrowUpRight aria-hidden />
          </Button>
        </div>
        <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4'>
          {props.models.slice(0, 3).map((model) => (
            <ModelCard
              compact
              key={model.model_name}
              model={model}
              onClick={openDetails}
              priceRate={props.priceRate}
              usdExchangeRate={props.usdExchangeRate}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
