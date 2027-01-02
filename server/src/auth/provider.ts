export interface Tokens {
  /** Ingreso corto: viaja en cada pedido. */
  accessToken: string
  /** Renueva el ingreso. Va en una cookie que la página no puede leer. */
  refreshToken: string
}

/** Persona que Google identificó y cuyo correo Google comprobó. */
export interface GoogleLogin {
  tokens: Tokens
  email: string
  name: string
}

/** Ingreso con Google en dos pasos. El secreto de Google lo guarda el proveedor de acceso, no la API. */
export interface GoogleAccess {
  /** Si está activado en el proveedor. Nunca falla: ante la duda, no se ofrece. */
  enabled(): Promise<boolean>
  /** Adónde mandar a la persona. `challenge` ata la vuelta al navegador que empezó. */
  url(returnTo: string, challenge: string): string
  /** `null` si el código no vale, venció, o el correo no está comprobado. */
  signIn(code: string, verifier: string): Promise<GoogleLogin | null>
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
  /** Falta si el proveedor no lo ofrece, como en desarrollo. */
  google?: GoogleAccess
}
