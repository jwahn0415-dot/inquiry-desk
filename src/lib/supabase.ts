import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

let cached: SupabaseClient<Database> | null = null;

export function supabaseConfigured(): boolean {
  return Boolean(
    process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SECRET_KEY?.trim(),
  );
}

/**
 * 서버 전용 Supabase 클라이언트.
 * secret key 를 쓰기 때문에 RLS 를 통과합니다. 절대 클라이언트 컴포넌트에서
 * import 하지 마세요.
 */
export function getSupabase(): SupabaseClient<Database> {
  if (cached) return cached;

  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();

  if (!url || !key) {
    throw new ConfigError(
      'SUPABASE_URL / SUPABASE_SECRET_KEY 환경변수가 설정되지 않았습니다. .env.example 을 참고하세요.',
    );
  }

  cached = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'x-application-name': 'inquiry-desk' } },
  });
  return cached;
}
