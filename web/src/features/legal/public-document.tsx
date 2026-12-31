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
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout/components/public-layout'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'
import { formatTimestampToDate } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { LegalDocumentResponse } from './types'

type PublicDocumentProps = {
  title: string
  queryKey: string
  fetchDocument: () => Promise<LegalDocumentResponse>
  staleTime?: number
  embedExternal?: boolean
  empty: ReactNode
  children: (content: string) => ReactNode
}

export function PublicDocument(props: PublicDocumentProps) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: [props.queryKey],
    retry: false,
    staleTime: props.staleTime,
    meta: { errorToast: false, errorRedirect: false },
    queryFn: async () => {
      const result = requireServerSuccess(await props.fetchDocument())
      if (!result?.success || typeof result.data !== 'string') {
        throw new Error('Invalid document response')
      }
      return result.data.trim()
    },
  })
  const content = query.data
  if (query.isPending) {
    return (
      <PublicLayout>
        <div
          className='mx-auto flex max-w-4xl flex-col gap-4 py-12'
          role='status'
          aria-label={t('Loading')}
        >
          <Skeleton className='h-8 w-[45%]' />
          <Skeleton className='h-4 w-full' />
          <Skeleton className='h-4 w-[90%]' />
          <Skeleton className='h-4 w-[80%]' />
        </div>
      </PublicLayout>
    )
  }
  if (query.isError && !content) {
    return (
      <PublicLayout>
        <ErrorState
          title={props.title}
          description={t(
            'The document could not be retrieved. Check your connection and try again.'
          )}
          onRetry={() => void query.refetch()}
        />
      </PublicLayout>
    )
  }
  if (!content) return <PublicLayout>{props.empty}</PublicLayout>
  const fullWidth =
    isLikelyHtml(content) || (props.embedExternal && isHttpUrl(content))
  return (
    <PublicLayout showMainContainer={!fullWidth}>
      {query.isError && (
        <Alert variant='destructive'>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {t('Refresh failed. Showing the last successful snapshot.')}{' '}
              {t('Last updated')}{' '}
              {formatTimestampToDate(query.dataUpdatedAt, 'milliseconds')}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t('Retry')}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {props.children(content)}
    </PublicLayout>
  )
}
