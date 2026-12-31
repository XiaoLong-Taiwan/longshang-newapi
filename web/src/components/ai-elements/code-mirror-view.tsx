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
import { javascript } from '@codemirror/lang-javascript'
import { markdown } from '@codemirror/lang-markdown'
import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language'
import { python } from '@codemirror/legacy-modes/mode/python'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  lineNumbers,
  placeholder as placeholderExtension,
} from '@codemirror/view'
import { tags as highlightTags } from '@lezer/highlight'
import { type CSSProperties, useEffect, useRef } from 'react'
import type { BundledLanguage } from 'shiki'

export type CodeMirrorCodeViewProps = {
  ariaLabel: string
  autoFocus?: boolean
  language: BundledLanguage | string
  onChange?: (value: string) => void
  onKeyDown?: (event: globalThis.KeyboardEvent) => void
  placeholder?: string
  readOnly?: boolean
  rows?: number
  showLineNumbers?: boolean
  value: string
}

const codeMirrorTheme = EditorView.theme({
  '&': {
    background: 'transparent',
    color: 'var(--foreground)',
    fontSize: '13px',
  },
  '.cm-content': {
    caretColor: 'var(--foreground)',
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.5rem',
    minHeight: 'var(--code-editor-min-height)',
    minWidth: 'max-content',
    padding: '1rem 1rem 1rem 0',
  },
  '.cm-editor': {
    background: 'transparent',
    width: '100%',
  },
  '.cm-focused': {
    outline: 'none',
  },
  '.cm-gutters': {
    background: 'transparent',
    borderRight: '0',
    color: 'var(--muted-foreground)',
    fontFamily: 'var(--font-mono)',
    fontSize: '13px',
    lineHeight: '1.5rem',
    // CodeMirror already accounts for the content's vertical padding.
    padding: '0 1rem 0 0',
  },
  '.cm-gutters:empty': {
    display: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: '2.5rem',
    padding: '0 1rem 0 0',
    textAlign: 'right',
  },
  '.cm-line': {
    padding: '0',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.5rem',
    minHeight: 'var(--code-editor-min-height)',
    overflow: 'auto',
  },
  '.cm-selectionBackground': {
    background:
      'color-mix(in oklch, var(--primary) 28%, transparent) !important',
  },
})

const codeMirrorHighlightStyle = syntaxHighlighting(
  HighlightStyle.define([
    { tag: highlightTags.heading, color: '#e06c75', fontWeight: '600' },
    { tag: [highlightTags.strong, highlightTags.emphasis], color: '#d19a66' },
    {
      tag: [highlightTags.link, highlightTags.url],
      class: 'text-indigo-700 dark:text-indigo-300',
    },
    {
      tag: [highlightTags.monospace, highlightTags.contentSeparator],
      color: '#98c379',
    },
    {
      tag: [
        highlightTags.keyword,
        highlightTags.processingInstruction,
        highlightTags.attributeName,
      ],
      class: 'text-violet-800 dark:text-violet-300',
    },
    {
      tag: [highlightTags.atom, highlightTags.bool, highlightTags.number],
      class: 'text-orange-800 dark:text-orange-300',
    },
    {
      tag: [highlightTags.string, highlightTags.inserted],
      class: 'text-emerald-800 dark:text-emerald-300',
    },
    {
      tag: [
        highlightTags.standard(highlightTags.variableName),
        highlightTags.function(highlightTags.variableName),
        highlightTags.function(highlightTags.propertyName),
      ],
      class: 'text-blue-700 dark:text-blue-300',
    },
    {
      tag: highlightTags.definition(highlightTags.variableName),
      class: 'text-pink-800 dark:text-pink-300',
    },
    {
      tag: highlightTags.propertyName,
      class: 'text-cyan-800 dark:text-cyan-300',
    },
    { tag: [highlightTags.deleted, highlightTags.invalid], color: '#e06c75' },
    {
      tag: [highlightTags.meta, highlightTags.comment],
      color: 'var(--muted-foreground)',
    },
  ])
)

const pythonLanguage = StreamLanguage.define(python)
// The generated cURL samples wrap the full JSON body in single quotes.
// Let the shell mode see its individual strings instead of one large literal.
const curlLanguage = StreamLanguage.define({
  ...shell,
  name: 'curl',
  token(stream, state) {
    if (stream.match(/^'?https?:\/\/[^\s']+'?/) !== null) return 'url'
    if (stream.match(/^'(?=\{)|^'$/) !== null) return null
    if (stream.match(/^-?\d+(?:\.\d+)?/) !== null) return 'number'
    const type = shell.token(stream, state)
    if (type === 'string' && stream.peek() === ':') return 'propertyName'
    return type
  },
})

function getCodeMirrorLanguageExtension(language: BundledLanguage | string) {
  if (language === 'curl') return curlLanguage
  if (language === 'python') return pythonLanguage
  if (language === 'markdown' || language === 'md' || language === 'mdx') {
    return markdown()
  }

  if (language === 'javascript' || language === 'jsx') {
    return javascript({ jsx: language === 'jsx' })
  }

  if (language === 'typescript' || language === 'tsx') {
    return javascript({ jsx: language === 'tsx', typescript: true })
  }

  return []
}

function getCodeMirrorExtensions(options: {
  language: BundledLanguage | string
  onKeyDown: (event: globalThis.KeyboardEvent) => void
  placeholder?: string
  readOnly: boolean
  showLineNumbers: boolean
}): Extension[] {
  const extensions: Extension[] = [
    getCodeMirrorLanguageExtension(options.language),
    codeMirrorHighlightStyle,
    codeMirrorTheme,
    EditorState.tabSize.of(2),
    EditorState.readOnly.of(options.readOnly),
    EditorView.editable.of(!options.readOnly),
    EditorView.domEventHandlers({
      keydown(event) {
        options.onKeyDown(event)
        return event.defaultPrevented
      },
    }),
  ]

  if (options.placeholder) {
    extensions.push(placeholderExtension(options.placeholder))
  }

  if (options.showLineNumbers) {
    extensions.unshift(lineNumbers())
  }

  return extensions
}

export default function CodeMirrorCodeView({
  ariaLabel,
  autoFocus = false,
  language,
  onChange,
  onKeyDown,
  placeholder,
  readOnly = false,
  rows = 8,
  showLineNumbers = true,
  value,
}: CodeMirrorCodeViewProps) {
  const editorHostRef = useRef<HTMLDivElement>(null)
  const editorViewRef = useRef<EditorView | null>(null)
  const initialValueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const onKeyDownRef = useRef(onKeyDown)
  const editorMinHeight = `${Math.max(4, rows) * 1.5 + 2}rem`
  // onKeyDown is delivered through a ref so a new handler identity from the
  // parent (recreated on every keystroke-driven render) does not invalidate
  // the extensions and tear down the EditorView, which would reset the cursor
  // to the document start and make typing appear right-to-left.
  useEffect(() => {
    onChangeRef.current = onChange
    onKeyDownRef.current = onKeyDown
  }, [onChange, onKeyDown])

  useEffect(() => {
    const editorHost = editorHostRef.current
    if (!editorHost) {
      return
    }

    const editorView = new EditorView({
      doc: initialValueRef.current,
      extensions: [
        ...getCodeMirrorExtensions({
          language,
          onKeyDown: (event) => onKeyDownRef.current?.(event),
          placeholder,
          readOnly,
          showLineNumbers,
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current?.(update.state.doc.toString())
          }
        }),
      ],
      parent: editorHost,
    })
    editorViewRef.current = editorView
    if (autoFocus) {
      editorView.focus()
    }

    return () => {
      editorView.destroy()
      editorViewRef.current = null
    }
  }, [autoFocus, language, placeholder, readOnly, showLineNumbers])

  useEffect(() => {
    // Track the latest value so a future editor rebuild (e.g. language change)
    // starts from the current document instead of the mount-time snapshot.
    initialValueRef.current = value

    const editorView = editorViewRef.current
    if (!editorView) {
      return
    }

    const currentValue = editorView.state.doc.toString()
    if (currentValue === value) {
      return
    }

    editorView.dispatch({
      changes: {
        from: 0,
        to: editorView.state.doc.length,
        insert: value,
      },
    })
  }, [value])

  return (
    <div
      aria-label={ariaLabel}
      aria-readonly={readOnly}
      className='min-h-(--code-editor-min-height)'
      ref={editorHostRef}
      role='textbox'
      style={
        {
          '--code-editor-min-height': editorMinHeight,
        } as CSSProperties
      }
    />
  )
}
