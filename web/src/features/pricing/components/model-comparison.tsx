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
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { getPerfMetrics } from '@/features/performance-metrics/api'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
} from '@/features/performance-metrics/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getModelQuotaType } from '../lib/filters'
import type { PricingModel } from '../types'
import { ModelBillingModeBadge } from './model-billing-mode-badge'
import { ModelPriceCell, type ModelPriceCellOptions } from './model-price-cell'

function GroupPerformance({ model, group }: { model: string; group: string }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['perf-metrics', model],
    queryFn: async () => requireServerSuccess(await getPerfMetrics(model, 24)),
    staleTime: 60000,
    meta: { errorToast: false, errorRedirect: false },
  })
  if (query.isPending)
    {return (
      <Skeleton
        className='h-16'
        aria-label={t('Loading performance metrics')}
      />
    )}
  if (query.isError)
    {return (
      <Button onClick={() => void query.refetch()} variant='outline'>
        {t('Retry')}
      </Button>
    )}
  const data = query.data.data.groups?.find((entry) => entry.group === group)
  if (!data)
    {return (
      <p className='text-muted-foreground text-sm'>
        {t('No performance data available')}
      </p>
    )}
  return (
    <dl className='grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-sm tabular-nums'>
      <dt>{t('Success rate')}</dt>
      <dd>{formatUptimePct(data.success_rate)}</dd>
      <dt>{t('Average latency')}</dt>
      <dd>
        {data.avg_latency_ms === 0 ? '0ms' : formatLatency(data.avg_latency_ms)}
      </dd>
      <dt>TPS</dt>
      <dd>{data.avg_tps === 0 ? '0 t/s' : formatThroughput(data.avg_tps)}</dd>
    </dl>
  )
}

export function ModelComparison(props: {
  models: PricingModel[]
  groups: string[]
  options: ModelPriceCellOptions
  clear: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [chosenGroup, setChosenGroup] = useState('')
  const [chosenModel, setChosenModel] = useState('')
  const models = props.models
  if (!models.length) return null
  const commonGroups = props.groups.filter((group) =>
    models.every((model) => model.enable_groups?.includes(group))
  )
  const requestedGroup = chosenGroup || props.options.selectedGroup || ''
  const selectedGroup = commonGroups.includes(requestedGroup)
    ? requestedGroup
    : commonGroups[0]
  const selectedModel =
    models.find((model) => model.model_name === chosenModel) ?? models[0]
  const mixed =
    new Set(models.map(getModelQuotaType)).size > 1 ||
    models.some((model) => model.billing_expr)
  return (
    <>
      <div className='bg-card sticky top-20 z-10 flex flex-wrap items-center gap-2 rounded-xl border p-2 text-sm shadow-sm'>
        <span className='me-auto text-xs'>{models.length} / 3</span>
        <Button variant='ghost' size='sm' onClick={props.clear}>
          {t('Clear')}
        </Button>
        <Button
          size='sm'
          disabled={models.length < 2}
          onClick={() => setOpen(true)}
        >
          {t('Compare models')}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-5xl'>
          <DialogHeader>
            <DialogTitle>{t('Compare models')}</DialogTitle>
            <DialogDescription>
              {props.options.showRechargePrice ? t('Recharge') : t('Standard')}{' '}
              · {t('Performance metrics for the last 24 hours')}
            </DialogDescription>
          </DialogHeader>
          <div className='flex flex-wrap gap-2'>
            {selectedGroup ? (
              <NativeSelect
                className='max-w-full flex-1 basis-40 [&_select]:min-h-11'
                aria-label={t('Group')}
                value={selectedGroup}
                onChange={(e) => setChosenGroup(e.currentTarget.value)}
              >
                {commonGroups.map((group) => (
                  <NativeSelectOption key={group} value={group}>
                    {t('Group')} · {group}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            ) : (
              <p className='text-sm'>
                {t(
                  'These models have no group in common. Group prices and performance cannot be compared.'
                )}
              </p>
            )}
            <NativeSelect
              className='max-w-full flex-1 basis-40 md:hidden [&_select]:min-h-11'
              aria-label={t('Model')}
              value={selectedModel.model_name}
              onChange={(e) => setChosenModel(e.currentTarget.value)}
            >
              {models.map((model) => (
                <NativeSelectOption
                  key={model.model_name}
                  value={model.model_name}
                >
                  {model.model_name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          {mixed && (
            <p className='text-muted-foreground text-sm'>
              {t(
                'Pricing units differ. Compare each model using its own billing rules.'
              )}
            </p>
          )}
          <div
            className={cn(
              'grid min-w-0 gap-3',
              models.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-3'
            )}
          >
            {models.map((model) => (
              <section
                key={model.model_name}
                className={cn(
                  'min-w-0 space-y-3 rounded-xl border p-3 wrap-anywhere',
                  model !== selectedModel && 'hidden md:block'
                )}
              >
                <h3 className='font-mono font-semibold'>{model.model_name}</h3>
                <ModelBillingModeBadge model={model} />
                <p className='text-muted-foreground text-sm'>
                  {t('Endpoints')} ·{' '}
                  {model.supported_endpoint_types?.join(', ') || '—'}
                </p>
                <p className='text-muted-foreground text-sm'>
                  {t('Groups')} · {model.enable_groups?.join(', ') || '—'}
                </p>
                {selectedGroup && (
                  <>
                    <ModelPriceCell
                      model={model}
                      options={{ ...props.options, selectedGroup }}
                    />
                    <GroupPerformance
                      model={model.model_name}
                      group={selectedGroup}
                    />
                  </>
                )}
              </section>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
