import { useAvatar } from '../service'
import type { Patient } from '../types'
import classes from './PatientAvatar.module.css'

interface PatientAvatarProps {
  patient: Pick<Patient, 'firstName' | 'lastName' | 'avatarId'>
  size?: number
}

/** Iniciales desde el primer momento; la foto aparece encima cuando llega, sin mover nada. */
export function PatientAvatar({ patient, size = 40 }: PatientAvatarProps) {
  const image = useAvatar(patient.avatarId)
  const initials = [patient.firstName, patient.lastName].map((name) => [...(name ?? '').trim()][0] ?? '').join('')
  // Decorativa: el nombre siempre está escrito al lado.
  return (
    <span className={classes.avatar} style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden>
      {initials.toUpperCase()}
      {image && <img src={image} alt="" draggable={false} />}
    </span>
  )
}
