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

import { createOAuthAuthorization } from '@/features/auth/api'
import {
  openOAuthPopup,
  type OAuthPopupExchange,
} from '@/features/auth/lib/oauth-popup'
import type { SystemStatus } from '@/features/auth/types'
import type { AccountSecurityResult } from '@/features/profile/types'
import { api } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import { buildOAuthAuthorizationUrl } from '@/lib/oauth'
import {
  AuthOperationError,
  authRequestOptions,
  authResult,
} from '@/lib/secure-verification'
import { useAuthStore } from '@/stores/auth-store'

import type { useAccountSecurity } from './use-account-security'

type PreparedOAuthBinding = AccountSecurityResult & {
  provider: string
  state: string
  url: string
}

export function useAccountBindingSuccess(
  userId: number | undefined,
  onUpdate: () => void
) {
  const { t } = useTranslation()
  return (result: AccountSecurityResult) => {
    const amount = result.reward_quota ?? 0
    const balance = result.wallet_quota
    if (Number.isSafeInteger(amount) && amount > 0) {
      const { auth } = useAuthStore.getState()
      if (
        auth.user &&
        auth.user.id === userId &&
        typeof balance === 'number' &&
        Number.isSafeInteger(balance)
      ) {
        auth.setUser({ ...auth.user, quota: balance })
      }
      toast.success(
        t('Binding successful! {{amount}} was credited to your wallet.', {
          amount: formatQuota(amount),
        }),
        {
          action: {
            label: t('Wallet'),
            onClick: () => window.location.assign('/wallet'),
          },
        }
      )
    } else {
      toast.success(t('Binding successful!'))
    }
    onUpdate()
  }
}

export function useOAuthBinding({
  security,
  status,
  onSuccess,
}: {
  security: ReturnType<typeof useAccountSecurity>
  status: SystemStatus | null
  onSuccess: (result: AccountSecurityResult) => void | Promise<void>
}) {
  const { t } = useTranslation()
  const [preparedBinding, setPreparedBinding] =
    useState<PreparedOAuthBinding | null>(null)

  const startOAuthBinding = async (provider: string) => {
    const prepared = await security.run(async (signal) => {
      const proof = await security.verify(
        { scope: 'account.binding.bind', context: { provider } },
        signal
      )
      const authorization = await createOAuthAuthorization(
        provider,
        'bind',
        undefined,
        signal,
        proof
      )
      return {
        provider,
        state: authorization.state,
        url:
          authorization.authorizationUrl ??
          buildOAuthAuthorizationUrl(
            provider,
            authorization.state,
            status ?? {}
          ),
        notification_warning: false,
      }
    })
    if (prepared) setPreparedBinding(prepared)
  }

  // A separate user click opens the provider popup. Opening it after an async
  // verification response would otherwise be blocked by browsers such as Safari.
  const completeOAuthBinding = async () => {
    if (!preparedBinding) return
    const prepared = preparedBinding
    setPreparedBinding(null)
    const result = await security.run(async (signal) => {
      let exchange: OAuthPopupExchange | undefined
      try {
        exchange = await openOAuthPopup({
          provider: prepared.provider,
          intent: 'bind',
          signal,
          prepare: async () => ({ state: prepared.state, url: prepared.url }),
        })
        const callback = exchange.callback
        const outcome = await authResult<AccountSecurityResult>(
          api.get(`/api/oauth/${prepared.provider}`, {
            ...authRequestOptions,
            singleUseAuthorization: true,
            disableDuplicate: true,
            signal: exchange.signal,
            params: {
              state: callback.state,
              code: callback.code,
              error: callback.error,
              error_description: callback.errorDescription,
            },
          })
        )
        exchange.signal.throwIfAborted()
        exchange.finish({ success: true })
        return outcome
      } catch (error) {
        const failure = AuthOperationError.from(
          exchange?.signal.aborted ? exchange.signal.reason : error
        )
        exchange?.finish({ success: false, message: failure.message })
        throw failure
      }
    })
    if (result) await onSuccess(result)
  }

  return {
    startOAuthBinding,
    pending: security.pending || preparedBinding !== null,
    confirmationProps: {
      open: preparedBinding !== null,
      onOpenChange: (open: boolean) => {
        if (!open) setPreparedBinding(null)
      },
      title: t('Continue account binding'),
      desc: t(
        'Your identity has been verified. Continue to the provider to finish linking your account.'
      ),
      handleConfirm: () => void completeOAuthBinding(),
      confirmText: t('Continue'),
    },
  }
}
