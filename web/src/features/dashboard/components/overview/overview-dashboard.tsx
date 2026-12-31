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
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  CreditCard,
  FileText,
  KeyRound,
  ListChecks,
  RadioTower,
  ShieldCheck,
  TerminalSquare,
  Timer,
  type LucideIcon,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import {
  lazy,
  Suspense,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { NavGroup } from '@/components/layout/types'
import {
  CardStaggerContainer,
  CardStaggerItem,
} from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { fetchTokenKey, getApiKeys } from '@/features/keys/api'
import { API_KEY_STATUS } from '@/features/keys/constants'
import type { ApiKey } from '@/features/keys/types'
import { topupInfoOptions } from '@/features/wallet/api'
import { platformRewardGuideKey } from '@/features/wallet/constants'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useSidebarConfig } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { hasPermission } from '@/lib/admin-permissions'
import { getUserModels } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { readGuidePreference } from '@/lib/guide-storage'
import { handleServerError } from '@/lib/handle-server-error'
import { MOTION_TRANSITION } from '@/lib/motion'
import { getModuleAccessFromStatus } from '@/lib/nav-modules'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  useApiInfo,
  useDashboardContentVisibility,
} from '../../hooks/use-status-data'
import { useUptimeStatus } from '../../hooks/use-uptime-status'
import { useSetupGuidePreferences } from '../../lib/setup-guide-preferences'
import { AnnouncementsPanel } from './announcements-panel'
import { ApiInfoPanel } from './api-info-panel'
import { CustomLinksPanel } from './custom-links-panel'
import { FAQPanel } from './faq-panel'
import { OverviewLayout, type OverviewPanel } from './overview-layout'
import { PerformanceHealthPanel } from './performance-health-panel'
import { SummaryCards } from './summary-cards'
import { UptimePanel } from './uptime-panel'

type DashboardActionPath =
  | '/keys'
  | '/wallet'
  | '/playground'
  | '/channels'
  | '/usage-logs'
  | '/pricing'

const guideModules: NavGroup[] = [
  {
    title: 'Overview',
    items: ['/keys', '/wallet', '/playground', '/channels', '/usage-logs'].map(
      (url) => ({ title: url, url })
    ),
  },
]

interface StartStep {
  title: string
  description: string
  to: DashboardActionPath
  icon: LucideIcon
  completed: boolean
}

interface QuickAction {
  title: string
  description: string
  to: DashboardActionPath
  icon: LucideIcon
  adminOnly?: boolean
}

interface RequestExample {
  endpoint: string
  model: string
  keyName: string
  keyId?: number
  displayKey: string
  ready: boolean
  showCreateKey: boolean
}

interface HeroSignal {
  label: string
  value: string
  icon: LucideIcon
  tone: IconBadgeTone
}

function getCurrentOrigin(): string {
  if (typeof window === 'undefined') return ''
  return window.location.origin
}

function normalizeEndpoint(sourceUrl?: string): string {
  const fallback = `${getCurrentOrigin()}/v1/chat/completions`
  const trimmed = sourceUrl?.trim()
  if (!trimmed) return fallback

  const withoutTrailingSlash = trimmed.replace(/\/+$/, '')
  if (withoutTrailingSlash.endsWith('/v1/chat/completions')) {
    return withoutTrailingSlash
  }
  if (withoutTrailingSlash.endsWith('/v1')) {
    return `${withoutTrailingSlash}/chat/completions`
  }
  return `${withoutTrailingSlash}/v1/chat/completions`
}

function usePreferredKey(keys: ApiKey[] | undefined) {
  const getSnapshot = useCallback(() => {
    const now = Date.now()
    return keys?.find(
      (key) =>
        key.id > 0 &&
        key.status === API_KEY_STATUS.ENABLED &&
        (key.expired_time == null ||
          key.expired_time === -1 ||
          key.expired_time * 1000 > now) &&
        (key.unlimited_quota ||
          key.remain_quota == null ||
          key.remain_quota > 0)
    )
  }, [keys])

  const subscribe = useCallback(
    (onChange: () => void) => {
      let timer: number | undefined
      function scheduleExpiry() {
        const expiry = getSnapshot()?.expired_time
        if (!expiry || expiry <= 0) return
        // Browsers accept delays up to a signed 32-bit integer. Recheck longer
        // lifetimes without rerendering unless the selected key actually changes.
        const delay = Math.min(expiry * 1000 - Date.now(), 2_147_483_647)
        timer = window.setTimeout(() => {
          onChange()
          scheduleExpiry()
        }, delay)
      }
      scheduleExpiry()
      return () => window.clearTimeout(timer)
    },
    [getSnapshot]
  )

  return useSyncExternalStore(subscribe, getSnapshot, () => undefined)
}

function formatDisplayKey(key?: string): string {
  if (!key) return 'sk-...'
  if (key.length <= 14) return key
  return `${key.slice(0, 7)}...${key.slice(-4)}`
}

function buildCurlCommand(args: {
  endpoint: string
  apiKey: string
  model: string
}): string {
  return [
    `curl ${args.endpoint} \\`,
    '  -H "Content-Type: application/json" \\',
    `  -H "Authorization: Bearer ${args.apiKey}" \\`,
    `  -d '{"model":"${args.model}","messages":[{"role":"user","content":"Say hello in one sentence."}]}'`,
  ].join('\n')
}

function StartStepItem(props: {
  step: StartStep
  index: number
  isLast: boolean
}) {
  const Icon = props.step.icon
  const StatusIcon = props.step.completed ? Check : Circle

  return (
    <li className='@container/step relative flex items-center gap-2 pb-2.5 last:pb-0 sm:gap-3'>
      {!props.isLast && (
        <span
          className='bg-border absolute top-1/2 left-4 h-full w-px'
          aria-hidden='true'
        />
      )}
      <span
        className={cn(
          'bg-background relative z-10 flex size-8 shrink-0 items-center justify-center rounded-md border shadow-xs',
          props.step.completed && 'border-success/30 bg-success/10'
        )}
      >
        <StatusIcon
          className={props.step.completed ? 'text-success size-4' : 'size-4'}
          aria-hidden='true'
        />
      </span>

      <Link
        to={props.step.to}
        className='bg-background/70 hover:bg-muted/50 focus-visible:ring-ring flex min-w-0 flex-1 flex-col items-start justify-between gap-2 rounded-md border px-2 py-2.5 text-left shadow-xs transition-colors outline-none focus-visible:ring-2 @sm/step:flex-row @sm/step:items-center @sm/step:px-3'
      >
        <span className='flex min-w-0 items-start gap-2.5'>
          <span className='bg-muted mt-0.5 hidden size-7 shrink-0 items-center justify-center rounded-md @sm/step:flex'>
            <Icon className='size-3.5' aria-hidden='true' />
          </span>
          <span className='flex min-w-0 flex-col gap-0.5'>
            <span className='flex items-center gap-2 text-sm font-medium'>
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {props.index + 1}.
              </span>
              <span className='min-w-0 wrap-anywhere'>{props.step.title}</span>
            </span>
            <span className='text-muted-foreground text-xs wrap-anywhere'>
              {props.step.description}
            </span>
          </span>
        </span>
        <ArrowRight
          className='text-muted-foreground size-4 shrink-0 self-end @sm/step:self-center'
          aria-hidden='true'
        />
      </Link>
    </li>
  )
}

function RequestPreview(props: {
  example: RequestExample
  signals: HeroSignal[]
}) {
  const { t } = useTranslation()
  const shouldReduceMotion = useReducedMotion()
  const [isCopying, setIsCopying] = useState(false)
  const { copyToClipboard } = useCopyToClipboard({ notify: false })
  const previewCurl = buildCurlCommand({
    endpoint: props.example.endpoint,
    apiKey: props.example.displayKey,
    model: props.example.model,
  })
  const previewLines = previewCurl.split('\n')
  const handleCopyRequest = async () => {
    if (!props.example.ready || !props.example.keyId || isCopying) return

    setIsCopying(true)
    try {
      const result = await fetchTokenKey(props.example.keyId)
      const key = result.success && result.data?.key ? result.data.key : ''
      if (!key) {
        handleServerError(result, t('Failed to copy to clipboard'))
        return
      }

      const realCurl = buildCurlCommand({
        endpoint: props.example.endpoint,
        apiKey: `sk-${key}`,
        model: props.example.model,
      })
      const copied = await copyToClipboard(realCurl)
      if (copied) {
        toast.success(t('Copied to clipboard'))
      } else {
        toast.error(t('Failed to copy to clipboard'))
      }
    } catch (error) {
      handleServerError(error, t('Failed to copy to clipboard'))
    } finally {
      setIsCopying(false)
    }
  }

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }}
      animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, scale: 1 }}
      transition={MOTION_TRANSITION.slow}
      className='bg-background/75 relative overflow-hidden rounded-md border p-3 shadow-sm backdrop-blur'
    >
      {!shouldReduceMotion && (
        <motion.div
          className='via-foreground/30 pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent to-transparent'
          animate={{ x: ['-100%', '100%'] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
          aria-hidden='true'
        />
      )}

      <div className='flex items-center justify-between gap-3 border-b pb-3'>
        <div className='flex min-w-0 items-center gap-2'>
          <IconBadge tone='info' className='rounded-md'>
            <TerminalSquare />
          </IconBadge>
          <div className='min-w-0'>
            <div className='truncate text-sm font-medium'>
              {t('First API request')}
            </div>
            <div className='text-muted-foreground truncate text-xs'>
              {props.example.keyName}
            </div>
          </div>
        </div>
        {props.example.ready && (
          <Button
            variant='outline'
            size='sm'
            className='h-7 gap-1.5 px-2 text-xs'
            disabled={isCopying}
            onClick={handleCopyRequest}
            aria-label={t('Copy ready-to-run curl')}
          >
            <Copy data-icon='inline-start' />
            {isCopying ? t('Loading') : t('Copy')}
          </Button>
        )}
        {props.example.showCreateKey && (
          <Button size='sm' variant='outline' render={<Link to='/keys' />}>
            {t('Create API Key')}
          </Button>
        )}
      </div>

      {props.example.model && (
        <div className='bg-foreground/[0.035] my-3 rounded-md p-3 font-mono text-xs'>
          <div className='mb-2 flex items-center gap-1.5'>
            <span className='bg-destructive size-2 rounded-full' />
            <span className='bg-warning size-2 rounded-full' />
            <span className='bg-success size-2 rounded-full' />
          </div>
          <div className='flex flex-col gap-1 overflow-hidden'>
            {previewLines.map((line) => (
              <code
                key={line}
                className='text-muted-foreground truncate'
                title={line}
              >
                {line}
              </code>
            ))}
          </div>
        </div>
      )}

      <div className='mt-3 grid gap-2'>
        {props.signals.map((signal) => {
          const Icon = signal.icon

          return (
            <div
              key={signal.label}
              className='bg-muted/40 flex items-center justify-between gap-3 rounded-md px-3 py-2'
            >
              <span className='flex min-w-0 items-center gap-2'>
                <IconBadge tone={signal.tone} size='xs' className='rounded-md'>
                  <Icon />
                </IconBadge>
                <span className='truncate text-xs font-medium'>
                  {signal.label}
                </span>
              </span>
              <span className='text-muted-foreground max-w-1/2 text-right text-xs wrap-anywhere'>
                {signal.value}
              </span>
            </div>
          )
        })}
      </div>
    </motion.div>
  )
}

function QuickActionItem(props: { action: QuickAction }) {
  const Icon = props.action.icon

  return (
    <Button
      variant='outline'
      className='h-auto justify-start rounded-md px-3 py-3 text-left'
      render={<Link to={props.action.to} />}
    >
      <span className='bg-muted flex size-9 shrink-0 items-center justify-center rounded-md'>
        <Icon className='size-4' aria-hidden='true' />
      </span>
      <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <span className='truncate text-sm font-medium'>
          {props.action.title}
        </span>
        <span className='text-muted-foreground line-clamp-2 text-xs leading-relaxed'>
          {props.action.description}
        </span>
      </span>
    </Button>
  )
}

function CompactQuickAction(props: { action: QuickAction }) {
  const Icon = props.action.icon

  return (
    <Button
      variant='outline'
      size='sm'
      className='bg-background/70 h-8 min-w-24 gap-1.5 px-2.5'
      render={<Link to={props.action.to} />}
    >
      <Icon data-icon='inline-start' />
      <span>{props.action.title}</span>
    </Button>
  )
}

const LazyPlatformRewardGuide = lazy(() =>
  import('@/features/wallet/components/external-purchase-card').then((m) => ({
    default: m.PlatformRewardGuide,
  }))
)

// The one-time reward prompt is the only part of this page that needs wallet
// configuration. Keep the initial decision stable while the prompt is open.
function OverviewRewardGuide({ userId }: { userId: number }) {
  const [seen] = useState(
    () => !!readGuidePreference(platformRewardGuideKey(userId))
  )
  const { data } = useQuery(topupInfoOptions(seen ? undefined : userId))
  if (
    seen ||
    !data?.social_binding_rewards?.some((reward) => !reward.claimed)
  ) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <LazyPlatformRewardGuide userId={userId} info={data} />
    </Suspense>
  )
}

export function OverviewDashboard() {
  const { t } = useTranslation()
  const setupGuideId = useId()
  const setupGuideToggleRef = useRef<HTMLButtonElement>(null)
  const user = useAuthStore((state) => state.auth.user)
  const { status, loading: statusLoading, error: statusError } = useStatus()
  const modules = useSidebarConfig(guideModules)
  const paths = new Set(modules[0]?.items.map((item) => item.url))
  const keysVisible = paths.has('/keys')
  const walletVisible = paths.has('/wallet')
  const { items: apiInfoItems } = useApiInfo()
  const {
    apiInfo: showApiInfoPanel,
    announcements: showAnnouncementsPanel,
    faq: showFAQPanel,
    uptimeKuma: showUptimePanel,
    customLinkGroups,
    customLinkTitle,
  } = useDashboardContentVisibility()

  const guide = useSetupGuidePreferences(user?.id)

  const requestCount = Number(user?.request_count ?? 0)
  const remainQuota = Number(user?.quota ?? 0)
  const usedQuota = Number(user?.used_quota ?? 0)
  const isAdmin = Boolean(user?.role && user.role >= ROLE.ADMIN)

  const lookupKeys = Boolean(user?.id && guide.visible && keysVisible)

  const apiKeysQuery = useQuery({
    enabled: lookupKeys,
    queryKey: ['dashboard', 'overview', 'api-keys', user?.id],
    queryFn: async () => {
      const result = requireServerSuccess(await getApiKeys({ p: 1, size: 10 }))
      return result.success ? (result.data?.items ?? []) : []
    },
    staleTime: 60 * 1000,
  })

  const preferredKey = usePreferredKey(
    lookupKeys && !apiKeysQuery.isError ? apiKeysQuery.data : undefined
  )
  const allSteps = useMemo<StartStep[]>(
    () => [
      {
        title: t('Create API Key'),
        description: t('Create a key for your app or service'),
        to: '/keys',
        icon: KeyRound,
        completed: Boolean(preferredKey),
      },
      {
        title: t('Add credits'),
        description: t('Keep enough balance before production traffic'),
        to: '/wallet',
        icon: CreditCard,
        completed: remainQuota > 0 || usedQuota > 0,
      },
      {
        title: t('Send a request'),
        description: t('Verify routing with Playground or your client'),
        to: '/playground',
        icon: TerminalSquare,
        completed: requestCount > 0,
      },
    ],
    [preferredKey, remainQuota, requestCount, t, usedQuota]
  )

  const startSteps = allSteps.filter((step) => paths.has(step.to))
  const quickActions = useMemo<QuickAction[]>(
    () => [
      {
        title: t('API Keys'),
        description: t('Create a key for your app or service'),
        to: '/keys',
        icon: KeyRound,
      },
      {
        title: t('Channels'),
        description: t('Configure upstream providers and routing.'),
        to: '/channels',
        icon: RadioTower,
        adminOnly: true,
      },
      {
        title: t('Usage Logs'),
        description: t('Inspect requests, errors, and billing details'),
        to: '/usage-logs',
        icon: FileText,
      },
      {
        title: t('Pricing'),
        description: t('Review model rates before scaling traffic'),
        to: '/pricing',
        icon: BookOpen,
      },
    ],
    [t]
  )

  const visibleQuickActions = quickActions.filter((action) => {
    if (action.to === '/pricing') {
      return !!status && getModuleAccessFromStatus(status, 'pricing').enabled
    }
    if (!paths.has(action.to)) return false
    return (
      !action.adminOnly || (isAdmin && hasPermission(user, 'channel', 'read'))
    )
  })

  const completedStepCount = startSteps.filter((step) => step.completed).length
  const setupComplete = completedStepCount === startSteps.length
  const setupStatusReady =
    (!keysVisible || apiKeysQuery.isFetched) && Boolean(user)
  const setupGuideDismissed = !guide.visible
  const setupGuideExpanded =
    !setupGuideDismissed &&
    (guide.expanded ?? (setupStatusReady && !setupComplete))
  const previewVisible = setupGuideExpanded && lookupKeys
  const group = preferredKey?.group || user?.group
  const modelsQuery = useQuery({
    enabled: previewVisible && apiKeysQuery.isFetched,
    queryKey: ['dashboard', 'overview', 'user-models', user?.id, group],
    queryFn: async () => {
      const result = requireServerSuccess(await getUserModels(group))
      return result.success ? (result.data ?? []) : []
    },
    staleTime: 5 * 60 * 1000,
  })

  const limits = preferredKey?.model_limits_enabled
    ? new Set(preferredKey.model_limits?.split(',').map((name) => name.trim()))
    : null
  const model =
    !modelsQuery.isError &&
    modelsQuery.data?.find(
      (name) => name.trim() && (!limits || limits.has(name))
    )

  const uptime = useUptimeStatus(showUptimePanel && previewVisible)
  const monitors =
    showUptimePanel && !uptime.error
      ? (uptime.data?.flatMap((item) => item.monitors ?? []) ?? [])
      : []
  const online = monitors.filter((item) => item.status === 1).length
  let serviceStatus = t('Not configured')
  let serviceTone: IconBadgeTone = 'neutral'
  if (statusLoading || (showUptimePanel && uptime.isLoading)) {
    serviceStatus = t('Loading')
  } else if (statusError || (showUptimePanel && uptime.error)) {
    serviceStatus = t('Unknown')
  } else if (monitors.length) {
    serviceStatus = `${formatNumber(online)} / ${formatNumber(monitors.length)}`
    serviceTone = online === monitors.length ? 'success' : 'warning'
  }
  let keyStatus = preferredKey ? t('Secured') : t('Needs API key')
  if (apiKeysQuery.isLoading) keyStatus = t('Loading')
  if (apiKeysQuery.isError) keyStatus = t('Failed to load API keys')
  let modelStatus = model || t('No available models')
  if (modelsQuery.isPending) modelStatus = t('Loading')
  if (modelsQuery.isError) modelStatus = t('Failed to load models')

  const heroSignals: HeroSignal[] = [
    {
      label: t('Monitors online'),
      value: serviceStatus,
      icon: RadioTower,
      tone: serviceTone,
    },
    {
      label: t('Auth configured'),
      value: keyStatus,
      icon: ShieldCheck,
      tone: preferredKey ? 'success' : 'neutral',
    },
    {
      label: t('Model selected'),
      value: modelStatus,
      icon: Timer,
      tone: model ? 'chart-4' : 'neutral',
    },
  ]

  const requestExample: RequestExample = {
    endpoint: normalizeEndpoint(apiInfoItems[0]?.url),
    model: model || '',
    keyName: preferredKey?.name || t('First request example'),
    keyId: preferredKey?.id,
    displayKey: preferredKey
      ? formatDisplayKey(`sk-${preferredKey.key}`)
      : 'sk-...',
    ready: Boolean(preferredKey?.id && model),
    showCreateKey: apiKeysQuery.isSuccess && !preferredKey,
  }

  const handleSetupGuideToggle = () => {
    const nextExpanded = !setupGuideExpanded
    guide.setExpanded(nextExpanded)
    if (!nextExpanded && setupComplete) {
      setupGuideToggleRef.current?.focus()
    }
  }
  const handleNeverShowSetupGuide = () => {
    guide.setVisible(false)
  }

  const guideActions = setupStatusReady &&
    setupComplete &&
    !setupGuideDismissed && (
      <Button
        ref={setupGuideToggleRef}
        variant='ghost'
        size='sm'
        className='text-muted-foreground hover:text-foreground h-auto min-h-7 max-w-[60vw] whitespace-normal'
        aria-expanded={setupGuideExpanded}
        aria-controls={setupGuideId}
        onClick={handleSetupGuideToggle}
      >
        {t('Setup guide')}
      </Button>
    )
  const setupGuide = (
    <>
      <div id={setupGuideId} hidden={!setupGuideExpanded}>
        {setupGuideExpanded && (
          <CardStaggerContainer
            className={cn(
              'grid items-stretch gap-4',
              visibleQuickActions.length > 0 &&
                'xl:grid-cols-[minmax(0,1fr)_22rem]'
            )}
          >
            <CardStaggerItem className='bg-card h-full overflow-hidden rounded-md border shadow-[var(--surface-shadow)]'>
              <div className='relative h-full overflow-hidden p-4 sm:p-5'>
                <div
                  className={cn(
                    'relative grid gap-5',
                    keysVisible && 'lg:grid-cols-[minmax(0,1fr)_21rem]'
                  )}
                >
                  <div className='flex min-w-0 flex-col gap-5'>
                    <div className='flex flex-wrap items-start justify-between gap-3'>
                      <div className='flex max-w-2xl flex-col gap-1'>
                        <div className='text-muted-foreground flex items-center gap-2 text-xs font-medium tracking-wider uppercase'>
                          <ListChecks className='size-3.5' aria-hidden='true' />
                          {t('Get started')}
                        </div>
                        <h3 className='text-xl font-semibold tracking-tight sm:text-2xl'>
                          {t('Build on your API gateway in minutes')}
                        </h3>
                        <p className='text-muted-foreground max-w-xl text-sm leading-relaxed'>
                          {t(
                            'A focused home for keys, balance, routing, and service health.'
                          )}
                        </p>
                      </div>
                      <div className='flex flex-wrap items-center gap-2'>
                        <Button
                          variant='outline'
                          size='sm'
                          aria-expanded={setupGuideExpanded}
                          aria-controls={setupGuideId}
                          onClick={handleSetupGuideToggle}
                        >
                          <ChevronUp data-icon='inline-start' />
                          {t('Hide setup guide')}
                        </Button>

                        <Button
                          variant='ghost'
                          size='sm'
                          onClick={handleNeverShowSetupGuide}
                        >
                          {t('Never show again')}
                        </Button>
                      </div>
                    </div>

                    <ol className='bg-background/45 rounded-md border p-2 backdrop-blur'>
                      {startSteps.map((step, index) => (
                        <StartStepItem
                          key={step.title}
                          step={step}
                          index={index}
                          isLast={index === startSteps.length - 1}
                        />
                      ))}
                    </ol>
                  </div>

                  {keysVisible && (
                    <RequestPreview
                      example={requestExample}
                      signals={heroSignals}
                    />
                  )}
                </div>
              </div>
            </CardStaggerItem>

            {visibleQuickActions.length > 0 && (
              <CardStaggerItem className='bg-card h-full rounded-md border p-4 shadow-[var(--surface-shadow)] sm:p-5'>
                <div className='flex h-full flex-col gap-4'>
                  <div className='flex flex-col gap-1'>
                    <div className='text-muted-foreground text-xs font-medium tracking-wider uppercase'>
                      {t('Recommended actions')}
                    </div>
                    <h3 className='text-lg font-semibold tracking-tight'>
                      {t('Keep the platform ready')}
                    </h3>
                  </div>
                  <div className='grid gap-2'>
                    {visibleQuickActions.map((action) => (
                      <QuickActionItem key={action.title} action={action} />
                    ))}
                  </div>
                </div>
              </CardStaggerItem>
            )}
          </CardStaggerContainer>
        )}
      </div>
      {!setupGuideDismissed && !setupGuideExpanded && !setupComplete && (
        <CardStaggerContainer>
          <CardStaggerItem className='bg-card overflow-hidden rounded-md border shadow-[var(--surface-shadow)]'>
            <div className='relative overflow-hidden px-4 py-3 sm:px-5'>
              <div className='relative flex flex-wrap items-center justify-between gap-3'>
                <div className='flex min-w-0 items-center gap-3'>
                  <span className='bg-background/70 flex size-9 shrink-0 items-center justify-center rounded-md border shadow-xs'>
                    <Check className='text-success size-4' aria-hidden='true' />
                  </span>
                  <div className='min-w-0'>
                    <div className='flex items-center gap-2'>
                      <h3 className='truncate text-sm font-semibold'>
                        {t('Setup guide')}
                      </h3>
                      <span className='text-muted-foreground bg-background/60 rounded-md border px-2 py-0.5 text-xs'>
                        {t('Setup progress: {{completed}}/{{total}}', {
                          completed: completedStepCount,
                          total: startSteps.length,
                        })}
                      </span>
                    </div>
                    <p className='text-muted-foreground line-clamp-1 text-xs'>
                      {t('Setup guide is collapsed. Expand it anytime.')}
                    </p>
                  </div>
                </div>

                <div className='flex flex-wrap items-center gap-2'>
                  {visibleQuickActions.map((action) => (
                    <CompactQuickAction key={action.title} action={action} />
                  ))}
                  <Button
                    variant='outline'
                    size='sm'
                    className='bg-background/70 h-8 min-w-28'
                    aria-expanded={setupGuideExpanded}
                    aria-controls={setupGuideId}
                    onClick={handleSetupGuideToggle}
                  >
                    <ChevronDown data-icon='inline-start' />
                    {t('Show setup guide')}
                  </Button>
                </div>
              </div>
            </div>
          </CardStaggerItem>
        </CardStaggerContainer>
      )}
    </>
  )
  const panels: OverviewPanel[] = [
    {
      id: 'summary',
      title: t('Usage at a glance'),
      width: 'fixed',
      content: <SummaryCards />,
    },
    {
      id: 'guide',
      title: t('Setup guide'),
      width: 'fixed',
      content: setupGuide,
      collapsed: setupComplete && !setupGuideExpanded,
    },
  ]
  if (isAdmin) {
    panels.push({
      id: 'performance',
      title: t('Performance health'),
      width: 'full',
      content: <PerformanceHealthPanel />,
    })
  }
  if (showApiInfoPanel) {
    panels.push({ id: 'api', title: t('API Info'), content: <ApiInfoPanel /> })
  }
  if (showAnnouncementsPanel) {
    panels.push({
      id: 'announcements',
      title: t('Announcements'),
      content: <AnnouncementsPanel />,
    })
  }
  if (showFAQPanel) {
    panels.push({ id: 'faq', title: t('FAQ'), content: <FAQPanel /> })
  }
  if (showUptimePanel) {
    panels.push({ id: 'uptime', title: t('Uptime'), content: <UptimePanel /> })
  }
  if (customLinkGroups.length > 0) {
    panels.push({
      id: 'links',
      title: customLinkTitle,
      content: (
        <CustomLinksPanel groups={customLinkGroups} title={customLinkTitle} />
      ),
    })
  }

  return (
    <>
      <OverviewLayout
        key={user?.id}
        userId={user?.id ?? 0}
        panels={panels}
        actions={guideActions}
        guideVisible={guide.visible}
        setGuideVisible={guide.setVisible}
      />
      {walletVisible && !!user?.id && (
        <OverviewRewardGuide
          key={platformRewardGuideKey(user.id)}
          userId={user.id}
        />
      )}
    </>
  )
}
