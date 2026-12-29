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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ChevronDown,
  Loader2,
  ServerCog,
  Trash2,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useMediaQuery } from '@/hooks/use-media-query'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  deleteStaleSystemInstance,
  deleteStaleSystemInstances,
  listSystemInstances,
} from '../api'
import {
  SYSTEM_CONFIRM_CLASS,
  SYSTEM_SUMMARY_CLASS,
  SYSTEM_TIME_CLASS,
} from '../constants'
import { useNodeSync } from '../hooks/use-node-sync'
import {
  nodeSyncState,
  registeredSyncTopics,
  syncTopicLabel,
  type NodeSyncState,
} from '../lib/node-sync'
import type { NodeSync, SystemInstance, SystemInstanceStatus } from '../types'
import { SystemInfoPanelHeader, SystemInfoTimestamp } from './system-info-panel'

const INSTANCE_POLL_INTERVAL_MS = 30_000
const INSTANCE_SKELETON_KEYS = [
  'system-instance-skeleton-1',
  'system-instance-skeleton-2',
  'system-instance-skeleton-3',
]

const INSTANCE_META_CLASS =
  'col-span-full flex flex-wrap items-baseline justify-between gap-x-2 sm:col-span-1 sm:block max-sm:[&>dd]:text-end'

const STATUS_CLASS_NAME: Record<SystemInstanceStatus, string> = {
  online:
    'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  stale: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
}

const STATUS_DOT_CLASS_NAME: Record<SystemInstanceStatus, string> = {
  online: 'bg-emerald-500',
  stale: 'bg-amber-500',
}

function roleLabel(instance: SystemInstance) {
  if (instance.info?.role?.is_master) return 'master'
  return 'worker'
}

function roleDescriptionKey(instance: SystemInstance) {
  if (instance.info?.role?.is_master) {
    return 'Master instances run scheduled background tasks.'
  }
  return 'Worker instances do not run master-only background tasks.'
}

function runtimeLabel(instance: SystemInstance) {
  const runtime = instance.info?.runtime
  if (!runtime?.goos && !runtime?.goarch) return '-'

  const parts: string[] = []
  if (runtime.goos || runtime.goarch) {
    parts.push([runtime.goos, runtime.goarch].filter(Boolean).join('/'))
  }
  return parts.join(' · ')
}

function getNodeName(instance: SystemInstance) {
  return instance.info?.node?.name || instance.node_name
}

function formatPercent(value?: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) return '-'
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 1,
  }).format(value)}%`
}

function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || Number.isNaN(bytes)) return '-'
  if (bytes === 0) return '0 B'
  if (bytes < 0) return `-${formatBytes(-bytes)}`

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  )
  const value = bytes / 1024 ** index
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: index === 0 ? 0 : 1,
  }).format(value)} ${units[index]}`
}

function ringColorClass(percent: number | null) {
  if (percent === null) return 'text-muted-foreground/40'
  if (percent >= 90) return 'text-red-500'
  if (percent >= 70) return 'text-amber-500'
  return 'text-emerald-500'
}

type RingProgressProps = {
  percent: number | null
  size?: number
}

function RingProgress(props: RingProgressProps) {
  const size = props.size ?? 22
  const stroke = 2.5
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const offset =
    props.percent === null
      ? circumference
      : circumference - (props.percent / 100) * circumference

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className='shrink-0 -rotate-90'
      aria-hidden='true'
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill='none'
        strokeWidth={stroke}
        stroke='currentColor'
        className='text-muted'
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill='none'
        strokeWidth={stroke}
        strokeLinecap='round'
        stroke='currentColor'
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className={cn(
          'transition-[stroke-dashoffset] duration-500',
          ringColorClass(props.percent)
        )}
      />
    </svg>
  )
}

function InstanceHint(props: {
  title: string
  label?: string
  children: ReactNode
  content: ReactNode
}) {
  const touch = useMediaQuery('(hover: none)')
  const className =
    'inline-flex max-w-full items-center rounded-md text-start focus-visible:ring-2 focus-visible:outline-none'
  if (touch) {
    return (
      <Popover>
        <PopoverTrigger
          aria-label={props.label}
          className={cn(className, '-my-1 min-h-8')}
        >
          {props.children}
        </PopoverTrigger>
        <PopoverContent
          aria-label={props.title}
          className='max-h-[min(60dvh,var(--available-height))] w-fit max-w-[min(20rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain text-xs wrap-anywhere'
        >
          {props.content}
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <TooltipProvider delay={100}>
      <Tooltip>
        <TooltipTrigger aria-label={props.label} className={className}>
          {props.children}
        </TooltipTrigger>
        <TooltipContent className='max-w-80 wrap-anywhere'>
          {props.content}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

type ResourceCellProps = {
  value?: number
  tooltip?: ReactNode
}

function ResourceCell(props: ResourceCellProps) {
  const { t } = useTranslation()
  const percent =
    typeof props.value === 'number' && !Number.isNaN(props.value)
      ? Math.max(0, Math.min(100, props.value))
      : null
  const content = (
    <span className='flex flex-wrap items-center gap-1.5 in-[td]:flex-nowrap in-[td]:gap-2'>
      <RingProgress percent={percent} />
      <span className='font-mono text-[11px] tabular-nums'>
        {formatPercent(props.value)}
      </span>
    </span>
  )

  if (!props.tooltip) return content

  return (
    <InstanceHint
      title={t('Storage')}
      label={`${t('Storage')} ${formatPercent(props.value)}`}
      content={props.tooltip}
    >
      {content}
    </InstanceHint>
  )
}

const SYNC_BADGE_CLASS_NAME: Record<NodeSyncState, string> = {
  synced: STATUS_CLASS_NAME.online,
  updating: '',
  failed: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
}

type SyncCellProps = {
  instance: SystemInstance
  sync?: NodeSync
}

/** Whether a node has loaded the latest settings, channels, plugins and so on. */
function SyncCell(props: SyncCellProps) {
  const { t } = useTranslation()
  const node = props.sync?.nodes.find(
    (item) => item.node_name === props.instance.node_name
  )
  if (
    !props.sync ||
    !node ||
    props.instance.status !== 'online' ||
    !props.instance.info?.sync
  ) {
    return (
      <span className='text-muted-foreground hidden text-xs in-[td]:inline'>
        -
      </span>
    )
  }
  const stateText: Record<NodeSyncState, string> = {
    synced: t('Synced'),
    updating: t('Updating'),
    failed: t('Update failed'),
  }
  const topics = registeredSyncTopics(props.sync)
  const state = nodeSyncState(node, topics)

  return (
    <InstanceHint
      title={t('Sync status')}
      content={
        <ul className='space-y-1.5 text-xs'>
          {topics.map((topic) => {
            const entry = node.topics[topic]
            return (
              <li key={topic}>
                <div className='flex justify-between gap-3'>
                  <span>{syncTopicLabel(topic, t)}</span>
                  <span className='font-medium'>
                    {stateText[nodeSyncState(node, [topic])]}
                  </span>
                </div>
                {entry?.error && (
                  <div className='wrap-anywhere opacity-70'>{entry.error}</div>
                )}
                {Object.entries(entry?.errors ?? {}).map(([key, message]) => (
                  <div key={key} className='wrap-anywhere opacity-70'>
                    {key}: {message}
                  </div>
                ))}
              </li>
            )
          })}
        </ul>
      }
    >
      <Badge
        variant='secondary'
        className={cn('gap-1.5', SYNC_BADGE_CLASS_NAME[state])}
      >
        {state === 'updating' ? (
          <Spinner aria-hidden='true' />
        ) : (
          <span
            className={cn(
              'size-1.5 rounded-full',
              state === 'failed'
                ? 'bg-destructive'
                : STATUS_DOT_CLASS_NAME.online
            )}
            aria-hidden='true'
          />
        )}
        {stateText[state]}
        <ChevronDown
          className='hidden pointer-coarse:block'
          aria-hidden='true'
        />
      </Badge>
    </InstanceHint>
  )
}

type SystemInstancesTableProps = {
  instances: SystemInstance[]
  sync?: NodeSync
  deletingNodeName: string | null
  isDeletingInstance: boolean
  onDeleteStaleInstance: (instance: SystemInstance) => void
}

function SystemInstancesList(props: SystemInstancesTableProps) {
  const { t } = useTranslation()

  const failedNodes = new Set<string>()
  if (props.sync) {
    const topics = registeredSyncTopics(props.sync)
    for (const node of props.sync.nodes) {
      if (nodeSyncState(node, topics) === 'failed') {
        failedNodes.add(node.node_name)
      }
    }
  }
  return (
    <StaticDataTable
      className='max-sm:rounded-none max-sm:border-0 max-sm:shadow-none'
      tableClassName='min-w-[1340px]'
      data={props.instances}
      getRowKey={(instance) => instance.node_name}
      compact={{
        minWidth: 1340,
        title: 'name',
        actions: 'actions',
        summary: ['status', 'role', 'sync'],
        summaryClassName: SYSTEM_SUMMARY_CLASS,
        footer: 'seen',
        detailsClassName:
          'mt-2 grid-cols-3 gap-x-1 gap-y-3 border-t pt-3 text-xs sm:gap-3 sm:[&_dd]:mt-1',
        priority: (instance) =>
          instance.status === 'stale'
            ? 2
            : Number(failedNodes.has(instance.node_name)),
      }}
      headerRowClassName='bg-muted/40 hover:bg-muted/40'
      getRowClassName={() => 'hover:bg-muted/30'}
      columns={[
        {
          id: 'name',
          header: t('Instances'),
          className: 'h-9 min-w-[240px] px-4 text-xs',
          cellClassName: 'px-4 py-2.5 align-middle',
          cell: (instance) => (
            <div className='flex min-w-0 items-start gap-2 in-[td]:items-center'>
              <span
                className={cn(
                  'mt-1.5 size-2 shrink-0 rounded-full in-[td]:mt-0',
                  STATUS_DOT_CLASS_NAME[instance.status]
                )}
                aria-hidden='true'
              />
              <div className='min-w-0'>
                <div className='flex min-w-0 items-center gap-1.5'>
                  <span className='text-sm font-medium wrap-anywhere whitespace-normal'>
                    {getNodeName(instance)}
                  </span>
                  {instance.info?.node?.should_configure_manually && (
                    <Popover>
                      <PopoverTrigger
                        className='inline-flex shrink-0 items-center rounded-md focus-visible:ring-2 focus-visible:outline-none max-sm:-my-1.5 max-sm:min-h-8'
                        aria-label={t('Configure NODE_NAME')}
                      >
                        <Badge
                          variant='outline'
                          className='border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                        >
                          <AlertTriangle
                            className='size-3'
                            aria-hidden='true'
                          />
                        </Badge>
                      </PopoverTrigger>
                      <PopoverContent
                        align='start'
                        className='max-h-[min(75dvh,var(--available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto wrap-anywhere'
                      >
                        <PopoverHeader>
                          <PopoverTitle>
                            {t('Configure NODE_NAME')}
                          </PopoverTitle>
                          <PopoverDescription>
                            {t(
                              'This instance is using an automatic hostname. Set NODE_NAME to a stable unique value for multi-instance management.'
                            )}
                          </PopoverDescription>
                        </PopoverHeader>
                        <div className='space-y-2 text-xs'>
                          <div>
                            <div className='mb-1 font-medium'>
                              {t('Example')}
                            </div>
                            <code className='bg-muted block rounded-md px-2 py-1.5 font-mono text-[11px] break-all'>
                              NODE_NAME=new-api-master-1
                            </code>
                          </div>
                          <p className='text-muted-foreground'>
                            {t(
                              'Use a different stable value for each instance, then restart the service.'
                            )}
                          </p>
                        </div>
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                <div className='text-muted-foreground font-mono text-xs wrap-anywhere in-[td]:truncate in-[td]:text-[11px]'>
                  {instance.info?.host?.hostname || '-'}
                </div>
              </div>
            </div>
          ),
        },
        {
          id: 'status',
          header: t('Status'),
          className: 'h-9 w-[110px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => (
            <Badge
              variant='secondary'
              className={cn('gap-1.5', STATUS_CLASS_NAME[instance.status])}
            >
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  STATUS_DOT_CLASS_NAME[instance.status]
                )}
                aria-hidden='true'
              />
              {t(instance.status)}
            </Badge>
          ),
        },
        {
          id: 'role',
          header: t('Role'),
          className: 'h-9 w-[100px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          compactClassName: 'order-last ms-auto',
          cell: (instance) => (
            <InstanceHint
              title={t('Node role')}
              label={`${t('Node role')} ${roleLabel(instance)}`}
              content={t(roleDescriptionKey(instance))}
            >
              <Badge variant='outline'>{roleLabel(instance)}</Badge>
            </InstanceHint>
          ),
        },
        {
          id: 'sync',
          header: t('Sync status'),
          className: 'h-9 w-[110px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => (
            <SyncCell instance={instance} sync={props.sync} />
          ),
        },
        {
          id: 'cpu',
          compactClassName: '[&>dd]:mt-1',
          header: t('CPU'),
          className: 'h-9 w-[96px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => (
            <ResourceCell
              value={instance.info?.resources?.cpu?.usage_percent}
            />
          ),
        },
        {
          id: 'memory',
          compactClassName: '[&>dd]:mt-1',
          header: t('Memory'),
          className: 'h-9 w-[96px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => (
            <ResourceCell
              value={instance.info?.resources?.memory?.usage_percent}
            />
          ),
        },
        {
          id: 'storage',
          compactClassName: '[&>dd]:mt-1',
          header: t('Storage'),
          className: 'h-9 w-[96px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => {
            const storage = instance.info?.resources?.storage
            return (
              <ResourceCell
                value={storage?.used_percent}
                tooltip={
                  storage ? (
                    <div className='space-y-1 text-xs'>
                      <div className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'>
                        <span className='text-muted-foreground'>
                          {t('Used')}
                        </span>
                        <span className='font-mono'>
                          {formatBytes(storage.used_bytes)}
                        </span>
                        <span className='text-muted-foreground'>
                          {t('Free')}
                        </span>
                        <span className='font-mono'>
                          {formatBytes(storage.free_bytes)}
                        </span>
                        <span className='text-muted-foreground'>
                          {t('Total')}
                        </span>
                        <span className='font-mono'>
                          {formatBytes(storage.total_bytes)}
                        </span>
                      </div>
                    </div>
                  ) : undefined
                }
              />
            )
          },
        },
        {
          id: 'version',
          compactClassName: INSTANCE_META_CLASS,
          header: t('Version'),
          className: 'h-9 w-[100px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => (
            <div className='font-mono text-xs in-[td]:truncate'>
              {instance.info?.runtime?.version || '-'}
            </div>
          ),
        },
        {
          id: 'runtime',
          compactClassName: INSTANCE_META_CLASS,
          header: t('Runtime'),
          className: 'h-9 w-[140px] text-xs',
          cellClassName: 'py-2.5 align-middle',
          cell: (instance) => (
            <div className='font-mono text-xs in-[td]:truncate'>
              {runtimeLabel(instance)}
            </div>
          ),
        },
        {
          id: 'started',
          compactClassName: INSTANCE_META_CLASS,
          header: t('Started'),
          className: 'h-9 w-[170px] text-xs',
          cellClassName:
            'text-muted-foreground py-2.5 align-middle text-xs whitespace-nowrap',
          cell: (instance) => formatTimestampToDate(instance.started_at),
        },
        {
          id: 'seen',
          header: t('Last Seen'),
          className: 'h-9 w-[170px] text-xs',
          cellClassName:
            'text-muted-foreground py-2.5 align-middle text-xs whitespace-nowrap',
          compactClassName: SYSTEM_TIME_CLASS,
          cell: (instance) => (
            <SystemInfoTimestamp timestamp={instance.last_seen_at} />
          ),
        },
        {
          id: 'actions',
          header: t('Actions'),
          className: 'h-9 w-[90px] pr-4 text-right text-xs',
          cellClassName: 'py-2.5 pr-4 text-right align-middle',
          cell: (instance) => {
            const isDeletingThisInstance =
              props.isDeletingInstance &&
              props.deletingNodeName === instance.node_name
            return instance.status === 'stale' ? (
              <TooltipProvider delay={100}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type='button'
                        variant='destructive'
                        size='icon-xs'
                        className='size-10 in-[td]:size-6'
                        onClick={() => props.onDeleteStaleInstance(instance)}
                        disabled={
                          props.isDeletingInstance || isDeletingThisInstance
                        }
                        aria-label={t('Delete stale instance')}
                      >
                        {isDeletingThisInstance ? (
                          <Loader2
                            className='size-3 animate-spin'
                            aria-hidden='true'
                          />
                        ) : (
                          <Trash2 className='size-3' aria-hidden='true' />
                        )}
                      </Button>
                    }
                  />
                  <TooltipContent>{t('Delete stale instance')}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : (
              <span className='text-muted-foreground hidden text-xs in-[td]:inline'>
                -
              </span>
            )
          },
        },
      ]}
    />
  )
}

export function SystemInstancesPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [deleteTarget, setDeleteTarget] = useState<SystemInstance | null>(null)
  const [deleteAllConfirmOpen, setDeleteAllConfirmOpen] = useState(false)
  const [deletingNodeName, setDeletingNodeName] = useState<string | null>(null)
  const instancesQuery = useQuery({
    queryKey: ['system-info', 'instances'],
    queryFn: async () => {
      const res = await listSystemInstances()
      if (!res.success || !Array.isArray(res.data)) {
        throw createServerError(res, t('We could not load instances.'))
      }
      return res.data
    },
    staleTime: 30 * 1000,
    retry: false,
    refetchInterval: INSTANCE_POLL_INTERVAL_MS,
  })
  const syncQuery = useNodeSync()

  const instances = instancesQuery.data ?? []
  const staleInstances = instances.filter(
    (instance) => instance.status === 'stale'
  )
  const hasStaleInstances = staleInstances.length > 0
  const loading = instancesQuery.isLoading

  const invalidateInstances = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['system-info', 'instances'],
    })
  }

  const deleteStaleInstanceMutation = useMutation({
    mutationFn: async (nodeName: string) => {
      const res = await deleteStaleSystemInstance(nodeName)
      if (!res.success) {
        throw createServerError(res, t('Delete failed'))
      }
      return res
    },
    onMutate: (nodeName) => {
      setDeletingNodeName(nodeName)
    },
    onSuccess: async () => {
      toast.success(t('Deleted stale instance'))
      await invalidateInstances()
      setDeleteTarget(null)
    },
    onError: (error) => {
      handleServerError(error, t('Delete failed'))
      void invalidateInstances()
    },
    onSettled: () => {
      setDeletingNodeName(null)
    },
  })

  const deleteStaleInstancesMutation = useMutation({
    mutationFn: async () => {
      const res = await deleteStaleSystemInstances()
      if (!res.success) {
        throw createServerError(res, t('Delete failed'))
      }
      return res
    },
    onSuccess: async (res) => {
      toast.success(
        t('Deleted {{count}} stale instances', {
          count: res.data?.deleted_count ?? 0,
        })
      )
      await invalidateInstances()
      setDeleteAllConfirmOpen(false)
    },
    onError: (error) => {
      handleServerError(error, t('Delete failed'))
    },
  })

  const isMutatingInstance =
    deletingNodeName !== null || deleteStaleInstanceMutation.isPending

  let instancesContent: ReactNode
  if (loading) {
    instancesContent = (
      <div className='space-y-2 p-4 sm:p-5'>
        {INSTANCE_SKELETON_KEYS.map((key) => (
          <Skeleton key={key} className='h-9 w-full rounded-md' />
        ))}
      </div>
    )
  } else if (instancesQuery.isError) {
    instancesContent = (
      <ErrorState
        title={t('We could not load instances.')}
        description={
          instancesQuery.error instanceof Error
            ? instancesQuery.error.message
            : undefined
        }
        onRetry={() => {
          void instancesQuery.refetch()
        }}
        className='min-h-[220px]'
      />
    )
  } else if (instances.length === 0) {
    instancesContent = (
      <div className='px-4 py-10 text-center sm:px-5'>
        <div className='bg-muted mx-auto mb-3 flex size-10 items-center justify-center rounded-lg'>
          <ServerCog
            className='text-muted-foreground size-5'
            aria-hidden='true'
          />
        </div>
        <p className='text-muted-foreground text-sm'>
          {t('No instances have reported yet.')}
        </p>
      </div>
    )
  } else {
    instancesContent = (
      <div className='sm:p-5'>
        <SystemInstancesList
          instances={instances}
          sync={syncQuery.data}
          deletingNodeName={deletingNodeName}
          isDeletingInstance={
            isMutatingInstance || deleteStaleInstancesMutation.isPending
          }
          onDeleteStaleInstance={setDeleteTarget}
        />
      </div>
    )
  }

  return (
    <>
      <section className='bg-card overflow-hidden rounded-lg border shadow-xs'>
        <SystemInfoPanelHeader
          icon={ServerCog}
          title={t('Instances')}
          description={t(
            'Nodes reporting from this deployment and their latest heartbeat.'
          )}
          interval={INSTANCE_POLL_INTERVAL_MS}
          loading={loading}
          fetching={instancesQuery.isFetching}
          onRefresh={() => {
            void instancesQuery.refetch()
            void syncQuery.refetch()
          }}
          action={
            hasStaleInstances ? (
              <Button
                type='button'
                variant='destructive'
                size='sm'
                className='h-auto min-h-10 max-w-full whitespace-normal @3xl:min-h-7'
                onClick={() => setDeleteAllConfirmOpen(true)}
                disabled={
                  isMutatingInstance || deleteStaleInstancesMutation.isPending
                }
              >
                {deleteStaleInstancesMutation.isPending ? (
                  <Loader2
                    data-icon='inline-start'
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <Trash2
                    data-icon='inline-start'
                    className='size-3.5'
                    aria-hidden='true'
                  />
                )}
                {t('Delete all stale')}
              </Button>
            ) : null
          }
        />

        <div aria-busy={instancesQuery.isFetching}>{instancesContent}</div>
      </section>

      <ConfirmDialog
        className={SYSTEM_CONFIRM_CLASS}
        open={deleteAllConfirmOpen}
        onOpenChange={setDeleteAllConfirmOpen}
        title={t('Delete stale instances')}
        desc={t(
          'Delete {{count}} stale instance records? Online instances will not be deleted.',
          { count: staleInstances.length }
        )}
        destructive
        isLoading={deleteStaleInstancesMutation.isPending}
        confirmText={
          deleteStaleInstancesMutation.isPending
            ? t('Deleting...')
            : t('Delete')
        }
        handleConfirm={() => deleteStaleInstancesMutation.mutate()}
      />

      <ConfirmDialog
        className={SYSTEM_CONFIRM_CLASS}
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t('Delete stale instance')}
        desc={
          deleteTarget
            ? t(
                'Delete stale instance "{{name}}"? If it has reported again, it will not be deleted.',
                { name: getNodeName(deleteTarget) }
              )
            : ''
        }
        destructive
        isLoading={deleteStaleInstanceMutation.isPending}
        confirmText={
          deleteStaleInstanceMutation.isPending ? t('Deleting...') : t('Delete')
        }
        handleConfirm={() => {
          if (!deleteTarget) return
          deleteStaleInstanceMutation.mutate(deleteTarget.node_name)
        }}
      />
    </>
  )
}
