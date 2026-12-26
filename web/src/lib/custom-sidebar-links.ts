import { z } from 'zod'

import { isHttpUrl } from './content-format'

export const sidebarIconLabels = {
  discord: 'Discord',
  telegram: 'Telegram',
  qq: 'QQ',
  wechat: 'WeChat',
  whatsapp: 'WhatsApp',
  github: 'GitHub',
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
      Object.hasOwn(sidebarIconLabels, value) ||
      isExternalLink(value) ||
      /^\/icons\/social\/[a-z-]+\.svg$/.test(value),
    'Select an icon or enter an image URL'
  )
export const sidebarIconColorSchema = z.enum(['auto', 'black', 'white'])
export const customSidebarLinkPlacementSchema = z.enum([
  'sidebar',
  'overview',
  'both',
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
  overviewUrl: z
    .string()
    .trim()
    .refine((value) => !value || isExternalLink(value), urlError)
    .optional(),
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

/** Omit placement when editing to preserve empty categories and hidden links. */
export function parseCustomSidebarGroups(
  value: unknown,
  placement?: 'sidebar' | 'overview'
): CustomSidebarGroup[] {
  if (typeof value !== 'string' || value.trim() === '') return []
  try {
    const parsed: unknown = JSON.parse(value)
    let groups: unknown[]
    if (Array.isArray(parsed)) {
      groups = [{ label: '', links: parsed }]
    } else if (
      parsed &&
      typeof parsed === 'object' &&
      'groups' in parsed &&
      Array.isArray(parsed.groups)
    ) {
      groups = parsed.groups
    } else {
      return []
    }
    return groups.flatMap((item) => {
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
  } catch {
    return []
  }
}

export function serializeCustomSidebarGroups(
  groups: CustomSidebarGroup[]
): string {
  return JSON.stringify({
    groups: groups.map((group) => {
      const parsed = customSidebarGroupSchema.parse(group)
      return {
        ...parsed,
        links: parsed.links.map((link) => {
          const { displayLocation, overviewIcon, overviewUrl, ...legacyLink } =
            link
          return {
            ...legacyLink,
            ...(displayLocation && displayLocation !== 'sidebar'
              ? { displayLocation }
              : {}),
            ...(overviewIcon ? { overviewIcon } : {}),
            ...(overviewUrl ? { overviewUrl } : {}),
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
