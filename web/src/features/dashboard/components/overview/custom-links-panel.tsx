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
import { useTranslation } from 'react-i18next'

import { CustomSidebarIcon } from '@/components/custom-sidebar-icon'
import { CardStaggerItem } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useStatus } from '@/hooks/use-status'
import { parseCustomSidebarGroups } from '@/lib/custom-sidebar-links'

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
      <Card>
        <CardHeader>
          <CardTitle>{t('Custom links')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3 sm:grid-cols-2'>
          {groups.flatMap((group) =>
            group.links.map((link) => (
              <Button
                key={`${group.label}-${link.label}-${link.url}`}
                variant='outline'
                className='h-auto min-w-0 justify-start gap-3 px-3 py-3 text-left'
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
        </CardContent>
      </Card>
    </CardStaggerItem>
  )
}
