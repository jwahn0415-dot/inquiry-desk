import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { ConfigError, getSupabase } from '@/lib/supabase';
import { notifyNewInquiry } from '@/lib/telegram';
import { fieldErrors, inquirySchema, normalizeCategory } from '@/lib/validation';
import { resolveVisitorKey } from '@/lib/visitor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function siteUrlFrom(h: Headers): string | null {
  const origin = h.get('origin');
  if (origin) return origin;
  const host = h.get('host');
  return host ? `https://${host}` : null;
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: '요청 본문을 읽을 수 없습니다.' },
      { status: 400 },
    );
  }

  const parsed = inquirySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: '입력값을 확인해 주세요.',
        fields: fieldErrors(parsed.error),
      },
      { status: 422 },
    );
  }

  const input = parsed.data;

  let supabase;
  try {
    supabase = getSupabase();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error('[inquiries] 설정 누락', err.message);
      return NextResponse.json(
        { ok: false, error: '서버 설정이 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.' },
        { status: 503 },
      );
    }
    throw err;
  }

  const { visitorKey } = await resolveVisitorKey();
  const h = await headers();
  const userAgent = h.get('user-agent');
  const referrer = h.get('referer');

  // 같은 방문자의 AI 상담 세션이 있으면 문의 건과 연결합니다.
  const { data: session } = await supabase
    .from('chat_sessions')
    .select('id, message_count')
    .eq('visitor_key', visitorKey)
    .maybeSingle();

  const { data: inquiry, error: insertError } = await supabase
    .from('inquiries')
    .insert({
      name: input.name,
      email: input.email,
      phone: input.phone || null,
      company: input.company || null,
      category: normalizeCategory(input.category),
      message: input.message,
      visitor_key: visitorKey,
      chat_session_id: session?.id ?? null,
      user_agent: userAgent,
      referrer,
    })
    .select('id, created_at')
    .single();

  if (insertError || !inquiry) {
    console.error('[inquiries] 저장 실패', insertError);
    return NextResponse.json(
      { ok: false, error: '문의를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' },
      { status: 500 },
    );
  }

  // 상담 세션에도 연락처를 남겨, 문의자별 대화를 이름으로 찾을 수 있게 합니다.
  if (session) {
    await supabase
      .from('chat_sessions')
      .update({
        display_name: input.name,
        email: input.email,
        phone: input.phone || null,
      })
      .eq('id', session.id);
  }

  const notified = await notifyNewInquiry({
    id: inquiry.id,
    name: input.name,
    email: input.email,
    phone: input.phone || null,
    company: input.company || null,
    category: normalizeCategory(input.category),
    message: input.message,
    chatMessageCount: session?.message_count ?? 0,
    siteUrl: siteUrlFrom(h),
  });

  const { error: updateError } = await supabase
    .from('inquiries')
    .update({
      telegram_status: notified.status,
      telegram_notified_at: notified.status === 'sent' ? new Date().toISOString() : null,
      telegram_error: notified.error,
    })
    .eq('id', inquiry.id);

  if (updateError) {
    // 알림 상태 기록 실패는 문의 접수 자체를 실패로 돌리지 않습니다.
    console.error('[inquiries] 알림 상태 기록 실패', updateError);
  }

  return NextResponse.json(
    {
      ok: true,
      id: inquiry.id,
      createdAt: inquiry.created_at,
      telegram: notified.status,
      linkedChatSession: session?.id ?? null,
    },
    { status: 201 },
  );
}
