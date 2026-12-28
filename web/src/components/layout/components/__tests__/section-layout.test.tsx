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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import { SidebarProvider, SidebarMenuButton } from '@/components/ui/sidebar'

import { Header } from '../header'
import { PageFooterPortal } from '../page-footer'
import { SectionPageLayout } from '../section-page-layout'

describe('section page layout', () => {
  it('scrolls the title, controls, content, and footer together when scrollWholePage is enabled', () => {
    render(
      <SectionPageLayout scrollWholePage>
        <SectionPageLayout.Title>Common Logs</SectionPageLayout.Title>
        <SectionPageLayout.Actions>View scope</SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <p>Log filters and entries</p>
          <PageFooterPortal>Next page</PageFooterPortal>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )

    const content = screen.getByText('Log filters and entries').parentElement
    const scrollContainer = content?.parentElement
    expect(scrollContainer).toHaveClass('overflow-auto')
    expect(scrollContainer).not.toHaveClass('overflow-hidden')
    expect(content).toHaveClass('flex-none', 'isolate')
    expect(content).not.toHaveClass(
      'flex-1',
      'overflow-auto',
      'overflow-hidden'
    )
    const footer = screen.getByText('Next page')
    expect(footer).toHaveClass('relative', 'z-10', 'shrink-0', 'bg-card')
    expect(content?.nextElementSibling).toBe(footer)
    expect(scrollContainer).toContainElement(screen.getByRole('heading'))
    expect(scrollContainer).toContainElement(screen.getByText('View scope'))
    expect(scrollContainer).toContainElement(screen.getByText('Next page'))
  })

  it.each([true, false])(
    'preserves content overflow and a separate footer with fixedContent=%s',
    async (fixedContent) => {
      const save = vi.fn()
      render(
        <SectionPageLayout fixedContent={fixedContent} stackActionsOnMobile>
          <SectionPageLayout.Title>
            API Keys with a long page title
          </SectionPageLayout.Title>
          <SectionPageLayout.Actions>
            <Button onClick={save}>Save changes</Button>
          </SectionPageLayout.Actions>
          <SectionPageLayout.Content>
            <p>Scrollable content</p>
            <PageFooterPortal>
              <Button>Next page</Button>
            </PageFooterPortal>
          </SectionPageLayout.Content>
        </SectionPageLayout>
      )
      const content = screen.getByText('Scrollable content').parentElement
      expect(content).toHaveClass(
        fixedContent ? 'min-h-96' : 'min-h-0',
        'flex-1',
        fixedContent ? 'overflow-hidden' : 'overflow-auto'
      )
      if (fixedContent) {
        const page = content?.parentElement
        expect(page).toHaveClass('overflow-y-auto')
        expect(page).toContainElement(
          screen.getByRole('button', { name: 'Next page' })
        )
      }
      expect(
        content?.contains(screen.getByRole('button', { name: 'Next page' }))
      ).toBe(false)
      expect(
        screen.getByRole('button', { name: 'Next page' }).parentElement
      ).toHaveClass('shrink-0')
      expect(screen.getByRole('heading').parentElement).toHaveClass(
        'max-sm:basis-full',
        'min-w-0'
      )
      await userEvent.click(
        screen.getByRole('button', { name: 'Save changes' })
      )
      expect(save).toHaveBeenCalledOnce()
    }
  )

  it('keeps the header height aligned with the sidebar and its toggle keyboard operable', async () => {
    const onOpenChange = vi.fn()
    render(
      <SidebarProvider defaultOpen onOpenChange={onOpenChange}>
        <Header>
          <span>New API</span>
        </Header>
        <SidebarMenuButton isActive>API Keys</SidebarMenuButton>
      </SidebarProvider>
    )
    expect(screen.getByRole('banner')).toHaveClass(
      'h-[var(--app-header-height,3rem)]',
      'shrink-0'
    )
    const selected = screen.getByRole('button', { name: 'API Keys' })
    expect(selected).toHaveAttribute('data-active')
    expect(selected).toHaveClass('h-9')
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Toggle Sidebar' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
