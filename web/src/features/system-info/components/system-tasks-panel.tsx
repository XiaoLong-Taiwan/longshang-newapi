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
import { ListChecks } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { listSystemTasks } from '@/features/system-settings/api'
import { createServerError } from '@/lib/server-error-message'

import { SystemInfoPanelHeader } from './system-info-panel'
import { SystemTaskHistory } from './system-task-history'
import { SystemTasksTable } from './system-tasks-table'

const ACTIVE_POLL_INTERVAL_MS = 8000

export function SystemTasksPanel() {
  const { t } = useTranslation()
  const tasksQuery = useQuery({
    queryKey: ['system-info', 'system-tasks', 'active'],
    queryFn: async () => {
      const res = await listSystemTasks(100, { scope: 'active' })
      if (!res.success || !Array.isArray(res.data)) {
        throw createServerError(res, t('We could not load system tasks.'))
      }
      return res.data
    },
    staleTime: 30 * 1000,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.length ? ACTIVE_POLL_INTERVAL_MS : false,
  })

  const activeTasks = tasksQuery.data ?? []
  const loading = tasksQuery.isLoading
  const hasActiveTasks = activeTasks.length > 0

  return (
    <section className='bg-card overflow-hidden rounded-lg border shadow-xs'>
      <SystemInfoPanelHeader
        icon={ListChecks}
        title={t('System Tasks')}
        description={t(
          'Recent maintenance tasks running across instances and their execution status.'
        )}
        interval={ACTIVE_POLL_INTERVAL_MS}
        paused={!hasActiveTasks}
        loading={loading}
        fetching={tasksQuery.isFetching}
        onRefresh={() => void tasksQuery.refetch()}
      />

      <div aria-busy={tasksQuery.isFetching}>
        {loading && (
          <div className='space-y-2 p-4 sm:p-5'>
            <Skeleton className='h-9 w-full rounded-md' />
            <Skeleton className='h-9 w-full rounded-md' />
            <Skeleton className='h-9 w-full rounded-md' />
            <Skeleton className='h-9 w-full rounded-md' />
          </div>
        )}
        {!loading && tasksQuery.isError && (
          <ErrorState
            title={t('We could not load system tasks.')}
            description={
              tasksQuery.error instanceof Error
                ? tasksQuery.error.message
                : undefined
            }
            onRetry={() => {
              void tasksQuery.refetch()
            }}
            className='min-h-[260px]'
          />
        )}
        {!loading && !tasksQuery.isError && (
          <div className='p-3 sm:p-5'>
            <div className='mb-2 flex items-center justify-between gap-3 wrap-anywhere'>
              <div>
                <h4 className='text-sm font-medium'>{t('Active Tasks')}</h4>
                <p className='text-muted-foreground mt-0.5 text-xs'>
                  {t('Tasks currently pending or running.')}
                </p>
              </div>
              <Badge variant='outline'>{activeTasks.length}</Badge>
            </div>
            {activeTasks.length > 0 ? (
              <SystemTasksTable tasks={activeTasks} />
            ) : (
              <div className='text-muted-foreground rounded-md border border-dashed px-4 py-4 text-center text-sm sm:py-6'>
                {t('No active system tasks.')}
              </div>
            )}
          </div>
        )}
      </div>
      <div className='px-3 pb-3 sm:px-5 sm:pb-5'>
        <SystemTaskHistory activeRefreshAt={tasksQuery.dataUpdatedAt} />
      </div>
    </section>
  )
}
