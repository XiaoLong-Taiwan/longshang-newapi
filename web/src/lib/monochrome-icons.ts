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
