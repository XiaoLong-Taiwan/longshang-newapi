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
import { Globe, MapPin, Network, Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { geoIpProviderName, ipLiteral, type GeoIpResult } from '@/lib/geoip'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

type IpAddressProps = {
  ip: string
  className?: string
}

export function IpAddress(props: IpAddressProps) {
  const { t } = useTranslation()
  const ip = ipLiteral(props.ip)
  if (!ip) return <span className={props.className}>{props.ip}</span>

  // The dialog portal also bubbles events to the row that owns the IP.
  return (
    <span
      className='contents'
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
      }}
    >
      <Dialog
        key={ip}
        title={t('Source IP')}
        contentClassName='sm:max-w-md'
        trigger={
          <Button
            type='button'
            variant='link'
            title={t('View IP details')}
            className={cn(
              'inline h-auto max-w-full min-w-0 shrink border-0 p-0 text-start align-baseline text-[length:inherit] leading-[inherit] wrap-anywhere whitespace-normal underline decoration-dotted underline-offset-2 select-text hover:decoration-solid',
              props.className
            )}
          >
            {props.ip}
          </Button>
        }
      >
        <IpDetails ip={ip} />
      </Dialog>
    </span>
  )
}

function IpDetails(props: { ip: string }) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const lookup = useQuery({
    queryKey: ['geoip', user?.id, props.ip],
    queryFn: async ({ signal }) => {
      const response = await api.post<{ success: boolean; data: GeoIpResult }>(
        '/api/geoip/lookup',
        { ip: props.ip },
        { signal }
      )
      return requireServerSuccess(response.data).data
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { errorToast: false, errorRedirect: false },
  })
  const data = lookup.data
  const ip = data?.ip ?? props.ip
  const version = data?.version ?? (ip.includes(':') ? 6 : 4)
  let content
  if (lookup.isPending || lookup.isFetching) {
    content = <LoadingState inline size='sm' message={t('Loading...')} />
  } else if (lookup.isError || !data || data.status === 'unavailable') {
    content = (
      <ErrorState
        className='min-h-0 p-4'
        title={t('GeoIP lookup failed')}
        onRetry={() => void lookup.refetch()}
      />
    )
  } else if (data.status === 'ok') {
    content = <GeoIpFields data={data} />
  } else {
    const notes = {
      disabled: t('GeoIP lookups are disabled.'),
      non_public: t(
        'Private and reserved IP addresses are not sent to GeoIP providers.'
      ),
      not_configured: t('No local GeoIP database is configured.'),
      not_found: t('No GeoIP data was found for this address.'),
    }
    content = (
      <p role='status' className='text-muted-foreground text-sm'>
        {notes[data.status]}
      </p>
    )
  }
  return (
    <div className='space-y-4'>
      <div className='bg-muted/50 flex min-w-0 items-center gap-2 rounded-md border p-2.5'>
        <IconBadge tone='primary'>
          <Globe />
        </IconBadge>
        <code
          className='min-w-0 flex-1 text-sm font-medium wrap-anywhere select-all'
          dir='ltr'
        >
          {ip}
        </code>
        <Badge variant='outline'>IPv{version}</Badge>
        <CopyButton value={ip} />
      </div>
      {content}
      {data && data.status !== 'non_public' && (
        <div className='text-muted-foreground flex items-center justify-between gap-2 border-t pt-3 text-xs'>
          {user?.role === ROLE.SUPER_ADMIN ? (
            <Link
              to='/system-settings/security/$section'
              params={{ section: 'geoip' }}
              className='text-primary inline-flex items-center gap-1 underline-offset-4 hover:underline'
            >
              <Settings2 className='size-3.5' aria-hidden='true' />
              {t('GeoIP source')}
            </Link>
          ) : (
            <span>{t('GeoIP source')}</span>
          )}
          <span>{geoIpProviderName(data.provider, t)}</span>
        </div>
      )}
    </div>
  )
}

function GeoIpFields(props: { data: GeoIpResult }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // The shared formatNumber rounds to two decimals, which loses coordinate precision.
  const coordinate = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 })
  const data = props.data
  const country =
    data.country && data.country_code
      ? `${data.country} (${data.country_code})`
      : data.country || data.country_code
  const groups = [
    {
      title: t('Approximate location'),
      icon: MapPin,
      fields: [
        [t('Country or region'), country],
        [t('Region'), data.region],
        [t('City'), data.city],
        [t('Timezone'), data.timezone],
        [
          t('Latitude'),
          data.latitude != null
            ? `${coordinate.format(data.latitude)}°`
            : undefined,
        ],
        [
          t('Longitude'),
          data.longitude != null
            ? `${coordinate.format(data.longitude)}°`
            : undefined,
        ],
      ],
    },
    {
      title: t('Network'),
      icon: Network,
      fields: [
        ['ASN', data.asn],
        ['CIDR', data.network],
        [t('Organization'), data.organization],
        ['ISP', data.isp],
      ],
    },
  ] as const

  return groups.map((group) => {
    const fields = group.fields.filter(([, value]) => value)
    if (!fields.length) return null
    return (
      <section key={group.title} className='space-y-2.5'>
        <h3 className='flex items-center gap-2 text-sm font-semibold'>
          <group.icon
            className='text-muted-foreground size-4'
            aria-hidden='true'
          />
          {group.title}
        </h3>
        <dl className='grid grid-cols-2 gap-x-4 gap-y-3'>
          {fields.map(([label, value]) => (
            <div key={label} className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>{label}</dt>
              <dd className='mt-0.5 text-sm wrap-anywhere tabular-nums'>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    )
  })
}
