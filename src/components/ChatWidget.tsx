'use client';

import { useEffect, useRef, useState } from 'react';

type Props = { suggestions: string[]; botName: string };

type Message = {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  failed?: boolean;
};

let nextId = 1;

export function ChatWidget({ suggestions, botName }: Props) {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 0,
      role: 'assistant',
      content: `안녕하세요, ${botName} AI 상담입니다. 궁금한 점을 편하게 물어보세요.`,
    },
  ]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || streaming) return;

    setInput('');
    setStreaming(true);

    const userMessage: Message = { id: nextId++, role: 'user', content: question };
    const replyId = nextId++;

    setMessages((prev) => [
      ...prev,
      userMessage,
      { id: replyId, role: 'assistant', content: '' },
    ]);

    const appendToReply = (delta: string) =>
      setMessages((prev) =>
        prev.map((m) => (m.id === replyId ? { ...m, content: m.content + delta } : m)),
      );

    const failReply = (reason: string) =>
      setMessages((prev) =>
        prev.map((m) =>
          m.id === replyId ? { ...m, content: reason, failed: true } : m,
        ),
      );

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ message: question }),
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        failReply(data?.error ?? '답변을 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        appendToReply(decoder.decode(value, { stream: true }));
      }

      const tail = decoder.decode();
      if (tail) appendToReply(tail);
    } catch {
      failReply('네트워크 오류로 답변을 받지 못했습니다. 연결을 확인해 주세요.');
    } finally {
      setStreaming(false);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === replyId && !m.content.trim()
            ? { ...m, content: '답변이 비어 있습니다. 다시 질문해 주세요.', failed: true }
            : m,
        ),
      );
    }
  }

  const waitingForFirstChunk =
    streaming && messages[messages.length - 1]?.content === '';

  return (
    <div data-testid="chat-widget">
      <div className="chat-log" ref={logRef} aria-live="polite" data-testid="chat-log">
        {messages.map((m) => {
          if (m.role === 'assistant' && m.content === '' && streaming) {
            return (
              <div key={m.id} className="bubble bubble-bot" data-testid="chat-typing">
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="sr-only">답변 작성 중</span>
              </div>
            );
          }
          return (
            <div
              key={m.id}
              className={
                m.role === 'user'
                  ? 'bubble bubble-user'
                  : m.failed
                    ? 'bubble bubble-error'
                    : 'bubble bubble-bot'
              }
              data-testid={m.role === 'user' ? 'chat-user-message' : 'chat-bot-message'}
            >
              {m.content}
            </div>
          );
        })}
      </div>

      {messages.length <= 1 && suggestions.length > 0 ? (
        <div className="suggestions">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="suggestion"
              disabled={streaming}
              onClick={() => void send(s)}
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <label className="sr-only" htmlFor="chat-input">
          상담 질문 입력
        </label>
        <input
          id="chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={streaming ? '답변을 기다리는 중…' : '무엇이든 물어보세요'}
          disabled={streaming}
          maxLength={2000}
          autoComplete="off"
          data-testid="chat-input"
        />
        <button
          type="submit"
          className="chat-send"
          disabled={streaming || !input.trim()}
          data-testid="chat-send"
        >
          {waitingForFirstChunk ? '…' : '보내기'}
        </button>
      </form>

      <p className="chat-hint">
        대화 내용은 상담 품질 개선과 담당자 확인을 위해 저장됩니다.
      </p>
    </div>
  );
}
