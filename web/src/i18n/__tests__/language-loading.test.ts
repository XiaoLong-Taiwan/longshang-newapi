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
import { createInstance } from 'i18next'
import { expect, it, vi } from 'vitest'

import { switchInterfaceLanguage } from '../load-language'
import {
  packEnglishLocale,
  packLocale,
  unpackEnglishLocale,
  unpackLocale,
} from '../locale-bundle'
import { documentTitle } from '../page-title'
import { resources } from '../testing-resources'

it.each(['zhCN', 'zhTW', 'en', 'fr', 'ru', 'ja', 'vi'])(
  'loads %s before activating it',
  async (code) => {
    const instance = createInstance()
    await instance.init({
      lng: 'en',
      fallbackLng: 'en',
      resources: { en: { translation: { Home: 'Home' } } },
    })
    await switchInterfaceLanguage(instance, code)
    expect(instance.resolvedLanguage).toBe(code)
    if (code === 'zhTW') {
      for (const [route, page] of [
        ['/forgot-password', '忘記密碼'],
        ['/task-plugins', '任務外掛'],
        ['/request-processing', '請求處理'],
        ['/setup', '系統設定精靈'],
      ]) {
        expect(documentTitle(route, 'New API', instance.t)).toBe(
          `${page} · New API`
        )
      }
    }
    expect(instance.exists('Home', { lng: code, fallbackLng: false })).toBe(
      true
    )
  }
)
it('retains the active language after an unavailable translation, then retries', async () => {
  const instance = createInstance()
  await instance.init({
    lng: 'en',
    resources: { en: { translation: { Home: 'Home' } } },
  })
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ default: { translation: { Home: '首頁' } } })
  await expect(switchInterfaceLanguage(instance, 'zhTW', load)).rejects.toThrow(
    'offline'
  )
  expect(instance.language).toBe('en')
  await switchInterfaceLanguage(instance, 'zhTW', load)
  expect(instance.t('Home')).toBe('首頁')
})
it('keeps dynamic identifiers and private search terms out of titles', () => {
  const instance = createInstance()
  void instance.init({ lng: 'en', resources: { en: { translation: {} } } })
  expect(documentTitle('/pricing/sensitive-id', 'New API', instance.t)).toBe(
    'Model Square · New API'
  )
  expect(documentTitle('/anything/private', 'New API', instance.t)).toBe(
    'New API'
  )
})

it.each(Object.entries(resources))(
  'round-trips the complete %s resource independent of key order',
  (_, locale) => {
    const reversed = Object.fromEntries(
      Object.entries(locale.translation).reverse()
    )
    const { translation } = packLocale(
      JSON.stringify({ translation: reversed })
    )
    expect(Array.isArray(translation)).toBe(true)
    expect(unpackLocale(translation)).toEqual(locale.translation)
  }
)

it('preserves unknown and missing keys when a language diverges from English', () => {
  const translation = { Home: '', 'Only here': 'Text' }
  const packed = packLocale(JSON.stringify({ translation }))
  expect(unpackLocale(packed.translation)).toEqual(translation)
})

it('retains English fallback values and key order used by all language packs', () => {
  const { translation } = packEnglishLocale(JSON.stringify(resources.en))
  const english = unpackEnglishLocale(translation)
  expect(english).toEqual(resources.en.translation)
  expect(Object.keys(english)).toEqual(Object.keys(resources.en.translation))
})

it('preserves empty English overrides and keys also present on Object.prototype', () => {
  const source = {
    translation: {
      constructor: 'constructor',
      Home: '',
      toString: 'Label',
      ['__proto__']: 'Prototype key',
    },
  }
  const { translation } = packEnglishLocale(JSON.stringify(source))
  expect(unpackEnglishLocale(translation)).toEqual(source.translation)
})
