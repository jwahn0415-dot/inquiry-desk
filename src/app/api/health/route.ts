import { NextResponse } from 'next/server';
import { AI_MODEL, STUB_MODEL, gatewayConfigured } from '@/lib/ai';
import { getSupabase, supabaseConfigured } from '@/lib/supabase';
import { telegramConfigured } from '@/lib/telegram';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 검증 루프가 배포 상태를 한 번에 확인하는 엔드포인트. */
export async function GET() {
  let database = 'not_configured';

  if (supabaseConfigured()) {
    try {
      const { error } = await getSupabase()
        .from('inquiries')
        .select('id', { head: true, count: 'exact' });
      database = error ? `error: ${error.message}` : 'ok';
    } catch (err) {
      database = `error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const checks = {
    database,
    telegram: telegramConfigured() ? 'configured' : 'not_configured',
    ai: gatewayConfigured() ? 'configured' : 'stub',
    model: gatewayConfigured() ? AI_MODEL : STUB_MODEL,
  };

  return NextResponse.json(
    { ok: database === 'ok', checks },
    { status: database === 'ok' ? 200 : 503 },
  );
}
