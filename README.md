# gestiona-consultorios

App web multi-organización para gestionar consultorios de medicina estética. Contiene una **demostración con datos
ficticios**, que guarda todo en el navegador donde se abre, y una **API en construcción** para compartir los mismos datos
entre equipos. Ninguna de las dos está lista para datos reales.

## Probarla

```bash
npm install
npm run dev
```

Abrí la dirección que aparece y elegí una cuenta. En «Más» podés cambiar de rol, ensayar fallas y restablecer los datos.

| Comando | Para qué |
|---|---|
| `npm run typecheck` · `npm run lint` | Tipos y estilo |
| `npm test` | Reglas y API simulada |
| `npm run build` · `npm run preview` | Versión de producción |

La estructura y las convenciones están en [docs/frontend.md](docs/frontend.md). Para correr la API, ver
[docs/backend/desarrollo.md](docs/backend/desarrollo.md).
