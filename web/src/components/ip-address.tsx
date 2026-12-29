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
import { Globe, MapPin, Network, Route, Settings2 } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { GeoIpSourceSelect } from '@/components/geoip-source-select'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import {
  geoIpProviderName,
  geoIpProviders,
  ipLiteral,
  type GeoIpResult,
} from '@/lib/geoip'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorStatus,
  requireServerSuccess,
} from '@/lib/server-error-message'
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
        contentClassName='gap-3 sm:max-w-lg sm:p-5'
        bodyClassName='@container/ip'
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
  const canChangeSource = user?.role === ROLE.SUPER_ADMIN
  const sourceHintId = useId()
  const update = useUpdateOption()
  const [selection, setSelection] =
    useState<Pick<GeoIpResult, 'ip' | 'version' | 'provider'>>()
  const lookup = useQuery<GeoIpResult>({
    // A successful site setting change starts a fresh lookup. Only the server
    // chooses which provider receives the address.
    queryKey: ['geoip', user?.id, props.ip, selection?.provider],
    queryFn: async ({ signal }) => {
      if (selection?.provider === 'disabled') {
        return { ...selection, status: 'disabled' }
      }
      const response = await api.post<{ success: boolean; data: GeoIpResult }>(
        '/api/geoip/lookup',
        selection
          ? { ip: props.ip, expected_provider: selection.provider }
          : { ip: props.ip },
        { signal }
      )
      const result = requireServerSuccess(response.data).data
      if (geoIpProviders.includes(result.provider)) return result
      // An older server may still return a retired provider during an upgrade.
      return {
        ip: result.ip,
        version: result.version,
        provider: 'disabled',
        status: 'disabled',
      } satisfies GeoIpResult
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { errorToast: false, errorRedirect: false },
  })
  const data = lookup.data
  const current = data ?? selection
  const source = current?.provider
  const ip = current?.ip ?? props.ip
  const version = current?.version ?? (ip.includes(':') ? 6 : 4)
  const attempted = data?.attempted_providers?.filter((name) =>
    geoIpProviders.includes(name)
  )
  const triedFallbacks = attempted && attempted.length > 1
  let content
  if (update.isPending || lookup.isPending || lookup.isFetching) {
    content = <LoadingState inline size='sm' message={t('Loading...')} />
  } else if (
    lookup.isError ||
    !data ||
    data.status === 'unavailable' ||
    data.status === 'rate_limited' ||
    (data.status === 'not_found' && triedFallbacks)
  ) {
    let title = t('GeoIP lookup failed')
    let description
    if (getServerErrorStatus(lookup.error) === 409) {
      title = t(
        'The selected GeoIP source is not active yet. Please try again.'
      )
    } else if (!lookup.isError && triedFallbacks) {
      if (data?.status === 'not_found') {
        title = t('No GeoIP data was found for this address.')
      } else if (data?.status === 'rate_limited') {
        title = t('All GeoIP providers have reached their lookup limits.')
      }
      description = t('Tried {{providers}}', {
        providers: attempted
          .map((name) => geoIpProviderName(name, t))
          .join(' → '),
      })
    } else if (!lookup.isError && data?.status === 'rate_limited') {
      title = t('{{provider}} has reached its lookup limit', {
        provider: geoIpProviderName(data.provider, t),
      })
      description = canChangeSource
        ? t('Switch the source below or try again later.')
        : t('Please try again later.')
    }
    content = (
      <ErrorState
        className='min-h-0 gap-3 p-4 sm:p-4'
        title={title}
        description={description}
        onRetry={() => void lookup.refetch()}
      />
    )
  } else if (data.status === 'ok') {
    const fallback = data.fallback_provider
    content = (
      <>
        {fallback &&
          fallback !== source &&
          geoIpProviders.includes(fallback) && (
            <Alert role='status' className='bg-primary/5 border-primary/20'>
              <Route aria-hidden className='text-primary' />
              <AlertTitle className='flex flex-wrap items-center justify-between gap-2'>
                {t('Fallback provider')}
                <Badge variant='outline' dir='ltr'>
                  {geoIpProviderName(fallback, t)}
                </Badge>
              </AlertTitle>
            </Alert>
          )}
        <GeoIpFields data={data} />
      </>
    )
  } else {
    const notes = {
      disabled: t('GeoIP lookups are disabled.'),
      non_public: t(
        'Private and reserved IP addresses are not sent to GeoIP providers.'
      ),
      not_found: t('No GeoIP data was found for this address.'),
    }
    content = (
      <p role='status' className='text-muted-foreground text-sm'>
        {notes[data.status]}
      </p>
    )
  }
  return (
    <div className='flex min-w-0 flex-col gap-4'>
      <div className='bg-muted/50 flex min-w-0 items-center gap-2 rounded-md border py-1.5 ps-3 pe-1.5'>
        <IconBadge tone='primary' className='hidden @2xs/ip:flex'>
          <Globe />
        </IconBadge>
        <code
          className='min-w-0 flex-1 text-sm font-semibold wrap-anywhere tabular-nums select-all @xs/ip:text-base'
          dir='ltr'
        >
          {ip}
        </code>
        <Badge variant='outline'>IPv{version}</Badge>
        <CopyButton value={ip} className='size-11' />
      </div>
      {content}
      {source && data?.status !== 'non_public' && (
        <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs'>
          {canChangeSource ? (
            <>
              <Link
                to='/system-settings/security/$section'
                params={{ section: 'geoip' }}
                className='text-primary inline-flex items-center gap-1 underline-offset-4 hover:underline'
              >
                <Settings2 className='size-3.5' aria-hidden='true' />
                {t('GeoIP source')}
              </Link>
              <GeoIpSourceSelect
                aria-label={t('GeoIP source')}
                aria-describedby={sourceHintId}
                className='text-foreground max-w-full min-w-32'
                disabled={update.isPending || lookup.isFetching}
                value={
                  update.isPending ? String(update.variables.value) : source
                }
                onChange={(event) => {
                  const next = geoIpProviders.find(
                    (item) => item === event.target.value
                  )
                  if (!next || next === source || update.isPending) return
                  update.mutate(
                    { key: 'GeoIPProvider', value: next },
                    {
                      onSuccess: () =>
                        setSelection({ ip, version, provider: next }),
                    }
                  )
                }}
              />
              <p
                id={sourceHintId}
                className='basis-full leading-relaxed wrap-anywhere'
              >
                {t(
                  'Changing the source updates the entire site and looks up this IP again.'
                )}{' '}
                {t(
                  'If a lookup fails or returns no data, other providers may receive this IP.'
                )}
              </p>
            </>
          ) : (
            <>
              <span>
                {data?.fallback_provider
                  ? t('Primary provider')
                  : t('GeoIP source')}
              </span>
              <span className='min-w-0 wrap-anywhere'>
                {geoIpProviderName(source, t)}
              </span>
            </>
          )}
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
  const sameProvider = !!data.organization && data.organization === data.isp
  const groups = [
    {
      id: 'location',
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
      id: 'network',
      title: t('Network'),
      icon: Network,
      fields: [
        ['ASN', data.asn],
        ['CIDR', data.network],
        [
          sameProvider ? `${t('Organization')} / ISP` : t('Organization'),
          data.organization,
        ],
        ['ISP', sameProvider ? undefined : data.isp],
      ],
    },
  ] as const

  return (
    <div className='divide-y empty:hidden'>
      {groups.map((group) => {
        const fields = group.fields.filter(([, value]) => value)
        if (!fields.length) return null
        return (
          <section
            key={group.id}
            aria-label={group.title}
            className='space-y-3 py-4 first:pt-0 last:pb-0'
          >
            <h3 className='flex items-center gap-2 text-sm font-semibold'>
              <group.icon
                className='text-primary size-4 shrink-0'
                aria-hidden='true'
              />
              {group.title}
            </h3>
            <dl
              className={cn(
                'grid min-w-0 grid-cols-1 gap-x-6 gap-y-3',
                group.id === 'location' && '@2xs/ip:grid-cols-2'
              )}
            >
              {fields.map(([label, value]) => (
                <div
                  key={label}
                  className={cn(
                    'grid min-w-0 content-start gap-x-3 gap-y-0.5',
                    group.id === 'network'
                      ? '@xs/ip:grid-cols-[7rem_minmax(0,1fr)] @xs/ip:items-baseline'
                      : 'odd:last:col-span-full'
                  )}
                >
                  <dt className='text-muted-foreground text-xs wrap-anywhere'>
                    {label}
                  </dt>
                  <dd className='min-w-0 text-sm font-medium wrap-anywhere tabular-nums'>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )
      })}
    </div>
  )
}
