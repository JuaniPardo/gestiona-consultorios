import { UnstyledButton } from '@mantine/core'
import { ChevronRight } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useSession } from '@/core/auth/SessionProvider'
import { ErrorState, LoadingState } from '@/shared/states'
import classes from './AccountList.module.css'
import { useDemoAccess } from './demo'
import { homePath } from './homePath'

/** Elige con qué cuenta ficticia probar. Reemplaza al ingreso real. */
export function AccountList() {
  const { data, error, refetch } = useDemoAccess()
  const { session, signIn } = useSession()
  const navigate = useNavigate()
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data) return <LoadingState />
  return (
    <ul className={classes.list}>
      {data.accounts.map((account) => (
        <li key={account.userId}>
          <UnstyledButton
            className={classes.account}
            aria-current={session?.user.id === account.userId || undefined}
            onClick={async () => void navigate(homePath(await signIn({ userId: account.userId })))}
          >
            <span>
              <strong>
                {account.name} · {account.role}
              </strong>
              <small>{account.description}</small>
            </span>
            {session?.user.id === account.userId ? <em>En uso</em> : <ChevronRight size={20} aria-hidden />}
          </UnstyledButton>
        </li>
      ))}
    </ul>
  )
}
