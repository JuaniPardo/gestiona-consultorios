/** Dirección de un archivo de marca, también si la app se publica en una subcarpeta. */
export const assetUrl = (path: string): string => `${import.meta.env.BASE_URL}${path}`
