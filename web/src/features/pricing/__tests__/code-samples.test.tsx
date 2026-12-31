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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { CodeSamplesSection } from '../components/model-details-api'

function renderCodeSamples() {
  const client = new QueryClient()
  client.setQueryData(['status'], { server_address: 'https://gateway.example' })
  const view = render(
    <QueryClientProvider client={client}>
      <CodeSamplesSection
        model={{
          model_name: 'text-model',
          supported_endpoint_types: ['openai', 'anthropic'],
        }}
        endpointMap={{
          openai: { path: '/v1/chat/completions' },
          anthropic: { path: '/v1/messages' },
        }}
      />
    </QueryClientProvider>
  )
  return { client, view }
}

it('wraps protocol and language tabs without scrolling when space is limited', () => {
  const { client, view } = renderCodeSamples()
  try {
    const lists = screen.getAllByRole('tablist')
    expect(lists).toHaveLength(2)
    for (const list of lists) {
      expect(list.closest('[data-slot="tabs"]')).not.toHaveClass(
        /^overflow(-[xy])?-(auto|scroll)$/
      )
      expect(list).toHaveClass(
        'max-w-full',
        'flex-wrap',
        'group-data-horizontal/tabs:h-auto'
      )
    }
  } finally {
    view.unmount()
    client.clear()
  }
})

it('keeps the first command inset and below the copy button by default', async () => {
  const { client, view } = renderCodeSamples()
  try {
    const sample = await screen.findByRole('textbox', { name: 'bash' })
    expect(screen.getByRole('button', { name: 'Copy code' })).toAppearBefore(
      sample
    )
    expect(sample.closest('[class~="group/code-block"]')).toHaveClass(
      '[&_.code-block-scroll]:pl-4'
    )
    await waitFor(() =>
      expect(sample.querySelector('.cm-line')?.textContent).toMatch(/^curl /)
    )
  } finally {
    view.unmount()
    client.clear()
  }
})

it('distinguishes commands, options and JSON values in both themes while switching sample languages', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const { client, view } = renderCodeSamples()
  try {
    for (const [name, tokens] of [
      [
        'CURL',
        ['curl', '-H', '$NEW_API_KEY', '"model"', '"text-model"', '0.7'],
      ],
      ['PYTHON', ['from', '"text-model"', 'print']],
      ['TYPESCRIPT', ['import', 'model', "'text-model'"]],
      ['JAVASCRIPT', ['const', '"text-model"', '0.7']],
    ] as const) {
      await user.click(screen.getByRole('tab', { name }))
      const source = await screen.findByRole('textbox', {
        name: name === 'CURL' ? 'bash' : name.toLowerCase(),
      })
      const copyButton = screen.getByRole('button', { name: 'Copy code' })
      await waitFor(() => {
        const highlighted = [...source.querySelectorAll('.cm-line span')]
        for (const theme of ['text-', 'dark:text-']) {
          const colors = tokens.map((token) => {
            const span = highlighted.find((node) => node.textContent === token)
            const color = [...(span?.classList ?? [])].find((c) =>
              c.startsWith(theme)
            )
            expect(color, `${name} ${token}`).toBeDefined()
            return color
          })
          expect(new Set(colors).size).toBe(tokens.length)
        }
      })
      await user.click(copyButton)
      const lines = Array.from(
        source.querySelectorAll('.cm-line'),
        (line) => line.textContent
      )
      expect(copy).toHaveBeenLastCalledWith(lines.join('\n'))
    }
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'API protocol' }),
      'anthropic'
    )
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Code language' }),
      'python'
    )
    const code = await screen.findByRole('textbox', { name: 'python' })
    await waitFor(() =>
      expect(code).toHaveTextContent(/os.environ.*NEW_API_KEY/)
    )
    expect(code).toHaveTextContent('import anthropic')
    expect(code).not.toHaveTextContent('<YOUR_API_KEY>')
  } finally {
    view.unmount()
    client.clear()
  }
})
