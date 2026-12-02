"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Eye, EyeOff, Loader2 } from "lucide-react"
import { toast } from "sonner"

import { ApiError } from "@/lib/api-client"
import { useAuth, type AuthUser } from "@/lib/auth-context"
import { safeInternalRedirect } from "@/lib/safe-internal-redirect"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { APP_HOME } from "@/lib/app-homes"

/** Where a signed-in user goes from /login: `next`, their only app, or the selector. */
function destinationFor(user: AuthUser, nextParam: string | null): string {
  const next = safeInternalRedirect(nextParam, window.location.origin)
  if (next) return next
  // Each app's own home: not all of them live at /<app>/dashboard.
  if (user.apps.length === 1) return APP_HOME[user.apps[0]] ?? "/select-app"
  return "/select-app"
}

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"form">) {
  const params = useSearchParams()
  const { login, user, status } = useAuth()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const submittingRef = useRef(false)
  const leavingRef = useRef(false)
  // Until React hydrates, a click submits the bare <form> natively (GET
  // /login?) and the page just reloads: on a slow link that looked like a
  // login that did nothing.
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])

  // Leave with a full page load, never router.push. The client router keeps
  // the middleware's redirect to /login for every protected page it touched
  // without the access cookie (e.g. after the 15-minute cookie expired), and
  // router.push replays that redirect: the login answered 200 but the user
  // stayed here until a manual reload. A full load also starts the app with a
  // fresh AuthProvider instead of a half-updated one.
  //
  // This also covers arriving here with a session that is still valid (the
  // refresh cookie renewed it in AuthProvider): the middleware no longer
  // bounces /login itself, because a stale access cookie the API rejects made
  // /login ⇄ /select-app loop on "Cargando...".
  const nextParam = params.get("next")
  useEffect(() => {
    if (status !== "authenticated" || !user || leavingRef.current) return
    leavingRef.current = true
    setLoading(true)
    window.location.replace(destinationFor(user, nextParam))
  }, [status, user, nextParam])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current) return

    submittingRef.current = true
    setError("")
    setLoading(true)
    try {
      // On success the effect above navigates away; keep the spinner on.
      await login(email, password)
    } catch (err) {
      submittingRef.current = false
      setLoading(false)
      if (err instanceof ApiError && err.status === 401) {
        const message = err.message.toLowerCase().includes("password not set")
          ? "Tu contraseña aún no está configurada. Revisa tu correo de invitación."
          : "Correo o contraseña incorrectos"
        setError(message)
        toast.error(message)
        return
      }

      const message = err instanceof ApiError ? err.message : "Error al iniciar sesión"
      setError(message)
    }
  }

  return (
    <form
      className={cn("flex flex-col gap-6", className)}
      onSubmit={handleSubmit}
      {...props}
    >
      <FieldGroup>
        <div className="flex flex-col items-center gap-1 text-center">
          <h1 className="text-2xl font-bold">Inicia sesión en tu cuenta</h1>
          <p className="text-sm text-balance text-muted-foreground">
            Ingresa tus credenciales para acceder a la plataforma.
          </p>
        </div>
        <Field>
          <FieldLabel htmlFor="email">Correo electrónico</FieldLabel>
          <Input
            id="email"
            type="email"
            placeholder="usuario@ejemplo.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="username"
          />
        </Field>
        <Field>
          <div className="flex items-center">
            <FieldLabel htmlFor="password">Contraseña</FieldLabel>
            <Link
              href="/forgot-password"
              className="ml-auto text-sm underline-offset-4 hover:underline"
            >
              ¿Olvidaste tu contraseña?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              placeholder="Ingresa tu contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
              aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
              tabIndex={-1}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </Field>
        {error && <FieldError>{error}</FieldError>}
        <Field>
          <Button type="submit" disabled={loading || !hydrated} aria-busy={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {loading ? "Iniciando sesión..." : "Iniciar sesión"}
          </Button>
        </Field>
      </FieldGroup>
    </form>
  )
}
