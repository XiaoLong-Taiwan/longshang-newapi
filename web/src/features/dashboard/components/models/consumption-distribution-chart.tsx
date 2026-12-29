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
import { VChart } from '@visactor/react-vchart'
import { AreaChart, BarChart3, WalletCards } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { CONSUMPTION_DISTRIBUTION_CHART_OPTIONS } from '@/features/dashboard/constants'
import type {
  ConsumptionDistributionChartType,
  ModelChartPanelProps,
} from '@/features/dashboard/types'
import { VCHART_OPTION } from '@/lib/vchart'

interface ConsumptionDistributionChartProps extends ModelChartPanelProps {
  defaultChartType?: ConsumptionDistributionChartType
}

const CHART_TYPE_ICONS: Record<
  ConsumptionDistributionChartType,
  typeof BarChart3
> = {
  bar: BarChart3,
  area: AreaChart,
}

export function ConsumptionDistributionChart(
  props: ConsumptionDistributionChartProps
) {
  const { t } = useTranslation()
  const [chartType, setChartType] = useState<ConsumptionDistributionChartType>(
    props.defaultChartType ?? 'bar'
  )
  const [previousDefault, setPreviousDefault] = useState(props.defaultChartType)
  if (props.defaultChartType !== previousDefault) {
    setPreviousDefault(props.defaultChartType)
    if (props.defaultChartType) setChartType(props.defaultChartType)
  }

  const spec =
    chartType === 'bar' ? props.chartData.spec_line : props.chartData.spec_area

  return (
    <div className='bg-card border-border/70 min-w-0 overflow-hidden rounded-lg border shadow-[var(--surface-shadow)]'>
      <div className='bg-muted/25 flex w-full flex-col gap-3 border-b px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='success' size='sm'>
            <WalletCards />
          </IconBadge>
          <div className='text-sm font-semibold'>{t('Quota Distribution')}</div>
          <span className='text-muted-foreground text-xs'>
            {t('Total:')} {props.chartData.totalQuotaDisplay}
          </span>
        </div>

        <div className='bg-muted/60 inline-flex w-full flex-wrap items-center justify-center gap-1 rounded-md border p-1 sm:w-auto'>
          {CONSUMPTION_DISTRIBUTION_CHART_OPTIONS.map((item) => {
            const Icon = CHART_TYPE_ICONS[item.value]
            return (
              <Button
                variant='ghost'
                aria-pressed={chartType === item.value}
                key={item.value}
                type='button'
                onClick={() => setChartType(item.value)}
                className={`h-9 shrink-0 gap-1.5 rounded-md px-3 text-xs font-medium transition-colors sm:h-8 ${
                  chartType === item.value
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className='size-3.5' />
                {t(item.labelKey)}
              </Button>
            )
          })}
        </div>
      </div>

      <div className='h-[300px] p-1.5 sm:h-96 sm:p-2'>
        {props.theme && spec && (
          <VChart
            key={`${chartType}-${props.chartKey}`}
            spec={{
              ...spec,
              theme: props.theme,
              background: 'transparent',
            }}
            option={VCHART_OPTION}
          />
        )}
      </div>
    </div>
  )
}
