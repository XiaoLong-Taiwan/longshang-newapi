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
import {
  useEffect,
  useEffectEvent,
  useState,
  type ChangeEvent,
  type CompositionEvent,
} from 'react'

type SearchDraft = {
  baseValue: string
  value: string
  submittedValue?: string
}

// Debounce only user edits. Navigation and resets must replace the draft
// without scheduling a write of the old search back to the URL.
export function useTableSearch(
  value: string,
  onCommit: (next: string) => void,
  delay: number
) {
  const [draft, setDraft] = useState<SearchDraft | null>(null)
  const [composing, setComposing] = useState(false)
  if (draft && draft.baseValue !== value) {
    // A delayed table update can acknowledge an earlier keystroke while
    // the user is already typing the next one.
    const hasNewerInput =
      draft.submittedValue === value && draft.value !== value
    setDraft(
      composing || hasNewerInput
        ? { baseValue: value, value: draft.value }
        : null
    )
  }

  const inputValue = draft?.value ?? value
  const commit = useEffectEvent(onCommit)
  useEffect(() => {
    if (delay <= 0 || composing || inputValue === value) return
    const timer = window.setTimeout(() => {
      setDraft(
        (current) => current && { ...current, submittedValue: inputValue }
      )
      commit(inputValue)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [delay, composing, inputValue, value])

  function setInputValue(next: string, isComposing = composing) {
    const immediate = !isComposing && delay <= 0
    setDraft((current) => ({
      baseValue: value,
      submittedValue: immediate ? next : current?.submittedValue,
      value: next,
    }))
    if (immediate && next !== value) onCommit(next)
  }

  return {
    inputValue,
    setInputValue,
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      setInputValue(event.currentTarget.value),
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      setComposing(false)
      setInputValue(event.currentTarget.value, false)
    },
    resetInput: () => {
      setComposing(false)
      setDraft(null)
    },
  }
}
