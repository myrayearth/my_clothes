---
name: template-web
version: "1.0.0"
project_name: "OndoFit"
default_tier: 2          # 1: 즉시 실행 / 2: 요약 후 실행 / 3: Plan 승인 필수
strict_test: true        # true일 경우 테스트/검증 결과 보고 필수
domain_type: "web"       # web | iot | media_mcp | api_trading | general
git_enabled: true
github_repo: "https://github.com/myrayearth/my_clothes"
---

# Project Rules: Web Service (Next.js / React / Supabase)
- **Project Tier Default**: Tier 2 (단, DB 스키마 변경 및 인증/권한 로직 수정은 Tier 3 강제 적용)

## 🔄 [최우선 시작 규칙] GitHub 버전 사전 검사 & Push/Pull 자동 판정 (Pre-Flight Sync)
> *(GitHub 원격 저장소 연동 프로젝트인 경우 적용)*
> 새로운 대화 세션을 시작하거나 코딩 작업에 착수하기 전(단순 질의 제외), 에이전트는 **반드시 다음 절차를 먼저 실행**합니다:
> 1. **상태 진단**: `git fetch origin main` & `git status -uno`로 로컬과 원격(`origin/main`) 커밋/변경 상태를 대조합니다.
> 2. **버전 판정 및 분기 처리 (`ask_question`)**:
>    - **[Behind (원격 최신)]**: `"🌐 GitHub(원격 저장소)이 로컬보다 최신입니다. 최신 내용을 로컬로 가져올까요(Pull)?"`
>    - **[Ahead / 로컬 변경]**: `"💻 내 컴퓨터(로컬)의 작업 내용이 GitHub보다 최신입니다. GitHub에 업로드할까요(Push)?"`
>    - **[Diverged (양쪽 수정)]**: `"⚠️ 로컬과 GitHub 양쪽에 서로 다른 변경사항이 있습니다. 어떻게 동기화할까요?"`
>    - **[Up-to-date (일치)]**: 추가 질문 없이 즉시 본 작업을 진행합니다.

## 🛠️ 기술 스택 및 아키텍처
- **Framework**: Next.js (App Router), React, TypeScript
- **Database / Backend**: Supabase Cloud DB
- **Deployment**: Vercel

## 📌 프로젝트 필수 규칙
1. **타입 안정성**: 모든 컴포넌트 Props와 API 응답, Supabase 테이블 스키마에 엄격한 TypeScript 인터페이스를 정의한다 (`any` 사용 금지).
2. **컴포넌트 분리**: 서버 컴포넌트(SSR)와 클라이언트 컴포넌트(`'use client'`)의 역할을 명확히 분리하고, 상태 관리가 필요한 최소 단위에만 클라이언트 컴포넌트를 사용한다.
3. **데이터 페칭 및 예외 처리**: 외부 기상/API 데이터나 DB 조회 실패 시 화면이 깨지지 않도록 Fallback UI와 로딩 상태(Skeleton 등)를 반드시 포함한다.
4. **검증 단계**: 코드 수정 후 TypeScript 컴파일 에러(`tsc --noEmit`)와 빌드 오류 여부를 먼저 확인한다.
