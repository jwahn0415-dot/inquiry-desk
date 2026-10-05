'use client';

import { useState } from 'react';

type Props = { categories: string[] };

type FormState = {
  name: string;
  email: string;
  phone: string;
  company: string;
  category: string;
  message: string;
};

const EMPTY: FormState = {
  name: '',
  email: '',
  phone: '',
  company: '',
  category: '',
  message: '',
};

type ApiResponse = {
  ok: boolean;
  id?: string;
  error?: string;
  fields?: Record<string, string>;
};

export function InquiryForm({ categories }: Props) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const update = (key: keyof FormState) => (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    setPending(true);
    setFormError(null);
    setFieldErrors({});

    try {
      const res = await fetch('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(form),
      });

      const data = (await res.json().catch(() => null)) as ApiResponse | null;

      if (!res.ok || !data?.ok) {
        if (data?.fields) setFieldErrors(data.fields);
        setFormError(data?.error ?? '문의를 전송하지 못했습니다. 잠시 후 다시 시도해 주세요.');
        return;
      }

      setSubmitted(data.id ?? '');
      setForm(EMPTY);
    } catch {
      setFormError('네트워크 오류로 전송하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.');
    } finally {
      setPending(false);
    }
  }

  if (submitted !== null) {
    return (
      <div>
        <div className="notice notice-success" data-testid="inquiry-success" role="status">
          문의가 정상적으로 접수되었습니다. 담당자가 확인 후 연락드립니다.
          {submitted ? (
            <>
              <br />
              접수번호: <code>{submitted}</code>
            </>
          ) : null}
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => setSubmitted(null)}
          data-testid="inquiry-reset"
        >
          문의 하나 더 남기기
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate data-testid="inquiry-form">
      {formError ? (
        <div className="notice notice-error" data-testid="inquiry-error" role="alert">
          {formError}
        </div>
      ) : null}

      <div className="grid-2">
        <div className="field">
          <label htmlFor="name">
            이름<span className="req">*</span>
          </label>
          <input
            id="name"
            name="name"
            value={form.name}
            onChange={update('name')}
            autoComplete="name"
            aria-invalid={Boolean(fieldErrors.name)}
            maxLength={60}
          />
          {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
        </div>

        <div className="field">
          <label htmlFor="email">
            이메일<span className="req">*</span>
          </label>
          <input
            id="email"
            name="email"
            type="email"
            value={form.email}
            onChange={update('email')}
            autoComplete="email"
            aria-invalid={Boolean(fieldErrors.email)}
            maxLength={180}
          />
          {fieldErrors.email ? <p className="field-error">{fieldErrors.email}</p> : null}
        </div>
      </div>

      <div className="grid-2">
        <div className="field">
          <label htmlFor="phone">연락처</label>
          <input
            id="phone"
            name="phone"
            value={form.phone}
            onChange={update('phone')}
            autoComplete="tel"
            placeholder="선택 사항"
            maxLength={40}
          />
          {fieldErrors.phone ? <p className="field-error">{fieldErrors.phone}</p> : null}
        </div>

        <div className="field">
          <label htmlFor="company">회사/기관</label>
          <input
            id="company"
            name="company"
            value={form.company}
            onChange={update('company')}
            autoComplete="organization"
            placeholder="선택 사항"
            maxLength={120}
          />
        </div>
      </div>

      <div className="field">
        <label htmlFor="category">문의 유형</label>
        <select
          id="category"
          name="category"
          value={form.category}
          onChange={update('category')}
        >
          <option value="">선택해 주세요</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor="message">
          문의 내용<span className="req">*</span>
        </label>
        <textarea
          id="message"
          name="message"
          value={form.message}
          onChange={update('message')}
          aria-invalid={Boolean(fieldErrors.message)}
          placeholder="필요한 내용을 자세히 적어주시면 더 정확하게 답변드릴 수 있습니다."
          maxLength={5000}
        />
        {fieldErrors.message ? (
          <p className="field-error">{fieldErrors.message}</p>
        ) : null}
      </div>

      <button
        type="submit"
        className="btn-primary"
        disabled={pending}
        data-testid="inquiry-submit"
      >
        {pending ? '전송 중…' : '문의 보내기'}
      </button>

      <p className="privacy-note">
        남겨주신 정보는 문의 응대 목적으로만 사용합니다.
      </p>
    </form>
  );
}
