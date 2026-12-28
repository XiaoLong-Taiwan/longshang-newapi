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
import { getRouteApi } from '@tanstack/react-router'
import { ListChecks, MoreHorizontal, Plus, Tags } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { NodeSyncIndicator } from '@/features/system-info/components/node-sync-indicator'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import type { ChannelSortBy } from '../types'
import { ChannelDiagnostics } from './channel-diagnostics'
import { ChannelSortControl } from './channel-priority-controls'
import { ChannelsMaintenanceMenu } from './channels-maintenance-menu'
import { useChannels } from './channels-provider'

const route = getRouteApi('/_authenticated/channels/')

type ChannelsPrimaryButtonsProps = {
  mobile: boolean
  retryBadge?: ReactNode
}

export function ChannelsPrimaryButtons(props: ChannelsPrimaryButtonsProps) {
  const { t } = useTranslation()
  const navigate = route.useNavigate()
  const {
    setOpen,
    setCurrentRow,
    enableTagMode,
    setEnableTagMode,
    sorting,
    setSorting,
    batchMode,
    setBatchMode,
    setPriorityActionContainer,
  } = useChannels()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )

  const handleTagModeToggle = (checked: boolean) => {
    localStorage.setItem('enable-tag-mode', String(checked))
    setEnableTagMode(checked)
  }

  const sortControl = (
    <ChannelSortControl
      field={(sorting[0]?.id ?? 'priority') as ChannelSortBy}
      desc={sorting[0]?.desc ?? true}
      onChange={(field, desc) => {
        setSorting([{ id: field, desc }])
        void navigate({
          search: (previous) => ({ ...previous, page: 1 }),
          replace: true,
        })
      }}
    />
  )
  const priorityControl = (
    <div ref={setPriorityActionContainer} className='empty:hidden' />
  )
  const modeLabelClassName = cn(
    'cursor-pointer gap-1.5',
    props.mobile ? 'min-h-8' : 'text-xs whitespace-nowrap'
  )
  const displayModes = (
    <div
      className={cn(
        'bg-muted/40 flex shrink-0 gap-2.5 rounded-lg border px-2.5',
        props.mobile ? 'flex-col py-2' : 'h-8 items-center'
      )}
    >
      <div className='text-muted-foreground has-data-checked:text-foreground flex min-w-0 items-center justify-between gap-2'>
        <Label htmlFor='channel-batch-mode' className={modeLabelClassName}>
          <ListChecks className='size-3.5' aria-hidden />
          {t('Batch Operations')}
        </Label>
        <Switch
          id='channel-batch-mode'
          size='sm'
          checked={batchMode}
          onCheckedChange={setBatchMode}
        />
      </div>
      {!props.mobile && <Separator orientation='vertical' className='my-2' />}
      <div className='text-muted-foreground has-data-checked:text-foreground flex min-w-0 items-center justify-between gap-2'>
        <Label htmlFor='tag-mode' className={modeLabelClassName}>
          <Tags className='size-3.5' aria-hidden />
          {t('Tag Mode')}
        </Label>
        <Switch
          id='tag-mode'
          size='sm'
          checked={enableTagMode}
          onCheckedChange={handleTagModeToggle}
        />
      </div>
    </div>
  )
  const maintenanceMenu = (
    <ChannelsMaintenanceMenu
      mobile={props.mobile}
      canEditSensitive={canEditSensitive}
    />
  )

  return (
    <div className='flex flex-wrap items-center gap-2'>
      {!props.mobile && (
        <>
          <NodeSyncIndicator topics={['channels']} />
          <ChannelDiagnostics />
          {priorityControl}
          {displayModes}
          {sortControl}
        </>
      )}

      {props.mobile && (batchMode || enableTagMode) && (
        <span role='status' className='text-muted-foreground text-xs'>
          {[batchMode && t('Batch Operations'), enableTagMode && t('Tag Mode')]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      {/* Create Channel */}
      <Tooltip>
        <TooltipTrigger render={<span className='inline-flex' />}>
          <Button
            size={props.mobile ? 'lg' : 'default'}
            onClick={() => {
              if (!canEditSensitive) return
              setCurrentRow(null)
              setOpen('create-channel')
            }}
            disabled={!canEditSensitive}
          >
            <Plus data-icon='inline-start' aria-hidden />
            {props.mobile ? t('Create') : t('Create Channel')}
          </Button>
        </TooltipTrigger>
        {!canEditSensitive && (
          <TooltipContent>
            {t('No permission to perform this action')}
          </TooltipContent>
        )}
      </Tooltip>

      {props.mobile ? (
        <Dialog
          title={t('More actions')}
          trigger={
            <Button
              variant='outline'
              size='icon-lg'
              aria-label={t('More actions')}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          }
          contentClassName='sm:max-w-sm'
          bodyClassName='flex min-w-0 flex-col gap-3'
          footer={
            <DialogClose render={<Button size='lg' />}>{t('Done')}</DialogClose>
          }
        >
          <div className='flex min-w-0 flex-col gap-2'>
            <p className='text-muted-foreground text-xs'>
              {t('Sort channels by')}
            </p>
            {sortControl}
            {priorityControl}
          </div>
          {displayModes}
          <div className='flex flex-wrap gap-2 [&>button]:h-auto [&>button]:min-h-9 [&>button]:grow [&>button]:whitespace-normal'>
            <ChannelDiagnostics />
            {maintenanceMenu}
          </div>
          <div className='flex min-w-0 flex-wrap items-center justify-between gap-2 empty:hidden [&>button]:h-auto [&>button]:min-h-9 [&>button]:max-w-full [&>button]:whitespace-normal'>
            {props.retryBadge}
            <NodeSyncIndicator topics={['channels']} />
          </div>
        </Dialog>
      ) : (
        maintenanceMenu
      )}
    </div>
  )
}
