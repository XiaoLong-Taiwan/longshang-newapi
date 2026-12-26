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
import React, { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type AdminUserManageAction,
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import useDialogState from '@/hooks/use-dialog'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'

import { manageUser } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { getUserActionMessage } from '../lib'
import type { User, UsersDialogType } from '../types'

const MANAGE_ACTION_TITLES: Record<AdminUserManageAction, string> = {
  disable: 'Verify to disable user',
  enable: 'Verify to enable user',
  promote: 'Verify to promote user',
  demote: 'Verify to demote user',
}

type UsersContextType = {
  open: UsersDialogType | null
  setOpen: (str: UsersDialogType | null) => void
  currentRow: User | null
  setCurrentRow: React.Dispatch<React.SetStateAction<User | null>>
  refreshTrigger: number
  triggerRefresh: () => void
  /** Step-up ceremony shared by every risky user-management action. */
  requestVerification: ReturnType<
    typeof useSecureVerification
  >['requestVerification']
  /** True while the step-up dialog is showing; confirm dialogs yield to it. */
  verificationActive: boolean
  manageAccount: (
    user: Pick<User, 'id' | 'username'>,
    action: AdminUserManageAction,
    reason?: string
  ) => Promise<boolean>
}

const UsersContext = React.createContext<UsersContextType | null>(null)

export function UsersProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const [open, setOpen] = useDialogState<UsersDialogType>(null)
  const [currentRow, setCurrentRow] = useState<User | null>(null)
  const [refreshTrigger, setRefreshTrigger] = useState(0)
  // The dialog mounts once here; consumers only receive the proof token, and
  // the memoized value keeps dialog keystrokes from re-rendering the table.
  const verification = useSecureVerification()
  const requestVerification = verification.requestVerification
  const verificationActive = verification.isActive

  const triggerRefresh = useCallback(
    () => setRefreshTrigger((prev) => prev + 1),
    []
  )

  const manageAccount = useCallback<UsersContextType['manageAccount']>(
    async (user, action, reason) => {
      try {
        const proof = await requestVerification({
          scope: 'admin.user.manage',
          context: { user_id: user.id, action },
          title: t(MANAGE_ACTION_TITLES[action]),
          description: t(
            'Confirm your identity before changing the account {{username}}.',
            { username: user.username }
          ),
        })
        if (!proof) return false
        const result = await manageUser(
          user.id,
          action,
          proof.proof_token,
          reason
        )
        if (!result.success) {
          handleServerError(result, t('Failed to {{action}} user', { action }))
          return false
        }
        toast.success(t(getUserActionMessage(action)))
        triggerRefresh()
        return true
      } catch (error) {
        handleServerError(
          AuthOperationError.from(error),
          t(ERROR_MESSAGES.UNEXPECTED)
        )
        return false
      }
    },
    [requestVerification, t, triggerRefresh]
  )

  const value = useMemo(
    () => ({
      open,
      setOpen,
      currentRow,
      setCurrentRow,
      refreshTrigger,
      triggerRefresh,
      requestVerification,
      verificationActive,
      manageAccount,
    }),
    [
      open,
      setOpen,
      currentRow,
      refreshTrigger,
      triggerRefresh,
      requestVerification,
      verificationActive,
      manageAccount,
    ]
  )

  return (
    <UsersContext value={value}>
      {children}
      <SecureVerificationDialog {...verification.dialogProps} />
    </UsersContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useUsers = () => {
  const usersContext = React.useContext(UsersContext)

  if (!usersContext) {
    throw new Error('useUsers has to be used within <UsersContext>')
  }

  return usersContext
}
