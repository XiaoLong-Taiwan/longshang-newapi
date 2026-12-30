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
import type { i18n } from 'i18next'

import { normalizeInterfaceLanguage } from './languages'
import { unpackLocale } from './locale-bundle'
import en from './locales/en.json'

const loaders = {
  en: async () => ({ default: en }),
  zhCN: () => import('./locales/zh.json'),
  zhTW: () => import('./locales/zh-TW.json'),
  fr: () => import('./locales/fr.json'),
  ja: () => import('./locales/ja.json'),
  ru: () => import('./locales/ru.json'),
  vi: () => import('./locales/vi.json'),
}

export async function loadLanguage(code: string) {
  const language = normalizeInterfaceLanguage(code) as keyof typeof loaders
  const resource = await loaders[language]()
  return {
    default: { translation: unpackLocale(resource.default.translation) },
  }
}

export async function switchInterfaceLanguage(
  instance: i18n,
  code: string,
  load = loadLanguage
) {
  const language = normalizeInterfaceLanguage(code)
  if (!instance.hasResourceBundle(language, 'translation')) {
    const data = await load(language)
    instance.addResourceBundle(
      language,
      'translation',
      data.default.translation
    )
  }
  await instance.changeLanguage(language)
}
