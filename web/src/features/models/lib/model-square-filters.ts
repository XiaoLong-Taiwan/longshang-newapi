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

import { defaultGroupCategories } from '@/features/pricing/lib/group-categories'
import { getOptionValue } from '@/features/system-settings/hooks/use-system-options'
import type { SystemOption } from '@/features/system-settings/types'
import { safeJsonParse } from '@/features/system-settings/utils/json-parser'

export const GROUP_CATEGORIES_KEY = 'model_square_setting.group_categories'
const SPECIAL_GROUPS_KEY = 'group_ratio_setting.group_special_usable_group'

function isGroup(name: string) {
  return name.trim() !== '' && name !== 'auto' && name !== 'all'
}

const category = z.object({
  name: z.string().trim(),
  icon: z.string().regex(/^([A-Za-z0-9_]{1,64}(\.Color)?)?$/),
  groups: z.array(z.string().refine(isGroup)),
})

export function createProviderFilterSchema(t: TFunction) {
  return z.object({
    categories: z.array(category).superRefine((categories, ctx) => {
      const names = new Set<string>()
      const groups = new Set<string>()
      categories.forEach((item, index) => {
        const key = item.name.toLowerCase()
        if (!key || [...item.name].length > 48) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'name'],
            message: t('Name must be between {{min}} and {{max}} characters', {
              min: 1,
              max: 48,
            }),
          })
        } else if (names.has(key)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'name'],
            message: t('Category names must be unique.'),
          })
        }
        names.add(key)
        for (const group of item.groups) {
          if (groups.has(group)) {
            ctx.addIssue({
              code: 'custom',
              path: [index, 'groups'],
              message: t('Invalid model square group categories'),
            })
          }
          groups.add(group)
        }
      })
    }),
  })
}

export type ProviderFilters = z.infer<
  ReturnType<typeof createProviderFilterSchema>
>

export function getProviderFilterSettings(options: SystemOption[]) {
  const settings = getOptionValue(options, {
    [GROUP_CATEGORIES_KEY]: '[]',
    GroupRatio: '{}',
    UserUsableGroups: '{}',
    [SPECIAL_GROUPS_KEY]: '{}',
  })
  const saved = category
    .array()
    .safeParse(safeJsonParse(settings[GROUP_CATEGORIES_KEY], { silent: true }))
  if (!saved.success) return null

  const groups = new Set<string>()
  for (const value of [settings.GroupRatio, settings.UserUsableGroups]) {
    const entries = safeJsonParse<Record<string, unknown>>(value, {
      silent: true,
    })
    for (const group of Object.keys(entries ?? {})) groups.add(group)
  }

  // A user's own group and any additional grants may be absent from the public list.
  const special = safeJsonParse<Record<string, Record<string, string>>>(
    settings[SPECIAL_GROUPS_KEY],
    { silent: true }
  )
  for (const [userGroup, grants] of Object.entries(special ?? {})) {
    groups.add(userGroup)
    for (const name of Object.keys(grants ?? {})) {
      if (!name.startsWith('-:')) groups.add(name.replace(/^\+:/, ''))
    }
  }
  const available = [...groups].filter(isGroup).sort()
  return {
    available,
    defaults: {
      categories: saved.data.length
        ? saved.data
        : defaultGroupCategories(available),
    },
  }
}
