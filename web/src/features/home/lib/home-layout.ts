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
import { z } from 'zod'

import {
  INTERFACE_LANGUAGE_OPTIONS,
  normalizeInterfaceLanguage,
  type InterfaceLanguageCode,
} from '@/i18n/languages'
import { isHttpUrl } from '@/lib/content-format'

export const homeSections = [
  'hero',
  'stats',
  'models',
  'steps',
  'examples',
  'features',
  'usage',
  'updates',
  'signup',
] as const
export const homeButtons = [
  'register',
  'signin',
  'dashboard',
  'pricing',
  'docs',
  'community',
] as const
export type HomeSection = (typeof homeSections)[number]

export function isCommunityUrl(value: string) {
  if (
    !/^https?:\/\//i.test(value) ||
    !isHttpUrl(value) ||
    /[\s\\]/.test(value)
  ) {
    return false
  }
  const url = new URL(value)
  return !url.username && !url.password
}

const localizedCopySchema = z.strictObject({
  title: z.string().optional(),
  description: z.string().optional(),
  buttons: z.partialRecord(z.enum(homeButtons), z.string()).optional(),
})
export type LocalizedHomeCopy = z.infer<typeof localizedCopySchema>
const homeLayoutSchema = z
  .strictObject({
    kind: z.literal('modular-home'),
    version: z.literal(1),
    title: z.string(),
    description: z.string(),
    sections: z.array(z.enum(homeSections)),
    hidden: z.array(z.enum(homeSections)),
    buttons: z.record(
      z.enum(homeButtons),
      z.strictObject({ label: z.string(), enabled: z.boolean() })
    ),
    translations: z
      .partialRecord(
        z.enum(INTERFACE_LANGUAGE_OPTIONS.map((option) => option.code)),
        localizedCopySchema
      )
      .optional(),
    communityUrl: z.string().refine((url) => !url || isCommunityUrl(url)),
  })
  .transform((layout) => {
    // Older v1 layouts predate the usage section. Preserve their ordering and visibility.
    if (!layout.sections.includes('usage')) {
      layout.sections.splice(
        layout.sections.indexOf('features') + 1,
        0,
        'usage'
      )
      if (
        layout.hidden.includes('features') &&
        !layout.hidden.includes('usage')
      ) {
        layout.hidden.push('usage')
      }
    }
    return layout
  })
  .refine(
    ({ sections }) =>
      sections.length === homeSections.length &&
      new Set(sections).size === homeSections.length
  )

export type HomeLayout = z.infer<typeof homeLayoutSchema>

export function localizedHomeLayout(
  layout: HomeLayout,
  language: string
): HomeLayout {
  if (!language) return layout
  const code = normalizeInterfaceLanguage(language) as InterfaceLanguageCode
  const copy = layout.translations?.[code]
  if (!copy) return layout
  const buttons = { ...layout.buttons }
  for (const name of homeButtons) {
    const text = copy.buttons?.[name]?.trim()
    if (text) buttons[name] = { ...buttons[name], label: text }
  }
  return {
    ...layout,
    title: copy.title?.trim() || layout.title,
    description: copy.description?.trim() || layout.description,
    buttons,
  }
}

export const defaultHomeLayout: HomeLayout = {
  kind: 'modular-home',
  version: 1,
  title: '',
  description: '',
  sections: [...homeSections],
  hidden: [],
  buttons: {
    register: { label: '', enabled: true },
    signin: { label: '', enabled: true },
    dashboard: { label: '', enabled: true },
    pricing: { label: '', enabled: true },
    docs: { label: '', enabled: true },
    community: { label: '', enabled: true },
  },
  communityUrl: '',
}

export type HomePageSource =
  | { mode: 'layout'; layout: HomeLayout }
  | { mode: 'custom'; content: string }
  | { mode: 'unsupported' }

/** The existing public option also contains raw Markdown, HTML or a URL.
 * Only interpret the reserved envelope, and never render a broken/newer
 * layout as markup or let this version of the editor overwrite it. */
export function parseHomePage(content: string): HomePageSource {
  if (!content) return { mode: 'layout', layout: defaultHomeLayout }
  if (content.trimStart().startsWith('{')) {
    let value: unknown
    try {
      value = JSON.parse(content)
    } catch {
      if (/^\s*\{\s*"kind"\s*:\s*"modular-home"/.test(content)) {
        return { mode: 'unsupported' }
      }
    }
    if (
      value &&
      typeof value === 'object' &&
      'kind' in value &&
      value.kind === 'modular-home'
    ) {
      const result = homeLayoutSchema.safeParse(value)
      return result.success
        ? { mode: 'layout', layout: result.data }
        : { mode: 'unsupported' }
    }
  }
  return { mode: 'custom', content }
}

export function serializeHomeLayout(layout: HomeLayout) {
  const value = JSON.stringify(homeLayoutSchema.parse(layout))
  return value === JSON.stringify(defaultHomeLayout) ? '' : value
}
