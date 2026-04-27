import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";

export const runtime = "nodejs";
export const maxDuration = 60;

const SUMMARY_PROMPT = (transcript: string) => `다음은 회의 전사 내용이야. 회의록 형식으로 정리해줘.

전사:
"""
${transcript}
"""

다음 형식으로 정확히 마크다운으로 답변해줘 (다른 설명 없이 회의록만):

## 한 줄 요약
(1-2 문장으로 회의의 핵심)

## 주요 논의 사항
- 항목 1
- 항목 2
- 항목 3

## 결정 사항
- 결정 1
- 결정 2

## 미해결 이슈
- 이슈 1
- 이슈 2`;

const ACTIONS_PROMPT = (transcript: string) => `다음 회의 내용에서 액션 아이템을 추출해줘. JSON 배열로만 반환하고 다른 설명은 절대 포함하지 마.

회의 내용:
"""
${transcript}
"""

형식:
[{"task":"할 일 내용","owner":"담당자 이름 또는 미정","due":"기한 또는 미정","priority":"high"}]

priority는 반드시 "high", "medium", "low" 중 하나여야 해.
액션 아이템이 없으면 빈 배열 []을 반환해.
JSON 외에는 아무것도 출력하지 마. 코드 블록 표시(\`\`\`)도 사용하지 마.`;

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "서버에 ANTHROPIC_API_KEY 환경변수가 설정되지 않았습니다." },
        { status: 500 }
      );
    }

    const body = await req.json();
    const { transcript, mode } = body as { transcript?: string; mode?: string };

    if (!transcript || typeof transcript !== "string") {
      return NextResponse.json({ error: "transcript가 필요합니다." }, { status: 400 });
    }
    if (mode !== "summary" && mode !== "actions") {
      return NextResponse.json({ error: "mode는 summary 또는 actions여야 합니다." }, { status: 400 });
    }

    // 너무 긴 전사는 자르기 (대략 30,000자 = 한국어 기준 충분히 긴 회의)
    const cleanTranscript = transcript.slice(0, 30000);

    const client = new Anthropic({ apiKey });

    const prompt = mode === "summary" ? SUMMARY_PROMPT(cleanTranscript) : ACTIONS_PROMPT(cleanTranscript);

    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2000,
      messages: [{ role: "user", content: prompt }],
    });

    const textBlock = response.content.find((b: any) => b.type === "text") as any;
    const text = textBlock && textBlock.type === "text" ? textBlock.text : "";

    if (mode === "summary") {
      return NextResponse.json({ result: text });
    } else {
      // JSON 파싱
      let jsonText = text.trim();
      // 혹시 코드블록으로 감싸져 있으면 제거
      jsonText = jsonText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
      // 첫 [ 부터 마지막 ] 까지만
      const start = jsonText.indexOf("[");
      const end = jsonText.lastIndexOf("]");
      if (start !== -1 && end !== -1) {
        jsonText = jsonText.slice(start, end + 1);
      }
      try {
        const parsed = JSON.parse(jsonText);
        if (!Array.isArray(parsed)) throw new Error("배열이 아닙니다");
        // 각 항목 정규화
        const normalized = parsed
          .filter((item: any) => item && typeof item === "object")
          .map((item: any) => ({
            task: String(item.task || "").trim() || "(내용 없음)",
            owner: String(item.owner || "미정").trim() || "미정",
            due: String(item.due || "미정").trim() || "미정",
            priority: ["high", "medium", "low"].includes(item.priority) ? item.priority : "medium",
          }));
        return NextResponse.json({ result: normalized });
      } catch (e: any) {
        console.error("JSON 파싱 실패:", e, "원문:", text);
        return NextResponse.json(
          { error: "AI 응답을 파싱하지 못했습니다. 다시 시도해주세요." },
          { status: 500 }
        );
      }
    }
  } catch (e: any) {
    console.error("API 라우트 오류:", e);
    const msg = e?.message || "알 수 없는 오류";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
