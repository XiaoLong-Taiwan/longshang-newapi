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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { groupHealthQueryOptions } from '@/features/channel-health/api'
import { responseStatus } from '@/features/channel-health/latency'
import type { UptimeMonitor } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getApiServerUrl, type StatusData } from '@/lib/status-query'
import { cn } from '@/lib/utils'

import { StatItem } from '../stat-item'

interface StatsProps {
  catalog?: { models: number; vendors: number }
  monitors: UptimeMonitor[]
  siteStatus: StatusData | null
  showHealth: boolean
  playground: boolean
  showExamples: boolean
  protocols: Set<string>
}

export function Stats(props: StatsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const root = props.siteStatus
    ? getApiServerUrl(props.siteStatus).replace(/\/v1$/, '')
    : ''
  const apiUrl = root ? `${root}/v1` : ''
  const health = useQuery({
    ...groupHealthQueryOptions,
    enabled: props.showHealth,
  })
  const groups = health.data?.groups ?? []
  const fresh = !health.isError && groups.length > 0 && health.data?.as_of
  const failed = groups.filter((group) => group.status === 'down').length
  const healthy = groups.filter((group) => group.status === 'up').length
  const slow = groups.filter(
    (group) =>
      group.status === 'up' && responseStatus(group.latency_ms) !== 'up'
  ).length
  const measured = healthy + failed
  const protocolFields = [
    {
      label: 'OpenAI · base_url',
      value: apiUrl,
      enabled:
        !props.protocols.size ||
        ['openai', 'openai-response', 'image-generation', 'embeddings'].some(
          (type) => props.protocols.has(type)
        ),
    },
    {
      label: 'Anthropic · base_url',
      value: root,
      enabled: props.protocols.has('anthropic'),
    },
    {
      label: 'Gemini · base_url',
      value: root,
      enabled: props.protocols.has('gemini'),
    },
  ].filter((field) => field.enabled)
  const hasMonitoring = props.monitors.length > 0
  const online = props.monitors.filter((monitor) => monitor.status === 1).length
  const allOnline = hasMonitoring
    ? online === props.monitors.length
    : !!props.siteStatus
  let status = props.siteStatus ? t('Online') : t('Unknown')
  if (hasMonitoring) {
    status = `${formatNumber(online, locale)} / ${formatNumber(
      props.monitors.length,
      locale
    )}`
  }

  return (
    <section id='home-api' className='@container/stats scroll-mt-24 py-2'>
      <div className='bg-card border-border/70 overflow-hidden rounded-md border shadow-xs @4xl/stats:flex @4xl/stats:items-center @4xl/stats:py-4'>
        <dl className='grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(6rem,100%),1fr))] gap-y-3 divide-x py-3 @4xl/stats:py-0'>
          {hasMonitoring && (
            <StatItem
              description={t('Site API')}
              value={props.siteStatus ? t('Online') : t('Unknown')}
            />
          )}
          {props.catalog && (
            <>
              <StatItem
                value={formatNumber(props.catalog.models, locale)}
                description={t('Models')}
              />
              {props.catalog.vendors > 0 && (
                <StatItem
                  value={formatNumber(props.catalog.vendors, locale)}
                  description={t('Providers')}
                />
              )}
            </>
          )}
          <StatItem
            description={hasMonitoring ? t('Monitors online') : t('Site API')}
            value={
              <>
                <span
                  aria-hidden
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    allOnline ? 'bg-success' : 'bg-warning'
                  )}
                />
                {status}
              </>
            }
          />
        </dl>
        {apiUrl && (
          <div className='flex min-w-0 items-center justify-center gap-2 border-t px-4 py-2 @4xl/stats:max-w-[38%] @4xl/stats:border-t-0 @4xl/stats:border-l @4xl/stats:px-6 @4xl/stats:py-0'>
            <span className='text-muted-foreground shrink-0 text-xs @4xl/stats:text-sm'>
              {t('Base URL')}
            </span>
            <code className='truncate text-sm' title={apiUrl}>
              {apiUrl.replace(/^https?:\/\//, '')}
            </code>
            <CopyButton
              value={apiUrl}
              tooltip={t('Copy API URL')}
              className='size-11'
            />
          </div>
        )}
      </div>
      {apiUrl && (
        <Accordion className='px-3'>
          <AccordionItem value='connect'>
            <AccordionTrigger className='min-h-11'>
              {t('How to connect')}
            </AccordionTrigger>
            <AccordionContent className='space-y-2'>
              {protocolFields.map((field) => (
                <div
                  key={field.label}
                  className='flex min-w-0 flex-wrap items-center gap-1'
                >
                  <span>{field.label}</span>
                  <code className='min-w-0 flex-1 basis-44 wrap-anywhere'>
                    {field.value}
                  </code>
                  <CopyButton
                    value={field.value}
                    aria-label={field.label}
                    className='size-11'
                  />
                </div>
              ))}
              <p className='wrap-anywhere'>
                {t('Set the NEW_API_KEY environment variable to your API key.')}
              </p>
              {props.showExamples && (
                <Button variant='link' render={<a href='#home-code-samples' />}>
                  {t('View example')}
                </Button>
              )}
              {props.playground && (
                <Button variant='link' render={<Link to='/playground' />}>
                  {t('Playground')}
                </Button>
              )}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {props.showHealth && (
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 text-xs'>
          {fresh && measured ? (
            <>
              <span>
                {t('Online groups: {{online}} / {{total}}', {
                  online: formatNumber(healthy, locale),
                  total: formatNumber(groups.length, locale),
                })}
              </span>
              <span className={failed ? 'text-destructive' : undefined}>
                {t('Offline groups: {{count}}', { count: failed })}
              </span>
              {Boolean(slow) && (
                <span className='text-warning'>
                  {t('Some groups are responding slowly')}
                </span>
              )}
              {measured !== groups.length && (
                <span>{t('Waiting for fresh checks')}</span>
              )}
            </>
          ) : (
            <span>
              {t('Group status')} · {t('Unknown')}
            </span>
          )}
          {health.data?.as_of ? (
            <span className='text-muted-foreground'>
              {t('Last updated')}{' '}
              {new Date(health.data.as_of * 1000).toLocaleString(locale)}
            </span>
          ) : null}
          <Button
            className='ms-auto min-h-11 px-0'
            variant='link'
            render={<Link to='/channel-health' />}
          >
            {t('View group status')}
          </Button>
        </div>
      )}
    </section>
  )
}
