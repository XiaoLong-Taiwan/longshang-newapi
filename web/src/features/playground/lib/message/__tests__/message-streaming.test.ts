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
import { describe, expect, test } from 'vitest'

import { parseStreamMessageUpdates } from '../../streaming/stream-utils'
import { getMessageContentState } from '../message-content-utils'
import {
  applyChatCompletionResponse,
  applyStreamingChunk,
  completeAssistantMessage,
} from '../message-streaming-utils'
import {
  createLoadingAssistantMessage,
  updateCurrentVersionContent,
} from '../message-utils'

const reasoningCases = [
  {
    name: 'preserves reasoning_content',
    fields: { reasoning_content: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'accepts reasoning when reasoning_content is absent',
    fields: { reasoning: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'accepts reasoning when reasoning_content is null',
    fields: { reasoning_content: null, reasoning: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'prefers reasoning_content without appending reasoning',
    fields: { reasoning_content: 'Thought', reasoning: 'Other thought' },
    expected: 'Thought',
  },
  {
    name: 'preserves an explicitly empty reasoning_content',
    fields: { reasoning_content: '', reasoning: 'Other thought' },
    expected: undefined,
  },
  {
    name: 'keeps content-only responses free of reasoning',
    fields: {},
    expected: undefined,
  },
  {
    name: 'ignores null reasoning fields',
    fields: { reasoning_content: null, reasoning: null },
    expected: undefined,
  },
  {
    name: 'preserves think-tag extraction without reasoning fields',
    fields: { content: '<think>Thought</think>Answer' },
    expected: 'Thought',
  },
]

describe('chat completion reasoning', () => {
  test.each(reasoningCases)('streaming: $name', ({ fields, expected }) => {
    const updates = parseStreamMessageUpdates(
      JSON.stringify({
        choices: [{ delta: { content: 'Answer', ...fields } }],
      })
    )
    let message = createLoadingAssistantMessage(0)

    for (const update of updates) {
      message = applyStreamingChunk(message, update.type, update.chunk)
    }
    const completed = completeAssistantMessage(message)

    expect(completed.reasoning?.content).toBe(expected)
    expect(completed.versions[0].content).toBe('Answer')
    expect(completed.status).toBe('complete')
    expect(completed.isReasoningStreaming).toBe(false)
  })

  test.each(reasoningCases)('non-streaming: $name', ({ fields, expected }) => {
    const completed = applyChatCompletionResponse(
      createLoadingAssistantMessage(0),
      {
        id: 'chatcmpl-test',
        object: 'chat.completion',
        created: 0,
        model: 'test-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Answer', ...fields },
            finish_reason: 'stop',
          },
        ],
      }
    )

    expect(completed).not.toBeNull()
    expect(completed?.reasoning?.content).toBe(expected)
    expect(completed?.versions[0].content).toBe('Answer')
    expect(completed?.status).toBe('complete')
    expect(completed?.isReasoningStreaming).toBe(false)
  })

  test('emits reasoning before content when both occur in one delta', () => {
    const updates = parseStreamMessageUpdates(
      JSON.stringify({
        choices: [{ delta: { reasoning: 'Thought', content: 'Answer' } }],
      })
    )

    expect(updates).toEqual([
      { type: 'reasoning', chunk: 'Thought' },
      { type: 'content', chunk: 'Answer' },
    ])
  })
})

describe('incremental reasoning extraction', () => {
  test('handles split tags, multiple reasoning spans and final visible content', () => {
    let msg = createLoadingAssistantMessage(0)
    for (const chunk of [
      '  pre <thi',
      'nk>why',
      ' now</th',
      'ink>next<think>',
      'later</think> done  ',
    ]) {
      msg = applyStreamingChunk(msg, 'content', chunk)
    }
    const raw = msg.versions[0].content
    expect(raw).toBe(
      '  pre <think>why now</think>next<think>later</think> done  '
    )
    expect(getMessageContentState(msg, raw)).toMatchObject({
      displayContent: 'pre next done',
      reasoningContent: 'why now\n\nlater',
    })
    expect(completeAssistantMessage(msg).versions[0].content).toBe(
      'pre next done'
    )
  })

  test('keeps simultaneous streams and non-append edits independent', () => {
    const start = applyStreamingChunk(
      createLoadingAssistantMessage(0),
      'content',
      '<think>one'
    )
    const second = applyStreamingChunk(
      start,
      'content',
      ' and two</think>answer'
    )
    const stopped = completeAssistantMessage(start)
    expect(stopped.reasoning?.content).toBe('one')
    expect(stopped.versions[0].content).toBe('')
    expect(second.reasoning?.content).toBe('one and two')
    expect(
      getMessageContentState(second, '<think>edited</think>updated')
        .displayContent
    ).toBe('updated')
    const replaced = updateCurrentVersionContent(second, '<think>new</th')
    const resumed = applyStreamingChunk(replaced, 'content', 'ink>replacement')
    expect(resumed.reasoning?.content).toBe('new')
    expect(completeAssistantMessage(resumed).versions[0].content).toBe(
      'replacement'
    )
  })

  test('preserves whitespace on untagged text with native reasoning and cumulative deltas', () => {
    const native = applyStreamingChunk(
      createLoadingAssistantMessage(0),
      'reasoning',
      'native'
    )
    const start = applyStreamingChunk(native, 'content', ' text')
    const end = applyStreamingChunk(start, 'content', ' text with <things>  ')
    expect(completeAssistantMessage(end).versions[0].content).toBe(
      ' text with <things>  '
    )
    expect(end.reasoning?.content).toBe('native')
  })
})
