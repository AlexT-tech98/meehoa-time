import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
import {
  DEFAULT_CF_ACCESS_AUD,
  DEFAULT_CF_ACCESS_ISSUER,
  extractJwtSessionId,
  verifyCloudflareAccessJwt,
} from '../employee-login/cf-access.ts';
import {
  GOOGLE_AUTH_CORS_HEADERS,
  processGoogleAuthRequest,
  type ActivationLinkRecord,
  type GoogleAuthProfileRecord,
  type GoogleLinkRequestRecord,
} from './google-auth-core.ts';
import {
  exchangeGoogleAuthCode,
  sha256Hex,
  verifyGoogleIdToken,
} from './google-oidc.ts';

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
      // fallback below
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
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: GOOGLE_AUTH_CORS_HEADERS });
  }

  const googleClientId = Deno.env.get('GOOGLE_CLIENT_ID')?.trim() ?? '';
  const googleClientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')?.trim() ?? '';

  if (req.method === 'GET') {
    const reqUrl = new URL(req.url);
    if (reqUrl.searchParams.get('action') === 'config') {
      return new Response(
        JSON.stringify({
          googleClientId: googleClientId || null,
          googleAuthEnabled: Boolean(googleClientId && googleClientSecret),
        }),
        {
          status: 200,
          headers: {
            ...GOOGLE_AUTH_CORS_HEADERS,
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          },
        },
      );
    }
    return new Response(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }), {
      status: 405,
      headers: { ...GOOGLE_AUTH_CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const publishableKey = getManagedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
  const secretKey = getManagedKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !publishableKey || !secretKey) {
    return new Response(JSON.stringify({ error: 'GOOGLE_AUTH_UNAVAILABLE' }), {
      status: 503,
      headers: { ...GOOGLE_AUTH_CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const authClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const cfIssuer = Deno.env.get('CF_ACCESS_ISSUER')?.trim() || DEFAULT_CF_ACCESS_ISSUER;
  const cfAudiences = parseCsvEnv(Deno.env.get('CF_ACCESS_AUD'));
  const cfCertsUrl = Deno.env.get('CF_ACCESS_CERTS_URL')?.trim() || undefined;
  const cfAllowedEmails = parseCsvEnv(Deno.env.get('CF_ACCESS_ALLOWED_EMAILS'));

  return processGoogleAuthRequest(req, {
    sha256Hex,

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

    async exchangeAndVerifyGoogleIdentity({ code, codeVerifier, redirectUri, nonce }) {
      if (!googleClientId || !googleClientSecret) {
        return { ok: false, reason: 'GOOGLE_OAUTH_NOT_CONFIGURED' };
      }
      const exchanged = await exchangeGoogleAuthCode({
        code,
        codeVerifier,
        redirectUri,
        clientId: googleClientId,
        clientSecret: googleClientSecret,
      });
      if (!exchanged.ok) return exchanged;

      const verified = await verifyGoogleIdToken(exchanged.idToken, {
        clientId: googleClientId,
        expectedNonce: nonce,
      });
      if (!verified.ok) return verified;

      return {
        ok: true,
        identity: {
          sub: verified.identity.sub,
          email: verified.identity.email,
          emailVerified: true,
          name: verified.identity.name,
        },
      };
    },

    async findActivationLinkByHash(tokenHash: string) {
      const { data, error } = await admin
        .from('staff_activation_links')
        .select('id, organization_id, profile_id, status, expires_at')
        .eq('token_hash', tokenHash)
        .maybeSingle();
      if (error || !data) return null;
      return data as ActivationLinkRecord;
    },

    async markActivationLinkExpired(linkId: string) {
      await admin
        .from('staff_activation_links')
        .update({ status: 'expired' })
        .eq('id', linkId)
        .eq('status', 'active');
    },

    async findProfileById(profileId: string) {
      const { data, error } = await admin
        .from('profiles')
        .select(
          'id, organization_id, employee_code, role, active, google_sub, google_email, approved_manager_email',
        )
        .eq('id', profileId)
        .maybeSingle();
      if (error || !data) return null;
      return data as GoogleAuthProfileRecord;
    },

    async findProfilesByGoogleSub(googleSub: string) {
      const { data, error } = await admin
        .from('profiles')
        .select(
          'id, organization_id, employee_code, role, active, google_sub, google_email, approved_manager_email',
        )
        .eq('google_sub', googleSub)
        .limit(2);
      if (error || !data) return [];
      return data as GoogleAuthProfileRecord[];
    },

    async findPendingRequestByGoogleSub(googleSub: string) {
      const { data, error } = await admin
        .from('google_link_requests')
        .select('id, organization_id, profile_id, google_sub, google_email, status')
        .eq('google_sub', googleSub)
        .eq('status', 'pending')
        .maybeSingle();
      if (error || !data) return null;
      return data as GoogleLinkRequestRecord;
    },

    async findPendingRequestByProfileId(profileId: string) {
      const { data, error } = await admin
        .from('google_link_requests')
        .select('id, organization_id, profile_id, google_sub, google_email, status')
        .eq('profile_id', profileId)
        .eq('status', 'pending')
        .maybeSingle();
      if (error || !data) return null;
      return data as GoogleLinkRequestRecord;
    },

    async claimActivationLink(input) {
      const { data: updatedLink, error: linkErr } = await admin
        .from('staff_activation_links')
        .update({
          status: 'used',
          used_at: input.claimedAtIso,
          claimed_google_sub: input.googleSub,
          claimed_google_email: input.googleEmail,
        })
        .eq('id', input.linkId)
        .eq('status', 'active')
        .gt('expires_at', input.claimedAtIso)
        .select('id')
        .maybeSingle();

      if (linkErr || !updatedLink) {
        return { ok: false, error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' };
      }

      const { data: createdReq, error: reqErr } = await admin
        .from('google_link_requests')
        .insert({
          organization_id: input.organizationId,
          profile_id: input.profileId,
          activation_link_id: input.linkId,
          google_sub: input.googleSub,
          google_email: input.googleEmail,
          google_name: input.googleName,
          status: 'pending',
          requested_at: input.claimedAtIso,
        })
        .select('id')
        .single();

      if (reqErr || !createdReq) {
        return { ok: false, error: 'GOOGLE_LINK_REQUEST_CONFLICT' };
      }

      await admin.from('google_identity_histories').insert({
        organization_id: input.organizationId,
        profile_id: input.profileId,
        action: 'link_claimed',
        new_google_sub: input.googleSub,
        new_google_email: input.googleEmail,
        actor_id: input.profileId,
        reason: 'Nhân viên xác minh Google qua link kích hoạt 1 lần',
      });

      await admin.from('audit_logs').insert({
        organization_id: input.organizationId,
        actor_id: input.profileId,
        action: 'google_activation_claimed',
        entity_type: 'google_link_requests',
        entity_id: createdReq.id,
        metadata: {
          profileId: input.profileId,
          activationLinkId: input.linkId,
          googleEmail: input.googleEmail,
        },
      });

      return { ok: true, requestId: createdReq.id };
    },

    async syncProfileGoogleEmail(profileId: string, googleEmail: string) {
      await admin.from('profiles').update({ google_email: googleEmail }).eq('id', profileId);
    },

    async issueSupabaseSession(userId: string) {
      const { data: userLookup, error: lookupErr } = await admin.auth.admin.getUserById(userId);
      if (lookupErr || !userLookup?.user?.email) return null;

      if (userLookup.user.banned_until && Date.parse(userLookup.user.banned_until) > Date.now()) {
        return null;
      }

      const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email: userLookup.user.email,
      });
      const hashedToken = linkData?.properties?.hashed_token;
      if (linkErr || !hashedToken) return null;

      const { data: verified, error: verifyErr } = await authClient.auth.verifyOtp({
        token_hash: hashedToken,
        type: 'magiclink',
      });
      if (verifyErr || !verified.session || !verified.user) return null;

      return {
        userId: verified.user.id,
        accessToken: verified.session.access_token,
        refreshToken: verified.session.refresh_token,
        expiresAt: verified.session.expires_at,
      };
    },

    async verifyAccessJwt(token: string) {
      return verifyCloudflareAccessJwt(token, {
        issuer: cfIssuer,
        audiences: cfAudiences.length > 0 ? cfAudiences : [DEFAULT_CF_ACCESS_AUD],
        certsUrl: cfCertsUrl,
        allowedEmails: cfAllowedEmails.length > 0 ? cfAllowedEmails : undefined,
      });
    },

    async findActiveManagersByApprovedEmail(email: string) {
      const normalized = email.trim().toLowerCase();
      const { data, error } = await admin
        .from('profiles')
        .select(
          'id, organization_id, employee_code, role, active, google_sub, google_email, approved_manager_email',
        )
        .eq('active', true)
        .in('role', ['owner', 'admin'])
        .ilike('approved_manager_email', normalized)
        .limit(2);
      if (error || !data) return [];
      return data as GoogleAuthProfileRecord[];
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
