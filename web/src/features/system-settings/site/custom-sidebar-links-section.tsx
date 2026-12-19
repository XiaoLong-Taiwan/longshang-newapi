import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, type ComponentProps } from 'react'
import { useFieldArray, useForm, useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { CustomSidebarIcon } from '@/components/custom-sidebar-icon'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  customSidebarGroupSchema,
  serializeCustomSidebarGroups,
  type CustomSidebarGroup,
} from '@/lib/custom-sidebar-links'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const schema = z.object({ groups: z.array(customSidebarGroupSchema) })
type FormValues = z.infer<typeof schema>

function SidebarIconField(
  props: {
    value?: string
    onChange: (value: string) => void
    color?: 'auto' | 'black' | 'white'
  } & Pick<
    ComponentProps<typeof Input>,
    'id' | 'aria-invalid' | 'aria-describedby'
  >
) {
  const { t } = useTranslation()
  const options = [
    { value: '', label: t('No icon') },
    ...['Discord', 'Telegram', 'QQ', 'WeChat', 'WhatsApp', 'GitHub'].map(
      (label) => ({
        value: label.toLowerCase(),
        label,
        icon: <CustomSidebarIcon name={label.toLowerCase()} />,
      })
    ),
  ]
  return (
    <div className='flex min-w-0 items-center gap-2'>
      <Combobox
        id={props.id}
        aria-invalid={props['aria-invalid']}
        aria-describedby={props['aria-describedby']}
        value={props.value || ''}
        onValueChange={(value) => props.onChange(value || '')}
        options={options}
        allowCustomValue
        searchPlaceholder={t('Select an icon or enter an image URL')}
        className='min-w-0 flex-1'
      />
      {props.value && (
        <CustomSidebarIcon name={props.value} color={props.color} />
      )}
    </div>
  )
}

function SidebarIconColorField(
  props: {
    value?: string
    onChange: (value: string) => void
  } & Pick<
    ComponentProps<typeof Input>,
    'id' | 'aria-invalid' | 'aria-describedby'
  >
) {
  const { t } = useTranslation()
  return (
    <NativeSelect
      id={props.id}
      aria-invalid={props['aria-invalid']}
      aria-describedby={props['aria-describedby']}
      value={props.value || 'auto'}
      onChange={(event) => props.onChange(event.target.value)}
      className='w-full'
    >
      <NativeSelectOption value='auto'>{t('Follow theme')}</NativeSelectOption>
      <NativeSelectOption value='black'>{t('Black')}</NativeSelectOption>
      <NativeSelectOption value='white'>{t('White')}</NativeSelectOption>
    </NativeSelect>
  )
}

function SidebarCategoryFields(props: {
  control: Control<FormValues>
  index: number
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const category = useWatch({
    control: props.control,
    name: `groups.${props.index}`,
  })
  const links = useFieldArray({
    control: props.control,
    name: `groups.${props.index}.links`,
  })
  return (
    <fieldset className='min-w-0 space-y-4 rounded-md border p-4'>
      <legend className='px-1 text-sm font-medium'>{t('Category')}</legend>
      <div className='grid gap-3 md:grid-cols-3'>
        <FormField
          control={props.control}
          name={`groups.${props.index}.label`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Category name')}</FormLabel>
              <FormControl>
                <Input placeholder={t('Links')} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={props.control}
          name={`groups.${props.index}.icon`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Icon')}</FormLabel>
              <FormControl>
                <SidebarIconField
                  value={field.value}
                  onChange={field.onChange}
                  color={category?.iconColor}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={props.control}
          name={`groups.${props.index}.iconColor`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Icon color')}</FormLabel>
              <FormControl>
                <SidebarIconColorField
                  value={field.value}
                  onChange={field.onChange}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      {links.fields.map((link, index) => (
        <div
          key={link.id}
          className='grid gap-3 rounded-md border p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto] xl:items-end'
        >
          <FormField
            control={props.control}
            name={`groups.${props.index}.links.${index}.label`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Button name')}</FormLabel>
                <FormControl>
                  <Input placeholder={t('Community')} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={props.control}
            name={`groups.${props.index}.links.${index}.url`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('URL')}</FormLabel>
                <FormControl>
                  <Input placeholder='https://example.com' {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={props.control}
            name={`groups.${props.index}.links.${index}.icon`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Icon')}</FormLabel>
                <FormControl>
                  <SidebarIconField
                    value={field.value}
                    onChange={field.onChange}
                    color={category?.links[index]?.iconColor}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={props.control}
            name={`groups.${props.index}.links.${index}.iconColor`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Icon color')}</FormLabel>
                <FormControl>
                  <SidebarIconColorField
                    value={field.value}
                    onChange={field.onChange}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button
            type='button'
            variant='outline'
            size='icon-sm'
            aria-label={t('Delete link')}
            onClick={() => links.remove(index)}
          >
            <Trash2 aria-hidden='true' />
          </Button>
        </div>
      ))}
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          variant='outline'
          onClick={() =>
            links.append({ label: '', url: '', icon: '', iconColor: 'auto' })
          }
        >
          <Plus aria-hidden='true' />
          {t('Add link')}
        </Button>
        <Button type='button' variant='outline' onClick={props.onRemove}>
          <Trash2 aria-hidden='true' />
          {t('Delete category')}
        </Button>
      </div>
    </fieldset>
  )
}

export function CustomSidebarLinksSection(props: {
  groups: CustomSidebarGroup[]
  initialSerialized: string
}) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { groups: props.groups },
  })
  const groups = useFieldArray({ control: form.control, name: 'groups' })
  useEffect(() => {
    form.reset({ groups: props.groups })
  }, [form, props.groups])

  const onSubmit = (values: FormValues) => {
    const serialized = serializeCustomSidebarGroups(values.groups)
    if (serialized === props.initialSerialized) return
    updateOption.mutate({ key: 'CustomSidebarLinks', value: serialized })
  }
  return (
    <SettingsSection title={t('Custom sidebar section')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            onReset={() => form.reset({ groups: props.groups })}
            isSaving={updateOption.isPending}
            resetLabel='Reset'
            saveLabel='Save changes'
          />
          <div className='space-y-4'>
            {groups.fields.map((group, index) => (
              <SidebarCategoryFields
                key={group.id}
                control={form.control}
                index={index}
                onRemove={() => groups.remove(index)}
              />
            ))}
            <Button
              type='button'
              variant='outline'
              onClick={() =>
                groups.append({
                  label: '',
                  icon: '',
                  iconColor: 'auto',
                  links: [],
                })
              }
            >
              <Plus aria-hidden='true' />
              {t('Add category')}
            </Button>
          </div>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
