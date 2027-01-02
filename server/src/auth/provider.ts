export interface Tokens {
  /** Ingreso corto: viaja en cada pedido. */
  accessToken: string
  /** Renueva el ingreso. Va en una cookie que la página no puede leer. */
  refreshToken: string
}

/** Lo único que la API necesita de un proveedor de acceso. Cambiarlo es escribir otro de estos. */
export interface IdentityProvider {
  /** `null` si el correo o la contraseña no son correctos. */
  signIn(email: string, password: string): Promise<Tokens | null>
  /** `null` si ya no se puede renovar. */
  refresh(refreshToken: string): Promise<Tokens | null>
  signOut(tokens: { accessToken?: string; refreshToken?: string }): Promise<void>
  /** Identificador estable de la persona en el proveedor, o `null` si el ingreso no vale. */
  verify(accessToken: string): Promise<string | null>
}
