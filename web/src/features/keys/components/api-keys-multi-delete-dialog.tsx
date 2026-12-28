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
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { handleServerError } from '@/lib/handle-server-error'

import { batchDeleteApiKeys } from '../api'
import { ERROR_MESSAGES } from '../constants'
import type { ApiKey } from '../types'
import { useApiKeys } from './api-keys-provider'

type ApiKeysMultiDeleteDialogProps = {
  targets: Pick<ApiKey, 'id' | 'name'>[] | null
  onClose: () => void
  onDeleted: () => void
}

export function ApiKeysMultiDeleteDialog(props: ApiKeysMultiDeleteDialogProps) {
  const { t } = useTranslation()
  const { triggerRefresh } = useApiKeys()
  const [isDeleting, setIsDeleting] = useState(false)
  const targets = props.targets ?? []

  const handleConfirm = async () => {
    if (isDeleting || !targets.length) return
    setIsDeleting(true)
    try {
      const ids = targets.map((target) => target.id)
      const result = await batchDeleteApiKeys(ids)

      if (result.success) {
        const count = result.data ?? ids.length
        toast.success(t('Successfully deleted {{count}} API key(s)', { count }))
        props.onDeleted()
        triggerRefresh()
        props.onClose()
      } else {
        handleServerError(result, t(ERROR_MESSAGES.BATCH_DELETE_FAILED))
      }
    } catch (_error) {
      handleServerError(_error, t(ERROR_MESSAGES.UNEXPECTED))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <ConfirmDialog
      destructive
      open={props.targets !== null}
      onOpenChange={(open) => {
        if (!open && !isDeleting) props.onClose()
      }}
      disabled={!targets.length}
      handleConfirm={handleConfirm}
      isLoading={isDeleting}
      className='max-w-md'
      title={t('Delete {{count}} API key(s)?', { count: targets.length })}
      desc={
        <>
          {t('You are about to delete {{count}} API key(s).', {
            count: targets.length,
          })}{' '}
          <br />
          {t('This action cannot be undone.')}
        </>
      }
      confirmText={t('Delete')}
    >
      <ul className='max-h-[35dvh] space-y-1 overflow-y-auto text-sm'>
        {targets.map(({ id, name }) => (
          <li key={id} className='flex items-baseline gap-2'>
            <span className='text-muted-foreground shrink-0 font-mono'>
              #{id}
            </span>
            <span className='min-w-0 wrap-anywhere'>{name}</span>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  )
}
