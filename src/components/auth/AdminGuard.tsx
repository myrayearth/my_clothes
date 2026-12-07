'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { User } from '@supabase/supabase-js';
import { verifyAdminAccess, signInWithKakao, signOutKakao } from '@/lib/auth';
import { supabase } from '@/lib/storage';
import { UserProfile } from '@/types/database';
import {
  ShieldAlert,
  Lock,
  ArrowLeft,
  Loader2,
  LogIn,
  LogOut,
} from 'lucide-react';

interface AdminGuardProps {
  children: React.ReactNode;
}

export const AdminGuard: React.FC<AdminGuardProps> = ({ children }) => {
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [isSwitching, setIsSwitching] = useState<boolean>(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const checkSeqRef = useRef(0);
  const isMountedRef = useRef(true);

  // 권한 검증 실행 함수 (요청 순번 및 언마운트 가드)
  const checkAccess = useCallback(async () => {
    const reqSeq = ++checkSeqRef.current;
    setIsLoading(true);
    setAccessError(null);
    try {
      const result = await verifyAdminAccess();
      if (!isMountedRef.current || reqSeq !== checkSeqRef.current) return;
      setIsAuthenticated(result.isAuthenticated);
      setIsAdmin(result.isAdmin);
      setUser(result.user);
      setProfile(result.profile);
      setAccessError(result.error ?? null);
    } catch (e: unknown) {
      if (!isMountedRef.current || reqSeq !== checkSeqRef.current) return;
      console.error('AdminGuard check error:', e);
      setIsAuthenticated(false);
      setIsAdmin(false);
      setUser(null);
      setProfile(null);
      setAccessError(e instanceof Error ? e.message : '권한 확인 중 오류가 발생했습니다.');
    } finally {
      if (isMountedRef.current && reqSeq === checkSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void checkAccess();

    if (!supabase) {
      return () => {
        isMountedRef.current = false;
        checkSeqRef.current += 1;
      };
    }

    // 인증 상태 실시간 리스너 (마운트 시 초기 세션은 위 checkAccess() 1회만 실행)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'INITIAL_SESSION') return;
      void checkAccess();
    });

    return () => {
      isMountedRef.current = false;
      checkSeqRef.current += 1;
      subscription.unsubscribe();
    };
  }, [checkAccess]);

  const handleKakaoLogin = async () => {
    setIsLoggingIn(true);
    setSwitchError(null);
    try {
      await signInWithKakao();
    } catch (err: unknown) {
      console.error('로그인 시작 실패:', err);
      if (isMountedRef.current) {
        setSwitchError(err instanceof Error ? err.message : '로그인 시작에 실패했습니다.');
        setIsLoggingIn(false);
      }
    }
  };

  const handleSwitchAccount = async () => {
    setIsSwitching(true);
    setSwitchError(null);
    try {
      await signOutKakao();
      await signInWithKakao();
    } catch (err: unknown) {
      console.error('계정 전환 실패:', err);
      if (isMountedRef.current) {
        setSwitchError(
          err instanceof Error
            ? err.message
            : '기존 세션을 로그아웃하지 못해 계정을 전환할 수 없습니다.'
        );
        setIsSwitching(false);
      }
    }
  };

  // 1. 권한 확인 로딩 중
  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-card border border-slate-200/90 p-8 max-w-sm w-full text-center space-y-4">
          <div className="w-12 h-12 bg-brand-50 text-brand-600 rounded-2xl mx-auto flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">관리자 권한 확인 중</h2>
            <p className="text-[13px] text-slate-600 mt-1">
              Supabase RLS 및 사용자 권한을 안전하게 검증하고 있습니다.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 2. 비로그인 상태 (로그인 페이지/모달 유도)
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-card border border-slate-200/90 p-6 sm:p-8 max-w-md w-full text-center space-y-6">
          <div className="w-14 h-14 bg-amber-50 text-amber-600 rounded-2xl mx-auto flex items-center justify-center border border-amber-200/80">
            <Lock className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900">
              관리자 로그인이 필요합니다
            </h2>
            <p className="text-[13px] text-slate-600 leading-relaxed max-w-xs mx-auto">
              온도별 평가 데이터 관리 페이지는 승인된 관리자 계정으로 로그인한 경우에만 접근할 수 있습니다.
            </p>
          </div>

          {switchError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-[13px] text-rose-700 font-medium">
              {switchError}
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleKakaoLogin}
              disabled={isLoggingIn}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-[#FEE500] hover:bg-[#FDD835] text-[#191919] text-sm font-bold rounded-xl shadow-sm transition-colors duration-150 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {isLoggingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>카카오 계정으로 로그인</span>
            </button>

            <Link
              href="/"
              className="w-full flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[#EEF2F7] hover:bg-slate-200/80 text-slate-700 text-[13px] font-semibold rounded-xl transition-colors duration-150 active:scale-[0.98]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>메인 홈으로 돌아가기</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 3. 일반 로그인 사용자 (관리자 권한 없음)
  if (!isAdmin) {
    const metaName =
      typeof user?.user_metadata?.name === 'string' ? user.user_metadata.name : undefined;
    const currentName = profile?.name || metaName || '사용자';
    const currentEmail = profile?.email || user?.email || '이메일 미제공';

    return (
      <div className="min-h-screen bg-[#F4F6FA] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-card border border-rose-200/90 p-6 sm:p-8 max-w-md w-full text-center space-y-6">
          <div className="w-14 h-14 bg-rose-50 text-rose-600 rounded-2xl mx-auto flex items-center justify-center border border-rose-200">
            <ShieldAlert className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900">
              접근 권한이 없습니다 (403)
            </h2>
            <p className="text-[13px] text-slate-600 leading-relaxed max-w-sm mx-auto">
              이 페이지는 승인된 시스템 관리자에게만 열려 있는 통계 및 데이터 관리 구역입니다.
            </p>
          </div>

          {/* 현재 로그인된 계정 정보 */}
          <div className="p-3.5 bg-[#F8FAFC] rounded-xl border border-slate-200 text-left flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-700 font-bold text-sm shrink-0">
              {currentName.substring(0, 1)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900 truncate">{currentName}</span>
                <span className="text-[12px] text-slate-500 font-medium">일반 사용자</span>
              </div>
              <p className="text-[13px] text-slate-600 truncate">{currentEmail}</p>
            </div>
          </div>

          {(switchError || accessError) && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-[13px] text-rose-700 font-medium text-left">
              {switchError || `권한 확인 오류: ${accessError}`}
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <Link
              href="/"
              className="w-full flex items-center justify-center gap-1.5 px-4 py-3 bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold rounded-xl shadow-sm transition-colors duration-150 active:scale-[0.98]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>메인 화면으로 이동</span>
            </Link>

            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={isSwitching}
              className="w-full flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[#EEF2F7] hover:bg-slate-200/80 text-slate-700 text-[13px] font-semibold rounded-xl transition-colors duration-150 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {isSwitching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogOut className="w-3.5 h-3.5" />
              )}
              <span>{isSwitching ? '계정 전환 중...' : '관리자 계정으로 전환 (다시 로그인)'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 4. 관리자 계정 인증 완료 -> 정상 렌더링
  return <>{children}</>;
};
