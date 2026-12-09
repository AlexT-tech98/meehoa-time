import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.116.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const jsonHeaders = { ...corsHeaders, 'Content-Type': 'application/json' }

const RATE_WINDOW_SECONDS = 15 * 60
const MAX_ATTEMPTS_PER_CODE_IP = 5
const MAX_ATTEMPTS_PER_IP = 10

function getManagedKey(envName: string, fallbackName: string): string {
  const raw = Deno.env.get(envName)
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      const defaultRef = parsed?.default
      if (typeof defaultRef === 'string') {
        const resolved = Deno.env.get(defaultRef)
        if (resolved) return resolved
        if (defaultRef.startsWith('sb_') || defaultRef.split('.').length === 3) return defaultRef
      }
    } catch {
      // use fallback below
    }
  }
  return Deno.env.get(fallbackName) ?? ''
}

function reply(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...jsonHeaders, ...extraHeaders },
  })
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function extractClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown-ip'
  )
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return reply({ error: 'INVALID_CREDENTIALS' }, 405)

  const url = Deno.env.get('SUPABASE_URL') ?? ''
  const publishableKey = getManagedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  const secretKey = getManagedKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !publishableKey || !secretKey) return reply({ error: 'LOGIN_UNAVAILABLE' }, 503)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return reply({ error: 'INVALID_CREDENTIALS' }, 401)
  }

  const employeeCode = String(body.employeeCode ?? '').trim().toUpperCase()
  const password = String(body.password ?? '')
  const portal = String(body.portal ?? '').trim().toLowerCase()

  const admin = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const ipHash = await sha256Hex(`meehoa-time-login-rl-v1:${extractClientIp(req)}`)
  const cutoffIso = new Date(Date.now() - RATE_WINDOW_SECONDS * 1000).toISOString()

  await admin.from('login_rate_limits').delete().lt('attempted_at', cutoffIso)

  const { count: codeCount } = await admin
    .from('login_rate_limits')
    .select('id', { count: 'exact', head: true })
    .eq('ip_hash', ipHash)
    .eq('employee_code', employeeCode || '__INVALID__')
    .gte('attempted_at', cutoffIso)

  const { count: ipCount } = await admin
    .from('login_rate_limits')
    .select('id', { count: 'exact', head: true })
    .eq('ip_hash', ipHash)
    .gte('attempted_at', cutoffIso)

  if ((codeCount ?? 0) >= MAX_ATTEMPTS_PER_CODE_IP || (ipCount ?? 0) >= MAX_ATTEMPTS_PER_IP) {
    return reply(
      { error: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: RATE_WINDOW_SECONDS },
      429,
      { 'Retry-After': String(RATE_WINDOW_SECONDS) },
    )
  }

  if (!/^[A-Z0-9_-]{2,20}$/.test(employeeCode) || !password || password.length > 128) {
    await admin.from('login_rate_limits').insert({
      ip_hash: ipHash,
      employee_code: employeeCode || '__INVALID__',
    })
    return reply({ error: 'INVALID_CREDENTIALS' }, 401)
  }

  const { data: profiles, error: profileError } = await admin
    .from('profiles')
    .select('id, email, role, active')
    .eq('employee_code', employeeCode)
    .eq('active', true)
    .limit(2)

  if (profileError || !profiles || profiles.length !== 1 || !profiles[0].email) {
    await admin.from('login_rate_limits').insert({
      ip_hash: ipHash,
      employee_code: employeeCode,
    })
    return reply({ error: 'INVALID_CREDENTIALS' }, 401)
  }

  if (portal === 'employee' && profiles[0].role !== 'employee') {
    await admin.from('login_rate_limits').insert({
      ip_hash: ipHash,
      employee_code: employeeCode,
    })
    return reply({ error: 'MANAGER_PORTAL_REQUIRED' }, 403)
  }

  const authClient = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await authClient.auth.signInWithPassword({
    email: profiles[0].email,
    password,
  })

  if (error || !data.session || data.user.id !== profiles[0].id) {
    await admin.from('login_rate_limits').insert({
      ip_hash: ipHash,
      employee_code: employeeCode,
    })
    return reply({ error: 'INVALID_CREDENTIALS' }, 401)
  }

  await admin
    .from('login_rate_limits')
    .delete()
    .eq('ip_hash', ipHash)
    .eq('employee_code', employeeCode)

  return reply({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_at: data.session.expires_at,
  })
})
