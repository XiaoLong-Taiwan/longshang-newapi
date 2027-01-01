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
import { afterEach, beforeEach, expect, test } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { formatCurrencyFromUSD, formatQuotaWithCurrency } from '../currency'

beforeEach(() => {
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
})

afterEach(() => {
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState())
  localStorage.clear()
})

test.each([
  ['en', '1.2'],
  ['zhCN', '1.2'],
  ['zhTW', '1.2'],
  ['fr', '1,2'],
  ['ja', '1.2'],
  ['ru', '1,2'],
  ['vi', '1,2'],
  ['not a language', '1.2'],
])(
  'currency display in %s preserves the locale and precision',
  (language, expected) => {
    const locale = toIntlLocale(language)
    expect(
      formatQuotaWithCurrency(600_000, { locale, showSymbol: false })
    ).toBe(expected)
    expect(
      formatCurrencyFromUSD(1.234, {
        locale,
        showSymbol: false,
        digitsLarge: 1,
      })
    ).toBe(expected)
  }
)

test('locale objects and ordered fallback lists retain their decimal separators', () => {
  const french = new Intl.Locale('fr-FR')
  const english = new Intl.Locale('en-US')
  const display = (locale: Intl.LocalesArgument) =>
    formatCurrencyFromUSD(1.2, { locale, showSymbol: false })
  expect(display(french)).toBe('1,2')
  expect(display(english)).toBe('1.2')
  expect(display([french, english])).toBe('1,2')
  expect(display([english, french])).toBe('1.2')
})

test('switching currencies, compact mode and exchange rates reuses no stale display values', () => {
  const options = { locale: 'en-US' }
  const setConfig = useSystemConfigStore.getState().setConfig
  expect(formatCurrencyFromUSD(1.2345, options)).toBe('$1.23')
  expect(formatCurrencyFromUSD(0.000001, options)).toBe('$0.0001')
  expect(formatCurrencyFromUSD(1234, { ...options, compact: true })).toBe(
    '$1.2K'
  )
  setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7,
    },
  })
  expect(formatCurrencyFromUSD(1, options)).toBe('¥7')
  setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 6,
    },
  })
  expect(formatCurrencyFromUSD(1, options)).toBe('¥6')
  setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: 'Cr',
      customCurrencyExchangeRate: 2,
    },
  })
  expect(formatCurrencyFromUSD(3, options)).toBe('Cr 6')
  setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
  })
  expect(formatCurrencyFromUSD(3, { ...options, compact: true })).toBe('1.5M')
})
