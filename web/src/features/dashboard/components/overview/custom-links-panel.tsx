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
import { ExternalLink, Link2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CustomSidebarIcon } from '@/components/custom-sidebar-icon'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import type { CustomSidebarGroup } from '@/lib/custom-sidebar-links'

import { PanelWrapper } from '../ui/panel-wrapper'

export function CustomLinksPanel(props: { groups: CustomSidebarGroup[] }) {
  const { t } = useTranslation()
  if (!props.groups.length) return null

  return (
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
      <div className='divide-y'>
        {props.groups.map((group) => (
          <section
            key={`${group.label}-${group.links[0]?.url}`}
            aria-label={group.label || undefined}
            className='min-w-0 space-y-1 p-2'
          >
            {group.label && (
              <h4 className='text-muted-foreground flex items-center gap-2 px-2 pt-1 text-xs font-medium wrap-anywhere'>
                {group.icon && (
                  <CustomSidebarIcon
                    name={group.icon}
                    color={group.iconColor}
                  />
                )}
                {group.label}
              </h4>
            )}
            {group.links.map((link) => (
              <Button
                key={`${link.label}-${link.overviewUrl || link.url}`}
                variant='ghost'
                className='bg-muted/30 h-auto min-h-12 w-full justify-start gap-3 px-2 py-2 text-left'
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
                  <IconBadge tone='neutral'>
                    <Link2 />
                  </IconBadge>
                )}
                <span className='min-w-0 flex-1 font-medium wrap-anywhere whitespace-normal'>
                  {link.label}
                </span>
                <ExternalLink
                  className='text-muted-foreground size-3.5'
                  aria-hidden
                />
              </Button>
            ))}
          </section>
        ))}
      </div>
    </PanelWrapper>
  )
}
