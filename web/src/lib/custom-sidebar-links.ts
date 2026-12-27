import {
  Activity01Icon,
  BlueskyIcon,
  BookOpen01Icon,
  BubbleChatIcon,
  Download01Icon,
  Facebook01Icon,
  GitlabIcon,
  GoogleDriveIcon,
  Home01Icon,
  InstagramIcon,
  LineIcon,
  Linkedin01Icon,
  Mail01Icon,
  Megaphone01Icon,
  MessengerIcon,
  NewTwitterIcon,
  Notion01Icon,
  RedditIcon,
  SlackIcon,
  Store01Icon,
  ThreadsIcon,
  TiktokIcon,
  TwitchIcon,
  UserGroupIcon,
  YoutubeIcon,
} from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { z } from 'zod'

import { isHttpUrl } from './content-format'

type SidebarIconPreset =
  | { brand: string; icon?: IconSvgElement }
  | { labelKey: string; icon: IconSvgElement }

export const sidebarIconPresets: Record<string, SidebarIconPreset> = {
  // The original six brands have light and dark SVG assets in /icons/social.
  discord: { brand: 'Discord' },
  telegram: { brand: 'Telegram' },
  qq: { brand: 'QQ' },
  wechat: { brand: 'WeChat' },
  whatsapp: { brand: 'WhatsApp' },
  github: { brand: 'GitHub' },
  line: { brand: 'LINE', icon: LineIcon },
  facebook: { brand: 'Facebook', icon: Facebook01Icon },
  messenger: { brand: 'Messenger', icon: MessengerIcon },
  instagram: { brand: 'Instagram', icon: InstagramIcon },
  threads: { brand: 'Threads', icon: ThreadsIcon },
  x: { brand: 'X (Twitter)', icon: NewTwitterIcon },
  youtube: { brand: 'YouTube', icon: YoutubeIcon },
  tiktok: { brand: 'TikTok', icon: TiktokIcon },
  twitch: { brand: 'Twitch', icon: TwitchIcon },
  reddit: { brand: 'Reddit', icon: RedditIcon },
  bluesky: { brand: 'Bluesky', icon: BlueskyIcon },
  linkedin: { brand: 'LinkedIn', icon: Linkedin01Icon },
  slack: { brand: 'Slack', icon: SlackIcon },
  gitlab: { brand: 'GitLab', icon: GitlabIcon },
  notion: { brand: 'Notion', icon: Notion01Icon },
  googledrive: { brand: 'Google Drive', icon: GoogleDriveIcon },
  home: { labelKey: 'Home', icon: Home01Icon },
  docs: { labelKey: 'Docs', icon: BookOpen01Icon },
  announcements: { labelKey: 'Announcements', icon: Megaphone01Icon },
  community: { labelKey: 'Community', icon: UserGroupIcon },
  chat: { labelKey: 'Chat', icon: BubbleChatIcon },
  email: { labelKey: 'Email', icon: Mail01Icon },
  download: { labelKey: 'Download', icon: Download01Icon },
  store: { labelKey: 'Store', icon: Store01Icon },
  status: { labelKey: 'Status', icon: Activity01Icon },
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
