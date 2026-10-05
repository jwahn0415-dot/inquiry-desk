import { streamText, type ModelMessage } from 'ai';
import { business, buildSystemPrompt, escalation } from '@config/business';

/** Gateway 모델 ID. 문자열을 넘기면 AI SDK 가 Vercel AI Gateway 로 보냅니다. */
export const AI_MODEL = process.env.AI_MODEL?.trim() || 'openai/gpt-4o-mini';

export const STUB_MODEL = 'stub:faq-match';

/**
 * Gateway 키가 꽂혀 있는지. Vercel 에 배포되면 OIDC 토큰으로도 인증되므로
 * 둘 중 하나라도 있으면 실제 모델을 씁니다.
 */
export function gatewayConfigured(): boolean {
  return Boolean(
    process.env.AI_GATEWAY_API_KEY?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim(),
  );
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export type ReplyMeta = {
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number;
  error: string | null;
};

// --- 스텁 응답 (AI Gateway 키 설정 전) -------------------------------------
//
// 키가 없어도 "질문 받기 → 응답 생성 → 스트리밍 → DB 저장" 전 구간이 똑같이
// 동작하도록, 설정 파일의 FAQ 에서 가장 비슷한 항목을 찾아 답합니다.
// 키를 넣으면 이 분기는 타지 않습니다.

function bigrams(text: string): string[] {
  const clean = text.toLowerCase().replace(/\s+/g, '');
  const out: string[] = [];
  for (let i = 0; i + 1 < clean.length; i += 1) out.push(clean.slice(i, i + 2));
  return out;
}

function similarity(question: string, candidate: string): number {
  const qGrams = bigrams(question);
  if (qGrams.length === 0) return 0;
  const cGrams = new Set(bigrams(candidate));
  let hits = 0;
  for (const g of qGrams) if (cGrams.has(g)) hits += 1;
  return hits / qGrams.length;
}

const STUB_FOOTER = '\n\n— (AI Gateway 연결 전 임시 응답입니다)';

export function buildStubReply(question: string): string {
  const greeting = /^(안녕|hi|hello|하이|여보세요)/i.test(question.trim());
  if (greeting) {
    return `안녕하세요, ${business.name}입니다. 무엇을 도와드릴까요?\n운영 시간은 ${business.hours}이고, 문의를 남겨주시면 ${business.responseTime}에 회신드립니다.${STUB_FOOTER}`;
  }

  let best: { answer: string; score: number } | null = null;
  for (const faq of business.faqs) {
    const score = Math.max(
      similarity(question, faq.q),
      similarity(question, `${faq.q} ${faq.a}`) * 0.8,
    );
    if (!best || score > best.score) best = { answer: faq.a, score };
  }

  if (best && best.score >= 0.3) {
    return `${best.answer}${STUB_FOOTER}`;
  }

  return [
    '문의 주신 내용은 담당자 확인이 필요한 부분입니다.',
    escalation,
    `참고로 운영 시간은 ${business.hours}이며, 회신은 ${business.responseTime}에 드립니다.`,
  ].join('\n') + STUB_FOOTER;
}

function* chunkText(text: string): Generator<string> {
  // 실제 모델 스트리밍과 비슷한 입력 체험을 주기 위해 조각내서 보냅니다.
  const size = 12;
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- 스트리밍 응답 ----------------------------------------------------------

export type StreamReplyOptions = {
  turns: ChatTurn[];
  /** 스트림이 끝나면(성공/실패/중단 모두) 반드시 한 번 호출됩니다. */
  onDone: (text: string, meta: ReplyMeta) => Promise<void> | void;
};

/** 컨텍스트로 넘길 최근 대화 수 (질문+답변 쌍 기준). */
export const CONTEXT_TURNS = 20;

export function streamReply({
  turns,
  onDone,
}: StreamReplyOptions): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const startedAt = Date.now();
  const useGateway = gatewayConfigured();

  let text = '';
  let model = useGateway ? AI_MODEL : STUB_MODEL;
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  let error: string | null = null;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const push = (delta: string) => {
        text += delta;
        controller.enqueue(encoder.encode(delta));
      };

      try {
        if (useGateway) {
          const messages: ModelMessage[] = turns.slice(-CONTEXT_TURNS * 2).map((t) => ({
            role: t.role,
            content: t.content,
          }));

          const result = streamText({
            model: AI_MODEL,
            system: buildSystemPrompt(),
            messages,
            temperature: 0.3,
            maxOutputTokens: 800,
          });

          for await (const delta of result.textStream) push(delta);

          const usage = await result.usage;
          promptTokens = usage.inputTokens ?? null;
          completionTokens = usage.outputTokens ?? null;
        } else {
          const question = [...turns].reverse().find((t) => t.role === 'user')?.content ?? '';
          for (const piece of chunkText(buildStubReply(question))) {
            push(piece);
            await sleep(18);
          }
        }
      } catch (err) {
        error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        const notice =
          '\n\n죄송합니다. 지금 답변을 생성하지 못했습니다. 잠시 후 다시 시도해 주시거나, 아래 문의폼으로 남겨주시면 담당자가 직접 답변드립니다.';
        try {
          push(notice);
        } catch {
          // 클라이언트가 이미 끊은 경우
        }
      } finally {
        try {
          await onDone(text, {
            model,
            promptTokens,
            completionTokens,
            latencyMs: Date.now() - startedAt,
            error,
          });
        } catch (saveErr) {
          console.error('[ai] 응답 저장 실패', saveErr);
        }
        controller.close();
      }
    },
  });
}
