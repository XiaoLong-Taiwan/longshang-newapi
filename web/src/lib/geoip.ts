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
import type { TFunction } from 'i18next'
import { z } from 'zod'

// The server tries the selected source first, then the other providers in this order.
export const geoIpProviders = [
  'disabled',
  'ipwhois',
  'ipapi',
  'ipquery',
  'freeipapi',
  'ipguide',
] as const
export type GeoIpProvider = (typeof geoIpProviders)[number]

export function geoIpProviderName(
  provider: GeoIpProvider,
  t: TFunction
): string {
  switch (provider) {
    case 'ipwhois':
      return 'ipwho.is'
    case 'ipapi':
      return 'ipapi.co'
    case 'ipquery':
      return 'ipquery.io'
    case 'freeipapi':
      return 'freeipapi.com'
    case 'ipguide':
      return 'ip.guide'
    default:
      return t('Disabled')
  }
}

export type GeoIpResult = {
  ip: string
  version: 4 | 6
  provider: GeoIpProvider
  fallback_provider?: Exclude<GeoIpProvider, 'disabled'>
  attempted_providers?: Exclude<GeoIpProvider, 'disabled'>[]
  status:
    | 'ok'
    | 'non_public'
    | 'disabled'
    | 'not_found'
    | 'rate_limited'
    | 'unavailable'
  country?: string
  country_code?: string
  region?: string
  city?: string
  latitude?: number
  longitude?: number
  timezone?: string
  asn?: string
  organization?: string
  isp?: string
  network?: string
}

const ipv6 = z.ipv6()
const cidrV6 = z.cidrv6()

// Keep the original restriction or endpoint visible, but only look up a single literal.
export function ipLiteral(value: string): string | undefined {
  const text = value.trim()
  if (!text || text.length > 64) return
  const endpoint = /^(?:\[([\da-f:.]+)\]|([\d.]+)):(\d{1,5})$/i.exec(text)
  if (endpoint) {
    if (Number(endpoint[3]) > 65535) return
    if (endpoint[1]) {
      return ipv6.safeParse(endpoint[1]).success ? endpoint[1] : undefined
    }
    return z.regexes.ipv4.test(endpoint[2]) ? endpoint[2] : undefined
  }
  if (!/^[\da-f:.]+(?:\/\d{1,3})?$/i.test(text)) return
  if (text.includes('/')) {
    const valid = text.includes(':')
      ? cidrV6.safeParse(text).success
      : z.regexes.cidrv4.test(text)
    return valid ? text.split('/')[0] : undefined
  }
  if (text.includes(':')) return ipv6.safeParse(text).success ? text : undefined
  return z.regexes.ipv4.test(text) ? text : undefined
}
