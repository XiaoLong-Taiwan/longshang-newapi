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
import { useMutation, useQuery } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { useDebounce } from '@/hooks/use-debounce'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import type { EmailBrandingValues } from './email-settings-schema'

export type EmailTemplateDraft = { subject: string; body: string }

type PreviewRequest = {
  kind: string
  template: EmailTemplateDraft | null
  branding: EmailBrandingValues
}

const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer">`

function sandboxDocument(html: string): string {
  const head = /<head\b[^>]*>/i
  return head.test(html)
    ? html.replace(head, (opening) => opening + policy)
    : policy + html
}

export function EmailTemplatePreview(props: PreviewRequest) {
  const { t } = useTranslation()
  // The delivery form also holds credentials. Only send the selected draft and branding.
  const request = useMemo(
    () => ({
      kind: props.kind,
      template: props.template,
      branding: props.branding,
    }),
    [props.kind, props.template, props.branding]
  )
  const debounced = useDebounce(request, 300)
  const current = debounced === request
  const preview = useQuery({
    queryKey: ['email-template-preview', debounced],
    queryFn: async ({ signal }) => {
      const response = await api.post<{
        success: boolean
        data: EmailTemplateDraft
      }>('/api/option/email/preview', debounced, { signal })
      return requireServerSuccess(response.data).data
    },
    enabled: current,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const recipientId = useId()
  const [recipient, setRecipient] = useState('')
  const email = recipient.trim()
  const validRecipient = z.email().max(254).safeParse(email).success
  const delivery = useMutation({
    mutationFn: async () => {
      const response = await api.post<{ success: boolean }>(
        '/api/option/email/test',
        { ...request, recipient: email },
        {
          singleUseAuthorization: true,
          skipAuthRefresh: true,
          skipErrorHandler: true,
        }
      )
      requireServerSuccess(response.data)
    },
    retry: false,
    gcTime: 0,
    onSuccess: () => toast.success(t('Test email sent')),
    onError: (error) =>
      toast.error(getServerErrorMessage(error, t('Failed to send test email'))),
  })
  const sendTest = () => {
    if (validRecipient && !delivery.isPending && current && preview.isSuccess) {
      delivery.mutate()
    }
  }
  if (!current || preview.isPending) {
    return <LoadingState className='h-[560px] max-h-[70vh]' />
  }
  if (preview.isError) {
    return (
      <ErrorState
        title={t('Email template preview')}
        description={getServerErrorMessage(preview.error, t('Failed to load'))}
        onRetry={() => void preview.refetch()}
      />
    )
  }
  return (
    <>
      <div className='min-w-0 space-y-2 rounded-md border p-3'>
        <Label htmlFor={recipientId}>{t('Test recipient')}</Label>
        <div className='flex min-w-0 flex-col gap-2 sm:flex-row'>
          <Input
            id={recipientId}
            autoComplete='off'
            inputMode='email'
            value={recipient}
            placeholder='name@example.com'
            disabled={delivery.isPending}
            aria-invalid={!!email && !validRecipient}
            aria-describedby={`${recipientId}-hint`}
            onChange={(event) => setRecipient(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                if (!event.nativeEvent.isComposing) sendTest()
              }
            }}
          />
          <Button
            type='button'
            variant='outline'
            disabled={!validRecipient || delivery.isPending}
            aria-busy={delivery.isPending}
            onClick={sendTest}
          >
            {delivery.isPending && <Spinner />}
            {t('Send test email')}
          </Button>
        </div>
        <p id={`${recipientId}-hint`} className='text-muted-foreground text-xs'>
          {email && !validRecipient
            ? t('Invalid email address')
            : t(
                'Send this draft with sample values using the saved email settings.'
              )}
        </p>
      </div>
      <p className='text-sm wrap-anywhere'>{preview.data.subject}</p>
      <iframe
        title={t('Email template preview')}
        sandbox=''
        referrerPolicy='no-referrer'
        srcDoc={sandboxDocument(preview.data.body)}
        className='bg-muted/40 h-[560px] max-h-[70vh] w-full rounded-md border'
      />
    </>
  )
}
