import { ChatWidget } from '@/components/ChatWidget';
import { InquiryForm } from '@/components/InquiryForm';
import { business } from '@config/business';

export default function HomePage() {
  return (
    <main className="page">
      <header className="masthead">
        <h1>{business.name}</h1>
        <p>{business.tagline}</p>
        <div className="meta-row">
          <span>🕘 {business.hours}</span>
          <span>⏱ 회신 {business.responseTime}</span>
          <span>✉️ {business.contact.email}</span>
          <span>📞 {business.contact.phone}</span>
        </div>
      </header>

      <div className="layout">
        <section className="card">
          <h2>문의 남기기</h2>
          <p className="card-sub">
            담당자가 확인 후 {business.responseTime}에 회신드립니다.
          </p>
          <InquiryForm categories={[...business.categories]} />
        </section>

        <section className="card chat-card">
          <h2>AI 상담</h2>
          <p className="card-sub">
            궁금한 점을 먼저 물어보세요. 바로 답변해 드립니다.
          </p>
          <ChatWidget
            suggestions={business.faqs.slice(0, 3).map((f) => f.q)}
            botName={business.name}
          />
        </section>
      </div>

      <section className="card faq" style={{ marginTop: 24 }}>
        <h2>자주 묻는 질문</h2>
        <p className="card-sub">AI 상담에서도 같은 내용을 물어보실 수 있습니다.</p>
        {business.faqs.map((faq) => (
          <details key={faq.q}>
            <summary>{faq.q}</summary>
            <p>{faq.a}</p>
          </details>
        ))}
      </section>

      <footer className="footer">
        {business.name} · {business.contact.email} · {business.contact.phone}
      </footer>
    </main>
  );
}
