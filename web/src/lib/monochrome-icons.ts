import {
  Activity,
  BookOpen,
  Download,
  Fingerprint,
  House,
  KeyRound,
  LockKeyhole,
  LogIn,
  Mail,
  Megaphone,
  MessageCircle,
  ShieldCheck,
  Store,
  UserRound,
  UserRoundPlus,
  Users,
} from 'lucide-react'
import {
  siAlipay,
  siBluesky,
  siDiscord,
  siFacebook,
  siGithub,
  siGitlab,
  siGoogledrive,
  siInstagram,
  siLine,
  siLinkedin,
  siMessenger,
  siNotion,
  siTencentqq,
  siReddit,
  siSlack,
  siStripe,
  siTelegram,
  siThreads,
  siTiktok,
  siTwitch,
  siWechat,
  siWhatsapp,
  siX,
  siYoutube,
} from 'simple-icons'

// Keep names stable for saved settings. Import just the icons available to administrators.
export const monochromeIcons = {
  login: LogIn,
  register: UserRoundPlus,
  forgot: KeyRound,
  user: UserRound,
  lock: LockKeyhole,
  security: ShieldCheck,
  passkey: Fingerprint,
  email: Mail,
  home: House,
  docs: BookOpen,
  announcements: Megaphone,
  community: Users,
  chat: MessageCircle,
  download: Download,
  store: Store,
  status: Activity,
}

export const accountIconOptions = {
  login: 'Sign in',
  register: 'Sign up',
  forgot: 'Key',
  user: 'User',
  lock: 'Password',
  security: 'Security',
  passkey: 'Passkey',
  email: 'Email',
} as const satisfies Partial<Record<keyof typeof monochromeIcons, string>>

export const accountIconFields = {
  login: 'SignInIcon',
  register: 'SignUpIcon',
  forgot: 'ForgotPasswordIcon',
} as const

export type AccountPage = keyof typeof accountIconFields

export function isAccountIcon(
  name: unknown
): name is keyof typeof accountIconOptions {
  return typeof name === 'string' && Object.hasOwn(accountIconOptions, name)
}

// Explicit imports keep the full Simple Icons catalog out of the client bundle.
// The keys are also used by saved sidebar and overview links.
export const socialIcons = {
  discord: siDiscord,
  telegram: siTelegram,
  qq: siTencentqq,
  wechat: siWechat,
  whatsapp: siWhatsapp,
  github: siGithub,
  line: siLine,
  facebook: siFacebook,
  messenger: siMessenger,
  instagram: siInstagram,
  threads: siThreads,
  x: siX,
  youtube: siYoutube,
  tiktok: siTiktok,
  twitch: siTwitch,
  reddit: siReddit,
  bluesky: siBluesky,
  linkedin: siLinkedin,
  slack: siSlack,
  gitlab: siGitlab,
  notion: siNotion,
  googledrive: siGoogledrive,
}

export const paymentIcons = { alipay: siAlipay, stripe: siStripe }
