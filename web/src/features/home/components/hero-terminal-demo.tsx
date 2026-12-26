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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'
import { CodeSamplesSection } from '@/features/pricing/components/model-details-api'
import type { PricingData, PricingModel } from '@/features/pricing/types'

type ExampleModel = Pick<
  PricingModel,
  'model_name' | 'supported_endpoint_types'
>
type Endpoints = PricingData['supported_endpoint']

const exampleEndpoints = new Set([
  'openai',
  'openai-response',
  'anthropic',
  'gemini',
  'image-generation',
  'embeddings',
])
const fallback: ExampleModel = {
  model_name: 'MODEL_ID',
  supported_endpoint_types: ['openai'],
}
const defaultMap: Endpoints = {
  openai: { path: '/v1/chat/completions', method: 'POST' },
}

export function HeroTerminalDemo(props: {
  models: ExampleModel[]
  endpointMap: Endpoints
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const examples: ExampleModel[] = []
  for (const model of props.models) {
    // Only generate runnable samples for supported POST protocols and simple identifiers.
    if (!/^[\w./:-]+$/.test(model.model_name)) continue
    const supported = model.supported_endpoint_types?.filter((type) => {
      const info = props.endpointMap[type]
      return (
        exampleEndpoints.has(type) &&
        (!info?.method || info.method === 'POST') &&
        /^\/[\w./:{}-]+$/.test(info?.path || '')
      )
    })
    if (supported?.length) {
      examples.push({
        model_name: model.model_name,
        supported_endpoint_types: supported,
      })
    }
    if (examples.length === 6) break
  }
  const active =
    examples.find((item) => item.model_name === selected) ?? examples[0]

  return (
    <section className='px-4 py-8 sm:px-6 sm:py-12'>
      <div className='mx-auto max-w-6xl'>
        <div className='mb-5 flex flex-wrap items-center justify-between gap-3'>
          <h2 className='text-2xl font-semibold tracking-tight sm:text-3xl'>
            {t('Code samples')}
          </h2>
          {active && (
            <Select
              value={active.model_name}
              onValueChange={(value) => setSelected(value ?? '')}
            >
              <SelectTrigger
                aria-label={t('Model')}
                className='max-w-full min-w-0'
              >
                <SelectValue className='min-w-0 truncate' />
              </SelectTrigger>
              <SelectContent>
                {examples.map(({ model_name }) => (
                  <SelectItem key={model_name} value={model_name}>
                    {model_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <div className='bg-card min-w-0 rounded-md border p-3 shadow-xs sm:p-5'>
          <CodeSamplesSection
            showTitle={false}
            model={active ?? fallback}
            endpointMap={active ? props.endpointMap : defaultMap}
          />
          {!active && (
            <p className='text-muted-foreground mt-2 text-xs'>
              {t('Replace MODEL_ID with a model available to your account.')}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
