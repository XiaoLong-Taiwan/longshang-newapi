/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/
import { Link2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CustomSidebarIcon } from '@/components/custom-sidebar-icon'
import { CardStaggerItem } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { useStatus } from '@/hooks/use-status'
import { parseCustomSidebarGroups } from '@/lib/custom-sidebar-links'

import { PanelWrapper } from '../ui/panel-wrapper'

export function CustomLinksPanel() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const groups = parseCustomSidebarGroups(status?.CustomSidebarLinks)
    .map((group) => ({
      ...group,
      links: group.links.filter(
        (link) =>
          link.displayLocation === 'overview' || link.displayLocation === 'both'
      ),
    }))
    .filter((group) => group.links.length > 0)

  if (groups.length === 0) return null

  return (
    <CardStaggerItem>
      <PanelWrapper
        title={
          <span className='flex items-center gap-2'>
            <IconBadge tone='chart-4' size='sm'>
              <Link2 />
            </IconBadge>
            {t('Custom links')}
          </span>
        }
        contentClassName='p-0'
      >
        <div>
          {groups.flatMap((group) =>
            group.links.map((link) => (
              <Button
                key={`${group.label}-${link.label}-${link.url}`}
                variant='ghost'
                className='h-auto min-h-14 w-full justify-start gap-3 rounded-none border-0 px-4 py-3 text-left sm:px-5'
                render={
                  <a
                    href={link.overviewUrl || link.url}
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                {link.overviewIcon ? (
                  <CustomSidebarIcon
                    name={link.overviewIcon}
                    className='size-8 rounded-md'
                  />
                ) : (
                  <span
                    className='bg-muted size-8 shrink-0 rounded-md'
                    aria-hidden='true'
                  />
                )}
                <span className='min-w-0 flex-1 truncate font-medium'>
                  {link.label}
                </span>
              </Button>
            ))
          )}
        </div>
      </PanelWrapper>
    </CardStaggerItem>
  )
}
