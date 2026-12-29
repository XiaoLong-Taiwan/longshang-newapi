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
import { useQueryClient } from '@tanstack/react-query'
import { useId, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { useResetForm } from '@/features/system-settings/hooks/use-reset-form'
import { useSystemOptions } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'

import {
  GROUP_CATEGORIES_KEY,
  createProviderFilterSchema,
  getProviderFilterSettings,
} from '../../lib/model-square-filters'
import { ModelSquareCategoryList } from '../model-square-category-list'

export function ModelSquareFiltersDialog(props: { onClose: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const client = useQueryClient()
  const options = useSystemOptions()
  const update = useUpdateOption()
  const settings = useMemo(
    () => options.data?.data && getProviderFilterSettings(options.data.data),
    [options.data]
  )
  const schema = useMemo(() => createProviderFilterSchema(t), [t])
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: settings?.defaults ?? { categories: [] },
  })
  const { isDirty } = form.formState
  useResetForm(form, isDirty ? undefined : settings?.defaults)

  const save = form.handleSubmit(({ categories }) => {
    if (update.isPending || !isDirty || !settings) return
    update.mutate(
      { key: GROUP_CATEGORIES_KEY, value: JSON.stringify(categories) },
      {
        onSuccess: () => {
          void client.invalidateQueries({ queryKey: ['pricing'] })
          props.onClose()
        },
      }
    )
  })

  let body = <LoadingState />
  if (settings) {
    body = (
      <Form {...form}>
        <form id={id} onSubmit={save} noValidate>
          <ModelSquareCategoryList
            groups={settings.available}
            disabled={update.isPending}
          />
        </form>
      </Form>
    )
  } else if (options.isError || options.isSuccess) {
    body = (
      <ErrorState
        title={t('Failed to load settings')}
        onRetry={() => void options.refetch()}
      />
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !update.isPending) props.onClose()
      }}
      title={t('Provider filters')}
      description={t(
        'Assign each group to one provider category in the model square. Unassigned groups appear under Other. Access and pricing stay the same.'
      )}
      footer={
        <>
          <Button
            variant='outline'
            disabled={update.isPending}
            onClick={props.onClose}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form={id}
            disabled={!settings || !isDirty || update.isPending}
          >
            {update.isPending ? t('Saving...') : t('Save')}
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  )
}
