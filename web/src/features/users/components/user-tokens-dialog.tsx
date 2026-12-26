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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import type { AdminUserTokenAction } from '@/features/auth/secure-verification'
import type { ApiKey } from '@/features/keys/types'

import { getManagedUserTokens, manageUserToken } from '../api'
import { useUsers } from './users-provider'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: { id: number; username: string }
}

export function UserTokensDialog(props: Props) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { requestVerification, verificationActive } = useUsers()
  const [page, setPage] = useState(1)
  const [deleting, setDeleting] = useState<ApiKey | null>(null)
  const query = useQuery({
    queryKey: ['managed-user-tokens', props.user.id, page],
    queryFn: () => getManagedUserTokens(props.user.id, page),
    enabled: props.open,
  })
  const mutation = useMutation({
    mutationFn: async (input: {
      token: ApiKey
      action: AdminUserTokenAction
    }) => {
      const labels = {
        enable: t('Enable'),
        disable: t('Disable'),
        delete: t('Delete'),
      }
      const proof = await requestVerification({
        scope: 'admin.user.token.manage',
        context: {
          user_id: props.user.id,
          token_id: input.token.id,
          action: input.action,
        },
        title: `${labels[input.action]} · ${t('API Key')}`,
        description: `${props.user.username} · ${input.token.name} (#${input.token.id})`,
      })
      if (!proof) return null
      return manageUserToken(
        props.user.id,
        input.token.id,
        input.action,
        proof.proof_token
      )
    },
    onSuccess: async (result, input) => {
      if (!result) return
      if (
        input.action === 'delete' &&
        query.data?.data?.items.length === 1 &&
        page > 1
      ) {
        setPage(page - 1)
      }
      setDeleting(null)
      await client.invalidateQueries({
        queryKey: ['managed-user-tokens', props.user.id],
      })
    },
  })
  const items = query.data?.data?.items ?? []
  const total = query.data?.data?.total ?? 0

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={t('Manage API keys')}
        description={props.user.username}
        bodyClassName='flex flex-col gap-3'
      >
        {query.isPending && <p role='status'>{t('Loading...')}</p>}
        {query.isError && (
          <Button variant='outline' onClick={() => void query.refetch()}>
            {t('Retry')}
          </Button>
        )}
        {query.isSuccess && items.length === 0 && (
          <p>{t('No API keys found')}</p>
        )}
        {items.map((token) => (
          <div
            key={token.id}
            className='flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border p-3'
          >
            <div className='min-w-0 flex-1'>
              <p className='font-medium break-words'>{token.name}</p>
              <code className='text-muted-foreground text-xs break-all'>
                sk-{token.key}
              </code>
              <p className='text-muted-foreground text-xs'>
                {token.status === 1 ? t('Enabled') : t('Disabled')}
              </p>
            </div>
            <div className='flex flex-wrap gap-2'>
              <Button
                variant='outline'
                disabled={mutation.isPending}
                onClick={() =>
                  mutation.mutate({
                    token,
                    action: token.status === 1 ? 'disable' : 'enable',
                  })
                }
              >
                {token.status === 1 ? t('Disable') : t('Enable')}
              </Button>
              <Button
                variant='destructive'
                disabled={mutation.isPending}
                onClick={() => setDeleting(token)}
              >
                {t('Delete')}
              </Button>
            </div>
          </div>
        ))}
        {total > 10 && (
          <div className='flex justify-between gap-2'>
            <Button
              variant='outline'
              disabled={page <= 1 || query.isFetching}
              onClick={() => setPage(page - 1)}
            >
              {t('Previous')}
            </Button>
            <Button
              variant='outline'
              disabled={page * 10 >= total || query.isFetching}
              onClick={() => setPage(page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleting) && !verificationActive}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('Delete API key')}
        desc={deleting?.name ?? ''}
        confirmText={t('Delete')}
        destructive
        isLoading={mutation.isPending}
        handleConfirm={() =>
          deleting && mutation.mutate({ token: deleting, action: 'delete' })
        }
      />
    </>
  )
}
