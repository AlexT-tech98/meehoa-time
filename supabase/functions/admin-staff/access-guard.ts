const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ManagerGrantRecord {
  session_id: string;
  user_id: string;
  cf_access_exp: string;
  revoked_at: string | null;
}

export interface ManagerActorContext {
  id: string;
  role: string;
  active: boolean;
}

export type ManagerGrantVerifyResult =
  | { ok: true; sessionId: string }
  | { ok: false; status: number; error: string };

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1] || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return null;
  const padLen = (4 - (parts[1].length % 4)) % 4;
  const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function extractBearerSessionId(
  authorizationHeader: string | null,
  expectedUserId: string,
): string | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return null;
  const payload = decodeJwtPayload(match[1]);
  if (!payload || payload.sub !== expectedUserId) return null;
  const sessionId = payload.session_id;
  if (typeof sessionId !== 'string' || !UUID_RE.test(sessionId)) return null;
  return sessionId.toLowerCase();
}

export async function verifyManagerGrantForSession(
  authorizationHeader: string | null,
  actor: ManagerActorContext | null,
  lookupGrant: (sessionId: string, userId: string) => Promise<ManagerGrantRecord | null>,
  isSessionActive: (sessionId: string, userId: string) => Promise<boolean>,
  nowMs: number = Date.now(),
): Promise<ManagerGrantVerifyResult> {
  if (!actor || !actor.active) {
    return { ok: false, status: 403, error: 'PROFILE_NOT_ACTIVE' };
  }
  if (!['owner', 'admin'].includes(actor.role)) {
    return { ok: false, status: 403, error: 'MANAGER_REQUIRED' };
  }

  const sessionId = extractBearerSessionId(authorizationHeader, actor.id);
  if (!sessionId) {
    return { ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' };
  }

  const grant = await lookupGrant(sessionId, actor.id);
  if (!grant || grant.revoked_at !== null) {
    return { ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' };
  }

  const expMs = Date.parse(grant.cf_access_exp);
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return { ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' };
  }

  const sessionActive = await isSessionActive(sessionId, actor.id);
  if (!sessionActive) {
    return { ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' };
  }

  return { ok: true, sessionId };
}
