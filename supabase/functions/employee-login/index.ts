import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
import {
  DEFAULT_CF_ACCESS_AUD,
  DEFAULT_CF_ACCESS_ISSUER,
  extractJwtSessionId,
  verifyCloudflareAccessJwt,
} from './cf-access.ts';
import { LOGIN_CORS_HEADERS, processEmployeeLogin, type ProfileRecord } from './login-core.ts';

function getManagedKey(envName: string, fallbackName: string): string {
  const raw = Deno.env.get(envName);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      const defaultRef = parsed?.default;
      if (typeof defaultRef === 'string') {
        const resolved = Deno.env.get(defaultRef);
        if (resolved) return resolved;
        if (defaultRef.startsWith('sb_') || defaultRef.split('.').length === 3) return defaultRef;
      }
    } catch {
      // use fallback below
    }
  }
  return Deno.env.get(fallbackName) ?? '';
}

function parseCsvEnv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: LOGIN_CORS_HEADERS });

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const publishableKey = getManagedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
  const secretKey = getManagedKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !publishableKey || !secretKey) {
    return new Response(JSON.stringify({ error: 'LOGIN_UNAVAILABLE' }), {
      status: 503,
      headers: { ...LOGIN_CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const authClient = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const cfIssuer = Deno.env.get('CF_ACCESS_ISSUER')?.trim() || DEFAULT_CF_ACCESS_ISSUER;
  const cfAudiences = parseCsvEnv(Deno.env.get('CF_ACCESS_AUD'));
  const cfCertsUrl = Deno.env.get('CF_ACCESS_CERTS_URL')?.trim() || undefined;
  const cfAllowedEmails = parseCsvEnv(Deno.env.get('CF_ACCESS_ALLOWED_EMAILS'));

  return processEmployeeLogin(req, {
    async pruneExpiredRateLimits(cutoffIso: string) {
      await admin.from('login_rate_limits').delete().lt('attempted_at', cutoffIso);
    },

    async countRateLimits(ipHash: string, rateKey: string, cutoffIso: string) {
      const { count: codeCount } = await admin
        .from('login_rate_limits')
        .select('id', { count: 'exact', head: true })
        .eq('ip_hash', ipHash)
        .eq('employee_code', rateKey)
        .gte('attempted_at', cutoffIso);

      const { count: ipCount } = await admin
        .from('login_rate_limits')
        .select('id', { count: 'exact', head: true })
        .eq('ip_hash', ipHash)
        .gte('attempted_at', cutoffIso);

      return { codeCount: codeCount ?? 0, ipCount: ipCount ?? 0 };
    },

    async recordRateLimitAttempt(ipHash: string, rateKey: string) {
      await admin.from('login_rate_limits').insert({
        ip_hash: ipHash,
        employee_code: rateKey,
      });
    },

    async clearRateLimitAttempts(ipHash: string, rateKey: string) {
      await admin
        .from('login_rate_limits')
        .delete()
        .eq('ip_hash', ipHash)
        .eq('employee_code', rateKey);
    },

    async findActiveProfile({ employeeCode, email }) {
      let query = admin
        .from('profiles')
        .select('id, organization_id, employee_code, email, role, active')
        .eq('active', true)
        .limit(2);

      if (employeeCode) {
        query = query.eq('employee_code', employeeCode);
      } else if (email) {
        query = query.eq('email', email);
      } else {
        return null;
      }

      const { data, error } = await query;
      if (error || !data || data.length !== 1) return null;
      return data[0] as ProfileRecord;
    },

    async verifyAccessJwt(token: string) {
      return verifyCloudflareAccessJwt(token, {
        issuer: cfIssuer,
        audiences: cfAudiences.length > 0 ? cfAudiences : [DEFAULT_CF_ACCESS_AUD],
        certsUrl: cfCertsUrl,
        allowedEmails: cfAllowedEmails.length > 0 ? cfAllowedEmails : undefined,
      });
    },

    async signInWithPassword(email: string, password: string) {
      const { data, error } = await authClient.auth.signInWithPassword({ email, password });
      if (error || !data.session || !data.user) return null;
      return {
        userId: data.user.id,
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      };
    },

    extractSessionId(accessToken: string, expectedUserId: string) {
      return extractJwtSessionId(accessToken, expectedUserId);
    },

    async recordManagerAccessGrant(grant) {
      const nowIso = new Date().toISOString();
      await admin.from('manager_access_grants').delete().lt('cf_access_exp', nowIso);

      const { error } = await admin.from('manager_access_grants').upsert(
        {
          session_id: grant.sessionId,
          user_id: grant.userId,
          organization_id: grant.organizationId,
          cf_access_sub: grant.cfAccessSub,
          cf_access_email: grant.cfAccessEmail,
          cf_access_aud: grant.cfAccessAud,
          cf_access_exp: grant.cfAccessExpIso,
          granted_at: nowIso,
          revoked_at: null,
        },
        { onConflict: 'session_id' },
      );
      return !error;
    },
  });
});
