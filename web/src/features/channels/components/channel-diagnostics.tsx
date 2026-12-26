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
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

type Diagnostic = {
  id: number
  name: string
  priority: number
  weight: number
  reason: string
  upstream_model: string
  available_keys: number
}
type Capabilities = {
  gateway_version: string
  schema_version: number
  unsupported_endpoints: string[]
  providers: {
    channel_type: number
    name: string
    conversions: Record<string, string>
  }[]
}

interface RoutingContext {
  group: string
  model: string
  path: string
  retryChain?: string
}

export function ChannelDiagnostics({ initial }: { initial?: RoutingContext }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [group, setGroup] = useState(initial?.group ?? 'default')
  const [model, setModel] = useState(initial?.model ?? '')
  const [path, setPath] = useState(initial?.path ?? '/v1/chat/completions')
  const [tab, setTab] = useState('routing')
  const valid =
    group.trim() !== '' &&
    group.trim() !== 'auto' &&
    model.trim() !== '' &&
    path.trim().startsWith('/')
  const preview = useMutation({
    mutationFn: async () => {
      const response = await api.get<{
        success: boolean
        data: { channels: Diagnostic[]; memory_cache_enabled: boolean }
      }>('/api/channel/routing/preview', {
        params: {
          group: group.trim(),
          model: model.trim(),
          path: path.trim().split(/[?#]/)[0],
        },
      })
      return requireServerSuccess(response.data).data
    },
  })
  const capabilities = useQuery({
    queryKey: ['gateway-capabilities'],
    enabled: open && tab === 'capabilities',
    queryFn: async () => {
      const response = await api.get<{ success: boolean; data: Capabilities }>(
        '/api/capabilities'
      )
      return requireServerSuccess(response.data).data
    },
  })
  const reasons: Record<string, string> = {
    eligible: t('Eligible'),
    disabled: t('Disabled'),
    group_mismatch: t('Group mismatch'),
    model_mismatch: t('Model mismatch'),
    path_mismatch: t('Path mismatch'),
    invalid_mapping: t('Invalid model mapping'),
  }
  return (
    <>
      <Button
        variant='outline'
        size={initial ? 'sm' : 'default'}
        onClick={() => setOpen(true)}
      >
        {t('Channel diagnostics')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('Channel diagnostics')}
        contentClassName='sm:max-w-5xl'
        bodyClassName='space-y-4'
      >
        <Tabs value={tab} onValueChange={(value) => setTab(String(value))}>
          <TabsList className='max-w-full overflow-x-auto'>
            <TabsTrigger value='routing'>{t('Routing preview')}</TabsTrigger>
            <TabsTrigger value='capabilities'>
              {t('API capabilities')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value='routing' className='space-y-4'>
            {initial?.retryChain && (
              <div className='bg-muted/50 rounded-md border p-3 text-sm'>
                <p className='text-muted-foreground'>{t('Retry Chain')}</p>
                <p className='font-mono break-words'>{initial.retryChain}</p>
              </div>
            )}
            <form
              className='grid gap-3 sm:grid-cols-3'
              onSubmit={(event) => {
                event.preventDefault()
                if (valid && !preview.isPending) preview.mutate()
              }}
              onChange={() => preview.reset()}
            >
              <div className='space-y-2'>
                <Label htmlFor='diagnostic-group'>{t('Group')}</Label>
                <Input
                  id='diagnostic-group'
                  value={group}
                  required
                  maxLength={64}
                  onChange={(event) => setGroup(event.target.value)}
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='diagnostic-model'>{t('Model')}</Label>
                <Input
                  id='diagnostic-model'
                  value={model}
                  required
                  maxLength={512}
                  onChange={(event) => setModel(event.target.value)}
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='diagnostic-path'>{t('Request path')}</Label>
                <Input
                  id='diagnostic-path'
                  value={path}
                  required
                  maxLength={512}
                  onChange={(event) => setPath(event.target.value)}
                />
              </div>
              <Button type='submit' disabled={!valid || preview.isPending}>
                {t('Preview routing')}
              </Button>
            </form>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Configuration preview uses a concrete group. Live affinity, token restrictions, and upstream availability can change request routing.'
              )}
            </p>
            {preview.isPending && <LoadingState />}
            {preview.isError && <ErrorState onRetry={() => preview.mutate()} />}
            {preview.data && !preview.isPending && !preview.isError && (
              <>
                <p>
                  {t('Memory cache')} ·{' '}
                  {preview.data.memory_cache_enabled
                    ? t('Enabled')
                    : t('Disabled')}
                </p>
                <StaticDataTable
                  data={preview.data.channels}
                  getRowKey={(row) => row.id}
                  emptyContent={t('No Channels Found')}
                  columns={[
                    {
                      id: 'channel',
                      header: t('Channel'),
                      cell: (row) => (
                        <span className='break-words'>
                          #{row.id} {row.name}
                        </span>
                      ),
                    },
                    {
                      id: 'reason',
                      header: t('Status'),
                      cell: (row) => reasons[row.reason] ?? row.reason,
                    },
                    {
                      id: 'priority',
                      header: t('Priority'),
                      cell: (row) => formatNumber(row.priority),
                    },
                    {
                      id: 'weight',
                      header: t('Weight'),
                      cell: (row) => formatNumber(row.weight),
                    },
                    {
                      id: 'model',
                      header: t('Upstream model'),
                      cell: (row) => (
                        <span className='break-all'>{row.upstream_model}</span>
                      ),
                    },
                    {
                      id: 'keys',
                      header: t('Available keys'),
                      cell: (row) => formatNumber(row.available_keys),
                    },
                  ]}
                />
              </>
            )}
          </TabsContent>
          <TabsContent value='capabilities' className='space-y-4'>
            {capabilities.isPending && <LoadingState />}
            {capabilities.isError && (
              <ErrorState onRetry={() => void capabilities.refetch()} />
            )}
            {capabilities.data && (
              <>
                <p className='text-muted-foreground text-sm'>
                  {t(
                    'Host conversion support depends on the upstream model and channel configuration. Token counts use local estimates.'
                  )}
                </p>
                <p>
                  {capabilities.data.gateway_version} · {t('Schema version')}{' '}
                  {capabilities.data.schema_version}
                </p>
                <StaticDataTable
                  data={capabilities.data.providers}
                  getRowKey={(row) => row.channel_type}
                  columns={[
                    {
                      id: 'provider',
                      header: t('Provider'),
                      cell: (row) => row.name,
                    },
                    ...[
                      'OpenAI',
                      'OpenAIResponses',
                      'Claude',
                      'Gemini',
                      'Embedding',
                      'Rerank',
                      'Audio',
                      'Image',
                    ].map((operation) => ({
                      id: operation,
                      header: operation,
                      cell: (row: { conversions: Record<string, string> }) => {
                        const status = row.conversions[operation]
                        if (status === 'available') return t('Available')
                        if (status === 'conditional') return t('Conditional')
                        return t('Unsupported')
                      },
                    })),
                  ]}
                />
                <p className='font-medium'>{t('Unsupported endpoints')}</p>
                <ul className='space-y-1 font-mono text-xs'>
                  {capabilities.data.unsupported_endpoints.map((endpoint) => (
                    <li key={endpoint}>{endpoint}</li>
                  ))}
                </ul>
              </>
            )}
          </TabsContent>
        </Tabs>
      </Dialog>
    </>
  )
}
