# 회의록 AI 어시스턴트

회의를 녹음하면 자동으로 전사하고 Claude AI가 회의록으로 정리해주는 웹앱입니다.

## ✨ 기능

- 🎙 **실시간 녹음 & 전사** — 한국어/영어/일본어/중국어 지원
- 📝 **AI 회의록 정리** — 한 줄 요약, 주요 논의, 결정 사항, 미해결 이슈 자동 분류
- ✅ **액션 아이템 추출** — 담당자 / 기한 / 우선순위 포함된 체크리스트
- ⏸ 일시정지·재개, 타임스탬프, 단어 수 카운트, .txt 다운로드
- 🔒 회의 내용은 서버에 저장되지 않습니다 (AI 처리 시에만 일회성 전송)

## 🚀 Vercel 배포 (3분)

### 1단계 — GitHub에 업로드

이 폴더 자체를 GitHub 저장소로 만드세요.

```bash
cd meeting-assistant
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/meeting-assistant.git
git push -u origin main
```

### 2단계 — Vercel에서 가져오기

1. https://vercel.com/new 접속
2. 위에서 만든 GitHub 저장소를 선택하고 **Import** 클릭
3. 프레임워크는 자동으로 **Next.js**로 인식됩니다
4. **Environment Variables** 섹션에 다음을 추가:
   - Name: `ANTHROPIC_API_KEY`
   - Value: `sk-ant-api03-...` (https://console.anthropic.com/ 에서 발급)
5. **Deploy** 클릭

배포 후 발급되는 `https://your-app.vercel.app` URL로 접속하면 바로 사용할 수 있습니다.

> ⚠ Web Speech API는 **HTTPS 환경**에서만 동작합니다. Vercel은 자동으로 HTTPS를 제공하므로 문제없습니다.

## 💻 로컬 개발

```bash
npm install
cp .env.example .env.local
# .env.local 파일을 열어 ANTHROPIC_API_KEY 값 입력
npm run dev
```

http://localhost:3000 접속

## 🌐 브라우저 호환성

| 브라우저 | 지원 |
|---------|------|
| Chrome (데스크톱/안드로이드) | ✅ 완벽 지원 |
| Edge | ✅ 완벽 지원 |
| Safari (iOS 14.5+, macOS) | ✅ 지원 |
| Firefox | ❌ Web Speech API 미지원 |

## 🛠 기술 스택

- Next.js 14 (App Router)
- React 18
- TypeScript
- Web Speech API (브라우저 내장 STT, 별도 비용·서버 없음)
- Anthropic Claude API (Sonnet 4.6 — 회의록 정리)

## 📦 비용

- **녹음 & 전사**: 브라우저 내장 기능 — 무료
- **AI 정리**: Claude API 사용량 (회의당 약 $0.005~0.02)
- **호스팅**: Vercel 무료(Hobby) 티어로 충분

## ❓ 자주 묻는 문제

**Q. 녹음 버튼을 눌러도 반응이 없어요**

- 브라우저 주소창의 🔒 자물쇠 → 마이크 권한을 "허용"으로 변경
- IP 주소(예: 192.168.x.x)로 접속하면 보안 정책상 동작 안 합니다. `localhost` 또는 HTTPS URL을 사용하세요.

**Q. 전사가 중간에 끊겨요**

- Chrome은 약 60초마다 인식 세션이 끝나는데, 자동으로 재시작하도록 구현했습니다.
- Zoom, Google Meet, Discord 등 다른 앱이 마이크를 점유 중이면 충돌이 날 수 있습니다.

**Q. "AI 처리 오류"가 나요**

- Vercel 환경변수 `ANTHROPIC_API_KEY`가 정확히 설정되었는지 확인
- 환경변수 변경 후에는 **재배포** 필요 (Vercel 대시보드 → Deployments → 최신 항목 → ⋯ → Redeploy)

**Q. 화자(누가 말했는지)는 구분이 안 되나요?**

- Web Speech API는 화자 분리(diarization)를 지원하지 않습니다.
- 화자 구분이 꼭 필요하면 AssemblyAI / Deepgram 같은 외부 STT를 백엔드에 붙이는 버전으로 확장할 수 있습니다.
