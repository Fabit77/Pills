# Pills Creator Studio

Creator Studio para diseñar, publicar y medir coleccionables digitales vinculados a experiencias y eventos.

## Desarrollo local

```bash
npm install
npm run dev
```

## Arquitectura

- **Pills:** Creator Studio para marcas, artistas, clubes y productores.
- **Pillsfans:** experiencia pública para descubrir y coleccionar Pills.
- **Supabase:** autenticación, organizaciones, campañas, colecciones y biblioteca de fans.
- **Stellar:** prueba verificable de emisión y propiedad.

El prototipo actual funciona con estado local. La integración con Supabase y Stellar se implementará en la siguiente etapa.

## Autenticación y datos

Pills usa códigos temporales por correo mediante Supabase Auth. Tras verificar el código, el usuario vuelve al enlace que lo llevó a iniciar sesión. Puede coleccionar sin configurar un perfil. Creator Studio solicita un nombre de usuario la primera vez que se abre.

1. Instala o conecta Supabase al proyecto de Vercel.
2. Copia `.env.example` a `.env.local` para desarrollo local.
3. En Supabase Auth, configura el Site URL de producción y conserva activada la confirmación del correo.
4. Aplica `supabase/migrations/20260923010000_initial_creator_studio.sql`.
5. Aplica `supabase/migrations/20260923020000_usernames_and_onboarding.sql`.
6. En **Authentication → Emails**, aplica la plantilla `supabase/templates/magic-link.html` tanto a **Confirm sign up** como a **Magic Link / OTP**. Ambas usan `{{ .Token }}`.

Antes de un evento, comprueba el envío a un correo nuevo y a una cuenta existente. Usa SMTP propio con un dominio de envío verificado. En **Authentication → Rate Limits**, revisa la capacidad de envío y verificación según el pico de accesos previsto y compárala con la cuota del proveedor SMTP. La pantalla habilita el reenvío después de 60 segundos.

Las migraciones separan los datos privados del perfil de la identidad pública. El correo permanece exclusivamente en Supabase Auth; `public_usernames` expone solo el nombre de usuario. Las políticas RLS impiden crear campañas o colecciones sin completar ese nombre.
