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
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getUser, manageUser } from '@/features/users/api'
import { UserTokensDialog } from '@/features/users/components/user-tokens-dialog'
import { UsersDeleteDialog } from '@/features/users/components/users-delete-dialog'
import { UsersMutateDrawer } from '@/features/users/components/users-mutate-drawer'
import {
  UsersProvider,
  useUsers,
} from '@/features/users/components/users-provider'
import {
  ERROR_MESSAGES,
  USER_ROLE,
  USER_STATUS,
} from '@/features/users/constants'
import { getUserActionMessage } from '@/features/users/lib'
import type { User } from '@/features/users/types'
import {
  formatQuota,
  formatCompactNumber,
  formatTimestampToDate,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import { requireServerSuccess } from '@/lib/server-error-message'

interface UserInfoDialogProps {
  userId: number | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

function InfoItem({ label, value }: { label: string; value: string | number }) {
  return (
    <div className='space-y-1.5'>
      <Label className='text-muted-foreground text-xs'>{label}</Label>
      <div className='text-sm font-semibold'>{value}</div>
    </div>
  )
}

function LogUserActions(props: { user: User }) {
  const { t } = useTranslation()
  const users = useUsers()
  const [tokensOpen, setTokensOpen] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const isDisabled = props.user.status === USER_STATUS.DISABLED
  const isRoot = props.user.role === USER_ROLE.ROOT

  const handleStatusChange = async () => {
    setSaving(true)
    try {
      const action = isDisabled ? 'enable' : 'disable'
      const result = await manageUser(
        props.user.id,
        action,
        undefined,
        reason.trim()
      )
      if (result.success) {
        toast.success(t(getUserActionMessage(action)))
        users.triggerRefresh()
        setDisableOpen(false)
        setReason('')
      } else {
        handleServerError(result, t('Failed to {{action}} user', { action }))
      }
    } catch (error) {
      handleServerError(
        AuthOperationError.from(error),
        t(ERROR_MESSAGES.UNEXPECTED)
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className='flex w-full flex-wrap justify-end gap-2'>
        <Button
          variant='outline'
          disabled={isRoot}
          onClick={() => {
            setReason('')
            setDisableOpen(true)
          }}
        >
          {isDisabled ? t('Enable account') : t('Disable account')}
        </Button>
        <Button variant='outline' onClick={() => setTokensOpen(true)}>
          {t('Manage API keys')}
        </Button>
        <Button
          variant='destructive'
          disabled={isRoot}
          onClick={() => {
            users.setCurrentRow(props.user)
            users.setOpen('delete')
          }}
        >
          {t('Delete account')}
        </Button>
      </div>
      <ConfirmDialog
        open={disableOpen}
        onOpenChange={(open) => {
          setDisableOpen(open)
          if (!open) setReason('')
        }}
        title={isDisabled ? t('Enable account') : t('Disable account')}
        desc={
          isDisabled
            ? t('Enable this user account?')
            : t('Enter a reason. The user will see it at the next login.')
        }
        confirmText={isDisabled ? t('Enable') : t('Disable')}
        destructive={!isDisabled}
        disabled={!isDisabled && !reason.trim()}
        isLoading={saving}
        handleConfirm={() => void handleStatusChange()}
      >
        {!isDisabled && (
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('Reason')}
          />
        )}
      </ConfirmDialog>
      <UserTokensDialog
        open={tokensOpen}
        onOpenChange={setTokensOpen}
        user={{ id: props.user.id, username: props.user.username }}
      />
    </>
  )
}

function UserInfoDialogContent({
  userId,
  open,
  onOpenChange,
}: UserInfoDialogProps) {
  const { t } = useTranslation()
  const users = useUsers()
  const query = useQuery({
    queryKey: ['managed-log-user', userId, users.refreshTrigger],
    queryFn: async () =>
      userId
        ? (requireServerSuccess(await getUser(userId)).data ?? null)
        : null,
    enabled: open && Boolean(userId),
  })
  const userInfo = query.data
  const isLoading = query.isPending

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('User Information')}
        description={t(
          'View detailed information about this user including balance, usage statistics, and invitation details.'
        )}
        contentClassName='sm:max-w-lg'
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={userInfo ? <LogUserActions user={userInfo} /> : undefined}
      >
        {isLoading && (
          <div className='flex items-center justify-center py-8'>
            <Loader2 className='text-muted-foreground size-6 animate-spin' />
          </div>
        )}
        {!isLoading && userInfo && (
          <div className='space-y-4 py-4'>
            {/* Basic Info */}
            <div className='grid grid-cols-2 gap-4'>
              <InfoItem label={t('Username')} value={userInfo.username} />
              {userInfo.display_name && (
                <InfoItem
                  label={t('Display Name')}
                  value={userInfo.display_name}
                />
              )}
            </div>
            {userInfo.status !== 1 && userInfo.status_reason && (
              <div className='border-destructive/40 bg-destructive/5 rounded-md border p-3 text-sm'>
                <p className='font-medium'>{t('Account disabled')}</p>
                <p>{userInfo.status_reason}</p>
                {userInfo.status_at ? (
                  <p className='text-muted-foreground text-xs'>
                    {formatTimestampToDate(userInfo.status_at)}
                  </p>
                ) : null}
              </div>
            )}
            {userInfo.status === 1 && userInfo.created_at ? (
              <InfoItem
                label={t('Created at')}
                value={formatTimestampToDate(userInfo.created_at)}
              />
            ) : null}

            {/* Balance Info */}
            <div className='grid grid-cols-2 gap-4'>
              <InfoItem
                label={t('Balance')}
                value={formatQuota(userInfo.quota)}
              />
              <InfoItem
                label={t('Used Quota')}
                value={formatQuota(userInfo.used_quota)}
              />
            </div>

            {/* Statistics */}
            <div className='grid grid-cols-2 gap-4'>
              <InfoItem
                label={t('Request Count')}
                value={formatCompactNumber(userInfo.request_count)}
              />
              {userInfo.group && (
                <InfoItem label={t('User Group')} value={userInfo.group} />
              )}
            </div>

            {/* Invitation Info */}
            {(userInfo.aff_code ||
              userInfo.aff_count !== undefined ||
              (userInfo.aff_quota !== undefined && userInfo.aff_quota > 0)) && (
              <>
                <div className='grid grid-cols-2 gap-4'>
                  {userInfo.aff_code && (
                    <InfoItem
                      label={t('Invitation Code')}
                      value={userInfo.aff_code}
                    />
                  )}
                  {userInfo.aff_count !== undefined && (
                    <InfoItem
                      label={t('Invited Users')}
                      value={formatCompactNumber(userInfo.aff_count)}
                    />
                  )}
                </div>

                {userInfo.aff_quota !== undefined && userInfo.aff_quota > 0 && (
                  <InfoItem
                    label={t('Invitation Quota')}
                    value={formatQuota(userInfo.aff_quota)}
                  />
                )}
              </>
            )}

            {/* Remark */}
            {userInfo.remark && (
              <div className='space-y-1.5'>
                <Label className='text-muted-foreground text-xs'>
                  {t('Remark')}
                </Label>
                <div className='text-sm leading-relaxed font-semibold break-words'>
                  {userInfo.remark}
                </div>
              </div>
            )}
          </div>
        )}
        {!isLoading && !userInfo && (
          <div className='text-muted-foreground py-8 text-center text-sm'>
            {t('No user information available')}
          </div>
        )}
      </Dialog>
      <UsersDeleteDialog onSuccess={() => onOpenChange(false)} />
      <UsersMutateDrawer
        open={users.open === 'update'}
        onOpenChange={(isOpen) => !isOpen && users.setOpen(null)}
        currentRow={users.currentRow ?? undefined}
      />
    </>
  )
}

export function UserInfoDialog(props: UserInfoDialogProps) {
  return (
    <UsersProvider key={props.userId}>
      <UserInfoDialogContent {...props} />
    </UsersProvider>
  )
}
