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
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Form } from '@/components/ui/form'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { getGroupHealthTargets } from './api'
import { type GroupHealthSettings, groupHealthScheduleFields } from './defaults'
import { GroupHealthList } from './group-health-list'
import { GroupHealthSchedule } from './group-health-schedule'
import { useSavePolicy } from './use-save-policy'

export function GroupHealthSection(props: {
  defaultValues: GroupHealthSettings
}) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState('list')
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
  const submit = form.handleSubmit(
    async (values) => {
      const next = values.monitors.map((item) => ({
        ...item,
        name: item.name.trim(),
      }))
      const options: Record<string, string> = {}
      if (dirtyFields.monitors) {
        options.GroupHealthMonitors = JSON.stringify(next)
      }
      for (const { name } of groupHealthScheduleFields) {
        if (dirtyFields[name]) options[name] = String(Number(values[name]))
      }
      try {
        await save.mutateAsync(options)
        form.reset({ ...values, monitors: next })
      } catch {
        // useSavePolicy displays the error. Keep unsaved edits in the form.
      }
    },
    (errors) => {
      setActiveTab(errors.monitors ? 'list' : 'settings')
    }
  )

  return (
    <SettingsSection title={t('Group status')}>
      <Form {...form}>
        <SettingsForm noValidate onSubmit={submit}>
          <SettingsPageFormActions
            onSave={submit}
            onReset={() => form.reset()}
            isSaving={saving}
            isResetDisabled={!form.formState.isDirty}
            isSaveDisabled={!form.formState.isDirty}
          />
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className='min-w-0'
          >
            <div className='overflow-x-auto pb-1'>
              <TabsList
                aria-label={t('Group status')}
                className='w-max min-w-full [&>[data-slot=tabs-trigger]]:flex-auto'
              >
                <TabsTrigger value='list'>{t('List')}</TabsTrigger>
                <TabsTrigger value='settings'>{t('Settings')}</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent
              keepMounted
              value='list'
              className='mt-6 min-w-0 space-y-4'
            >
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Only the alias and idle check model are public. Each group routes checks to its available channels. Idle checks may incur upstream charges and do not affect Auto Ban.'
                )}
              </p>
              <GroupHealthList routes={targets.data} />
            </TabsContent>
            <TabsContent keepMounted value='settings' className='mt-6 min-w-0'>
              <GroupHealthSchedule />
            </TabsContent>
          </Tabs>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
