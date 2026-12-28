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
import { Link } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'

import {
  NoActiveChatKeyError,
  useActiveChatKey,
} from './hooks/use-active-chat-key'
import {
  chatLinkRequiresApiKey,
  resolveChatUrl,
  type ChatPreset,
} from './lib/chat-links'

export function WebChatLink({
  preset,
  serverAddress,
  redirect = false,
}: {
  preset?: ChatPreset
  serverAddress: string
  redirect?: boolean
}) {
  const { t } = useTranslation()
  const showKeys = useIsSidebarModuleVisible('/keys')
  const needsKey = Boolean(
    preset && (redirect || chatLinkRequiresApiKey(preset.url))
  )
  const key = useActiveChatKey(needsKey)
  const missingKey =
    needsKey &&
    (key.error instanceof NoActiveChatKeyError || (key.isSuccess && !key.data))
  const failed = needsKey && key.isError
  const link = useMemo(() => {
    if (!preset || (needsKey && (!key.data || key.isError))) return ''
    try {
      const href = resolveChatUrl({
        template: preset.url,
        apiKey: needsKey ? key.data : undefined,
        serverAddress,
      })
      const protocol = new URL(href).protocol
      return protocol === 'https:' || protocol === 'http:' ? href : ''
    } catch {
      return ''
    }
  }, [preset, needsKey, key.data, key.isError, serverAddress])
  useEffect(() => {
    if (redirect && link) window.location.assign(link)
  }, [redirect, link])

  if ((needsKey && key.isPending) || (redirect && link)) {
    return (
      <div
        role='status'
        className='flex h-full flex-col items-center justify-center gap-3'
      >
        <Loader2
          aria-hidden
          className='text-muted-foreground size-8 animate-spin'
        />
        <p className='text-muted-foreground text-sm'>
          {redirect
            ? t('Redirecting to chat page...')
            : t('Preparing your chat link…')}
        </p>
      </div>
    )
  }
  if (!link) {
    let description = t('Invalid chat link. Please contact the administrator.')
    if (!preset) description = t('No available Web chat links')
    else if (missingKey)
      description = t('No enabled API keys found. Create or enable one first.')
    else if (failed) description = t('Failed to load API keys')
    return (
      <div className='mx-auto flex h-full max-w-xl flex-col justify-center overflow-auto p-4'>
        <ErrorState
          title={t('Unable to open chat')}
          description={description}
          onRetry={failed || missingKey ? () => void key.refetch() : undefined}
          action={
            <div className='flex flex-wrap justify-center gap-2'>
              {missingKey && showKeys && (
                <Button
                  nativeButton={false}
                  role='link'
                  render={<Link to='/keys' />}
                >
                  {t('API Keys')}
                </Button>
              )}
              <Button
                variant='outline'
                nativeButton={false}
                role='link'
                render={<Link to='/dashboard' />}
              >
                {t('Return to dashboard')}
              </Button>
            </div>
          }
        />
      </div>
    )
  }
  return (
    <iframe
      src={link}
      key={preset?.id}
      className='h-full w-full border-0'
      allow='camera; microphone'
      sandbox='allow-forms allow-scripts allow-same-origin allow-downloads allow-popups allow-popups-to-escape-sandbox'
      referrerPolicy='no-referrer'
      title={t('Chat preset · {{name}}', { name: preset?.name })}
    />
  )
}
