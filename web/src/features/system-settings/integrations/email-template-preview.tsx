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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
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
