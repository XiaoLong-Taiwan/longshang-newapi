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
import {
  Children,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'

import { cn } from '@/lib/utils'

import { Main } from './main'
import { PageFooterProvider } from './page-footer'

type SlotProps = { children?: ReactNode }

function SectionPageLayoutTitle(_props: SlotProps) {
  return null
}
SectionPageLayoutTitle.displayName = 'SectionPageLayout.Title'

function SectionPageLayoutActions(_props: SlotProps) {
  return null
}
SectionPageLayoutActions.displayName = 'SectionPageLayout.Actions'

function SectionPageLayoutContent(_props: SlotProps) {
  return null
}
SectionPageLayoutContent.displayName = 'SectionPageLayout.Content'

function SectionPageLayoutBreadcrumb(_props: SlotProps) {
  return null
}
SectionPageLayoutBreadcrumb.displayName = 'SectionPageLayout.Breadcrumb'

export type SectionPageLayoutProps = {
  children: ReactNode
  fixedContent?: boolean
  scrollWholePage?: boolean
  stackActionsOnMobile?: boolean
  actionsClassName?: string
  flushOnDesktop?: boolean
}

export function SectionPageLayout(props: SectionPageLayoutProps) {
  const [footerContainer, setFooterContainer] = useState<HTMLDivElement | null>(
    null
  )
  const horizontalPadding = props.flushOnDesktop
    ? 'px-4 sm:px-6 lg:px-0'
    : 'px-4 sm:px-6 lg:px-8'

  let title: ReactNode = null
  let actions: ReactNode = null
  let content: ReactNode = null
  let breadcrumb: ReactNode = null

  Children.forEach(props.children, (node) => {
    if (!isValidElement(node)) return
    const child = node as ReactElement<SlotProps>
    if (child.type === SectionPageLayoutTitle) title = child.props.children
    else if (child.type === SectionPageLayoutActions) {
      actions = child.props.children
    } else if (child.type === SectionPageLayoutContent) {
      content = child.props.children
    } else if (child.type === SectionPageLayoutBreadcrumb) {
      breadcrumb = child.props.children
    }
  })

  return (
    <PageFooterProvider container={footerContainer}>
      <Main
        className={cn(
          'bg-background',
          // Let the header and footer scroll together if a short viewport
          // would otherwise leave the inner table with no visible rows.
          props.fixedContent && 'overflow-y-auto',
          props.scrollWholePage && 'overflow-auto'
        )}
      >
        <div
          className={cn(
            'border-border/50 bg-card/35 shrink-0 border-b pt-4 pb-3 sm:pt-5 sm:pb-4',
            horizontalPadding
          )}
        >
          {breadcrumb != null && (
            <div className='mb-2 sm:mb-3'>{breadcrumb}</div>
          )}
          <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:gap-x-4'>
            <div
              className={
                props.stackActionsOnMobile
                  ? 'min-w-0 grow basis-auto max-sm:basis-full'
                  : 'min-w-0 grow basis-auto'
              }
            >
              <h1 className='text-lg font-semibold tracking-tight wrap-anywhere sm:text-xl'>
                {title}
              </h1>
            </div>
            {actions != null && (
              <div
                className={cn(
                  'flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-x-4',
                  props.actionsClassName
                )}
              >
                {actions}
              </div>
            )}
          </div>
        </div>

        <div
          className={cn(
            'flex-1 pt-1 pb-4 sm:pt-1.5 sm:pb-6',
            horizontalPadding,
            props.fixedContent
              ? 'min-h-96 overflow-hidden'
              : 'min-h-0 overflow-auto',
            props.scrollWholePage && 'isolate flex-none overflow-visible'
          )}
        >
          {content}
        </div>

        <div
          ref={setFooterContainer}
          className={cn(
            'bg-card border-border/70 relative z-10 shrink-0 border-t pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] empty:hidden sm:pt-4 sm:pb-[max(1rem,env(safe-area-inset-bottom))]',
            horizontalPadding
          )}
        />
      </Main>
    </PageFooterProvider>
  )
}

SectionPageLayout.Title = SectionPageLayoutTitle
SectionPageLayout.Actions = SectionPageLayoutActions
SectionPageLayout.Content = SectionPageLayoutContent
SectionPageLayout.Breadcrumb = SectionPageLayoutBreadcrumb
