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
import { Info } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { RichContent } from '@/components/rich-content'
import { Button } from '@/components/ui/button'
import { AnnouncementsPanel } from '@/features/dashboard/components/overview/announcements-panel'
import { FAQPanel } from '@/features/dashboard/components/overview/faq-panel'
import { UptimePanel } from '@/features/dashboard/components/overview/uptime-panel'
import { useFAQ } from '@/features/dashboard/hooks/use-status-data'
import { useNotifications } from '@/hooks/use-notifications'

export function Updates(props: { showUptime: boolean }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const { notice, announcements } = useNotifications()
  const { items: faq } = useFAQ()

  if (!props.showUptime && !notice && !announcements.length && !faq.length) {
    return null
  }

  return (
    <section className='space-y-5 py-8 sm:py-10 max-md:[&_[data-slot=scroll-area-viewport]]:overflow-visible! md:[&_[data-slot=scroll-area-viewport]]:max-h-72 [&_[data-slot=scroll-area]]:h-auto'>
      <h2 className='text-2xl font-semibold tracking-tight max-lg:px-3 sm:text-3xl'>
        {t('Updates and support')}
      </h2>
      {notice && (
        <div className='bg-primary/5 border-primary/15 flex items-start gap-3 rounded-md border p-4'>
          <Info aria-hidden className='text-primary mt-0.5 size-5 shrink-0' />
          <div className='min-w-0 flex-1'>
            {notice.length > 240 && !expanded ? (
              <p className='text-sm wrap-anywhere'>
                {[...notice].slice(0, 240).join('')}…
              </p>
            ) : (
              <RichContent
                breaks
                content={notice}
                className='min-w-0 text-sm wrap-anywhere'
              />
            )}
            {notice.length > 240 && (
              <Button
                variant='link'
                aria-expanded={expanded}
                className='min-h-11 px-0'
                onClick={(event) => {
                  setExpanded(!expanded)
                  if (expanded) {
                    event.currentTarget.parentElement?.scrollIntoView?.({
                      block: 'center',
                    })
                  }
                }}
              >
                {expanded ? t('Show less') : t('Read more')}
              </Button>
            )}
          </div>
        </div>
      )}
      <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4'>
        {!!announcements.length && <AnnouncementsPanel />}
        {props.showUptime && <UptimePanel />}
        {!!faq.length && <FAQPanel />}
      </div>
    </section>
  )
}
