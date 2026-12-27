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
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useFieldArray, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { getGroupHealthTargets } from './api'
import { type GroupHealthSettings, groupHealthScheduleFields } from './defaults'
import { GroupHealthSchedule } from './group-health-schedule'
import { useSavePolicy } from './use-save-policy'

export function GroupHealthSection(props: {
  defaultValues: GroupHealthSettings
}) {
  const { t } = useTranslation()
  const targets = useQuery({
    queryKey: ['group-health-targets'],
    queryFn: ({ signal }) => getGroupHealthTargets(signal),
    meta: { errorToast: false },
  })
  const save = useSavePolicy()
  const defaults = {
    monitors: props.defaultValues.GroupHealthMonitors,
    GroupHealthIntervalMinutes: String(
      props.defaultValues.GroupHealthIntervalMinutes
    ),
    GroupHealthRetryCount: String(props.defaultValues.GroupHealthRetryCount),
    GroupHealthRetryIntervalSeconds: String(
      props.defaultValues.GroupHealthRetryIntervalSeconds
    ),
  }
  const form = useForm({ defaultValues: defaults })
  useResetForm(form, defaults)
  const rows = useFieldArray({ control: form.control, name: 'monitors' })
  const monitors = useWatch({ control: form.control, name: 'monitors' })
  const { dirtyFields, isSubmitting: saving } = form.formState

  if (targets.isError && !targets.data) {
    return (
      <ErrorState
        title={t('Failed to load settings')}
        onRetry={() => void targets.refetch()}
      />
    )
  }
  if (!targets.data) return <LoadingState />
  const routes = targets.data
  const groups = Object.keys(routes).sort()
  const selected = new Set(monitors.map((item) => item.group))
  const submit = form.handleSubmit(async (values) => {
    const next = values.monitors.map((item) => ({
      ...item,
      name: item.name.trim(),
    }))
    const options: Record<string, string> = {}
    if (dirtyFields.monitors) options.GroupHealthMonitors = JSON.stringify(next)
    for (const { name } of groupHealthScheduleFields) {
      if (dirtyFields[name]) options[name] = String(Number(values[name]))
    }
    try {
      await save.mutateAsync(options)
      form.reset({ ...values, monitors: next })
    } catch {
      // useSavePolicy displays the error. Keep unsaved edits in the form.
    }
  })

  return (
    <SettingsSection title={t('Group status')}>
      <p className='text-muted-foreground text-sm'>
        {t(
          'Only the alias and idle check model are public. Each group routes checks to its available channels. Idle checks may incur upstream charges and do not affect Auto Ban.'
        )}
      </p>
      <Form {...form}>
        <SettingsForm noValidate onSubmit={submit}>
          <SettingsPageFormActions
            onSave={submit}
            onReset={() => form.reset()}
            isSaving={saving}
            isResetDisabled={!form.formState.isDirty}
            isSaveDisabled={!form.formState.isDirty}
          />
          <GroupHealthSchedule />
          {rows.fields.map((row, index) => {
            const group = monitors[index]?.group
            const models = Object.hasOwn(routes, group) ? routes[group] : []
            return (
              <div
                key={row.id}
                className='grid min-w-0 items-start gap-4 rounded-lg border p-4 lg:grid-cols-[1fr_1fr_1fr_auto]'
              >
                <FormField
                  control={form.control}
                  name={`monitors.${index}.group`}
                  rules={{ required: t('Select a group') }}
                  render={({ field }) => (
                    <FormItem className='min-w-0'>
                      <FormLabel>{t('Group')}</FormLabel>
                      <FormControl>
                        <Combobox
                          ref={field.ref}
                          options={groups
                            .filter(
                              (name) => name === group || !selected.has(name)
                            )
                            .map((value) => ({ value, label: value }))}
                          value={field.value}
                          onBlur={field.onBlur}
                          onValueChange={(value) => {
                            if (field.value === value) return
                            field.onChange(value ?? '')
                            form.setValue(`monitors.${index}.model`, '', {
                              shouldDirty: true,
                            })
                          }}
                          disabled={saving}
                          placeholder={t('Select a group')}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`monitors.${index}.name`}
                  rules={{
                    validate: (value) =>
                      (value.trim().length > 0 &&
                        [...value.trim()].length <= 80) ||
                      t('Enter a public alias of up to 80 characters.'),
                  }}
                  render={({ field }) => (
                    <FormItem className='min-w-0'>
                      <FormLabel>{t('Public alias')}</FormLabel>
                      <FormControl>
                        <Input {...field} disabled={saving} aria-required />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`monitors.${index}.model`}
                  rules={{
                    required: t('Select an enabled model for this group.'),
                  }}
                  render={({ field }) => (
                    <FormItem className='min-w-0'>
                      <FormLabel>{t('Idle check model')}</FormLabel>
                      <FormControl>
                        <Combobox
                          ref={field.ref}
                          options={models.map((value) => ({
                            value,
                            label: value,
                          }))}
                          value={field.value}
                          onBlur={field.onBlur}
                          onValueChange={(value) => field.onChange(value ?? '')}
                          disabled={saving || !models.length}
                          placeholder={t('Search models...')}
                          emptyText={t('No models found')}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button
                  type='button'
                  className='justify-self-end lg:mt-6'
                  variant='ghost'
                  disabled={saving}
                  onClick={() => rows.remove(index)}
                >
                  <Trash2 data-icon='inline-start' />
                  {t('Remove')}
                </Button>
              </div>
            )
          })}
          {!groups.length && (
            <p className='text-muted-foreground text-sm'>
              {t('No models available')}
            </p>
          )}
          <Button
            type='button'
            variant='outline'
            className='justify-self-start'
            disabled={
              saving ||
              selected.has('') ||
              groups.every((group) => selected.has(group))
            }
            onClick={() => rows.append({ group: '', name: '', model: '' })}
          >
            <Plus data-icon='inline-start' />
            {t('Add group')}
          </Button>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
