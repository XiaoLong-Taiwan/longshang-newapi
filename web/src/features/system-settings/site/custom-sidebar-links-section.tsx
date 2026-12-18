import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { serializeCustomSidebarLinks, type CustomSidebarLink } from '@/lib/custom-sidebar-links'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const linkSchema = z.object({
  label: z.string().trim().min(1),
  url: z.string().trim().url().refine((value) => /^https?:\/\//i.test(value)),
})
const schema = z.object({ links: z.array(linkSchema) })
type FormValues = z.infer<typeof schema>

export function CustomSidebarLinksSection(props: { links: CustomSidebarLink[]; initialSerialized: string }) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { links: props.links } })
  const links = useFieldArray({ control: form.control, name: 'links' })

  useEffect(() => { form.reset({ links: props.links }) }, [form, props.links])

  const onSubmit = async (values: FormValues) => {
    const serialized = serializeCustomSidebarLinks(values.links)
    if (serialized === props.initialSerialized) return
    await updateOption.mutateAsync({ key: 'CustomSidebarLinks', value: serialized })
  }

  return (
    <SettingsSection title={t('Custom sidebar section')}>
      <p className='text-muted-foreground text-sm'>{t('Custom module')}</p>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions onSave={form.handleSubmit(onSubmit)} onReset={() => form.reset({ links: props.links })} isSaving={updateOption.isPending} resetLabel='Reset' saveLabel='Save changes' />
          <div className='space-y-3'>
            {links.fields.map((field, index) => (
              <div key={field.id} className='grid gap-3 rounded-[18px] border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end'>
                <FormField control={form.control} name={('links.' + index + '.label') as any} render={({ field }) => <FormItem><FormLabel>{t('Name')}</FormLabel><FormControl><Input placeholder={t('Community')} {...field} /></FormControl><FormMessage /></FormItem>} />
                <FormField control={form.control} name={('links.' + index + '.url') as any} render={({ field }) => <FormItem><FormLabel>{t('URL')}</FormLabel><FormControl><Input placeholder='https://example.com' {...field} /></FormControl><FormMessage /></FormItem>} />
                <Button type='button' variant='outline' size='icon-sm' aria-label={t('Delete')} onClick={() => links.remove(index)}><Trash2 aria-hidden='true' /></Button>
              </div>
            ))}
            <Button type='button' variant='outline' onClick={() => links.append({ label: '', url: '' })}><Plus data-icon='inline-start' aria-hidden='true' />{t('Add')}</Button>
          </div>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
