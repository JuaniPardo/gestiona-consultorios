import { UnstyledButton } from '@mantine/core'
import { maskPhone } from '@/core/text'
import { patientName, type Patient } from '../types'
import classes from './PatientOption.module.css'

interface PatientOptionProps {
  patient: Pick<Patient, 'firstName' | 'lastName' | 'phone'>
  detail?: string
  onSelect: () => void
}

/** Apellido y final del teléfono alcanzan para distinguir homónimas. */
export function PatientOption({ patient, detail, onSelect }: PatientOptionProps) {
  return (
    <UnstyledButton type="button" className={classes.option} onClick={onSelect}>
      <strong>{patientName(patient)}</strong>
      <span>
        {patient.phone ? maskPhone(patient.phone) : 'Sin teléfono'}
        {detail && ` · ${detail}`}
      </span>
    </UnstyledButton>
  )
}
