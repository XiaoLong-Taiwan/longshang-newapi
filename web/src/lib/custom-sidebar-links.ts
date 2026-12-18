export type CustomSidebarLink = {
  label: string
  url: string
}

export function parseCustomSidebarLinks(value: unknown): CustomSidebarLink[] {
  if (typeof value !== 'string' || value.trim() === '') return []
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is CustomSidebarLink => {
      if (!item || typeof item !== 'object') return false
      const link = item as Record<string, unknown>
      return typeof link.label === 'string' && link.label.trim() !== '' &&
        typeof link.url === 'string' && /^https?:\/\//i.test(link.url)
    })
  } catch {
    return []
  }
}

export function serializeCustomSidebarLinks(links: CustomSidebarLink[]) {
  return JSON.stringify(links.map((link) => ({ label: link.label.trim(), url: link.url.trim() })))
}
