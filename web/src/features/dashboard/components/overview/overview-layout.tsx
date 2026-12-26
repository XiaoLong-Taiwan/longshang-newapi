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
import { ArrowDown, ArrowUp, PanelsTopLeft } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { SectionPageLayout } from '@/components/layout'
import {
  CardStaggerContainer,
  CardStaggerItem,
} from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { readGuidePreference, writeGuidePreference } from '@/lib/guide-storage'
import { cn } from '@/lib/utils'

export type OverviewPanel = {
  id:
    | 'summary'
    | 'guide'
    | 'performance'
    | 'api'
    | 'announcements'
    | 'faq'
    | 'links'
    | 'uptime'
  title: string
  content: ReactNode
  width?: 'full' | 'fixed'
  collapsed?: boolean
}

const layoutSchema = z
  .array(
    z.object({
      id: z.string(),
      hidden: z.boolean(),
      full: z.boolean(),
    })
  )
  .max(16)

type Preferences = z.infer<typeof layoutSchema>

function readLayout(key: string): Preferences {
  try {
    const settings = layoutSchema.safeParse(
      JSON.parse(readGuidePreference(key) ?? '[]')
    )
    return settings.success ? settings.data : []
  } catch {
    return []
  }
}

// Mount with the account ID as the React key. The stored list supplies only
// presentation preferences. The live role and site settings supply the panels.
export function OverviewLayout(props: {
  userId: number
  panels: OverviewPanel[]
  actions: ReactNode
  guideVisible: boolean
  setGuideVisible: (visible: boolean) => void
}) {
  const { t } = useTranslation()
  const key = `dashboard:overview-layout:v1:${props.userId}`
  const [saved, setSaved] = useState(() => readLayout(key))
  const [open, setOpen] = useState(false)
  const panels = props.panels
    .map((panel, index) => {
      const order = saved.findIndex((item) => item.id === panel.id)
      return {
        ...panel,
        order: order < 0 ? saved.length + index : order,
        full:
          panel.width === 'fixed' ||
          (saved[order]?.full ?? panel.width === 'full'),
        hidden:
          panel.id === 'guide'
            ? !props.guideVisible
            : (saved[order]?.hidden ?? false),
      }
    })
    .sort((a, b) => a.order - b.order)

  function update(next: Preferences) {
    const values = next.map(({ id, full, hidden }) => ({
      id,
      full,
      hidden: id !== 'guide' && hidden,
    }))
    setSaved(values)
    writeGuidePreference(key, values.length ? JSON.stringify(values) : null)
  }

  function move(index: number, offset: number) {
    const next = [...panels]
    const [panel] = next.splice(index, 1)
    next.splice(index + offset, 0, panel)
    update(next)
  }

  const visible = panels.filter((panel) => !panel.hidden)
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Overview')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {props.actions}
        {!!props.userId && (
          <Dialog
            open={open}
            onOpenChange={setOpen}
            title={t('Customize dashboard')}
            description={t(
              'Order, visibility and width are saved for this account in this browser.'
            )}
            trigger={
              <Button variant='outline' size='sm'>
                <PanelsTopLeft data-icon='inline-start' />
                {t('Customize dashboard')}
              </Button>
            }
            contentClassName='sm:max-w-xl'
            footer={
              <>
                <Button
                  variant='outline'
                  onClick={() => {
                    update([])
                    if (!props.guideVisible) props.setGuideVisible(true)
                  }}
                >
                  {t('Reset to default')}
                </Button>
                <Button onClick={() => setOpen(false)}>{t('Done')}</Button>
              </>
            }
          >
            <ol className='divide-y'>
              {panels.map((panel, index) => (
                <li
                  key={panel.id}
                  className='flex min-w-0 flex-wrap items-center justify-between gap-3 py-3'
                >
                  <div className='flex min-w-0 flex-1 items-center gap-3'>
                    <Switch
                      size='sm'
                      aria-label={panel.title}
                      checked={!panel.hidden}
                      onCheckedChange={(checked) => {
                        if (panel.id === 'guide') props.setGuideVisible(checked)
                        else {
                          update(
                            panels.map((entry) =>
                              entry.id === panel.id
                                ? { ...entry, hidden: !checked }
                                : entry
                            )
                          )
                        }
                      }}
                    />
                    <span className='text-sm font-medium wrap-anywhere'>
                      {panel.title}
                    </span>
                  </div>
                  <div className='ml-auto flex flex-wrap items-center gap-2'>
                    {panel.width !== 'fixed' && (
                      <Button
                        variant={panel.full ? 'secondary' : 'outline'}
                        size='sm'
                        aria-label={`${panel.title} · ${t('Full width')}`}
                        aria-pressed={panel.full}
                        disabled={panel.hidden}
                        onClick={() =>
                          update(
                            panels.map((entry) =>
                              entry.id === panel.id
                                ? { ...entry, full: !entry.full }
                                : entry
                            )
                          )
                        }
                      >
                        {t('Full width')}
                      </Button>
                    )}
                    <Button
                      variant='outline'
                      size='icon-sm'
                      disabled={index === 0}
                      aria-label={t('Move {{name}} up', { name: panel.title })}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant='outline'
                      size='icon-sm'
                      disabled={index === panels.length - 1}
                      aria-label={t('Move {{name}} down', {
                        name: panel.title,
                      })}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown />
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
          </Dialog>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <CardStaggerContainer className='grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2'>
          {visible.map((panel) => (
            <CardStaggerItem
              key={panel.id}
              className={cn(
                'min-w-0',
                panel.full && 'lg:col-span-2',
                panel.collapsed && 'hidden'
              )}
            >
              {panel.content}
            </CardStaggerItem>
          ))}
          {!visible.some((panel) => !panel.collapsed) && (
            <p className='text-muted-foreground justify-self-center text-sm lg:col-span-2'>
              {t('No data available')}
            </p>
          )}
        </CardStaggerContainer>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
