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
import { useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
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
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { parseQuotaFromDollars, quotaUnitsToDollars } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { useSystemConfigStore } from '@/stores/system-config-store'

import emailTemplateCatalog from '../../../../../common/email_templates.json'
import {
  SettingsControlChildren,
  SettingsControlGroup,
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import {
  createEmailSchema,
  parseResendSender,
  parseEmailBranding,
  type EmailBrandingValues,
  type EmailFormValues,
} from './email-settings-schema'

type EmailSettingsSectionProps = {
  defaultValues: Omit<
    EmailFormValues,
    'ResendSenderName' | 'EmailTemplates' | 'EmailBranding'
  > & {
    EmailTemplates?: string
    EmailBranding?: string
  }
}

type SmtpSecurityMode = 'none' | 'ssl_tls' | 'starttls'

type EmailTemplateDraft = { subject: string; body: string }

const emailTemplatePresets = emailTemplateCatalog.presets

const previewVariables: Record<string, string> = {
  SystemName: 'New API',
  Code: '123456',
  Minutes: '10',
  Link: '#reset',
  Event: '您的帳戶安全設定已變更。',
  Intro: '請驗證此電子郵件地址，以完成帳戶綁定或變更。',
}

function parseEmailTemplates(raw: string): Record<string, EmailTemplateDraft> {
  try {
    const parsed = JSON.parse(raw) as Record<string, EmailTemplateDraft>
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, value]) =>
          typeof value?.subject === 'string' && typeof value?.body === 'string'
      )
    )
  } catch {
    return {}
  }
}

function renderEmailPreview(source: string, systemName: string) {
  return source.replaceAll(
    /{{\.([A-Za-z][A-Za-z0-9]*)}}/g,
    (token, name: string) =>
      name === 'SystemName' ? systemName : (previewVariables[name] ?? token)
  )
}

function escapeEmailPreview(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function renderEmailBrandingMarkup(
  source: string[],
  variables: Record<string, string>
) {
  return source
    .join('\n')
    .replaceAll(
      /{{if \.([A-Za-z]+)}}([\s\S]*?){{end}}/g,
      (_, name: string, content: string) => (variables[name] ? content : '')
    )
    .replaceAll(
      /{{\.([A-Za-z]+)}}/g,
      (token, name: string) => variables[name] ?? token
    )
}

function renderEmailTemplatePreview(
  subject: string,
  body: string,
  systemName: string,
  branding: EmailBrandingValues,
  siteLogo: string
) {
  const renderedBody = renderEmailPreview(body, escapeEmailPreview(systemName))
  const logoURL = branding.logo_url || siteLogo
  const variables: Record<string, string> = {
    SystemName: escapeEmailPreview(systemName),
    Title: escapeEmailPreview(renderEmailPreview(subject, systemName)),
    Body: renderedBody,
    LogoURL: /^(?:https?:\/\/|\/[^/])/.test(logoURL)
      ? escapeEmailPreview(logoURL)
      : '',
    CompanyName: escapeEmailPreview(branding.company_name || systemName),
    SupportEmail: escapeEmailPreview(branding.support_email),
    BusinessStatement: escapeEmailPreview(
      branding.business_statement || emailTemplateCatalog.businessStatement
    ),
  }
  variables.Header = renderEmailBrandingMarkup(
    emailTemplateCatalog.header,
    variables
  )
  variables.Footer = renderEmailBrandingMarkup(
    emailTemplateCatalog.footer,
    variables
  )
  const fullDocument = /^\s*(?:<!doctype html|<html(?:\s|>))/i.test(body)
  let document = renderEmailBrandingMarkup(
    emailTemplateCatalog.layout,
    variables
  )
  if (fullDocument) {
    document = renderedBody
      .replace(
        /<body\b[^>]*>/i,
        (opening) =>
          `${opening}<table role="presentation" width="100%">${
            variables.Header
          }</table>`
      )
      .replace(
        /<\/body\s*>/i,
        () =>
          `<table role="presentation" width="100%">${
            variables.Footer
          }</table></body>`
      )
  }
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer">`
  if (/<head[^>]*>/i.test(document)) {
    return document.replace(/<head[^>]*>/i, (head) => head + policy)
  }
  return policy + document
}

function getSmtpSecurityMode(values: {
  SMTPSSLEnabled: boolean
  SMTPStartTLSEnabled: boolean
}): SmtpSecurityMode {
  if (values.SMTPSSLEnabled) return 'ssl_tls'
  if (values.SMTPStartTLSEnabled) return 'starttls'
  return 'none'
}

export function EmailSettingsSection({
  defaultValues,
}: EmailSettingsSectionProps) {
  const { t } = useTranslation()
  const systemName = useSystemConfigStore((state) => state.config.systemName)
  const siteLogo = useSystemConfigStore((state) => state.config.logo)
  const updateOption = useUpdateOption()
  const emailSchema = createEmailSchema(t)
  const initialValues = useMemo(
    () => ({
      ...defaultValues,
      EmailTemplates: defaultValues.EmailTemplates || '{}',
      EmailBranding: defaultValues.EmailBranding || '{}',
      ...parseResendSender(defaultValues.ResendFrom),
      QuotaRemindThreshold: String(
        quotaUnitsToDollars(Number(defaultValues.QuotaRemindThreshold) || 0)
      ),
    }),
    [defaultValues]
  )

  const form = useForm<EmailFormValues>({
    resolver: zodResolver(emailSchema),
    defaultValues: initialValues,
  })

  const [provider, smtpSSL, smtpStartTLS, quotaRemindEnabled] = useWatch({
    control: form.control,
    name: [
      'EmailProvider',
      'SMTPSSLEnabled',
      'SMTPStartTLSEnabled',
      'QuotaRemindEnabled',
    ],
  })
  const [templateKind, setTemplateKind] =
    useState<keyof typeof emailTemplatePresets>('verification')
  const templateValue = useWatch({
    control: form.control,
    name: 'EmailTemplates',
  })
  const templates = useMemo(
    () => parseEmailTemplates(templateValue),
    [templateValue]
  )
  const preset = emailTemplatePresets[templateKind]
  const templateDraft = templates[templateKind] ?? {
    subject: preset.subject,
    body: preset.body,
  }
  const updateTemplateDraft = (draft: EmailTemplateDraft) => {
    form.setValue(
      'EmailTemplates',
      JSON.stringify({ ...templates, [templateKind]: draft }),
      { shouldDirty: true }
    )
  }
  const brandingValue = useWatch({
    control: form.control,
    name: 'EmailBranding',
  })
  const branding = useMemo(
    () => parseEmailBranding(brandingValue),
    [brandingValue]
  )
  const tokensOnly = getCurrencyDisplay().meta.kind === 'tokens'
  const isSaving = form.formState.isSubmitting || updateOption.isPending
  useResetForm(form, isSaving ? undefined : initialValues)

  const onSubmit = async (values: EmailFormValues) => {
    const securityMode = getSmtpSecurityMode(values)
    const sanitized = {
      SMTPServer: values.SMTPServer.trim(),
      SMTPPort: values.SMTPPort.trim(),
      SMTPAccount: values.SMTPAccount.trim(),
      SMTPFrom: values.SMTPFrom.trim(),
      SMTPToken: values.SMTPToken.trim(),
      SMTPSSLEnabled: securityMode === 'ssl_tls',
      SMTPStartTLSEnabled: securityMode === 'starttls',
      SMTPInsecureSkipVerify: values.SMTPInsecureSkipVerify,
      SMTPForceAuthLogin: values.SMTPForceAuthLogin,
    }

    const initial = {
      SMTPServer: defaultValues.SMTPServer.trim(),
      SMTPPort: defaultValues.SMTPPort.trim(),
      SMTPAccount: defaultValues.SMTPAccount.trim(),
      SMTPFrom: defaultValues.SMTPFrom.trim(),
      SMTPToken: defaultValues.SMTPToken.trim(),
      SMTPSSLEnabled: defaultValues.SMTPSSLEnabled,
      SMTPStartTLSEnabled: defaultValues.SMTPStartTLSEnabled,
      SMTPInsecureSkipVerify: defaultValues.SMTPInsecureSkipVerify,
      SMTPForceAuthLogin: defaultValues.SMTPForceAuthLogin,
    }

    const updates: Array<{ key: string; value: string | boolean }> = []
    if (values.EmailBranding !== initialValues.EmailBranding) {
      updates.push({ key: 'EmailBranding', value: values.EmailBranding })
    }
    if (values.EmailTemplates !== initialValues.EmailTemplates) {
      updates.push({ key: 'EmailTemplates', value: values.EmailTemplates })
    }

    if (values.EmailProvider === 'resend') {
      const from = values.ResendFrom.trim()
      const name = values.ResendSenderName.trim()
      if (
        from !== initialValues.ResendFrom ||
        name !== initialValues.ResendSenderName
      ) {
        // Quote display names so commas, quotes and angle brackets stay text,
        // not mailbox syntax. The server also validates the combined address.
        const escapedName = name.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
        const sender = name ? `"${escapedName}" <${from}>` : from
        updates.push({ key: 'ResendFrom', value: sender })
      }
      const key = values.ResendApiKey.trim()
      if (key) updates.push({ key: 'ResendApiKey', value: key })
    } else {
      if (sanitized.SMTPServer !== initial.SMTPServer) {
        updates.push({ key: 'SMTPServer', value: sanitized.SMTPServer })
      }

      if (sanitized.SMTPPort !== initial.SMTPPort) {
        updates.push({ key: 'SMTPPort', value: sanitized.SMTPPort })
      }

      if (sanitized.SMTPAccount !== initial.SMTPAccount) {
        updates.push({ key: 'SMTPAccount', value: sanitized.SMTPAccount })
      }

      if (sanitized.SMTPFrom !== initial.SMTPFrom) {
        updates.push({ key: 'SMTPFrom', value: sanitized.SMTPFrom })
      }

      if (sanitized.SMTPToken && sanitized.SMTPToken !== initial.SMTPToken) {
        updates.push({ key: 'SMTPToken', value: sanitized.SMTPToken })
      }

      if (sanitized.SMTPSSLEnabled !== initial.SMTPSSLEnabled) {
        updates.push({
          key: 'SMTPSSLEnabled',
          value: sanitized.SMTPSSLEnabled,
        })
      }

      if (sanitized.SMTPStartTLSEnabled !== initial.SMTPStartTLSEnabled) {
        updates.push({
          key: 'SMTPStartTLSEnabled',
          value: sanitized.SMTPStartTLSEnabled,
        })
      }

      if (sanitized.SMTPInsecureSkipVerify !== initial.SMTPInsecureSkipVerify) {
        updates.push({
          key: 'SMTPInsecureSkipVerify',
          value: sanitized.SMTPInsecureSkipVerify,
        })
      }

      if (sanitized.SMTPForceAuthLogin !== initial.SMTPForceAuthLogin) {
        updates.push({
          key: 'SMTPForceAuthLogin',
          value: sanitized.SMTPForceAuthLogin,
        })
      }
    }

    if (values.QuotaRemindEnabled !== defaultValues.QuotaRemindEnabled) {
      updates.push({
        key: 'QuotaRemindEnabled',
        value: values.QuotaRemindEnabled,
      })
    }

    const threshold = values.QuotaRemindThreshold.trim()
    if (threshold !== initialValues.QuotaRemindThreshold) {
      updates.push({
        key: 'QuotaRemindThreshold',
        value: String(parseQuotaFromDollars(Number(threshold || 0))),
      })
    }

    // Save credentials first. A failed configuration write must not activate
    // the new provider; only the final selector write changes delivery.
    if (values.EmailProvider !== defaultValues.EmailProvider) {
      updates.push({ key: 'EmailProvider', value: values.EmailProvider })
    }

    try {
      for (const update of updates) {
        await updateOption.mutateAsync(update)
        if (update.key === 'ResendApiKey') {
          form.setValue('ResendKeyConfigured', true)
        }
      }
      form.setValue('ResendApiKey', '')
    } catch (error) {
      handleServerError(error)
    }
  }

  return (
    <SettingsSection title={t('Email & Notifications')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)} autoComplete='off'>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={isSaving}
          />
          <FormField
            control={form.control}
            name='EmailProvider'
            render={({ field }) => (
              <FormItem data-settings-form-span='full'>
                <FormLabel>{t('Email sending method')}</FormLabel>
                <FormControl>
                  <RadioGroup
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isSaving}
                    className='grid-cols-1 gap-3 sm:grid-cols-2'
                  >
                    <Label
                      className='flex cursor-pointer items-center gap-3 rounded-lg border p-4'
                      htmlFor='email-provider-smtp'
                    >
                      <RadioGroupItem value='smtp' id='email-provider-smtp' />
                      SMTP
                    </Label>
                    <Label
                      className='flex cursor-pointer items-center gap-3 rounded-lg border p-4'
                      htmlFor='email-provider-resend'
                    >
                      <RadioGroupItem
                        value='resend'
                        id='email-provider-resend'
                      />
                      Resend API
                    </Label>
                  </RadioGroup>
                </FormControl>
                <FormDescription>
                  {t(
                    'Only the selected method sends email. The other method keeps its settings.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='EmailBranding'
            render={({ field }) => (
              <FormItem
                data-settings-form-span='full'
                className='space-y-4 rounded-lg border p-4'
              >
                <FormLabel>{t('Email branding')}</FormLabel>
                <FormDescription>
                  {t(
                    'All email templates share this logo and business footer. Leave fields blank to use the website identity and default statement.'
                  )}
                </FormDescription>
                <div className='grid gap-4 sm:grid-cols-2'>
                  {(
                    [
                      ['logo_url', 'Email logo URL', 2048],
                      ['company_name', 'Business name', 200],
                      ['support_email', 'Support email address', 254],
                    ] as const
                  ).map(([key, label, limit]) => (
                    <div key={key} className='space-y-2'>
                      <Label htmlFor={key}>{t(label)}</Label>
                      <Input
                        id={key}
                        value={branding[key]}
                        maxLength={limit}
                        disabled={isSaving}
                        onChange={(event) =>
                          field.onChange(
                            JSON.stringify({
                              ...branding,
                              [key]: event.target.value,
                            })
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='email-business-statement'>
                    {t('Business statement')}
                  </Label>
                  <Textarea
                    id='email-business-statement'
                    value={branding.business_statement}
                    maxLength={4000}
                    disabled={isSaving}
                    placeholder={emailTemplateCatalog.businessStatement}
                    onChange={(event) =>
                      field.onChange(
                        JSON.stringify({
                          ...branding,
                          business_statement: event.target.value,
                        })
                      )
                    }
                  />
                </div>
                <p className='text-muted-foreground text-sm'>
                  {t(
                    'Inbox sender avatars are controlled by the recipient mail service. Set the sender account photo or configure BIMI with your domain provider. The email logo appears inside the message.'
                  )}
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
          <div
            data-settings-form-span='full'
            className='space-y-4 rounded-lg border p-4'
          >
            <div>
              <h3 className='font-medium'>{t('Email templates')}</h3>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Edit a common template and preview it with sample variables.'
                )}
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={isSaving}
              onClick={() =>
                form.setValue(
                  'EmailTemplates',
                  JSON.stringify(
                    Object.fromEntries(
                      Object.entries(emailTemplatePresets).map(
                        ([kind, template]) => [
                          kind,
                          { subject: template.subject, body: template.body },
                        ]
                      )
                    )
                  ),
                  { shouldDirty: true }
                )
              }
            >
              {t('Apply Traditional Chinese templates')}
            </Button>
            <Select
              value={templateKind}
              disabled={isSaving}
              onValueChange={(value) => {
                if (value) setTemplateKind(value)
              }}
            >
              <SelectTrigger aria-label={t('Email template')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='verification'>
                  {t('Verification')}
                </SelectItem>
                <SelectItem value='password_reset'>
                  {t('Password reset')}
                </SelectItem>
                <SelectItem value='security_notice'>
                  {t('Security notice')}
                </SelectItem>
                <SelectItem value='email_binding'>
                  {t('Email binding')}
                </SelectItem>
                <SelectItem value='general_notice'>{t('General')}</SelectItem>
              </SelectContent>
            </Select>
            <Input
              disabled={isSaving}
              maxLength={500}
              value={templateDraft.subject}
              onChange={(event) =>
                updateTemplateDraft({
                  ...templateDraft,
                  subject: event.target.value,
                })
              }
              placeholder={t('Subject template')}
              aria-label={t('Subject template')}
            />
            <Textarea
              disabled={isSaving}
              maxLength={20000}
              value={templateDraft.body}
              onChange={(event) =>
                updateTemplateDraft({
                  ...templateDraft,
                  body: event.target.value,
                })
              }
              className='min-h-32 font-mono text-sm'
              placeholder={t('HTML body template')}
              aria-label={t('HTML body template')}
            />
            {templates[templateKind] && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={isSaving}
                onClick={() => {
                  const nextTemplates = { ...templates }
                  delete nextTemplates[templateKind]
                  form.setValue(
                    'EmailTemplates',
                    JSON.stringify(nextTemplates),
                    { shouldDirty: true }
                  )
                }}
              >
                {t('Reset to default')}
              </Button>
            )}
            <p className='text-muted-foreground text-xs'>
              {t('Variables')}{' '}
              {preset.variables.map((variable) => (
                <code key={variable} className='me-2'>
                  {`{{.${variable}}}`}
                </code>
              ))}
            </p>
            <p className='text-sm wrap-anywhere'>
              {renderEmailPreview(templateDraft.subject, systemName)}
            </p>
            <iframe
              title={t('Email template preview')}
              sandbox=''
              referrerPolicy='no-referrer'
              srcDoc={renderEmailTemplatePreview(
                templateDraft.subject,
                templateDraft.body,
                systemName,
                branding,
                siteLogo
              )}
              className='bg-muted/40 h-[560px] max-h-[70vh] w-full rounded-md border'
            />
          </div>
          {provider === 'resend' ? (
            <>
              <FormField
                control={form.control}
                name='ResendFrom'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Sender email address')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        autoComplete='off'
                        disabled={isSaving}
                        type='email'
                        placeholder='noreply@example.com'
                      />
                    </FormControl>
                    <FormDescription>
                      {t('The domain must be verified in Resend')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='ResendSenderName'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Sender name')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        autoComplete='off'
                        disabled={isSaving}
                        placeholder='New API'
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'The name recipients see. Leave blank to use the site name.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='ResendApiKey'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Resend API key')}</FormLabel>
                    <FormControl>
                      <PasswordInput
                        {...field}
                        autoComplete='new-password'
                        disabled={isSaving}
                        placeholder={t('Enter new token to update')}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Leave blank to keep the existing key')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </>
          ) : (
            <>
              <FormField
                control={form.control}
                name='SMTPServer'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('SMTP Host')}</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        placeholder={t('smtp.example.com')}
                        {...field}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Hostname or IP of your SMTP provider')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className='grid gap-6 md:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='SMTPPort'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Port')}</FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          type='number'
                          placeholder='587'
                          {...field}
                          onChange={(event) =>
                            field.onChange(event.target.value)
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t('Common ports include 25, 465, and 587')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormItem>
                  <FormLabel>{t('SMTP encryption')}</FormLabel>
                  <FormControl>
                    <RadioGroup
                      value={getSmtpSecurityMode({
                        SMTPSSLEnabled: smtpSSL,
                        SMTPStartTLSEnabled: smtpStartTLS,
                      })}
                      onValueChange={(value) => {
                        const mode = value as SmtpSecurityMode
                        form.setValue('SMTPSSLEnabled', mode === 'ssl_tls', {
                          shouldDirty: true,
                        })
                        form.setValue(
                          'SMTPStartTLSEnabled',
                          mode === 'starttls',
                          {
                            shouldDirty: true,
                          }
                        )
                      }}
                      className='gap-3'
                    >
                      <div className='flex items-center gap-2'>
                        <RadioGroupItem value='none' id='smtp-security-none' />
                        <Label
                          htmlFor='smtp-security-none'
                          className='cursor-pointer font-normal'
                        >
                          {t('No encryption')}
                        </Label>
                      </div>
                      <div className='flex items-center gap-2'>
                        <RadioGroupItem
                          value='ssl_tls'
                          id='smtp-security-ssl-tls'
                        />
                        <Label
                          htmlFor='smtp-security-ssl-tls'
                          className='cursor-pointer font-normal'
                        >
                          {t('SSL/TLS')}
                        </Label>
                      </div>
                      <div className='flex items-center gap-2'>
                        <RadioGroupItem
                          value='starttls'
                          id='smtp-security-starttls'
                        />
                        <Label
                          htmlFor='smtp-security-starttls'
                          className='cursor-pointer font-normal'
                        >
                          {t('STARTTLS')}
                        </Label>
                      </div>
                    </RadioGroup>
                  </FormControl>
                  <FormDescription>
                    {t('Choose one SMTP transport security mode')}
                  </FormDescription>
                </FormItem>

                <FormField
                  control={form.control}
                  name='SMTPInsecureSkipVerify'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Skip SMTP TLS certificate verification')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Allow self-signed or hostname-mismatched SMTP certificates'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMTPForceAuthLogin'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Force AUTH LOGIN')}</FormLabel>
                        <FormDescription>
                          {t(
                            'Force SMTP authentication using AUTH LOGIN method'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name='SMTPAccount'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Username')}</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        placeholder={t('noreply@example.com')}
                        {...field}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Account used when authenticating with the SMTP server'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='SMTPFrom'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('From Address')}</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        placeholder={t('New API &lt;noreply@example.com&gt;')}
                        {...field}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Display name and email used in outgoing messages')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='SMTPToken'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Password / Access Token')}</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        type='password'
                        placeholder={t('Enter new token to update')}
                        {...field}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Leave blank to keep the existing credential')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </>
          )}
          <SettingsControlGroup>
            <FormField
              control={form.control}
              name='QuotaRemindEnabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Low balance reminder')}</FormLabel>
                    <FormDescription>
                      {t(
                        'Remind users through their chosen notification method when their balance drops below the threshold'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </SettingsSwitchItem>
              )}
            />

            {quotaRemindEnabled && (
              <SettingsControlChildren>
                <FormField
                  control={form.control}
                  name='QuotaRemindThreshold'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t('Default reminder threshold')} ({getCurrencyLabel()})
                      </FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          type='number'
                          min={0}
                          step={tokensOnly ? 1 : 0.000001}
                          {...field}
                          onChange={(event) =>
                            field.onChange(event.target.value)
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </SettingsControlChildren>
            )}
          </SettingsControlGroup>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
