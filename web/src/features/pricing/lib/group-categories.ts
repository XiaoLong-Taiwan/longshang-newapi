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
export type GroupCategory = {
  name: string
  icon: string
  groups: string[]
}

// Only suggest categories until the site owner saves an explicit layout.
const presets = [
  {
    name: 'GPT / Codex',
    shortName: 'GPT',
    icon: 'OpenAI',
    match: /gpt|codex|openai/i,
  },
  {
    name: 'Claude',
    icon: 'Claude.Color',
    match: /claude|anthropic|^cc(?![a-z])/i,
  },
  { name: 'Gemini', icon: 'Gemini.Color', match: /gemini|google/i },
  {
    name: 'DeepSeek',
    icon: 'DeepSeek.Color',
    match: /deep[-_ ]?seek|深度求索/i,
  },
  { name: 'GLM', icon: 'Zhipu.Color', match: /glm|zhipu|智譜|智谱/i },
  { name: 'Grok', icon: 'Grok', match: /grok|x-?ai/i },
]

function groupPresetIndex(group: string) {
  return presets.findIndex((preset) => preset.match.test(group))
}

export function suggestedGroupProvider(group: string): string | undefined {
  const preset = presets[groupPresetIndex(group)]
  return preset?.shortName ?? preset?.name
}

export function defaultGroupCategories(groups: string[]): GroupCategory[] {
  const categories: GroupCategory[] = presets.map(({ name, icon }) => ({
    name,
    icon,
    groups: [],
  }))
  for (const group of groups) {
    categories[groupPresetIndex(group)]?.groups.push(group)
  }
  return categories
}

export function visibleGroupCategories(
  groups: string[],
  configured?: GroupCategory[] | null
): GroupCategory[] {
  const remaining = new Set(groups)
  const categories: GroupCategory[] = []
  // An empty scoped list means none of the site's configured categories
  // apply to this viewer. Only a missing setting enables suggestions.
  for (const category of configured ?? defaultGroupCategories(groups)) {
    const visible = category.groups.filter((group) => remaining.delete(group))
    if (visible.length) categories.push({ ...category, groups: visible })
  }
  if (remaining.size) {
    categories.push({ name: '', icon: '', groups: [...remaining] })
  }
  return categories
}
