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
import { Link } from '@tanstack/react-router'
import { LockKeyhole } from 'lucide-react'
import { createContext, useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { getModuleAccessFromStatus } from '@/lib/nav-modules'
import { statusQueryOptions } from '@/lib/status-query'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

const PricingAccess = createContext<'disabled' | 'protected' | 'enabled'>(
  'disabled'
)

export function PricingLinkProvider(props: { children: ReactNode }) {
  const { data, isError } = useQuery(statusQueryOptions)
  const user = useAuthStore((s) => s.auth.user)
  const access = getModuleAccessFromStatus(data ?? null, 'pricing')
  let value: 'disabled' | 'protected' | 'enabled' = 'disabled'
  if (data && !isError && access.enabled) {
    value = access.requireAuth && !user ? 'protected' : 'enabled'
  }
  return <PricingAccess value={value}>{props.children}</PricingAccess>
}

type EntityProps = { className?: string; children?: ReactNode }

function SignInHint() {
  const { t } = useTranslation()
  return (
    <span
      title={t('Sign in required')}
      className='ms-1 inline-flex align-middle'
    >
      <LockKeyhole aria-hidden className='size-3.5' />
      <span className='sr-only'> {t('Sign in required')}</span>
    </span>
  )
}

export function ModelLink(props: EntityProps & { modelName: string }) {
  const { t } = useTranslation()
  const access = useContext(PricingAccess)
  const label = props.children ?? props.modelName
  if (access === 'disabled') {
    return <span className={props.className}>{label}</span>
  }
  return (
    <Link
      to='/pricing/$modelId'
      params={{ modelId: props.modelName }}
      aria-label={
        access === 'protected'
          ? `${props.modelName} ${t('Sign in required')}`
          : undefined
      }
      state={{ fromModelCatalogLink: true }}
      className={cn(
        'inline-block min-h-7 decoration-foreground/30 hover:decoration-foreground underline decoration-1 underline-offset-4 transition-colors pointer-coarse:min-h-10',
        props.className
      )}
    >
      {label}
      {access === 'protected' && <SignInHint />}
    </Link>
  )
}

export function VendorLink(props: EntityProps & { vendor: string }) {
  const { t } = useTranslation()
  const access = useContext(PricingAccess)
  const label = props.children ?? props.vendor
  if (access === 'disabled') {
    return <span className={props.className}>{label}</span>
  }
  return (
    <Link
      to='/pricing'
      search={{ vendor: props.vendor }}
      aria-label={
        access === 'protected'
          ? `${props.vendor} ${t('Sign in required')}`
          : undefined
      }
      className={cn(
        'inline-block min-h-7 hover:text-foreground underline decoration-current/40 decoration-1 underline-offset-2 transition-colors hover:decoration-current pointer-coarse:min-h-10',
        props.className
      )}
    >
      {label}
      {access === 'protected' && <SignInHint />}
    </Link>
  )
}
