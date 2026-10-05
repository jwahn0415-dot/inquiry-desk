import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';

export const VISITOR_COOKIE = 'idq_visitor';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * 문의자(방문자)를 구분하는 키. httpOnly 쿠키라 브라우저에서 위조할 수 없고,
 * 이 키로 챗 대화와 문의폼 제출이 같은 사람으로 묶입니다.
 */
export async function resolveVisitorKey(): Promise<{
  visitorKey: string;
  isNew: boolean;
}> {
  const store = await cookies();
  const existing = store.get(VISITOR_COOKIE)?.value;

  if (existing && UUID_RE.test(existing)) {
    return { visitorKey: existing, isNew: false };
  }

  const visitorKey = randomUUID();
  store.set(VISITOR_COOKIE, visitorKey, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ONE_YEAR,
  });

  return { visitorKey, isNew: true };
}
