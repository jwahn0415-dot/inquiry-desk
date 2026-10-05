import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  AI_MODEL,
  CONTEXT_TURNS,
  STUB_MODEL,
  gatewayConfigured,
  streamReply,
  type ChatTurn,
} from '@/lib/ai';
import { ConfigError, getSupabase } from '@/lib/supabase';
import { chatSchema, fieldErrors } from '@/lib/validation';
import { resolveVisitorKey } from '@/lib/visitor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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

  const parsed = chatSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: '메시지를 확인해 주세요.', fields: fieldErrors(parsed.error) },
      { status: 422 },
    );
  }

  let supabase;
  try {
    supabase = getSupabase();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error('[chat] 설정 누락', err.message);
      return NextResponse.json(
        { ok: false, error: '상담 기능이 아직 설정되지 않았습니다.' },
        { status: 503 },
      );
    }
    throw err;
  }

  const { visitorKey } = await resolveVisitorKey();
  const h = await headers();

  // 방문자 1명 = 상담 세션 1개. 이 세션 ID 가 "문의자별 구분" 의 기준입니다.
  const { data: session, error: sessionError } = await supabase
    .from('chat_sessions')
    .upsert(
      {
        visitor_key: visitorKey,
        user_agent: h.get('user-agent'),
        referrer: h.get('referer'),
      },
      { onConflict: 'visitor_key' },
    )
    .select('id')
    .single();

  if (sessionError || !session) {
    console.error('[chat] 세션 생성 실패', sessionError);
    return NextResponse.json(
      { ok: false, error: '상담 세션을 열지 못했습니다. 잠시 후 다시 시도해 주세요.' },
      { status: 500 },
    );
  }

  const sessionId = session.id;

  // 질문을 먼저 저장합니다. 응답 생성이 실패해도 질문은 남습니다.
  const { error: userMsgError } = await supabase.from('chat_messages').insert({
    session_id: sessionId,
    role: 'user',
    content: parsed.data.message,
  });

  if (userMsgError) {
    console.error('[chat] 질문 저장 실패', userMsgError);
    return NextResponse.json(
      { ok: false, error: '질문을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' },
      { status: 500 },
    );
  }

  // 같은 세션의 최근 대화를 컨텍스트로 불러옵니다 (방금 저장한 질문 포함).
  const { data: recent } = await supabase
    .from('chat_messages')
    .select('id, role, content')
    .eq('session_id', sessionId)
    .in('role', ['user', 'assistant'])
    .order('id', { ascending: false })
    .limit(CONTEXT_TURNS * 2);

  const turns: ChatTurn[] = (recent ?? [])
    .slice()
    .reverse()
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    }));

  const stream = streamReply({
    turns,
    onDone: async (text, meta) => {
      const { error } = await supabase.from('chat_messages').insert({
        session_id: sessionId,
        role: 'assistant',
        content: text.trim() || '(응답이 생성되지 않았습니다)',
        model: meta.model,
        prompt_tokens: meta.promptTokens,
        completion_tokens: meta.completionTokens,
        latency_ms: meta.latencyMs,
        error: meta.error,
      });
      if (error) console.error('[chat] 응답 저장 실패', error);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Chat-Session': sessionId,
      'X-Chat-Model': gatewayConfigured() ? AI_MODEL : STUB_MODEL,
    },
  });
}
