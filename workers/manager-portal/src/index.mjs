import { extractAccessAssertionToken, verifyCloudflareAccessJwt } from './cf-access.mjs';

function jsonReply(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function parseCsvEnv(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export async function handleManagerPortalRequest(request, env, options = {}) {
  const url = new URL(request.url);

  if (url.pathname === '/api/manager-login') {
    if (request.method !== 'POST') {
      return jsonReply({ error: 'METHOD_NOT_ALLOWED' }, 405);
    }

    const supabaseUrl = String(env?.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const supabaseKey = String(env?.SUPABASE_PUBLISHABLE_KEY || '').trim();
    const cfIssuer = String(env?.CF_ACCESS_ISSUER || '').trim();
    const cfAudiences = parseCsvEnv(env?.CF_ACCESS_AUD);
    const cfCertsUrl = String(env?.CF_ACCESS_CERTS_URL || '').trim() || undefined;
    const cfAllowedEmails = parseCsvEnv(env?.CF_ACCESS_ALLOWED_EMAILS);

    if (!supabaseUrl || !supabaseKey || !cfIssuer || cfAudiences.length === 0) {
      return jsonReply({ error: 'MANAGER_PORTAL_MISCONFIGURED' }, 503);
    }

    const accessToken = extractAccessAssertionToken(request);
    const accessCheck = await verifyCloudflareAccessJwt(
      accessToken,
      {
        issuer: cfIssuer,
        audiences: cfAudiences,
        certsUrl: cfCertsUrl,
        allowedEmails: cfAllowedEmails.length > 0 ? cfAllowedEmails : undefined,
      },
      options,
    );

    if (!accessCheck.ok) {
      return jsonReply({ error: 'MANAGER_ACCESS_REQUIRED' }, 403);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonReply({ error: 'INVALID_LOGIN_PAYLOAD' }, 400);
    }

    const employeeCode =
      typeof body?.employeeCode === 'string' ? body.employeeCode.trim().toUpperCase() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if ((!employeeCode && !email) || !password) {
      return jsonReply({ error: 'INVALID_LOGIN_PAYLOAD' }, 400);
    }

    const forwardHeaders = {
      'Content-Type': 'application/json',
      apikey: supabaseKey,
      'Cf-Access-Jwt-Assertion': accessToken,
    };
    const clientIp = request.headers.get('cf-connecting-ip');
    const forwardedFor = request.headers.get('x-forwarded-for');
    if (clientIp) forwardHeaders['cf-connecting-ip'] = clientIp;
    if (forwardedFor) forwardHeaders['x-forwarded-for'] = forwardedFor;

    const fetchImpl = options.fetchImpl ?? fetch;
    let upstreamRes;
    try {
      upstreamRes = await fetchImpl(`${supabaseUrl}/functions/v1/employee-login`, {
        method: 'POST',
        headers: forwardHeaders,
        body: JSON.stringify({
          ...(employeeCode ? { employeeCode } : {}),
          ...(email && !employeeCode ? { email } : {}),
          password,
          portal: 'manager',
        }),
      });
    } catch {
      return jsonReply({ error: 'LOGIN_UPSTREAM_UNAVAILABLE' }, 502);
    }

    const rawText = await upstreamRes.text();
    const retryAfter = upstreamRes.headers.get('retry-after');
    let parsedBody;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = { error: upstreamRes.ok ? 'INVALID_UPSTREAM_RESPONSE' : 'LOGIN_FAILED' };
      return jsonReply(parsedBody, upstreamRes.ok ? 502 : upstreamRes.status);
    }

    return jsonReply(
      parsedBody,
      upstreamRes.status,
      retryAfter ? { 'Retry-After': retryAfter } : {},
    );
  }

  if (url.pathname.startsWith('/api/')) {
    return jsonReply({ error: 'NOT_FOUND' }, 404);
  }

  if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
    return env.ASSETS.fetch(request);
  }

  return new Response('Not found', { status: 404 });
}

const managerPortalWorker = {
  async fetch(request, env) {
    return handleManagerPortalRequest(request, env);
  },
};

export default managerPortalWorker;
