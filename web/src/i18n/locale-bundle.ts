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
import englishSource from './locales/en.json'

type Translation = Record<string, string>

type PackedEnglish = [keys: string[], overrides: Translation]

// English is also the key dictionary for the other locales. Only ship its
// values when they differ from the key, including intentionally empty text.
export function packEnglishLocale(source: string): {
  translation: PackedEnglish
} {
  const { translation }: { translation: Translation } = JSON.parse(source)
  const overrides = Object.entries(translation).filter(
    ([key, value]) => key !== value
  )
  return {
    translation: [Object.keys(translation), Object.fromEntries(overrides)],
  }
}

export function unpackEnglishLocale(
  translation: Translation | PackedEnglish
): Translation {
  if (!Array.isArray(translation)) return translation
  const [keys, overrides] = translation
  // Avoid an intermediate array of key/value pairs. A null prototype
  // keeps "__proto__" and other inherited names ordinary dictionary keys.
  const dictionary = Object.create(null) as Translation
  for (const key of keys) {
    dictionary[key] = key
  }
  return Object.assign(dictionary, overrides)
}

export const en = {
  translation: unpackEnglishLocale(englishSource.translation),
}
const englishKeys = Object.keys(en.translation)

// English is already present for fallback. Only omit keys at build time when
// the full set matches, so missing translations retain i18next's fallback.
export function packLocale(source: string): {
  translation: Translation | string[]
} {
  const locale: { translation: Translation } = JSON.parse(source)
  const translations = locale.translation
  if (
    Object.keys(translations).length !== englishKeys.length ||
    !englishKeys.every((key) => Object.hasOwn(translations, key))
  ) {
    return locale
  }
  return { translation: englishKeys.map((key) => translations[key]) }
}

export function unpackLocale(translation: Translation | string[]): Translation {
  if (!Array.isArray(translation)) return translation
  return Object.fromEntries(
    englishKeys.map((key, index) => [key, translation[index]])
  )
}
