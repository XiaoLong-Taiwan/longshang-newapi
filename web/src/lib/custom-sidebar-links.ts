import { z } from 'zod'

export const sidebarIconSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === '' ||
      /^(discord|telegram|qq|wechat|whatsapp|github)$/.test(value) ||
      /^https?:\/\/[^\s]+$/i.test(value) ||
      /^\/icons\/social\/[a-z-]+\.svg$/.test(value)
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
  url: z
    .string()
    .trim()
    .url()
    .refine((value) => /^https?:\/\//i.test(value)),
  ...iconFields,
  overviewIcon: sidebarIconSchema.optional(),
  overviewUrl: z
    .union([
      z.literal(''),
      z
        .string()
        .trim()
        .url()
        .refine((value) => /^https?:\/\//i.test(value)),
    ])
    .optional(),
  displayLocation: customSidebarLinkPlacementSchema.optional(),
})
export const customSidebarGroupSchema = z.object({
  label: z.string().trim(),
  ...iconFields,
  links: z.array(customSidebarLinkSchema),
})
export type CustomSidebarLink = z.infer<typeof customSidebarLinkSchema>
export type CustomSidebarGroup = z.infer<typeof customSidebarGroupSchema>

export function parseCustomSidebarGroups(value: unknown): CustomSidebarGroup[] {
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
      const links = item.links.flatMap((link: unknown) => {
        const result = customSidebarLinkSchema.safeParse(link)
        return result.success ? [result.data] : []
      })
      const result = customSidebarGroupSchema.safeParse({ ...item, links })
      return result.success ? [result.data] : []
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
