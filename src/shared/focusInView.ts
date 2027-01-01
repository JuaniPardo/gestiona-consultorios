/** Lugar que ocupan los encabezados, la barra inferior del iPhone y el comienzo de una lista. */
const MARGIN = 120

/**
 * Lleva el foco y se asegura de que se vea. Safari no desplaza la página al
 * enfocar desde el código: se terminaría escribiendo en un campo fuera de pantalla.
 */
export function focusInView(element: HTMLElement | null | undefined): void {
  if (!element) return
  const { top, bottom } = element.getBoundingClientRect()
  if (top < MARGIN || bottom > window.innerHeight - MARGIN) element.scrollIntoView({ block: 'center' })
  element.focus({ preventScroll: true })
}
