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
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => string
      remove: (widgetId: string) => void
    }
  }
}

interface TurnstileProps {
  siteKey: string
  onVerify: (token: string) => void
  onExpire?: () => void
  appearance?: 'always' | 'interaction-only'
  className?: string
}

export function Turnstile({
  siteKey,
  onVerify,
  onExpire,
  appearance = 'always',
  className,
}: TurnstileProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<
    'idle' | 'checking' | 'interactive' | 'failed'
  >('idle')
  const inline = appearance === 'interaction-only'

  useEffect(() => {
    const host = ref.current
    if (!siteKey || !host) return
    let widgetId: string | undefined
    let script: HTMLScriptElement | null = null
    let stopped = false
    let hintTimer: number
    let timeout: number

    const stopWaiting = () => {
      window.clearTimeout(hintTimer)
      window.clearTimeout(timeout)
    }
    const fail = () => {
      if (stopped) return true
      stopped = true
      stopWaiting()
      if (!window.turnstile) script?.remove()
      if (inline) onExpire?.()
      setPhase('failed')
      return true
    }
    const waitForVerification = () => {
      stopWaiting()
      setPhase('idle')
      if (inline) {
        // Fast, automatic checks should not move the form while it is being filled in.
        hintTimer = window.setTimeout(() => setPhase('checking'), 1500)
        timeout = window.setTimeout(fail, 20000)
      }
    }

    const render = () => {
      if (stopped) return
      if (!window.turnstile) {
        fail()
        return
      }
      // Flexible Turnstile widgets have a minimum width of 300 CSS pixels.
      const compact = host.clientWidth > 0 && host.clientWidth < 300
      try {
        widgetId = window.turnstile.render(host, {
          sitekey: siteKey,
          appearance,
          callback: (token: string) => {
            if (stopped) return
            if (!token) {
              fail()
              return
            }
            stopWaiting()
            setPhase('idle')
            onVerify(token)
          },
          'expired-callback': () => {
            if (stopped) return
            onExpire?.()
            waitForVerification()
          },
          'error-callback': inline ? fail : onExpire,
          ...(inline && {
            size: compact ? 'compact' : 'flexible',
            retry: 'never',
            'refresh-timeout': 'never',
            'before-interactive-callback': () => {
              if (stopped) return
              stopWaiting()
              onExpire?.()
              setPhase('interactive')
            },
            'timeout-callback': fail,
            'unsupported-callback': fail,
          }),
        })
      } catch {
        fail()
      }
    }

    waitForVerification()
    if (window.turnstile) {
      render()
    } else {
      // A previous page may have started loading the script before navigation.
      script = document.querySelector<HTMLScriptElement>('#cf-turnstile')
      if (!script) {
        script = document.createElement('script')
        script.id = 'cf-turnstile'
        script.src =
          'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        script.async = true
        script.defer = true
        document.head.appendChild(script)
      }
      script.addEventListener('load', render, { once: true })
      script.addEventListener('error', fail, { once: true })
    }
    return () => {
      stopped = true
      stopWaiting()
      script?.removeEventListener('load', render)
      script?.removeEventListener('error', fail)
      if (widgetId) window.turnstile?.remove(widgetId)
    }
  }, [siteKey, onVerify, onExpire, appearance, inline, attempt])

  if (!siteKey) {
    return (
      <Alert variant='destructive'>
        <AlertDescription>
          {t('Turnstile is enabled but site key is empty.')}
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <div
      className={cn('min-w-0', inline && phase !== 'idle' && 'mb-2', className)}
    >
      {phase === 'checking' && (
        <LoadingState inline size='sm' message={t('Security Check')} />
      )}
      {phase === 'interactive' && (
        <p role='status' className='text-muted-foreground mb-2 text-sm'>
          {t('Please complete the security check to continue.')}
        </p>
      )}
      <div
        ref={ref}
        className='min-w-0 text-center'
        hidden={phase === 'failed'}
      />
      {phase === 'failed' && (
        <Alert
          variant='destructive'
          className='flex flex-wrap items-center gap-2'
        >
          <AlertDescription className='min-w-0 flex-1'>
            {t('Verification failed. Please try again.')}
          </AlertDescription>
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={() => {
              setPhase('idle')
              setAttempt((current) => current + 1)
            }}
          >
            {t('Retry')}
          </Button>
        </Alert>
      )}
    </div>
  )
}
