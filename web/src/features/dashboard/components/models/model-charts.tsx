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
import { PieChart as PieChartIcon } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { FadeIn } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import {
  DEFAULT_TIME_GRANULARITY,
  MODEL_ANALYTICS_CHART_OPTIONS,
} from '@/features/dashboard/constants'
import { processChartData } from '@/features/dashboard/lib'
import type {
  ConsumptionDistributionChartType,
  ModelAnalyticsChartTab,
  ModelChartPanelProps,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import type { TimeGranularity } from '@/lib/time'
import { useChartTheme } from '@/lib/use-chart-theme'
import { VCHART_OPTION } from '@/lib/vchart'

import { ConsumptionDistributionChart } from './consumption-distribution-chart'

type ChartSpecKey = 'spec_model_line' | 'spec_pie' | 'spec_rank_bar'

const CHART_SPEC_KEYS: Record<ModelAnalyticsChartTab, ChartSpecKey> = {
  trend: 'spec_model_line',
  proportion: 'spec_pie',
  top: 'spec_rank_bar',
}

interface ModelChartsProps {
  data: QuotaDataItem[]
  loading?: boolean
  timeGranularity?: TimeGranularity
  defaultChartType?: ConsumptionDistributionChartType
  defaultChartTab?: ModelAnalyticsChartTab
}

export const ModelCharts = memo(function ModelCharts(props: ModelChartsProps) {
  const { t } = useTranslation()
  const { resolvedTheme, themeReady } = useChartTheme()
  const { customization } = useThemeCustomization()
  const chartRadius = useThemeRadiusPx(
    '--radius-md',
    `${customization.preset}:${customization.radius}`
  )
  const timeGranularity = props.timeGranularity ?? DEFAULT_TIME_GRANULARITY
  const chartData = useMemo(
    () =>
      processChartData(
        props.loading ? [] : props.data,
        timeGranularity,
        t,
        chartRadius
      ),
    [props.data, props.loading, timeGranularity, t, chartRadius]
  )

  const panel = {
    chartData,
    chartKey: [props.data.length, resolvedTheme, customization.preset].join(
      '-'
    ),
    theme: themeReady && !props.loading ? resolvedTheme : undefined,
  }

  return (
    <>
      <FadeIn delay={0.1}>
        <ConsumptionDistributionChart
          {...panel}
          defaultChartType={props.defaultChartType}
        />
      </FadeIn>
      <FadeIn delay={0.15}>
        <ModelCallChart {...panel} defaultChartTab={props.defaultChartTab} />
      </FadeIn>
    </>
  )
})

interface ModelCallChartProps extends ModelChartPanelProps {
  defaultChartTab?: ModelAnalyticsChartTab
}

function ModelCallChart(props: ModelCallChartProps) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<ModelAnalyticsChartTab>(
    props.defaultChartTab ?? 'trend'
  )
  const [previousDefault, setPreviousDefault] = useState(props.defaultChartTab)
  if (props.defaultChartTab !== previousDefault) {
    setPreviousDefault(props.defaultChartTab)
    if (props.defaultChartTab) setActiveTab(props.defaultChartTab)
  }

  const spec = props.chartData[CHART_SPEC_KEYS[activeTab]]

  return (
    <div className='bg-card border-border/70 min-w-0 overflow-hidden rounded-lg border shadow-[var(--surface-shadow)]'>
      <div className='bg-muted/25 flex w-full flex-col gap-3 border-b px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='chart-4' size='sm'>
            <PieChartIcon />
          </IconBadge>
          <div className='text-sm font-semibold'>
            {t('Model Call Analytics')}
          </div>
          <span className='text-muted-foreground text-xs'>
            {t('Total:')} {props.chartData.totalCountDisplay}
          </span>
        </div>

        <div className='bg-muted/60 inline-flex w-full flex-wrap items-center justify-center gap-1 rounded-md border p-1 sm:w-auto'>
          {MODEL_ANALYTICS_CHART_OPTIONS.map((tab) => (
            <Button
              variant='ghost'
              aria-pressed={activeTab === tab.value}
              key={tab.value}
              type='button'
              onClick={() => setActiveTab(tab.value)}
              className={`h-9 shrink-0 rounded-md px-3 text-xs font-medium transition-colors sm:h-8 ${
                activeTab === tab.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t(tab.labelKey)}
            </Button>
          ))}
        </div>
      </div>

      <div className='h-[300px] p-1.5 sm:h-96 sm:p-2'>
        {props.theme && spec && (
          <VChart
            key={`${activeTab}-${props.chartKey}`}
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
