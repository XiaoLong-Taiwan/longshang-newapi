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
import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { formatNumber } from '@/lib/format'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

type FAQ = {
  id: number
  question: string
  answer: string
}

type FAQSectionProps = {
  enabled: boolean
  data: string
}

const faqSchema = z.object({
  question: z
    .string()
    .min(1, 'Question is required')
    .max(200, 'Question must be less than 200 characters'),
  answer: z
    .string()
    .min(1, 'Answer is required')
    .max(1000, 'Answer must be less than 1000 characters'),
})

type FAQFormValues = z.infer<typeof faqSchema>

const FAQ_FORM_ID = 'faq-form'

export function FAQSection(props: FAQSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const [savedFAQs, setSavedFAQs] = useState<{
    source: string
    items: FAQ[]
  } | null>(null)
  const [savedEnabled, setSavedEnabled] = useState<boolean | null>(null)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [showDialog, setShowDialog] = useState(false)
  const [editingFaq, setEditingFaq] = useState<FAQ | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<number | 'batch' | null>(
    null
  )

  // Keep successful writes visible until the settings query catches up.
  if (savedFAQs && savedFAQs.source !== props.data) setSavedFAQs(null)
  if (savedEnabled === props.enabled) setSavedEnabled(null)

  const faqList = useMemo<FAQ[]>(() => {
    if (savedFAQs?.source === props.data) return savedFAQs.items
    try {
      const parsed: FAQ[] = JSON.parse(props.data || '[]')
      if (!Array.isArray(parsed)) return []
      // Legacy entries may have no ID. Never let one deletion match two rows.
      const reserved = new Set(parsed.map((item) => item.id))
      const seen = new Set<number>()
      return parsed.map((item, index) => {
        let id = item.id
        if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) {
          id = index + 1
          while (reserved.has(id) || seen.has(id)) id++
        }
        seen.add(id)
        return { ...item, id }
      })
    } catch {
      return []
    }
  }, [props.data, savedFAQs])

  const form = useForm<FAQFormValues>({
    resolver: zodResolver(faqSchema),
    defaultValues: {
      question: '',
      answer: '',
    },
  })

  const handleToggleEnabled = (checked: boolean) => {
    updateOption.mutate(
      { key: 'console_setting.faq_enabled', value: checked },
      { onSuccess: () => setSavedEnabled(checked) }
    )
  }

  const openEditor = (faq: FAQ | null) => {
    setEditingFaq(faq)
    form.reset({
      question: faq?.question ?? '',
      answer: faq?.answer ?? '',
    })
    setShowDialog(true)
  }

  const persistFAQs = (items: FAQ[]) => {
    if (updateOption.isPending) return
    updateOption.mutate(
      { key: 'console_setting.faq', value: JSON.stringify(items) },
      {
        onSuccess: () => {
          setSavedFAQs({ source: props.data, items })
          setSelectedIds((ids) =>
            ids.filter((id) => items.some((item) => item.id === id))
          )
          setDeleteTarget(null)
          setShowDialog(false)
          setEditingFaq(null)
        },
      }
    )
  }

  const confirmDelete = () => {
    if (deleteTarget === null) return
    const ids = deleteTarget === 'batch' ? selectedIds : [deleteTarget]
    persistFAQs(faqList.filter((item) => !ids.includes(item.id)))
  }

  const handleSubmitForm = (values: FAQFormValues) => {
    if (editingFaq) {
      persistFAQs(
        faqList.map((item) =>
          item.id === editingFaq.id ? { ...item, ...values } : item
        )
      )
      return
    }
    const newId = Math.max(...faqList.map((item) => item.id), 0) + 1
    persistFAQs([...faqList, { id: newId, ...values }])
  }

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds(checked ? faqList.map((item) => item.id) : [])
  }

  const toggleSelectOne = (id: number, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? [...prev, id] : prev.filter((item) => item !== id)
    )
  }

  return (
    <SettingsSection title={t('FAQ')}>
      <div className='min-w-0 space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              onClick={() => openEditor(null)}
              size='sm'
              disabled={updateOption.isPending}
            >
              <Plus aria-hidden className='mr-2 size-4' />
              {t('Add FAQ')}
            </Button>
            <Button
              onClick={() => setDeleteTarget('batch')}
              size='sm'
              variant='destructive'
              disabled={selectedIds.length === 0 || updateOption.isPending}
            >
              <Trash2 aria-hidden className='mr-2 size-4' />
              {t('Delete (')}
              {formatNumber(selectedIds.length)})
            </Button>
          </div>
          <SettingsSwitchField
            controlId='faq-enabled'
            checked={savedEnabled ?? props.enabled}
            disabled={updateOption.isPending}
            onCheckedChange={handleToggleEnabled}
            label={t('Enabled')}
            className='py-0'
          />
        </div>

        <StaticDataTable
          compact={{
            minWidth: 650,
            title: 'question',
            selection: 'select',
            actions: 'actions',
          }}
          data={faqList}
          getRowKey={(faq) => faq.id}
          emptyContent={t('No FAQ entries yet. Click "Add FAQ" to create one.')}
          columns={[
            {
              id: 'select',
              header: (
                <Checkbox
                  aria-label={t('Select all')}
                  disabled={updateOption.isPending}
                  checked={
                    selectedIds.length === faqList.length && faqList.length > 0
                  }
                  onCheckedChange={toggleSelectAll}
                />
              ),
              className: 'w-12',
              cell: (faq) => (
                <Checkbox
                  aria-label={faq.question}
                  disabled={updateOption.isPending}
                  checked={selectedIds.includes(faq.id)}
                  onCheckedChange={(checked) =>
                    toggleSelectOne(faq.id, checked as boolean)
                  }
                />
              ),
            },
            {
              id: 'question',
              header: t('Question'),
              cellClassName: 'max-w-xs truncate font-medium',
              cell: (faq) => faq.question,
            },
            {
              id: 'answer',
              header: t('Answer'),
              cellClassName: 'text-muted-foreground max-w-md truncate',
              cell: (faq) => faq.answer,
            },
            {
              id: 'actions',
              header: t('Actions'),
              cell: (faq) => (
                <StaticRowActions
                  editLabel={t('Edit')}
                  deleteLabel={t('Delete')}
                  menuLabel={t('Open menu')}
                  onEdit={() => openEditor(faq)}
                  onDelete={() => setDeleteTarget(faq.id)}
                  editDisabled={updateOption.isPending}
                  deleteDisabled={updateOption.isPending}
                />
              ),
            },
          ]}
        />
      </div>

      <Dialog
        open={showDialog}
        onOpenChange={(open) => {
          if (!updateOption.isPending) setShowDialog(open)
        }}
        showCloseButton={!updateOption.isPending}
        title={editingFaq ? t('Edit FAQ') : t('Add FAQ')}
        description={t('Create or update frequently asked questions for users')}
        contentClassName='max-w-2xl'
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              disabled={updateOption.isPending}
              onClick={() => setShowDialog(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='submit'
              form={FAQ_FORM_ID}
              disabled={updateOption.isPending}
            >
              {editingFaq ? t('Update') : t('Add')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <form
            id={FAQ_FORM_ID}
            onSubmit={form.handleSubmit(handleSubmitForm)}
            className='space-y-4'
          >
            <FormField
              control={form.control}
              name='question'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Question')}</FormLabel>
                  <FormControl>
                    <Input
                      readOnly={updateOption.isPending}
                      placeholder={t('How to reset my quota?')}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Maximum 200 characters')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='answer'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Answer')}</FormLabel>
                  <FormControl>
                    <Textarea
                      readOnly={updateOption.isPending}
                      placeholder={t(
                        'Visit Settings → General and adjust quota options...'
                      )}
                      rows={8}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Maximum 1000 characters. Supports Markdown and HTML.')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !updateOption.isPending) setDeleteTarget(null)
        }}
        title={t('Are you sure?')}
        desc={
          deleteTarget === 'batch'
            ? t('{{count}} FAQ entries will be removed from the list.', {
                count: selectedIds.length,
              })
            : t('This FAQ entry will be removed from the list.')
        }
        confirmText={t('Delete')}
        destructive
        isLoading={updateOption.isPending}
        handleConfirm={confirmDelete}
      />
    </SettingsSection>
  )
}
