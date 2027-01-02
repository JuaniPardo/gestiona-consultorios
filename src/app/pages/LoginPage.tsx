import { Text, Title } from '@mantine/core'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { BrandMark } from '@/shared/BrandMark'
import { AccountList } from '../AccountList'
import { useDemoAccess } from '../demo'
import classes from './LoginPage.module.css'

export function LoginPage() {
  const { data } = useDemoAccess()
  return (
    <BrandProvider branding={data?.branding}>
      <main className={classes.page}>
        <header className={classes.header}>{data && <BrandMark branding={data.branding} onDark />}</header>
        <section className={classes.content}>
          <Title order={1} className={classes.title}>
            ¿Con quién querés entrar?
          </Title>
          <Text c="dimmed" mb="lg">
            Es una demostración. Todas las personas y los turnos son ficticios y quedan guardados solo en este
            dispositivo. No cargues datos ni fotos reales.
          </Text>
          <AccountList />
        </section>
      </main>
    </BrandProvider>
  )
}
