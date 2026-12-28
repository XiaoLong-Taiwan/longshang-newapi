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
export function shortcutModifier(
  platform = globalThis.navigator?.platform ?? ''
) {
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘' : 'Ctrl'
}

export function allowsGlobalShortcut(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.defaultPrevented ||
    event.repeat ||
    event.altKey ||
    event.shiftKey
  ) {
    return false
  }
  const target = event.composedPath()[0] ?? event.target
  return !(
    target instanceof Element &&
    target.closest(
      'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="dialog"],[role="alertdialog"],dialog,.cm-editor,.monaco-editor'
    )
  )
}
