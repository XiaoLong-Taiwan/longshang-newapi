import type { LucideIcon } from 'lucide-react'
import { z } from 'zod'

import { isHttpUrl } from './content-format'
import { monochromeIcons, socialIcons } from './monochrome-icons'

type SidebarIconPreset =
  | { brand: string; image: string }
  | { labelKey: string; icon: LucideIcon }

const brandLabels: Record<string, string> = { x: 'X (Twitter)', qq: 'QQ' }

export const sidebarIconPresets: Record<string, SidebarIconPreset> = {
  ...Object.fromEntries(
    Object.entries(socialIcons).map(([name, icon]) => [
      name,
      {
        brand: brandLabels[name] ?? icon.title,
        image: `data:image/svg+xml,${encodeURIComponent(icon.svg)}`,
      },
    ])
  ),
  home: { labelKey: 'Home', icon: monochromeIcons.home },
  docs: { labelKey: 'Docs', icon: monochromeIcons.docs },
  announcements: {
    labelKey: 'Announcements',
    icon: monochromeIcons.announcements,
  },
  community: { labelKey: 'Community', icon: monochromeIcons.community },
  chat: { labelKey: 'Chat', icon: monochromeIcons.chat },
  email: { labelKey: 'Email', icon: monochromeIcons.email },
  download: { labelKey: 'Download', icon: monochromeIcons.download },
  store: { labelKey: 'Store', icon: monochromeIcons.store },
  status: { labelKey: 'Status', icon: monochromeIcons.status },
}

function isExternalLink(value: string): boolean {
  return /^https?:\/\//i.test(value) && isHttpUrl(value)
}

const urlError = 'Provide a valid URL starting with http:// or https://'
export const sidebarIconSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === '' ||
      Object.hasOwn(sidebarIconPresets, value) ||
      isExternalLink(value) ||
      /^\/icons\/social\/[a-z-]+\.svg$/.test(value),
    'Select an icon or enter an image URL'
  )
export const sidebarIconColorSchema = z.enum([
  'auto',
  'black',
  'white',
  'original',
])
export type SidebarIconColor = z.infer<typeof sidebarIconColorSchema>
export const customSidebarLinkPlacementSchema = z.enum([
  'sidebar',
  'overview',
  'both',
  'none',
])
const iconFields = {
  icon: sidebarIconSchema.optional(),
  iconColor: sidebarIconColorSchema.optional(),
}
export const customSidebarLinkSchema = z.object({
  label: z.string().trim().min(1),
  url: z.string().trim().refine(isExternalLink, urlError),
  ...iconFields,
  overviewIcon: sidebarIconSchema.optional(),
  displayLocation: customSidebarLinkPlacementSchema.optional(),
})
const categorySchema = z.object({
  label: z.string().trim(),
  ...iconFields,
})
export const customSidebarGroupSchema = categorySchema.extend({
  links: z.array(customSidebarLinkSchema),
})
export type CustomSidebarLink = z.infer<typeof customSidebarLinkSchema>
export type CustomSidebarGroup = z.infer<typeof customSidebarGroupSchema>

const customSidebarConfigSchema = z.object({
  overviewTitle: z.string().trim().catch(''),
  groups: z.array(z.unknown()),
})

/** Omit placement when editing to preserve empty categories and hidden links. */
export function parseCustomSidebarConfig(
  value: unknown,
  placement?: 'sidebar' | 'overview'
): { overviewTitle: string; groups: CustomSidebarGroup[] } {
  const empty = { overviewTitle: '', groups: [] }
  if (typeof value !== 'string' || value.trim() === '') return empty
  try {
    const parsed: unknown = JSON.parse(value)
    const config = customSidebarConfigSchema.safeParse(
      Array.isArray(parsed)
        ? { groups: [{ label: '', links: parsed }] }
        : parsed
    )
    if (!config.success) return empty
    const groups = config.data.groups.flatMap((item) => {
      if (
        !item ||
        typeof item !== 'object' ||
        !('links' in item) ||
        !Array.isArray(item.links)
      ) {
        return []
      }
      const category = categorySchema.safeParse(item)
      if (!category.success) return []
      const links: CustomSidebarLink[] = []
      for (const link of item.links) {
        const result = customSidebarLinkSchema.safeParse(link)
        if (!result.success) continue
        const location = result.data.displayLocation ?? 'sidebar'
        if (placement && location !== 'both' && location !== placement) continue
        links.push(result.data)
      }
      if (placement && !links.length) return []
      return [{ ...category.data, links }]
    })
    return { overviewTitle: config.data.overviewTitle, groups }
  } catch {
    return empty
  }
}

export function parseCustomSidebarGroups(
  value: unknown,
  placement?: 'sidebar' | 'overview'
): CustomSidebarGroup[] {
  return parseCustomSidebarConfig(value, placement).groups
}

export function serializeCustomSidebarGroups(
  groups: CustomSidebarGroup[],
  overviewTitle = ''
): string {
  return JSON.stringify({
    overviewTitle: overviewTitle.trim() || undefined,
    groups: groups.map((group) => {
      const parsed = customSidebarGroupSchema.parse(group)
      return {
        ...parsed,
        links: parsed.links.map((link) => {
          const { displayLocation, overviewIcon, ...legacyLink } = link
          return {
            ...legacyLink,
            ...(displayLocation && displayLocation !== 'sidebar'
              ? { displayLocation }
              : {}),
            ...(overviewIcon ? { overviewIcon } : {}),
          }
        }),
      }
    }),
  })
}

export function parseCustomSidebarLinks(value: unknown): CustomSidebarLink[] {
  return parseCustomSidebarGroups(value).flatMap((group) => group.links)
}

export function serializeCustomSidebarLinks(links: CustomSidebarLink[]) {
  return JSON.stringify(
    links.map((link) => customSidebarLinkSchema.parse(link))
  )
}
