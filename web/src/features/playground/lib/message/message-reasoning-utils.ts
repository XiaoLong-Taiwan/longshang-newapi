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
import type { MessageVersion } from '../../types'

interface ParsedThinkTags {
  visibleContent: string
  reasoning: string
  hasUnclosedTag: boolean
}

interface ThinkCursor {
  source: string
  // These are the settled spans before the last tag. The trailing text can
  // still contain a partial tag and is only added to the displayed result.
  visible: string
  reasoning: string
  start: number
  result: ParsedThinkTags
}

// Message versions are immutable. A weak key keeps parse state out of
// persisted messages and lets old revisions disappear with the UI.
const streams = new WeakMap<MessageVersion, ThinkCursor>()

function scanThinkTags(source: string, previous?: ThinkCursor): ThinkCursor {
  let visible = previous?.visible ?? ''
  let reasoning = previous?.reasoning ?? ''
  let start = previous?.start ?? 0
  let open = previous?.result.hasUnclosedTag ?? false
  // Revisit at most seven characters, enough for a split </think> marker.
  const offset = Math.max(start, (previous?.source.length ?? 0) - 7)
  const tail = source.slice(offset)
  let from = 0
  while (true) {
    const marker = open ? '</think>' : '<think>'
    const position = tail.indexOf(marker, from)
    if (position < 0) break
    const span = source.slice(start, offset + position)
    if (open) {
      reasoning += span
    } else {
      visible += span
      if (start > 0) reasoning += '\n\n'
    }
    open = !open
    from = position + marker.length
    start = offset + from
  }

  let visibleContent = source
  let reasoningContent = reasoning
  if (start > 0) {
    visibleContent = visible
    if (open) reasoningContent += source.slice(start)
    else visibleContent += source.slice(start)
    visibleContent = visibleContent.trim()
    reasoningContent = reasoningContent.trim()
  }
  return {
    source,
    visible,
    reasoning,
    start,
    result: {
      visibleContent,
      reasoning: reasoningContent,
      hasUnclosedTag: open,
    },
  }
}

export function appendThinkTags(
  previous: MessageVersion,
  next: MessageVersion
): ParsedThinkTags {
  const cached = streams.get(previous)
  const cursor = scanThinkTags(
    next.content,
    cached?.source === previous.content ? cached : undefined
  )
  streams.set(next, cursor)
  return cursor.result
}

export function parseThinkTags(
  content: string,
  version?: MessageVersion
): ParsedThinkTags {
  const cached = version && streams.get(version)
  if (cached?.source === content) return cached.result
  return scanThinkTags(content).result
}
