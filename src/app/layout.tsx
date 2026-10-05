import type { Metadata } from 'next';
import { business } from '@config/business';
import './globals.css';

export const metadata: Metadata = {
  title: `${business.name} | 문의하기`,
  description: business.tagline,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
