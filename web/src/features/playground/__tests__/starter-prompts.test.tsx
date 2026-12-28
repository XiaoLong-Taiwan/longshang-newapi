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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { Playground } from '..'
import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../constants'

const send = vi.hoisted(() => vi.fn())
vi.mock('../hooks', () => ({
  usePlaygroundState: () => ({
    config: DEFAULT_CONFIG,
    parameterEnabled: DEFAULT_PARAMETER_ENABLED,
    messages: [],
    models: [],
    groups: [],
  }),
  useChatHandler: () => ({ isGenerating: false }),
  usePlaygroundConversation: () => ({ handleSendMessage: send }),
  usePlaygroundOptions: () => ({ isLoadingModels: false }),
}))
vi.mock('@/hooks', async (load) => ({
  ...(await load<typeof import('@/hooks')>()),
  useMediaQuery: () => true,
}))
vi.mock('../components/chat/playground-chat', async () => {
  const { PlaygroundEmptyState } =
    await import('../components/chat/playground-empty-state')
  return { PlaygroundChat: PlaygroundEmptyState }
})
vi.mock('../components/input/playground-input-controls', () => ({
  PlaygroundInputControls: () => <button type='submit'>Send</button>,
}))
it('expands examples in a short viewport and fills the input without sending', async () => {
  const user = userEvent.setup()
  render(<Playground />)
  expect(screen.queryByRole('button', { name: 'Code' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Expand' }))
  await user.click(screen.getByRole('button', { name: 'Code' }))
  expect(screen.getByPlaceholderText('Ask anything')).toHaveValue('Code')
  expect(screen.getByPlaceholderText('Ask anything')).toHaveFocus()
  expect(send).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect(send).toHaveBeenCalledWith('Code')
})
