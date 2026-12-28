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
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpFromLine,
  DollarSign,
  MoreHorizontal,
  RefreshCw,
  Settings2,
  TestTube,
  Trash2,
  Wrench,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTableRowActionMenu } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from '@/components/ui/dropdown-menu'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import {
  handleDeleteAllDisabled,
  handleFixAbilities,
  handleTestAllChannels,
  handleUpdateAllBalances,
} from '../lib'
import { useChannels } from './channels-provider'

type ChannelsMaintenanceMenuProps = {
  mobile: boolean
  canEditSensitive: boolean
}

export function ChannelsMaintenanceMenu(props: ChannelsMaintenanceMenuProps) {
  const { t } = useTranslation()
  const { upstream } = useChannels()
  const queryClient = useQueryClient()
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [showConsistencyDialog, setShowConsistencyDialog] = useState(false)
  const [isRepairingConsistency, setIsRepairingConsistency] = useState(false)
  const currentUser = useAuthStore((s) => s.auth.user)

  return (
    <>
      <DataTableRowActionMenu
        ariaLabel={props.mobile ? t('Maintenance') : t('More actions')}
        contentClassName='w-56 max-sm:w-[min(18rem,calc(100vw-2rem))] max-sm:[&_[role=menuitem]]:min-h-9'
        trigger={
          props.mobile ? (
            <Button variant='outline'>
              <Wrench data-icon='inline-start' aria-hidden />
              {t('Maintenance')}
            </Button>
          ) : (
            <Button variant='outline' size='icon'>
              <MoreHorizontal aria-hidden />
            </Button>
          )
        }
      >
        <DropdownMenuItem
          onClick={() => {
            handleTestAllChannels(queryClient)
          }}
        >
          {t('Test All Channels')}
          <DropdownMenuShortcut>
            <TestTube className='h-4 w-4' />
          </DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem
          onClick={() => handleTestAllChannels(queryClient, undefined, true)}
        >
          {t('Retest automatically disabled channels')}
        </DropdownMenuItem>

        <DropdownMenuItem
          onClick={() => {
            handleUpdateAllBalances(queryClient)
          }}
        >
          {t('Update All Balances')}
          <DropdownMenuShortcut>
            <DollarSign className='h-4 w-4' />
          </DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onClick={() => upstream.detectAllUpdates()}
          disabled={
            upstream.detectAllLoading ||
            upstream.applyAllLoading ||
            !hasPermission(currentUser, 'channel', 'operate')
          }
        >
          {t('Detect All Upstream Updates')}
          <DropdownMenuShortcut>
            <RefreshCw className='h-4 w-4' />
          </DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem
          onClick={() => upstream.applyAllUpdates()}
          disabled={
            upstream.applyAllLoading ||
            upstream.detectAllLoading ||
            !hasPermission(currentUser, 'channel', 'write')
          }
        >
          {t('Apply All Upstream Updates')}
          <DropdownMenuShortcut>
            <ArrowUpFromLine className='h-4 w-4' />
          </DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault()
            setShowConsistencyDialog(true)
          }}
        >
          {t('Repair Channel Consistency')}
          <DropdownMenuShortcut>
            <Settings2 className='h-4 w-4' />
          </DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault()
            if (!props.canEditSensitive) return
            setShowDeleteDialog(true)
          }}
          disabled={!props.canEditSensitive}
          className='text-destructive focus:text-destructive'
        >
          {t('Delete All Disabled')}
          <DropdownMenuShortcut>
            <Trash2 className='h-4 w-4' />
          </DropdownMenuShortcut>
        </DropdownMenuItem>
      </DataTableRowActionMenu>

      <ConfirmDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        title={t('Delete All Disabled Channels?')}
        desc={t(
          'This will permanently delete all manually and automatically disabled channels. This action cannot be undone.'
        )}
        destructive
        handleConfirm={() => {
          if (!props.canEditSensitive) return
          void handleDeleteAllDisabled(queryClient)
          setShowDeleteDialog(false)
        }}
      />

      <ConfirmDialog
        open={showConsistencyDialog}
        onOpenChange={setShowConsistencyDialog}
        title={t('Repair channel consistency?')}
        desc={t(
          'This will rebuild the channel routing index from every channel configuration, including supported models, groups, priorities, and weights. Routing may be briefly incomplete while the rebuild is running. Continue?'
        )}
        confirmText={t('Repair')}
        isLoading={isRepairingConsistency}
        handleConfirm={async () => {
          setIsRepairingConsistency(true)
          try {
            await handleFixAbilities(queryClient)
            setShowConsistencyDialog(false)
          } finally {
            setIsRepairingConsistency(false)
          }
        }}
      />
    </>
  )
}
