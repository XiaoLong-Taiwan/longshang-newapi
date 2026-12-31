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
import { lazy, Suspense, useState, type ReactNode } from 'react'

import { LoadingState } from '@/components/loading-state'

import { CHANNEL_TYPE_VLLM, CHANNEL_TYPE_SGLANG } from '../constants'
import { useChannels } from './channels-provider'
import { BalanceQueryDialog } from './dialogs/balance-query-dialog'
import { ChannelTestDialog } from './dialogs/channel-test-dialog'
import { CopyChannelDialog } from './dialogs/copy-channel-dialog'
import { FetchModelsDialog } from './dialogs/fetch-models-dialog'
import { InferenceStatusDialog } from './dialogs/inference-status-dialog'
import { MultiKeyManageDialog } from './dialogs/multi-key-manage-dialog'
import { OllamaModelsDialog } from './dialogs/ollama-models-dialog'
import { UpstreamUpdateDialog } from './dialogs/upstream-update-dialog'

const ChannelMutateDrawer = lazy(() =>
  import('./drawers/channel-mutate-drawer').then((module) => ({
    default: module.ChannelMutateDrawer,
  }))
)
const EditTagDialog = lazy(() =>
  import('./dialogs/edit-tag-dialog').then((module) => ({
    default: module.EditTagDialog,
  }))
)
const TagBatchEditDialog = lazy(() =>
  import('./dialogs/tag-batch-edit-dialog').then((module) => ({
    default: module.TagBatchEditDialog,
  }))
)

// Keep the editor mounted after first use so closing transitions, focus
// restoration and draft cleanup still run with open=false.
function DeferredEditor(props: { open: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(false)
  if (props.open && !visited) setVisited(true)
  if (!props.open && !visited) return null

  return (
    <Suspense
      fallback={
        props.open ? (
          <LoadingState
            inline
            className='bg-background fixed start-1/2 top-1/2 z-50 -translate-x-1/2 rounded-lg border p-3 shadow-sm'
          />
        ) : null
      }
    >
      {props.children}
    </Suspense>
  )
}

export function ChannelsDialogs() {
  const { open, setOpen, currentRow, upstream } = useChannels()
  const channelEditorOpen =
    open === 'create-channel' || open === 'update-channel'

  return (
    <>
      {open === 'inference-status' &&
        currentRow &&
        [CHANNEL_TYPE_VLLM, CHANNEL_TYPE_SGLANG].includes(currentRow.type) && (
          <InferenceStatusDialog
            key={currentRow.id}
            provider={
              currentRow.type === CHANNEL_TYPE_SGLANG ? 'sglang' : 'vllm'
            }
            channelId={currentRow.id}
            channelName={currentRow.name}
            onClose={() => setOpen(null)}
            onSyncModels={() => setOpen('fetch-models')}
            onTestChannel={() => setOpen('test-channel')}
          />
        )}
      {/* Channel Create/Update Drawer */}
      <DeferredEditor open={channelEditorOpen}>
        <ChannelMutateDrawer
          open={channelEditorOpen}
          onOpenChange={(v) => !v && setOpen(null)}
          currentRow={open === 'update-channel' ? currentRow : null}
        />
      </DeferredEditor>

      {/* Test Channel Dialog */}
      <ChannelTestDialog
        open={open === 'test-channel'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      {/* Balance Query Dialog */}
      <BalanceQueryDialog
        open={open === 'balance-query'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      {/* Fetch Models Dialog */}
      <FetchModelsDialog
        open={open === 'fetch-models'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      {/* Ollama Models Dialog */}
      <OllamaModelsDialog
        open={open === 'ollama-models'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      {/* Copy Channel Dialog */}
      <CopyChannelDialog
        open={open === 'copy-channel'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      {/* Multi-Key Management Dialog */}
      <MultiKeyManageDialog
        open={open === 'multi-key-manage'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      {/* Tag Batch Edit Dialog */}
      <DeferredEditor open={open === 'tag-batch-edit'}>
        <TagBatchEditDialog
          open={open === 'tag-batch-edit'}
          onOpenChange={(v) => !v && setOpen(null)}
        />
      </DeferredEditor>

      {/* Edit Tag Dialog */}
      <DeferredEditor open={open === 'edit-tag'}>
        <EditTagDialog
          open={open === 'edit-tag'}
          onOpenChange={(v) => !v && setOpen(null)}
        />
      </DeferredEditor>

      {/* Upstream Model Update Dialog */}
      <UpstreamUpdateDialog upstream={upstream} />
    </>
  )
}
