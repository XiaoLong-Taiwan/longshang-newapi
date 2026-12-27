import { useStatus } from '@/hooks/use-status'
import {
  accountIconFields,
  type AccountPage,
  isAccountIcon,
  monochromeIcons,
} from '@/lib/monochrome-icons'

export function AuthPageIcon(props: { kind: AccountPage; className?: string }) {
  const { status } = useStatus()
  const value = status?.[accountIconFields[props.kind]]
  const Icon = monochromeIcons[isAccountIcon(value) ? value : props.kind]
  return <Icon aria-hidden='true' className={props.className} />
}
