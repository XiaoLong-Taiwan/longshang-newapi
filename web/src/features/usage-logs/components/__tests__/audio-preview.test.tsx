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
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest'

import { AudioPreviewDialog } from '../dialogs/audio-preview-dialog'

const audioUrl = 'https://example.org/audio/42.ogg'

// Base UI waits for the scroll viewport's animations. jsdom does not implement WAAPI.
const animations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})
afterAll(() => {
  if (animations) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', animations)
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

async function preview(clipboard?: {
  writeText: (value: string) => Promise<void>
}) {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const command = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: clipboard,
  })
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: () => false,
  })
  onTestFinished(() => {
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
    if (command) Object.defineProperty(document, 'execCommand', command)
    else Reflect.deleteProperty(document, 'execCommand')
  })
  render(
    <AudioPreviewDialog
      open
      onOpenChange={vi.fn()}
      clips={[{ audio_url: audioUrl }]}
    />
  )
  await screen.findByRole('dialog')
  const player = document.querySelector('audio')
  if (!player) throw new Error('No player')
  fireEvent.error(player)
  return screen.getByRole('button', { name: 'Copy Link' })
}

it('does not confirm copying until the clipboard accepts the link', async () => {
  let resolve!: () => void
  const pending = new Promise<void>((accept) => {
    resolve = accept
  })
  const writeText = vi.fn().mockReturnValue(pending)
  const copy = await preview({ writeText })
  fireEvent.click(copy)
  expect(writeText).toHaveBeenCalledWith(audioUrl)
  expect(copy).toBeDisabled()
  expect(screen.queryByText('Copied')).toBeNull()
  await act(async () => {
    resolve()
    await pending
  })
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeEnabled()
})

it.each([true, false])(
  'exposes a selectable link after failure and clears it after retry with clipboard=%s',
  async (available) => {
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('Denied'))
      .mockResolvedValue(undefined)
    const copy = await preview(available ? { writeText } : undefined)
    fireEvent.click(copy)
    expect(await screen.findByRole('alert')).toHaveTextContent('Copy failed')
    const input = screen.getByRole('textbox')
    expect(input).toHaveAttribute('readonly')
    expect(input).toHaveValue(audioUrl)
    expect(screen.queryByText('Copied')).toBeNull()
    if (!available) {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
      })
    }
    fireEvent.click(copy)
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  }
)
