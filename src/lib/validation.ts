import { z } from 'zod';
import { business } from '@config/business';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const inquirySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '이름을 입력해 주세요.')
    .max(60, '이름이 너무 깁니다.'),
  email: z
    .string()
    .trim()
    .min(1, '이메일을 입력해 주세요.')
    .max(180, '이메일이 너무 깁니다.')
    .refine((v) => EMAIL_RE.test(v), '이메일 형식이 올바르지 않습니다.'),
  phone: z
    .string()
    .trim()
    .max(40, '연락처가 너무 깁니다.')
    .optional()
    .or(z.literal('')),
  company: z
    .string()
    .trim()
    .max(120, '회사명이 너무 깁니다.')
    .optional()
    .or(z.literal('')),
  category: z
    .string()
    .trim()
    .max(60)
    .optional()
    .or(z.literal('')),
  message: z
    .string()
    .trim()
    .min(5, '문의 내용을 5자 이상 입력해 주세요.')
    .max(5000, '문의 내용이 너무 깁니다. 5000자 이내로 작성해 주세요.'),
});

export type InquiryInput = z.infer<typeof inquirySchema>;

export const chatSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, '메시지를 입력해 주세요.')
    .max(2000, '메시지가 너무 깁니다. 2000자 이내로 입력해 주세요.'),
});

/** 선택한 문의 유형이 설정 파일의 목록에 있는지 확인. 없으면 '기타' 로. */
export function normalizeCategory(value: string | undefined): string | null {
  if (!value) return null;
  const allowed = business.categories as readonly string[];
  return allowed.includes(value) ? value : '기타';
}

/** zod 에러를 필드별 메시지 맵으로 변환. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
