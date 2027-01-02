import { Anchor, Group, Text, Title } from '@mantine/core'
import { IS_DEMO } from '@/core/mode'
import type { Branding } from '@/core/organization/types'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { BrandMark } from '@/shared/BrandMark'
import { AccountList } from '../AccountList'
import { useDemoAccess } from '../demo'
import { GoogleLogin } from '../GoogleLogin'
import { LoginForm } from '../LoginForm'
import classes from './LoginPage.module.css'

export function LoginPage() {
  return IS_DEMO ? <DemoLogin /> : <RealLogin />
}

/** Antes de ingresar no se sabe de qué institución es la persona: marca neutra. */
function RealLogin() {
  return (
    <main className={classes.page}>
      <header className={classes.header} />
      <section className={classes.content}>
        <Title order={1} className={classes.title}>
          Ingresar
        </Title>
        <Text c="dimmed" mb="lg">
          Usá el correo con el que te dieron acceso.
        </Text>
        <GoogleLogin />
        <LoginForm />
        {/* Google exige que se vean sin ingresar. Son páginas aparte, en public/. */}
        <Group component="nav" aria-label="Sobre la app" gap="md" mt="xl">
          <Anchor href={`${import.meta.env.BASE_URL}acerca.html`}>Qué es Corvera</Anchor>
          <Anchor href={`${import.meta.env.BASE_URL}privacidad.html`}>Privacidad</Anchor>
          <Anchor href={`${import.meta.env.BASE_URL}terminos.html`}>Términos</Anchor>
        </Group>
      </section>
    </main>
  )
}

function DemoLogin() {
  const { data } = useDemoAccess()
  const branding: Branding | undefined = data?.branding
  return (
    <BrandProvider branding={branding}>
      <main className={classes.page}>
        <header className={classes.header}>{branding && <BrandMark branding={branding} onDark />}</header>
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
