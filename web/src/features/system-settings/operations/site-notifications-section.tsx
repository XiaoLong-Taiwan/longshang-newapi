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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Plus } from 'lucide-react'
import { useMemo } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { handleServerError } from '@/lib/handle-server-error'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import {
  createSiteNotificationsSchema,
  MAX_NOTIFICATION_DESTINATIONS,
  NEW_DESTINATION,
  toNotificationDestinationUpdates,
  toSiteNotificationsFormValues,
  type SiteNotificationsFormValues,
} from './lib/site-notifications-schema'
import { SiteNotificationDestinationFields } from './site-notification-destination-fields'
import {
  getNotificationDestinations,
  saveNotificationDestinations,
  SITE_NOTIFICATIONS_QUERY_KEY,
  testNotificationDestination,
  type NotificationDestination,
  type NotificationTestRequest,
} from './site-notifications-api'

export function SiteNotificationsSection() {
  const { t } = useTranslation()
  const destinations = useQuery({
    queryKey: SITE_NOTIFICATIONS_QUERY_KEY,
    queryFn: ({ signal }) => getNotificationDestinations(signal),
    meta: { errorToast: false },
  })

  let content = (
    <div role='status'>
      <LoadingState />
    </div>
  )
  if (destinations.data) {
    content = <SiteNotificationsForm destinations={destinations.data} />
  } else if (destinations.isError) {
    content = (
      <ErrorState
        title={t('Failed to load settings')}
        onRetry={() => void destinations.refetch()}
      />
    )
  }

  return (
    <SettingsSection title={t('Site Notifications')}>
      <p className='text-muted-foreground text-sm'>
        {t(
          'New or edited announcements and system notices are sent to destinations with announcement sync enabled.'
        )}
      </p>
      {content}
    </SettingsSection>
  )
}

function SiteNotificationsForm(props: {
  destinations: NotificationDestination[]
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const schema = useMemo(() => createSiteNotificationsSchema(t), [t])
  const defaults = useMemo(
    () => toSiteNotificationsFormValues(props.destinations),
    [props.destinations]
  )
  const form = useForm<SiteNotificationsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  })
  const { isDirty, isSubmitting } = form.formState
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'destinations',
  })
  const saveMutation = useMutation({
    mutationFn: saveNotificationDestinations,
    gcTime: 0,
    onSuccess: async (saved) => {
      await queryClient.cancelQueries({
        queryKey: SITE_NOTIFICATIONS_QUERY_KEY,
        exact: true,
      })
      queryClient.setQueryData(SITE_NOTIFICATIONS_QUERY_KEY, saved)
      form.reset(toSiteNotificationsFormValues(saved))
      toast.success(t('Settings updated successfully'))
    },
    onError: (error) => handleServerError(error, t('Failed to save')),
  })
  const testMutation = useMutation({
    mutationFn: (request: NotificationTestRequest) =>
      testNotificationDestination(request.id, request.event),
    onSuccess: () => toast.success(t('Test notification sent')),
    onError: (error) =>
      handleServerError(error, t('Failed to send test notification')),
  })
  const isSaving = isSubmitting || saveMutation.isPending
  const isLocked = isSaving || testMutation.isPending
  useResetForm(form, isDirty || isSaving ? undefined : defaults)

  const submit = form.handleSubmit(async (values) => {
    if (testMutation.isPending || !isDirty) return
    await saveMutation
      .mutateAsync(toNotificationDestinationUpdates(values))
      .catch(() => undefined)
    saveMutation.reset()
  })
  const canAdd = fields.length < MAX_NOTIFICATION_DESTINATIONS
  const atLimitText = t(
    'You can configure up to {{max}} notification destinations.',
    {
      max: MAX_NOTIFICATION_DESTINATIONS,
    }
  )
  const addAction = (
    <Button
      type='button'
      size='sm'
      variant='outline'
      disabled={isLocked || !canAdd}
      onClick={() =>
        append(NEW_DESTINATION, {
          focusName: `destinations.${fields.length}.name`,
        })
      }
    >
      <Plus data-icon='inline-start' aria-hidden='true' />
      {t('Add destination')}
    </Button>
  )

  return (
    <Form {...form}>
      <SettingsForm onSubmit={submit} noValidate>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Request error notifications are queued and sent at most once every 30 seconds per destination across the cluster.'
          )}
        </p>
        {fields.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={t('No notification destinations yet')}
            action={addAction}
            bordered
          />
        ) : (
          <>
            <div className='flex flex-wrap items-center justify-between gap-3'>
              <p className='text-muted-foreground text-sm'>
                {t('Test notifications use saved settings.')}
              </p>
              {addAction}
            </div>
            {!canAdd && (
              <p className='text-muted-foreground text-sm'>{atLimitText}</p>
            )}
            {fields.map((field, index) => (
              <SiteNotificationDestinationFields
                key={field.id}
                index={index}
                locked={isLocked}
                testDisabled={isDirty || isLocked}
                testingId={
                  testMutation.isPending ? testMutation.variables.id : undefined
                }
                onTest={testMutation.mutate}
                onRemove={remove}
              />
            ))}
          </>
        )}
      </SettingsForm>
      <SettingsPageFormActions
        onSave={submit}
        onReset={() => form.reset(defaults)}
        isSaving={isSaving}
        isSaveDisabled={!isDirty || isLocked}
        isResetDisabled={!isDirty || isLocked}
      />
    </Form>
  )
}
