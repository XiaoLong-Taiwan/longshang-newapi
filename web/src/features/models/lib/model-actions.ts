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
import type { QueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { updateModelStatus, updateModelStatuses } from '../api'
import { invalidateVendorData } from '../vendor-api'

// ============================================================================
// Model Status Actions
// ============================================================================

/**
 * Enable a model
 */
export async function handleEnableModel(
  id: number,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  try {
    const response = await updateModelStatus(id, 1)
    if (response.success) {
      toast.success(i18next.t('Model shown in model square'))
      if (queryClient) await invalidateVendorData(queryClient)
      onSuccess?.()
    } else {
      handleServerError(
        response,
        i18next.t('Failed to show model in model square')
      )
    }
  } catch (error: unknown) {
    handleServerError(error, i18next.t('Failed to show model in model square'))
  }
}

/**
 * Disable a model
 */
export async function handleDisableModel(
  id: number,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  try {
    const response = await updateModelStatus(id, 0)
    if (response.success) {
      toast.success(i18next.t('Model hidden from model square'))
      if (queryClient) await invalidateVendorData(queryClient)
      onSuccess?.()
    } else {
      handleServerError(
        response,
        i18next.t('Failed to hide model from model square')
      )
    }
  } catch (error: unknown) {
    handleServerError(
      error,
      i18next.t('Failed to hide model from model square')
    )
  }
}

/**
 * Toggle model status
 */
export async function handleToggleModelStatus(
  id: number,
  currentStatus: number,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  if (currentStatus === 1) {
    await handleDisableModel(id, queryClient, onSuccess)
  } else {
    await handleEnableModel(id, queryClient, onSuccess)
  }
}

// ============================================================================
// Batch Status Actions
// ============================================================================

export async function handleBatchModelStatus(
  ids: number[],
  status: 0 | 1,
  queryClient: QueryClient
): Promise<Set<number>> {
  const succeeded = new Set<number>()
  if (ids.length === 0) {
    toast.error(i18next.t('Please select at least one model'))
    return succeeded
  }

  const unique = [...new Set(ids)]
  const batchSize = 100
  let failed = 0
  // Bound the number of in-flight writes. A rejected batch must not discard
  // acknowledgements from earlier batches, or cause them to be retried.
  try {
    for (let offset = 0; offset < unique.length; offset += batchSize) {
      const batch = unique.slice(offset, offset + batchSize)
      const response = await updateModelStatuses(batch, status)
      if (!response.success || !response.data) throw createServerError(response)
      for (const id of response.data.succeeded) succeeded.add(id)
      failed += response.data.failed.length
    }
  } catch (error: unknown) {
    handleServerError(
      error,
      status === 1
        ? i18next.t('Batch enable failed')
        : i18next.t('Batch disable failed')
    )
  }

  if (failed) {
    toast.error(
      status === 1
        ? i18next.t('Failed to enable {{count}} model(s)', { count: failed })
        : i18next.t('Failed to disable {{count}} model(s)', { count: failed })
    )
  }
  if (succeeded.size) {
    toast.success(
      status === 1
        ? i18next.t('Shown {{count}} models in model square', {
            count: succeeded.size,
          })
        : i18next.t('Hidden {{count}} models from model square', {
            count: succeeded.size,
          })
    )
    await invalidateVendorData(queryClient)
  }
  return succeeded
}
