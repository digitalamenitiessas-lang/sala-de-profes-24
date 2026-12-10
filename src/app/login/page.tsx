'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { Coffee, Lock, Mail, Loader2, ArrowLeft, Eye, EyeOff, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { motion, AnimatePresence } from 'framer-motion'
import { signOutBrowserSession } from '@/lib/push/client'

/**
 * Cuentas que ya entraron en este equipo (solo email y nombre, nunca la contraseña).
 * En la tableta compartida de la caja, cambiar de persona es un toque + la contraseña.
 */
type Cuenta = { email: string; nombre: string }
const CLAVE_CUENTAS = 'sdp_cuentas'
const MAX_CUENTAS = 6

function leerCuentas(): Cuenta[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_CUENTAS) ?? '[]')
    return Array.isArray(v) ? v.filter((c) => typeof c?.email === 'string').slice(0, MAX_CUENTAS) : []
  } catch {
    return []
  }
}

function guardarCuentas(lista: Cuenta[]) {
  try {
    localStorage.setItem(CLAVE_CUENTAS, JSON.stringify(lista.slice(0, MAX_CUENTAS)))
  } catch {}
}

function iniciales(c: Cuenta): string {
  const base = c.nombre || c.email.split('@')[0]
  return base
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [verClave, setVerClave] = useState(false)
  const [errorLogin, setErrorLogin] = useState<string | null>(null)
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const claveRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTimeout(() => setCuentas(leerCuentas()), 0)
  }, [])

  function elegirCuenta(c: Cuenta) {
    setEmail(c.email)
    setPassword('')
    setErrorLogin(null)
    setTimeout(() => claveRef.current?.focus(), 0)
  }

  function olvidarCuenta(c: Cuenta) {
    const nuevas = cuentas.filter((x) => x.email !== c.email)
    setCuentas(nuevas)
    guardarCuentas(nuevas)
    if (email === c.email) setEmail('')
  }
  const [showSplash, setShowSplash] = useState(() => {
    if (typeof window === 'undefined') return true
    return !sessionStorage.getItem('splash-shown')
  })
  const [showReset, setShowReset] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetLoading, setResetLoading] = useState(false)
  const [resetSent, setResetSent] = useState(false)

  // Splash screen → login form transition (only first visit per session)
  useEffect(() => {
    if (!showSplash) return
    const timer = setTimeout(() => {
      setShowSplash(false)
      sessionStorage.setItem('splash-shown', '1')
    }, 1200)
    return () => clearTimeout(timer)
  }, [showSplash])

  // Kicked by middleware for being inactive
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    // Link de recuperación vencido o ya usado
    if (params.get('error')) {
      setTimeout(() => setErrorLogin('El link para cambiar la contraseña venció o ya se usó. Pedí uno nuevo con "¿Olvidaste tu contraseña?".'), 0)
      const url = new URL(window.location.href)
      url.searchParams.delete('error')
      window.history.replaceState({}, '', url.toString())
    }
    if (params.get('inactive') === '1') {
      void signOutBrowserSession().finally(() => {
        toast.error('Tu cuenta está desactivada. Contactá al encargado.')
        const url = new URL(window.location.href)
        url.searchParams.delete('inactive')
        window.history.replaceState({}, '', url.toString())
      })
    }
  }, [])

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault()
    if (!resetEmail) {
      toast.error('Ingresa tu correo electrónico')
      return
    }
    setResetLoading(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: `${window.location.origin}/auth/callback?type=recovery`,
      })
      if (error) {
        toast.error(mensajeAuth(error))
        return
      }
      setResetSent(true)
      toast.success('Te enviamos un email para restablecer tu contraseña')
    } catch {
      toast.error('Error inesperado. Intenta de nuevo.')
    } finally {
      setResetLoading(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    setErrorLogin(null)
    if (!email.trim() || !password) {
      setErrorLogin('Completá el correo y la contraseña.')
      return
    }

    setLoading(true)

    try {
      const supabase = createClient()
      const correo = email.trim().toLowerCase()
      const { data, error } = await supabase.auth.signInWithPassword({
        // El teclado del celular a veces agrega un espacio o una mayúscula al final
        email: correo,
        password,
      })

      if (error) {
        setErrorLogin(mensajeAuth(error))
        return
      }

      // Recordar la cuenta en este equipo (primera de la lista) para el cambio rápido
      let nombre = cuentas.find((c) => c.email === correo)?.nombre ?? ''
      try {
        const { data: perfil } = await supabase.from('profiles').select('first_name, last_name').eq('id', data.user.id).maybeSingle()
        if (perfil) nombre = `${perfil.first_name ?? ''} ${perfil.last_name ?? ''}`.trim()
      } catch {}
      guardarCuentas([{ email: correo, nombre }, ...cuentas.filter((c) => c.email !== correo)])

      toast.success('Bienvenido de vuelta!')
      // Solo se vuelve a la pantalla de permiso del conector: nunca a una dirección arbitraria
      const next = new URLSearchParams(window.location.search).get('next')
      router.push(next?.startsWith('/mcp/autorizar?') ? next : '/')
      router.refresh()
    } catch {
      setErrorLogin('No pudimos conectarnos. Revisá internet y probá de nuevo.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-[#faf8f5] px-5 py-10">
      <AnimatePresence mode="wait">
        {showSplash ? (
          /* ============================================================= */
          /* Splash screen — "Tranqui profe..." + café spinning            */
          /* ============================================================= */
          <motion.div
            key="splash"
            className="flex cursor-pointer flex-col items-center gap-8"
            onClick={() => setShowSplash(false)}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, y: -30 }}
            transition={{ duration: 0.5, ease: [0.25, 0.46, 0.45, 0.94] }}
          >
            {/* Logo grande */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2, duration: 0.6 }}
            >
              <Image
                src="/Logos/logo positivo (1).png"
                alt="La Vieja Escuela"
                width={220}
                height={220}
                className="h-40 sm:h-52 w-auto"
                priority
              />
            </motion.div>

            {/* Spinning coffee + text */}
            <motion.div
              className="flex flex-col items-center gap-4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.6, duration: 0.5 }}
            >
              <span className="animate-coffee text-4xl">☕</span>
              <p className="font-display text-2xl tracking-tight text-[#3d2c24]">
                Tranqui profe...
              </p>
              <p className="text-sm text-[#a39e97]">
                Preparando tu espacio
              </p>
            </motion.div>
          </motion.div>
        ) : (
          /* ============================================================= */
          /* Login form                                                     */
          /* ============================================================= */
          <motion.div
            key="login"
            className="w-full max-w-[22rem] sm:max-w-sm"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.25, 0.46, 0.45, 0.94] }}
          >
            {/* Logo & Brand */}
            <div className="mb-10 flex flex-col items-center gap-4 text-center">
              <motion.div
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.1, duration: 0.4, type: 'spring', stiffness: 200 }}
              >
                <Image
                  src="/Logos/logo positivo (1).png"
                  alt="La Vieja Escuela"
                  width={200}
                  height={200}
                  className="h-44 w-auto"
                  priority
                />
              </motion.div>
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25, duration: 0.4 }}
              >
                <h1 className="font-display text-3xl tracking-tight text-[#3d2c24]">
                  Sala de Profes 24
                </h1>
                <p className="section-label mt-2">
                  La Vieja Escuela
                </p>
                <span className="mt-3 inline-block rounded-full bg-[var(--sucursal)] px-3 py-1 text-[12px] font-semibold tracking-wide text-white">
                  24 y Maipú
                </span>
              </motion.div>
            </div>

            {/* Login Card */}
            <motion.div
              className="card-elevated-lg px-6 py-8"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.35, duration: 0.4 }}
            >
              {cuentas.length > 0 && (
                <div className="mb-6">
                  <p id="cuentas-titulo" className="mb-2 text-sm font-medium text-[#3d2c24]">
                    ¿Quién entra?
                  </p>
                  <ul aria-labelledby="cuentas-titulo" className="flex flex-col gap-2">
                    {cuentas.map((c) => {
                      const elegida = email.trim().toLowerCase() === c.email
                      return (
                        <li key={c.email} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => elegirCuenta(c)}
                            aria-pressed={elegida}
                            className={`flex min-h-12 flex-1 items-center gap-3 rounded-xl px-3 text-left ring-1 transition-colors ${elegida ? 'bg-[#e8f5f1] ring-2 ring-[#006d5a]' : 'bg-[#faf8f5] ring-[#ebe6df] hover:bg-[#f3efe9]'}`}
                          >
                            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#006d5a] text-xs font-bold text-white">
                              {iniciales(c)}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-semibold text-[#3d2c24]">{c.nombre || c.email}</span>
                              {c.nombre && <span className="block truncate text-xs text-[#6f625b]">{c.email}</span>}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => olvidarCuenta(c)}
                            aria-label={`Quitar a ${c.nombre || c.email} de este equipo`}
                            className="flex size-11 shrink-0 items-center justify-center rounded-xl text-[#6f625b] hover:bg-[#f3efe9] hover:text-[#3d2c24]"
                          >
                            <X className="size-4" aria-hidden="true" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  <p className="mt-2 text-xs text-[#6f625b]">Tocá tu nombre y escribí tu contraseña. Para otra cuenta, usá el correo de abajo.</p>
                </div>
              )}
              <form onSubmit={handleSubmit} className="flex flex-col gap-6">
                {/* Email */}
                <div className="flex flex-col gap-2">
                  <Label htmlFor="email" className="text-sm font-medium text-[#3d2c24]">
                    <Mail className="size-4 text-[#a39e97]" />
                    Correo electrónico
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="tu@correo.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={!!errorLogin || undefined}
                    aria-describedby={errorLogin ? 'login-error' : undefined}
                    autoComplete="username"
                    disabled={loading}
                    className="h-12 rounded-xl border-[#ebe6df] bg-[#faf8f5] text-[#3d2c24] placeholder:text-[#7d6c64] focus-visible:ring-2 focus-visible:ring-[#006d5a]"
                  />
                </div>

                {/* Password */}
                <div className="flex flex-col gap-2">
                  <Label htmlFor="password" className="text-sm font-medium text-[#3d2c24]">
                    <Lock className="size-4 text-[#a39e97]" />
                    Contraseña
                  </Label>
                  <div className="relative">
                    <Input
                      ref={claveRef}
                      id="password"
                      type={verClave ? 'text' : 'password'}
                      placeholder="Tu contraseña"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      aria-invalid={!!errorLogin || undefined}
                      aria-describedby={errorLogin ? 'login-error' : undefined}
                      disabled={loading}
                      className="h-12 rounded-xl border-[#ebe6df] bg-[#faf8f5] pr-12 text-[#3d2c24] placeholder:text-[#7d6c64] focus-visible:ring-2 focus-visible:ring-[#006d5a]"
                    />
                    <button
                      type="button"
                      onClick={() => setVerClave((v) => !v)}
                      aria-label={verClave ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      aria-pressed={verClave}
                      className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-[#7d6c64] hover:text-[#3d2c24] focus-visible:outline-2 focus-visible:outline-[#006d5a]"
                    >
                      {verClave ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                {errorLogin && (
                  <p id="login-error" role="alert" className="rounded-xl bg-[#fdecea] px-3 py-2 text-sm font-medium text-[#a12a26]">
                    {errorLogin}
                  </p>
                )}

                {/* Submit */}
                <Button
                  type="submit"
                  size="lg"
                  disabled={loading}
                  className="mt-2 h-12 w-full rounded-xl bg-[#006d5a] text-sm font-semibold text-white shadow-md transition-all hover:bg-[#004d3f] hover:shadow-lg active:scale-[0.98]"
                >
                  {loading ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Entrando...
                    </>
                  ) : (
                    <>
                      <Coffee className="size-4" />
                      Iniciar sesión
                    </>
                  )}
                </Button>

                {/* Forgot password link */}
                <button
                  type="button"
                  onClick={() => { setShowReset(true); setResetEmail(email) }}
                  className="min-h-11 text-center text-sm font-medium text-[#006d5a] hover:underline"
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </form>
            </motion.div>

            {/* Reset password modal */}
            <AnimatePresence>
              {showReset && (
                <motion.div
                  className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <div
                    className="fixed inset-0 bg-black/40 backdrop-blur-[2px]"
                    onClick={() => { setShowReset(false); setResetSent(false) }}
                  />
                  <motion.div
                    className="relative z-10 mx-3 mb-[calc(0.5rem+env(safe-area-inset-bottom))] w-full max-w-sm max-h-[85vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl sm:mx-auto sm:mb-0"
                    initial={{ scale: 0.95, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.95, opacity: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {resetSent ? (
                      <div className="flex flex-col items-center gap-4 py-4 text-center">
                        <div className="flex size-14 items-center justify-center rounded-full bg-[#e8f5f1] text-2xl">
                          ✉️
                        </div>
                        <h3 className="font-display text-lg font-semibold text-[#3d2c24]">
                          Revisa tu correo
                        </h3>
                        <p className="text-sm text-[#a39e97]">
                          Te enviamos un link a <strong className="text-[#3d2c24]">{resetEmail}</strong> para restablecer tu contraseña.
                        </p>
                        <Button
                          onClick={() => { setShowReset(false); setResetSent(false) }}
                          className="mt-2 h-12 w-full rounded-xl bg-[#006d5a] text-white hover:bg-[#004d3f]"
                        >
                          Volver al login
                        </Button>
                      </div>
                    ) : (
                      <form onSubmit={handleResetPassword} className="flex flex-col gap-5">
                        <button
                          type="button"
                          onClick={() => setShowReset(false)}
                          className="icon-btn flex items-center justify-center rounded-full text-[#a39e97] hover:bg-[#f3efe9] hover:text-[#3d2c24]"
                          aria-label="Volver"
                        >
                          <ArrowLeft className="size-5" />
                        </button>

                        <div className="text-center">
                          <h3 className="font-display text-lg font-semibold text-[#3d2c24]">
                            Restablecer contraseña
                          </h3>
                          <p className="mt-1 text-xs text-[#a39e97]">
                            Te enviaremos un email con un link para crear una nueva contraseña
                          </p>
                        </div>

                        <div className="flex flex-col gap-2">
                          <Label htmlFor="reset-email" className="text-sm font-medium text-[#3d2c24]">
                            <Mail className="size-4 text-[#a39e97]" />
                            Correo electrónico
                          </Label>
                          <Input
                            id="reset-email"
                            type="email"
                            placeholder="tu@correo.com"
                            value={resetEmail}
                            onChange={(e) => setResetEmail(e.target.value)}
                            autoComplete="email"
                            disabled={resetLoading}
                            className="h-12 rounded-xl border-[#ebe6df] bg-[#faf8f5] text-[#3d2c24] placeholder:text-[#7d6c64] focus-visible:ring-2 focus-visible:ring-[#006d5a]"
                          />
                        </div>

                        <Button
                          type="submit"
                          disabled={resetLoading}
                          className="h-12 w-full rounded-xl bg-[#006d5a] text-sm font-semibold text-white hover:bg-[#004d3f]"
                        >
                          {resetLoading ? (
                            <>
                              <Loader2 className="size-4 animate-spin" />
                              Enviando...
                            </>
                          ) : (
                            'Enviar link de recuperación'
                          )}
                        </Button>
                      </form>
                    )}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Footer */}
            <motion.p
              className="mt-8 text-center text-xs tracking-wide text-[#a39e97]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.5, duration: 0.4 }}
            >
              Acceso exclusivo para el equipo de La Vieja Escuela
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Traduce los errores de Supabase Auth a mensajes claros en español. */
function mensajeAuth(error: { message: string; code?: string; status?: number }): string {
  const m = error.message.toLowerCase()
  if (error.code === 'invalid_credentials' || m.includes('invalid login credentials')) {
    return 'El correo o la contraseña no coinciden. Revisalos (podés tocar el ojo para ver la contraseña).'
  }
  if (error.code === 'email_not_confirmed' || m.includes('not confirmed')) {
    return 'Tu correo todavía no está confirmado. Buscá el mail de bienvenida o pedile al encargado que te reenvíe la invitación.'
  }
  if (error.status === 429 || m.includes('rate limit') || m.includes('too many')) {
    return 'Hubo demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.'
  }
  if (m.includes('fetch') || m.includes('network')) return 'No pudimos conectarnos. Revisá internet y probá de nuevo.'
  return 'No pudimos iniciar sesión. Probá de nuevo en un momento.'
}
