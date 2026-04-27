import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "회의록 AI 어시스턴트",
  description: "녹음, 전사, AI 정리를 한 번에",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
