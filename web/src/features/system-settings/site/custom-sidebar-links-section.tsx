import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Trash2 } from 'lucide-react'
import { Reorder } from 'motion/react'
import { useMemo, type ComponentProps } from 'react'
import { useFieldArray, useForm, useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { AutoGroupOrderItem } from '@/components/auto-group-order-item'
import { CustomSidebarIcon } from '@/components/custom-sidebar-icon'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { FieldLegend, FieldSet } from '@/components/ui/field'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { isHttpUrl } from '@/lib/content-format'
import {
  customSidebarGroupSchema,
  parseCustomSidebarConfig,
  serializeCustomSidebarGroups,
  sidebarIconPresets,
  type CustomSidebarLink,
  type SidebarIconColor,
} from '@/lib/custom-sidebar-links'

import {
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const schema = z.object({
  overviewTitle: z.string().trim(),
  groups: z.array(customSidebarGroupSchema),
})
type FormValues = z.infer<typeof schema>

function SidebarIconField(
  props: {
    value?: string
    onChange: (value: string) => void
    color?: SidebarIconColor
  } & Pick<
    ComponentProps<typeof Input>,
    'id' | 'aria-invalid' | 'aria-describedby'
  >
) {
  const { t } = useTranslation()
  const options = useMemo(
    () => [
      { value: '', label: t('No icon') },
      ...Object.entries(sidebarIconPresets).map(([value, preset]) => ({
        value,
        label: 'brand' in preset ? preset.brand : t(preset.labelKey),
        icon: <CustomSidebarIcon name={value} loading='lazy' />,
      })),
    ],
    [t]
  )
  return (
    <div className='grid min-w-0 gap-1.5'>
      <div className='flex min-w-0 items-center gap-2'>
        <div className='min-w-0 flex-1'>
          <Combobox
            id={props.id}
            aria-invalid={props['aria-invalid']}
            aria-describedby={props['aria-describedby']}
            value={props.value || ''}
            onValueChange={(value) => props.onChange(value || '')}
            options={options}
            allowCustomValue
            searchPlaceholder={t('Select an icon or enter an image URL')}
          />
        </div>
        {props.value && (
          <CustomSidebarIcon
            name={props.value}
            color={props.color}
            loading='lazy'
          />
        )}
      </div>
      <FormDescription className='text-xs'>
        {t('Choose a built-in icon or paste a custom image URL')}
      </FormDescription>
    </div>
  )
}

function SidebarIconColorField(
  props: {
    value?: SidebarIconColor
    icon?: string
    onChange: (value: string) => void
  } & Pick<
    ComponentProps<typeof Input>,
    'id' | 'aria-invalid' | 'aria-describedby'
  >
) {
  const { t } = useTranslation()
  const customImage = props.icon && isHttpUrl(props.icon)
  const color =
    props.value === 'original' && !customImage ? 'auto' : props.value
  return (
    <NativeSelect
      id={props.id}
      aria-invalid={props['aria-invalid']}
      aria-describedby={props['aria-describedby']}
      value={color ?? 'auto'}
      onChange={(event) => props.onChange(event.target.value)}
      className='w-full'
    >
      <NativeSelectOption value='auto'>{t('Follow theme')}</NativeSelectOption>
      {customImage && (
        <NativeSelectOption value='original'>
          {t('Original image')}
        </NativeSelectOption>
      )}
      <NativeSelectOption value='black'>{t('Black')}</NativeSelectOption>
      <NativeSelectOption value='white'>{t('White')}</NativeSelectOption>
    </NativeSelect>
  )
}

function linkDisplayLocation(
  sidebar: boolean,
  overview: boolean
): NonNullable<CustomSidebarLink['displayLocation']> {
  if (sidebar) return overview ? 'both' : 'sidebar'
  return overview ? 'overview' : 'none'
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
                  icon={category?.icon}
                  value={field.value}
                  onChange={field.onChange}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <Reorder.Group
        as='ol'
        axis='y'
        values={links.fields.map((link) => link.id)}
        onReorder={(ids) => {
          const target = ids.findIndex(
            (id, index) => id !== links.fields[index].id
          )
          if (target < 0) return
          links.move(
            links.fields.findIndex((link) => link.id === ids[target]),
            target
          )
        }}
        className='space-y-4'
      >
        {links.fields.map((link, index) => (
          <AutoGroupOrderItem
            key={link.id}
            value={link.id}
            group={category?.links[index]?.label || t('Button name')}
            index={index}
            count={links.fields.length}
            className='items-start rounded-md p-3'
            onMove={(from, direction) => {
              const to = from + (direction === 'up' ? -1 : 1)
              if (to >= 0 && to < links.fields.length) links.move(from, to)
            }}
            onRemove={() => links.remove(index)}
            editor={
              <SettingsFormGrid className='items-start sm:grid-cols-2'>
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
                  name={`groups.${props.index}.links.${index}.displayLocation`}
                  render={({ field }) => {
                    const location = field.value ?? 'sidebar'
                    const sidebar =
                      location === 'sidebar' || location === 'both'
                    const overview =
                      location === 'overview' || location === 'both'
                    return (
                      <FieldSet className='min-w-0 gap-0'>
                        <FieldLegend
                          variant='label'
                          className='mb-2 leading-none'
                        >
                          {t('Display location')}
                        </FieldLegend>
                        <div className='flex min-h-8 flex-wrap items-center gap-x-6 gap-y-3'>
                          <SettingsSwitchField
                            controlId={`${link.id}-sidebar`}
                            label={t('Sidebar')}
                            checked={sidebar}
                            onCheckedChange={(checked) =>
                              field.onChange(
                                linkDisplayLocation(checked, overview)
                              )
                            }
                            className='gap-3 py-0'
                          />
                          <SettingsSwitchField
                            controlId={`${link.id}-overview`}
                            label={t('Overview')}
                            checked={overview}
                            onCheckedChange={(checked) =>
                              field.onChange(
                                linkDisplayLocation(sidebar, checked)
                              )
                            }
                            className='gap-3 py-0'
                          />
                        </div>
                      </FieldSet>
                    )
                  }}
                />
                <FormField
                  control={props.control}
                  name={`groups.${props.index}.links.${index}.url`}
                  render={({ field }) => (
                    <FormItem className='sm:col-span-2'>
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
                      <FormLabel>{t('Sidebar icon')}</FormLabel>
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
                  name={`groups.${props.index}.links.${index}.overviewIcon`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Overview icon')}</FormLabel>
                      <FormControl>
                        <SidebarIconField
                          value={field.value}
                          onChange={field.onChange}
                          color='original'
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
                      <FormLabel>{t('Sidebar icon color')}</FormLabel>
                      <FormControl>
                        <SidebarIconColorField
                          icon={category?.links[index]?.icon}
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
                  className='self-end justify-self-end'
                  aria-label={t('Delete link')}
                  onClick={() => links.remove(index)}
                >
                  <Trash2 aria-hidden='true' />
                </Button>
              </SettingsFormGrid>
            }
          />
        ))}
      </Reorder.Group>
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          variant='outline'
          onClick={() =>
            links.append({
              label: '',
              url: '',
              icon: '',
              iconColor: 'auto',
              overviewIcon: '',
              displayLocation: 'sidebar',
            })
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

export function CustomSidebarLinksSection(props: { value: string }) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const initialValues = useMemo(
    () => parseCustomSidebarConfig(props.value),
    [props.value]
  )
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    // Keep optional icons independent of the original array indexes on reorder.
    defaultValues: { overviewTitle: '', groups: [] },
    values: initialValues,
    resetOptions: { keepDefaultValues: true },
  })
  const groups = useFieldArray({ control: form.control, name: 'groups' })
  const currentGroups = useWatch({ control: form.control, name: 'groups' })

  const onSubmit = (values: FormValues) => {
    const serialized = serializeCustomSidebarGroups(
      values.groups,
      values.overviewTitle
    )
    const initialSerialized = serializeCustomSidebarGroups(
      initialValues.groups,
      initialValues.overviewTitle
    )
    if (serialized === initialSerialized) return
    updateOption.mutate({ key: 'CustomSidebarLinks', value: serialized })
  }
  return (
    <SettingsSection title={t('Custom links')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            onReset={() =>
              form.reset(initialValues, { keepDefaultValues: true })
            }
            isSaving={updateOption.isPending}
            resetLabel='Reset'
            saveLabel='Save changes'
          />
          <FormField
            control={form.control}
            name='overviewTitle'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Overview panel title')}</FormLabel>
                <FormControl>
                  <Input {...field} placeholder={t('Custom links')} />
                </FormControl>
                <FormDescription className='text-xs'>
                  {t('Leave blank to use the default title in each language.')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className='space-y-4'>
            <Reorder.Group
              as='ol'
              axis='y'
              values={groups.fields.map((group) => group.id)}
              onReorder={(ids) => {
                const target = ids.findIndex(
                  (id, index) => id !== groups.fields[index].id
                )
                if (target < 0) return
                groups.move(
                  groups.fields.findIndex((group) => group.id === ids[target]),
                  target
                )
              }}
              className='space-y-4'
            >
              {groups.fields.map((group, index) => (
                <AutoGroupOrderItem
                  key={group.id}
                  value={group.id}
                  group={currentGroups[index]?.label || t('Category')}
                  index={index}
                  count={groups.fields.length}
                  className='items-start rounded-md'
                  onMove={(from, direction) => {
                    const to = from + (direction === 'up' ? -1 : 1)
                    if (to >= 0 && to < groups.fields.length) {
                      groups.move(from, to)
                    }
                  }}
                  onRemove={() => groups.remove(index)}
                  editor={
                    <SidebarCategoryFields
                      control={form.control}
                      index={index}
                      onRemove={() => groups.remove(index)}
                    />
                  }
                />
              ))}
            </Reorder.Group>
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
