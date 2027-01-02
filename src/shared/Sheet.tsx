import { Drawer } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import type { ReactNode } from 'react'
import classes from './Sheet.module.css'

interface SheetProps {
  opened: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
}

/** Panel inferior en el iPhone y lateral en la MacBook. */
export function Sheet({ opened, onClose, title, children }: SheetProps) {
  const wide = useMediaQuery('(min-width: 62em)', undefined, { getInitialValueInEffect: false })
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={title}
      position={wide ? 'right' : 'bottom'}
      size={wide ? 480 : '92dvh'}
      transitionProps={{ duration: 180 }}
      closeButtonProps={{ 'aria-label': 'Cerrar', size: 44 }}
      classNames={{ content: classes.content, header: classes.header, title: classes.title, body: classes.body }}
    >
      {children}
    </Drawer>
  )
}

/** Acción principal, siempre a la vista al pie del panel. */
export function SheetFooter({ children }: { children: ReactNode }) {
  return <div className={classes.footer}>{children}</div>
}
