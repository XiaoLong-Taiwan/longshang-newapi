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

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Input } from '@/components/ui/input'

import { USER_STATUS } from '../constants'
import type { User } from '../types'
import { useUsers } from './users-provider'

export function UserStatusDialog(props: {
  user: Pick<User, 'id' | 'username' | 'status'>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const { manageAccount, verificationActive } = useUsers()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const enabling = props.user.status === USER_STATUS.DISABLED

  const handleOpenChange = (open: boolean) => {
    if (!open) setReason('')
    props.onOpenChange(open)
  }
  const handleConfirm = async () => {
    setSaving(true)
    try {
      const done = await manageAccount(
        props.user,
        enabling ? 'enable' : 'disable',
        enabling ? undefined : reason.trim()
      )
      if (done) handleOpenChange(false)
    } finally {
      setSaving(false)
    }
  }
  return (
    <ConfirmDialog
      open={props.open && !verificationActive}
      onOpenChange={handleOpenChange}
      title={enabling ? t('Enable account') : t('Disable account')}
      desc={
        enabling
          ? t('Enable this user account?')
          : t('Enter a reason. The user will see it at the next login.')
      }
      confirmText={enabling ? t('Enable') : t('Disable')}
      destructive={!enabling}
      disabled={!enabling && !reason.trim()}
      isLoading={saving}
      handleConfirm={handleConfirm}
    >
      {!enabling && (
        <Input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          aria-label={t('Reason')}
          placeholder={t('Reason')}
        />
      )}
    </ConfirmDialog>
  )
}
