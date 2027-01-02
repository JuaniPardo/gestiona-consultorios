import { Button, TextInput } from '@mantine/core'
import { useState } from 'react'
import classes from './consultation.module.css'

/** Suma textos a una lista. Lo escrito también entra al salir del campo: no hace falta el botón. */
export function TextAdder({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (text: string) => void }) {
  const [text, setText] = useState('')
  const add = () => {
    const value = text.trim()
    setText('')
    if (value) onAdd(value)
  }
  return (
    <div className={classes.adder}>
      <TextInput
        aria-label={label}
        placeholder={placeholder}
        value={text}
        maxLength={60}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          add()
        }}
      />
      {text.trim() && (
        <Button variant="light" onClick={add}>
          Sumar
        </Button>
      )}
    </div>
  )
}
