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
import { useTranslation } from 'react-i18next'

import { AccountStats } from '@/components/account-stats'
import { ErrorState } from '@/components/error-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatTimestampToDate } from '@/lib/format'

import type { UserWalletData } from '../types'

interface WalletStatsCardProps {
  user: UserWalletData | null
  loading?: boolean
  failed?: boolean
  onRetry: () => void
  updatedAt: number
}

export function WalletStatsCard(props: WalletStatsCardProps) {
  const { t } = useTranslation()

  if (props.loading) return <AccountStats user={null} />
  if (!props.user) {
    return (
      <ErrorState
        className='min-h-28'
        title={t('Unable to load wallet balance')}
        onRetry={props.onRetry}
      />
    )
  }

  return (
    <div className='space-y-2'>
      {props.failed && (
        <Alert variant='destructive'>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {t('Refresh failed. Showing the last successful snapshot.')}{' '}
              {t('Last updated')}{' '}
              {formatTimestampToDate(props.updatedAt, 'milliseconds')}
            </span>
            <Button variant='outline' size='sm' onClick={props.onRetry}>
              {t('Retry')}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <AccountStats user={props.user} />
    </div>
  )
}
