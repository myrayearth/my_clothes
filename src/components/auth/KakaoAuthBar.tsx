'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { signInWithKakao, signOutKakao } from '@/lib/auth';
import { UserProfile } from '@/types/database';
import { LogOut, Loader2, BarChart3, AlertCircle, X } from 'lucide-react';

interface KakaoAuthBarProps {
  currentProfile: UserProfile | null;
  isAuthenticated: boolean;
  isAdmin?: boolean;
  onAuthChange: () => void;
}

export const KakaoAuthBar: React.FC<KakaoAuthBarProps> = React.memo(
  ({ currentProfile, isAuthenticated, isAdmin = false, onAuthChange }) => {
    const [isLoading, setIsLoading] = useState(false);
    const [authError, setAuthError] = useState<string | null>(null);

    const handleLogin = async () => {
      setIsLoading(true);
      setAuthError(null);
      try {
        await signInWithKakao();
      } catch (err: unknown) {
        console.error(err);
        setAuthError(
          err instanceof Error ? err.message : '카카오 로그인 중 오류가 발생했습니다.'
        );
        setIsLoading(false);
      }
    };

    const handleLogout = async () => {
      setIsLoading(true);
      setAuthError(null);
      try {
        await signOutKakao();
        onAuthChange();
      } catch (err: unknown) {
        console.error(err);
        setAuthError(
          err instanceof Error
            ? err.message
            : '로그아웃에 실패했습니다. 잠시 후 다시 시도해 주세요.'
        );
      } finally {
        setIsLoading(false);
      }
    };

    return (
      <div className="relative flex items-center gap-2">
        {isAuthenticated && currentProfile ? (
          <div className="flex items-center gap-1.5 sm:gap-2">
            {isAdmin && (
              <Link
                href="/admin/evaluations"
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-brand-50 hover:bg-brand-100 text-brand-700 text-[13px] font-semibold rounded-xl border border-brand-200/80 transition-colors duration-150 ease-out active:scale-95"
                title="온도별 평가 데이터 관리 (관리자 전용)"
              >
                <BarChart3 className="w-3.5 h-3.5 text-brand-600" />
                <span className="hidden sm:inline">평가 관리</span>
              </Link>
            )}

            <div className="flex items-center gap-2 bg-white border border-slate-200/90 rounded-xl px-2 py-1 shadow-card">
              <div className="relative shrink-0">
                {currentProfile.avatar_url ? (
                  <img
                    src={currentProfile.avatar_url}
                    alt={currentProfile.name}
                    width={28}
                    height={28}
                    loading="lazy"
                    decoding="async"
                    className="w-7 h-7 rounded-lg object-cover ring-1 ring-slate-200"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-900 font-bold text-[13px] flex items-center justify-center">
                    {currentProfile.name.slice(0, 1)}
                  </div>
                )}
              </div>

              <div className="flex flex-col text-left leading-tight">
                <span className="text-[13px] font-bold text-slate-900 truncate max-w-[110px]">
                  {currentProfile.name}
                </span>
                {currentProfile.email && (
                  <span className="hidden sm:block text-[12px] text-slate-500 truncate max-w-[130px]">
                    {currentProfile.email}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleLogout}
                disabled={isLoading}
                className="ml-0.5 p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors duration-150 active:scale-95 disabled:opacity-50 cursor-pointer"
                title="카카오 로그아웃 (게스트로 전환)"
              >
                {isLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogOut className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleLogin}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#FEE500] hover:bg-[#FDD835] text-[#191919] font-bold text-[13px] rounded-xl transition-colors duration-150 ease-out active:scale-95 shadow-sm disabled:opacity-50 touch-manipulation cursor-pointer"
            title="카카오 계정으로 로그인"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#191919]" />
            ) : (
              <svg viewBox="0 0 24 24" fill="#191919" className="w-3.5 h-3.5 shrink-0">
                <path d="M12 3c-4.97 0-9 3.185-9 7.115 0 2.557 1.707 4.8 4.27 6.012l-1.08 4.025c-.097.362.316.65.617.433l4.757-3.15c.144.01.29.016.436.016 4.97 0 9-3.185 9-7.116S16.97 3 12 3z" />
              </svg>
            )}
            <span>카카오 로그인</span>
          </button>
        )}

        {authError && (
          <div
            role="alert"
            className="absolute right-0 top-full mt-2 z-50 w-64 p-3 bg-rose-50 border border-rose-200 text-rose-800 text-[13px] font-medium rounded-xl shadow-card-hover flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span className="flex-1 text-left leading-snug">{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="text-rose-500 hover:text-rose-700 shrink-0"
              title="닫기"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  }
);

KakaoAuthBar.displayName = 'KakaoAuthBar';
