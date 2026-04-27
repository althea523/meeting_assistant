"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";

// Web Speech API 타입 선언
declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

interface Segment {
  time: string;
  text: string;
}

interface ActionItem {
  task: string;
  owner: string;
  due: string;
  priority: "high" | "medium" | "low";
}

type TabType = "transcript" | "summary" | "actions";

export default function Home() {
  // 녹음 상태
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [interim, setInterim] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [language, setLanguage] = useState("ko-KR");
  const [browserSupport, setBrowserSupport] = useState<boolean | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [audioLevel, setAudioLevel] = useState<number[]>(Array(8).fill(0));

  // UI 상태
  const [activeTab, setActiveTab] = useState<TabType>("transcript");
  const [summary, setSummary] = useState("");
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingType, setProcessingType] = useState<"summary" | "actions" | "">("");
  const [copyFeedback, setCopyFeedback] = useState("");

  // refs (재시작 시에도 안정적인 참조 유지)
  const recognitionRef = useRef<any>(null);
  const isRecordingRef = useRef(false);
  const isPausedRef = useRef(false);
  const startTimeRef = useRef(0);
  const elapsedBeforePauseRef = useRef(0);
  const segmentsRef = useRef<Segment[]>([]);
  const transcriptBoxRef = useRef<HTMLDivElement>(null);

  // 오디오 분석
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  // 브라우저 호환성 체크
  useEffect(() => {
    if (typeof window === "undefined") return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    setBrowserSupport(!!SR);
  }, []);

  // unmount 시 모든 리소스 정리 (페이지 이동/새로고침 시 마이크 LED 꺼지도록)
  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      isPausedRef.current = false;
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (e) {}
        recognitionRef.current = null;
      }
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, []);

  // 타이머
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const interval = setInterval(() => {
      setElapsed(elapsedBeforePauseRef.current + (Date.now() - startTimeRef.current));
    }, 500);
    return () => clearInterval(interval);
  }, [isRecording, isPaused]);

  // segments 동기화
  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  // 자동 스크롤
  useEffect(() => {
    if (transcriptBoxRef.current) {
      transcriptBoxRef.current.scrollTop = transcriptBoxRef.current.scrollHeight;
    }
  }, [segments, interim]);

  const formatTime = (ms: number): string => {
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  // 오디오 레벨 시각화 시작
  const startAudioVisualization = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioContextRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyserRef.current = analyser;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!isRecordingRef.current) return;
        analyser.getByteFrequencyData(dataArray);
        const levels: number[] = [];
        for (let i = 0; i < 8; i++) {
          levels.push(dataArray[i * 2] || 0);
        }
        setAudioLevel(levels);
        animationFrameRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      console.warn("오디오 시각화 초기화 실패:", e);
    }
  }, []);

  const stopAudioVisualization = useCallback(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    setAudioLevel(Array(8).fill(0));
  }, []);

  // 녹음 시작
  const startRecording = useCallback(async () => {
    setErrorMessage("");
    if (typeof window === "undefined") return;

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setErrorMessage(
        "이 브라우저는 음성 인식을 지원하지 않습니다. Chrome, Edge 또는 Safari(최신 버전)를 사용해주세요."
      );
      return;
    }

    // mediaDevices가 없으면 (HTTP 환경 등) 명시적 안내
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMessage(
        "마이크 접근이 차단되어 있습니다. HTTPS 환경에서만 동작합니다 (localhost 또는 https://...)."
      );
      return;
    }

    // 마이크 권한 미리 요청 (Web Speech API보다 명확한 에러 처리 가능)
    try {
      const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // 권한만 확인하고 즉시 트랙 중지 (실제 캡처는 startAudioVisualization에서 새로 시작)
      tempStream.getTracks().forEach((t) => t.stop());
    } catch (e: any) {
      if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError") {
        setErrorMessage("마이크 권한이 거부되었습니다. 브라우저 주소창의 자물쇠 아이콘에서 마이크를 허용해주세요.");
      } else if (e.name === "NotFoundError" || e.name === "DevicesNotFoundError") {
        setErrorMessage("마이크를 찾을 수 없습니다. 마이크가 연결되어 있는지 확인해주세요.");
      } else if (e.name === "NotReadableError") {
        setErrorMessage("다른 앱에서 마이크를 사용 중입니다. 다른 앱을 종료하고 다시 시도해주세요.");
      } else {
        setErrorMessage(`마이크 접근 실패: ${e.message || e.name}`);
      }
      return;
    }

    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = language;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: any) => {
      let interimTranscript = "";
      const newSegments: Segment[] = [];

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript.trim();
        if (!text) continue;
        if (result.isFinal) {
          const elapsedMs = elapsedBeforePauseRef.current + (Date.now() - startTimeRef.current);
          newSegments.push({ time: formatTime(elapsedMs), text });
        } else {
          interimTranscript += text + " ";
        }
      }
      if (newSegments.length > 0) {
        setSegments((prev) => [...prev, ...newSegments]);
      }
      setInterim(interimTranscript.trim());
    };

    recognition.onerror = (e: any) => {
      console.warn("음성 인식 오류:", e.error);
      // no-speech, aborted 같은 사소한 에러는 자동 재시작에 맡김
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setErrorMessage("마이크 권한이 거부되었습니다. 브라우저 설정에서 허용해주세요.");
        // 직접 정리 (stopRecordingInternal 호출 시 클로저 이슈 방지)
        isRecordingRef.current = false;
        isPausedRef.current = false;
        try { recognition.stop(); } catch (e) {}
        setIsRecording(false);
        setIsPaused(false);
        setInterim("");
        stopAudioVisualization();
      } else if (e.error === "audio-capture") {
        setErrorMessage("오디오 캡처 실패. 마이크가 다른 앱에서 사용 중인지 확인해주세요.");
        isRecordingRef.current = false;
        isPausedRef.current = false;
        try { recognition.stop(); } catch (e) {}
        setIsRecording(false);
        setIsPaused(false);
        setInterim("");
        stopAudioVisualization();
      } else if (e.error === "network") {
        setErrorMessage("네트워크 오류. 음성 인식은 인터넷 연결이 필요합니다. 잠시 후 다시 시도해주세요.");
      }
      // no-speech, aborted는 무시 (자주 발생하는 정상적인 상황)
    };

    recognition.onend = () => {
      // 녹음 중인데 끝났다면 자동 재시작 (Chrome은 ~60초마다 끊어짐)
      if (isRecordingRef.current && !isPausedRef.current) {
        // 즉시 재시작은 InvalidStateError를 일으킬 수 있으니 다음 tick으로 미룸
        setTimeout(() => {
          if (isRecordingRef.current && !isPausedRef.current) {
            try {
              recognition.start();
            } catch (e) {
              console.warn("재시작 실패:", e);
            }
          }
        }, 100);
      }
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
      isRecordingRef.current = true;
      isPausedRef.current = false;
      startTimeRef.current = Date.now();
      elapsedBeforePauseRef.current = 0;
      setIsRecording(true);
      setIsPaused(false);
      setElapsed(0);
      startAudioVisualization();
    } catch (e: any) {
      setErrorMessage(`녹음 시작 실패: ${e.message}`);
    }
  }, [language, startAudioVisualization]);

  const stopRecordingInternal = useCallback(() => {
    isRecordingRef.current = false;
    isPausedRef.current = false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) {}
      recognitionRef.current = null;
    }
    setIsRecording(false);
    setIsPaused(false);
    setInterim("");
    stopAudioVisualization();
  }, [stopAudioVisualization]);

  const stopRecording = useCallback(() => {
    stopRecordingInternal();
  }, [stopRecordingInternal]);

  const togglePause = useCallback(() => {
    if (!isRecordingRef.current) return;
    if (!isPausedRef.current) {
      // 일시정지
      isPausedRef.current = true;
      elapsedBeforePauseRef.current += Date.now() - startTimeRef.current;
      setIsPaused(true);
      try {
        recognitionRef.current?.stop();
      } catch (e) {}
    } else {
      // 재개
      isPausedRef.current = false;
      startTimeRef.current = Date.now();
      setIsPaused(false);
      try {
        recognitionRef.current?.start();
      } catch (e) {
        // 이미 시작된 경우 등 무시
      }
    }
  }, []);

  const clearAll = useCallback(() => {
    if (isRecording) stopRecording();
    setSegments([]);
    setInterim("");
    setElapsed(0);
    elapsedBeforePauseRef.current = 0;
    setSummary("");
    setActions([]);
    setErrorMessage("");
  }, [isRecording, stopRecording]);

  // AI 정리 호출
  const callAI = async (mode: "summary" | "actions") => {
    const text = segments.map((s) => s.text).join(" ");
    if (!text.trim()) {
      setErrorMessage("먼저 회의를 녹음해주세요.");
      return;
    }
    setIsProcessing(true);
    setProcessingType(mode);
    setErrorMessage("");
    try {
      const res = await fetch("/api/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: text, mode }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `서버 오류: ${res.status}`);
      }
      const data = await res.json();
      if (mode === "summary") {
        setSummary(data.result);
        setActiveTab("summary");
      } else {
        setActions(data.result);
        setActiveTab("actions");
      }
    } catch (e: any) {
      setErrorMessage(`AI 처리 오류: ${e.message}`);
    } finally {
      setIsProcessing(false);
      setProcessingType("");
    }
  };

  // 복사 / 다운로드
  const copyText = (text: string, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopyFeedback(label);
    setTimeout(() => setCopyFeedback(""), 1500);
  };

  const downloadTranscript = () => {
    const text = segments.map((s) => `[${s.time}] ${s.text}`).join("\n");
    if (!text) return;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `meeting-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const wordCount = segments.map((s) => s.text).join(" ").trim().split(/\s+/).filter(Boolean).length;

  // 마크다운 → 간단 HTML 변환
  const renderMarkdown = (md: string): string => {
    return md
      .replace(/^### (.+)$/gm, '<h4 style="margin:14px 0 6px 0;font-size:14px;font-weight:500;">$1</h4>')
      .replace(/^## (.+)$/gm, '<h3 style="margin:18px 0 8px 0;font-size:15px;font-weight:600;color:var(--text);">$1</h3>')
      .replace(/^# (.+)$/gm, '<h2 style="margin:18px 0 8px 0;font-size:16px;font-weight:600;">$1</h2>')
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/^- (.+)$/gm, '<li style="margin:4px 0;">$1</li>')
      .replace(/(<li[^>]*>[\s\S]*?<\/li>\s*)+/g, '<ul style="margin:4px 0 12px 0;padding-left:20px;">$&</ul>')
      .replace(/\n\n/g, "<br/>");
  };

  // ====== UI 렌더링 ======
  return (
    <main style={{ maxWidth: 880, margin: "0 auto", padding: "32px 20px 48px" }}>
      {/* 헤더 */}
      <header style={{ marginBottom: 28 }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: "-0.01em" }}>
          회의록 AI 어시스턴트
        </h1>
        <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--text-2)" }}>
          녹음 → 자동 전사 → AI가 회의록으로 정리합니다
        </p>
      </header>

      {/* 브라우저 미지원 경고 */}
      {browserSupport === false && (
        <div
          style={{
            padding: "14px 16px",
            background: "var(--warning-bg)",
            color: "var(--warning)",
            borderRadius: 8,
            marginBottom: 20,
            fontSize: 14,
            border: "1px solid #f0d9a8",
          }}
        >
          ⚠ 이 브라우저는 음성 인식을 지원하지 않습니다. Chrome, Edge, 또는 최신 Safari를 사용해주세요.
        </div>
      )}

      {/* 에러 메시지 */}
      {errorMessage && (
        <div
          style={{
            padding: "12px 16px",
            background: "var(--danger-bg)",
            color: "var(--danger)",
            borderRadius: 8,
            marginBottom: 16,
            fontSize: 14,
            border: "1px solid #f0c7c7",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
          }}
        >
          <span>{errorMessage}</span>
          <button
            onClick={() => setErrorMessage("")}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--danger)",
              cursor: "pointer",
              fontSize: 18,
              padding: 0,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* 녹음 컨트롤 */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: 20,
          marginBottom: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              onClick={isRecording ? stopRecording : startRecording}
              disabled={browserSupport === false}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 18px",
                background: isRecording ? "var(--surface-2)" : "var(--accent)",
                color: isRecording ? "var(--text)" : "#fff",
                border: "1px solid " + (isRecording ? "var(--border-strong)" : "var(--accent)"),
                borderRadius: 8,
                fontSize: 14,
                fontWeight: 500,
                cursor: browserSupport === false ? "not-allowed" : "pointer",
                opacity: browserSupport === false ? 0.5 : 1,
              }}
            >
              <span
                className={isRecording && !isPaused ? "recording-pulse" : ""}
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: isRecording ? "var(--danger)" : "#fff",
                  display: "inline-block",
                }}
              />
              {isRecording ? "녹음 중지" : "녹음 시작"}
            </button>

            <button
              onClick={togglePause}
              disabled={!isRecording}
              style={{
                padding: "10px 16px",
                background: "var(--surface)",
                color: "var(--text)",
                border: "1px solid var(--border-strong)",
                borderRadius: 8,
                fontSize: 14,
                cursor: !isRecording ? "not-allowed" : "pointer",
                opacity: !isRecording ? 0.4 : 1,
              }}
            >
              {isPaused ? "재개" : "일시정지"}
            </button>

            <button
              onClick={clearAll}
              style={{
                padding: "10px 16px",
                background: "var(--surface)",
                color: "var(--text-2)",
                border: "1px solid var(--border-strong)",
                borderRadius: 8,
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              초기화
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              disabled={isRecording}
              style={{
                padding: "8px 10px",
                fontSize: 13,
                border: "1px solid var(--border-strong)",
                borderRadius: 6,
                background: "var(--surface)",
                color: "var(--text)",
                cursor: isRecording ? "not-allowed" : "pointer",
              }}
            >
              <option value="ko-KR">한국어</option>
              <option value="en-US">English (US)</option>
              <option value="ja-JP">日本語</option>
              <option value="zh-CN">中文</option>
            </select>
            <div
              style={{
                fontFamily: "var(--font-mono), ui-monospace, monospace",
                fontSize: 18,
                fontWeight: 500,
                color: "var(--text-2)",
                minWidth: 60,
                textAlign: "right",
              }}
            >
              {formatTime(elapsed)}
            </div>
          </div>
        </div>

        {/* 오디오 시각화 */}
        <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 16, height: 28 }}>
          {audioLevel.map((v, i) => {
            const h = Math.max(4, Math.min(28, (v / 255) * 28));
            const active = isRecording && !isPaused && v > 20;
            return (
              <span
                key={i}
                style={{
                  display: "inline-block",
                  width: 4,
                  height: h,
                  background: active ? "var(--accent)" : "var(--border-strong)",
                  borderRadius: 2,
                  transition: "height 80ms linear, background 200ms",
                }}
              />
            );
          })}
          <span style={{ marginLeft: 12, fontSize: 12, color: "var(--text-3)" }}>
            {isRecording ? (isPaused ? "일시정지됨" : "녹음 중") : "대기"}
          </span>
        </div>
      </div>

      {/* 통계 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
          gap: 10,
          marginBottom: 20,
        }}
      >
        {[
          { label: "녹음 시간", value: formatTime(elapsed) },
          { label: "단어 수", value: wordCount.toLocaleString() },
          { label: "발화 구간", value: segments.length.toString() },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              padding: "12px 14px",
              borderRadius: 8,
            }}
          >
            <div style={{ fontSize: 12, color: "var(--text-2)" }}>{s.label}</div>
            <div style={{ fontSize: 22, fontWeight: 500, marginTop: 2 }}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* 탭 */}
      <div
        style={{
          display: "flex",
          gap: 4,
          borderBottom: "1px solid var(--border)",
          marginBottom: 16,
        }}
      >
        {[
          { id: "transcript", label: "전사" },
          { id: "summary", label: "AI 정리" },
          { id: "actions", label: "액션 아이템" },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id as TabType)}
            style={{
              padding: "10px 16px",
              background: "transparent",
              border: "none",
              borderBottom: activeTab === t.id ? "2px solid var(--accent)" : "2px solid transparent",
              fontSize: 14,
              fontWeight: activeTab === t.id ? 500 : 400,
              color: activeTab === t.id ? "var(--text)" : "var(--text-2)",
              cursor: "pointer",
              borderRadius: 0,
              marginBottom: -1,
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 전사 탭 */}
      {activeTab === "transcript" && (
        <div className="fade-in">
          <div
            ref={transcriptBoxRef}
            className="custom-scroll"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              minHeight: 280,
              maxHeight: 420,
              overflowY: "auto",
              fontSize: 15,
              lineHeight: 1.7,
            }}
          >
            {segments.length === 0 && !interim && (
              <p style={{ color: "var(--text-3)", margin: 0 }}>
                녹음을 시작하면 여기에 실시간으로 전사된 내용이 표시됩니다.
              </p>
            )}
            {segments.map((s, i) => (
              <div key={i} style={{ marginBottom: 10 }}>
                <span
                  style={{
                    fontFamily: "ui-monospace, monospace",
                    fontSize: 12,
                    color: "var(--text-3)",
                    marginRight: 10,
                  }}
                >
                  [{s.time}]
                </span>
                <span>{s.text}</span>
              </div>
            ))}
            {interim && (
              <span style={{ color: "var(--text-3)", fontStyle: "italic" }}>{interim}</span>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <button
              onClick={() =>
                copyText(
                  segments.map((s) => `[${s.time}] ${s.text}`).join("\n"),
                  "transcript"
                )
              }
              disabled={segments.length === 0}
              style={btnSecondary(segments.length === 0)}
            >
              {copyFeedback === "transcript" ? "복사됨 ✓" : "전사문 복사"}
            </button>
            <button
              onClick={downloadTranscript}
              disabled={segments.length === 0}
              style={btnSecondary(segments.length === 0)}
            >
              .txt 다운로드
            </button>
          </div>
        </div>
      )}

      {/* AI 정리 탭 */}
      {activeTab === "summary" && (
        <div className="fade-in">
          <div
            className="custom-scroll"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              minHeight: 280,
              maxHeight: 420,
              overflowY: "auto",
              fontSize: 14,
              lineHeight: 1.7,
            }}
          >
            {!summary && !isProcessing && (
              <p style={{ color: "var(--text-3)", margin: 0 }}>
                녹음을 마친 후 'AI로 정리하기' 버튼을 누르면 회의 요약, 핵심 논의, 결정사항이 정리됩니다.
              </p>
            )}
            {isProcessing && processingType === "summary" && (
              <p style={{ color: "var(--text-2)", margin: 0 }}>
                AI가 회의 내용을 분석하고 있습니다...
              </p>
            )}
            {summary && (
              <div dangerouslySetInnerHTML={{ __html: renderMarkdown(summary) }} />
            )}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <button
              onClick={() => callAI("summary")}
              disabled={isProcessing || segments.length === 0}
              style={btnPrimary(isProcessing || segments.length === 0)}
            >
              {isProcessing && processingType === "summary" ? "정리 중..." : "AI로 정리하기"}
            </button>
            <button
              onClick={() => copyText(summary, "summary")}
              disabled={!summary}
              style={btnSecondary(!summary)}
            >
              {copyFeedback === "summary" ? "복사됨 ✓" : "요약 복사"}
            </button>
          </div>
        </div>
      )}

      {/* 액션 아이템 탭 */}
      {activeTab === "actions" && (
        <div className="fade-in">
          <div
            className="custom-scroll"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              minHeight: 280,
              maxHeight: 420,
              overflowY: "auto",
              fontSize: 14,
            }}
          >
            {actions.length === 0 && !isProcessing && (
              <p style={{ color: "var(--text-3)", margin: 0 }}>
                액션 아이템 추출을 실행하면 회의에서 도출된 할 일이 담당자, 기한, 우선순위와 함께 표시됩니다.
              </p>
            )}
            {isProcessing && processingType === "actions" && (
              <p style={{ color: "var(--text-2)", margin: 0 }}>액션 아이템을 추출하고 있습니다...</p>
            )}
            {actions.map((a, i) => {
              const colors = {
                high: { bg: "var(--danger-bg)", text: "var(--danger)", label: "높음" },
                medium: { bg: "var(--warning-bg)", text: "var(--warning)", label: "중간" },
                low: { bg: "var(--info-bg)", text: "var(--info)", label: "낮음" },
              };
              const c = colors[a.priority] || colors.medium;
              return (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 12,
                    padding: "12px 0",
                    borderTop: i > 0 ? "1px solid var(--border)" : "none",
                  }}
                >
                  <input type="checkbox" style={{ marginTop: 4, cursor: "pointer" }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 500, marginBottom: 4 }}>{a.task}</div>
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        fontSize: 12,
                        color: "var(--text-2)",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <span>👤 {a.owner}</span>
                      <span>📅 {a.due}</span>
                      <span
                        style={{
                          background: c.bg,
                          color: c.text,
                          padding: "2px 8px",
                          borderRadius: 6,
                          fontWeight: 500,
                        }}
                      >
                        {c.label}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <button
              onClick={() => callAI("actions")}
              disabled={isProcessing || segments.length === 0}
              style={btnPrimary(isProcessing || segments.length === 0)}
            >
              {isProcessing && processingType === "actions" ? "추출 중..." : "액션 아이템 추출"}
            </button>
          </div>
        </div>
      )}

      {/* 푸터 */}
      <footer style={{ marginTop: 32, fontSize: 12, color: "var(--text-3)", textAlign: "center" }}>
        Powered by Web Speech API & Claude · 회의 내용은 서버에 저장되지 않습니다
      </footer>
    </main>
  );
}

// 버튼 스타일 헬퍼
function btnPrimary(disabled: boolean): React.CSSProperties {
  return {
    padding: "8px 14px",
    fontSize: 13,
    background: disabled ? "var(--surface-2)" : "var(--accent)",
    color: disabled ? "var(--text-3)" : "#fff",
    border: "1px solid " + (disabled ? "var(--border)" : "var(--accent)"),
    borderRadius: 6,
    cursor: disabled ? "not-allowed" : "pointer",
    fontWeight: 500,
  };
}

function btnSecondary(disabled: boolean): React.CSSProperties {
  return {
    padding: "8px 14px",
    fontSize: 13,
    background: "var(--surface)",
    color: disabled ? "var(--text-3)" : "var(--text)",
    border: "1px solid var(--border-strong)",
    borderRadius: 6,
    cursor: disabled ? "not-allowed" : "pointer",
  };
}
