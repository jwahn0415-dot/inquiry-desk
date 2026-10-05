import { business } from '@config/business';

export type TelegramStatus = 'sent' | 'skipped' | 'failed';
export type TelegramResult = { status: TelegramStatus; error: string | null };

const TIMEOUT_MS = 10_000;

export function telegramConfigured(): boolean {
  return Boolean(
    process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim(),
  );
}

/** 텔레그램 HTML parse_mode 에서 깨지는 문자 escape. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export type InquiryNotification = {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  company?: string | null;
  category?: string | null;
  message: string;
  chatMessageCount?: number;
  siteUrl?: string | null;
};

export function buildInquiryMessage(i: InquiryNotification): string {
  const lines = [
    `🔔 <b>새 문의가 접수되었습니다</b>`,
    `<i>${esc(business.name)}</i>`,
    '',
    `👤 <b>이름</b>: ${esc(i.name)}`,
    `✉️ <b>이메일</b>: ${esc(i.email)}`,
  ];

  if (i.phone) lines.push(`📞 <b>연락처</b>: ${esc(i.phone)}`);
  if (i.company) lines.push(`🏢 <b>회사</b>: ${esc(i.company)}`);
  if (i.category) lines.push(`🏷 <b>유형</b>: ${esc(i.category)}`);

  if (i.chatMessageCount && i.chatMessageCount > 0) {
    lines.push(`💬 <b>이전 AI 상담</b>: ${i.chatMessageCount}개 메시지 있음`);
  }

  const body = i.message.length > 1500 ? `${i.message.slice(0, 1500)}…` : i.message;
  lines.push('', '📝 <b>문의 내용</b>', `<pre>${esc(body)}</pre>`);
  lines.push('', `🆔 <code>${esc(i.id)}</code>`);
  if (i.siteUrl) lines.push(`🔗 ${esc(i.siteUrl)}`);

  return lines.join('\n');
}

/**
 * 문의 알림 발송. 토큰이 없으면 'skipped' 를 돌려주고 호출자는 그대로 진행합니다.
 * 알림 실패가 문의 저장을 망가뜨리면 안 되므로 절대 throw 하지 않습니다.
 */
export async function notifyNewInquiry(
  inquiry: InquiryNotification,
): Promise<TelegramResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();

  if (!token || !chatId) {
    return {
      status: 'skipped',
      error: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 가 설정되지 않았습니다.',
    };
  }

  const base = process.env.TELEGRAM_API_BASE?.trim() || 'https://api.telegram.org';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(`${base}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: buildInquiryMessage(inquiry),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    const payload = (await res.json().catch(() => null)) as
      | { ok?: boolean; description?: string }
      | null;

    if (!res.ok || payload?.ok === false) {
      const detail = payload?.description ?? `HTTP ${res.status}`;
      return { status: 'failed', error: `텔레그램 전송 실패: ${detail}` };
    }

    return { status: 'sent', error: null };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { status: 'failed', error: `텔레그램 전송 오류: ${reason}` };
  } finally {
    clearTimeout(timer);
  }
}
