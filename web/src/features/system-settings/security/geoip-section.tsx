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
import { Globe, ListOrdered } from 'lucide-react'
import { useId } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { GeoIpSourceSelect } from '@/components/geoip-source-select'
import { Badge } from '@/components/ui/badge'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  geoIpProviderName,
  geoIpProviders,
  type GeoIpProvider,
} from '@/lib/geoip'

import {
  SettingsControlGroup,
  SettingsForm,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const geoIpSchema = z.object({ GeoIPProvider: z.enum(geoIpProviders) })

export function GeoIpSection(props: { provider: GeoIpProvider }) {
  const { t } = useTranslation()
  const fallbackTitle = useId()
  const fallbackDescription = useId()
  const update = useUpdateOption()
  const form = useForm<z.infer<typeof geoIpSchema>>({
    resolver: zodResolver(geoIpSchema),
    values: {
      GeoIPProvider: geoIpProviders.includes(props.provider)
        ? props.provider
        : 'disabled',
    },
  })
  const { isDirty } = form.formState
  const save = form.handleSubmit((values) => {
    if (!isDirty || update.isPending) return
    update.mutate(
      { key: 'GeoIPProvider', value: values.GeoIPProvider },
      { onSuccess: () => form.reset(values) }
    )
  })

  return (
    <SettingsSection title={t('GeoIP')} className='w-full max-w-3xl pt-3'>
      <Form {...form}>
        <SettingsForm onSubmit={save}>
          <SettingsPageFormActions
            onSave={save}
            onReset={() => form.reset()}
            isSaving={update.isPending}
            isSaveDisabled={!isDirty}
            isResetDisabled={!isDirty}
          />
          <FormField
            control={form.control}
            name='GeoIPProvider'
            render={({ field }) => (
              <SettingsControlGroup className='@container/geoip p-4'>
                <FormItem className='gap-x-5 @lg/geoip:grid-cols-[1fr_13rem]'>
                  <FormLabel>
                    <Globe className='text-primary size-4' aria-hidden />
                    {t('GeoIP source')}
                  </FormLabel>
                  <FormControl
                    describedBy={
                      field.value === 'disabled'
                        ? undefined
                        : fallbackDescription
                    }
                  >
                    <GeoIpSourceSelect
                      {...field}
                      className='w-full @lg/geoip:col-start-2 @lg/geoip:row-span-2 @lg/geoip:row-start-1 @lg/geoip:self-center'
                      disabled={update.isPending}
                    />
                  </FormControl>
                  <FormDescription
                    className='text-xs leading-relaxed wrap-anywhere'
                    aria-live='polite'
                  >
                    {field.value === 'disabled'
                      ? t(
                          'GeoIP is disabled by default. No IP addresses are shared while it is disabled.'
                        )
                      : t(
                          'External providers receive a public IP address only when someone clicks it to look it up.'
                        )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
                {field.value !== 'disabled' && (
                  <div className='grid min-w-0 gap-2 border-t pt-3'>
                    <h2
                      id={fallbackTitle}
                      className='flex items-center gap-2 text-sm font-medium'
                    >
                      <ListOrdered
                        className='text-primary size-4'
                        aria-hidden
                      />
                      {t('Automatic fallback')}
                    </h2>
                    <p
                      id={fallbackDescription}
                      className='text-muted-foreground text-xs leading-relaxed wrap-anywhere'
                    >
                      {t(
                        'If a lookup fails or returns no data, the public IP is sent to the providers below in order until one returns data.'
                      )}
                    </p>
                    <ol
                      aria-labelledby={fallbackTitle}
                      aria-live='polite'
                      className='flex flex-wrap gap-2'
                    >
                      {geoIpProviders
                        .filter(
                          (provider) =>
                            provider !== 'disabled' && provider !== field.value
                        )
                        .map((provider) => (
                          <Badge
                            key={provider}
                            variant='outline'
                            render={<li />}
                            className='marker:text-primary list-item h-auto list-inside list-decimal py-1'
                          >
                            {geoIpProviderName(provider, t)}
                          </Badge>
                        ))}
                    </ol>
                  </div>
                )}
              </SettingsControlGroup>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
