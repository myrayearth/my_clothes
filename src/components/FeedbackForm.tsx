'use client';

import React, { useEffect, useRef, useState } from 'react';
import { OutfitSelection } from '@/types/outfit';
import { UserCondition, UserGender } from '@/types/database';
import { createOutfitLog } from '@/lib/storage';
import { formatScoreTemp } from '@/lib/matcher';
import { calculateTotalInsulation, scoreToCoverTemperature } from '@/lib/insulation';
import { getEffectiveDayNumber } from '@/lib/dateUtils';
import {
  MessageSquare,
  Send,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Smile,
  Activity,
  ThermometerSnowflake,
  Coffee,
  Sparkles,
} from 'lucide-react';

interface FeedbackFormProps {
  userName: string;
  userId?: string;
  isAuthenticated?: boolean;
  currentTemp: number;
  apparentTemp: number;
  timeSlot: string;
  locationName: string;
  currentOutfit: OutfitSelection;
  onLogSaved: () => void;
  userCondition: UserCondition;
  onChangeUserCondition: (cond: UserCondition) => void;
  onRequireUserChange?: () => void;
  onKakaoLogin?: () => void;
  gender?: UserGender;
  effectiveDayNumber?: number;
}

const conditionOptions: {
  value: UserCondition;
  label: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    value: '정상',
    label: '보통',
    desc: '평소 컨디션',
    icon: <Smile className="w-3.5 h-3.5 text-emerald-500 shrink-0" />,
  },
  {
    value: '피곤',
    label: '피곤함',
    desc: '추위를 더 탐',
    icon: <Coffee className="w-3.5 h-3.5 text-amber-500 shrink-0" />,
  },
  {
    value: '감기',
    label: '감기 기운',
    desc: '오한 주의',
    icon: <ThermometerSnowflake className="w-3.5 h-3.5 text-blue-500 shrink-0" />,
  },
  {
    value: '활동량많음',
    label: '활동량 많음',
    desc: '열이 많이 남',
    icon: <Activity className="w-3.5 h-3.5 text-rose-500 shrink-0" />,
  },
];

export const FeedbackForm: React.FC<FeedbackFormProps> = React.memo(({
  userName,
  userId,
  currentTemp,
  apparentTemp,
  timeSlot,
  locationName,
  currentOutfit,
  onLogSaved,
  userCondition,
  onChangeUserCondition,
  onKakaoLogin,
  gender = 'male',
  effectiveDayNumber,
}) => {
  // 체감 온도 편차 점수 (-5 ~ +5)
  const [tempOffset, setTempOffset] = useState<number>(0);
  const [memo, setMemo] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState<{
    message: string;
    isFallback: boolean;
    syncWarning?: string;
  } | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  const isGuest =
    !userName ||
    userName.trim() === '기본 사용자' ||
    userName.trim() === '기본사용자' ||
    userName.trim() === '게스트';

  // 평가 점수(-5 ~ +5) 체감 상태 라벨 계산
  const getOffsetInfo = (offset: number) => {
    const formatted = formatScoreTemp(offset);

    if (offset <= -4) {
      return {
        label: `${formatted} (매우 추움)`,
        emoji: '🥶',
        color: 'text-blue-700 bg-blue-100 border-blue-300',
      };
    } else if (offset <= -2) {
      return {
        label: `${formatted} (꽤 쌀쌀함)`,
        emoji: '🧣',
        color: 'text-sky-600 bg-sky-50 border-sky-200',
      };
    } else if (offset === -1) {
      return {
        label: `${formatted} (약간 쌀쌀함)`,
        emoji: '🍃',
        color: 'text-teal-600 bg-teal-50 border-teal-200',
      };
    } else if (offset === 0) {
      return {
        label: `0°C (딱 적당함)`,
        emoji: '✨',
        color: 'text-emerald-700 bg-emerald-50 border-emerald-300 font-bold',
      };
    } else if (offset === 1) {
      return {
        label: `${formatted} (약간 더움)`,
        emoji: '🌤️',
        color: 'text-amber-600 bg-amber-50 border-amber-200',
      };
    } else if (offset <= 3) {
      return {
        label: `${formatted} (꽤 더움)`,
        emoji: '☀️',
        color: 'text-orange-600 bg-orange-50 border-orange-200',
      };
    } else {
      return {
        label: `${formatted} (매우 더움)`,
        emoji: '🥵',
        color: 'text-rose-700 bg-rose-100 border-rose-300',
      };
    }
  };

  const offsetInfo = getOffsetInfo(tempOffset);

  // [새벽 02:00 롤오버 기준 D-day 일자 반영] 실제 기온 기준 표기 (해외 도시는 현지 타임존 기준 우선)
  const effectiveDay = effectiveDayNumber ?? getEffectiveDayNumber();
  const effectiveTemp = currentTemp;
  const normalizedApparentTemp =
    typeof apparentTemp === 'number' && !isNaN(apparentTemp) ? apparentTemp : currentTemp;
  const titleText = `오늘(${effectiveDay}일) 옷차림 체감 후기 (기온 ${effectiveTemp}°C)`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setFeedbackSuccess(null);
    setFeedbackError(null);

    const effectiveUserName = isGuest ? '게스트' : userName;
    const totalInsulationScore = calculateTotalInsulation(currentOutfit);
    const calculatedCoverTemp = scoreToCoverTemperature(totalInsulationScore);

    try {
      const res = await createOutfitLog({
        user_id: isGuest ? undefined : userId,
        user_name: effectiveUserName,
        location_name: locationName,
        target_temp: effectiveTemp,
        apparent_temp: normalizedApparentTemp,
        time_slot: timeSlot,
        selected_outer: Array.isArray(currentOutfit.outer)
          ? currentOutfit.outer.filter((o) => o && o !== '없음').join(', ') || '없음'
          : (currentOutfit.outer || '없음'),
        selected_top: currentOutfit.top,
        selected_bottom: currentOutfit.bottom,
        selected_items: currentOutfit.items,
        score: tempOffset, // -5 ~ +5 체감 평가 점수 저장
        condition: userCondition,
        memo: memo.trim() || undefined,
        gender,
        total_insulation_score: totalInsulationScore,
        calculated_cover_temp: calculatedCoverTemp,
      });

      if (!res.success) {
        setFeedbackError(
          res.error ||
            '저장에 실패했습니다. 브라우저 저장 공간 또는 네트워크 연결을 확인한 뒤 다시 시도해 주세요.'
        );
        return;
      }

      setFeedbackSuccess({
        message: res.isFallback
          ? '체감 후기가 브라우저에 안전하게 저장되었습니다.'
          : isGuest
          ? '체감 후기가 데이터베이스에 저장되어 전체 추천에 반영됩니다!'
          : '내 옷차림 체감 후기가 안전하게 저장되었습니다!',
        isFallback: res.isFallback,
        syncWarning: res.syncWarning,
      });

      setMemo('');
      onLogSaved();

      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = setTimeout(() => {
        setFeedbackSuccess(null);
      }, 4000);
    } catch (err) {
      console.error(err);
      const message =
        err instanceof Error
          ? err.message
          : '피드백 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
      setFeedbackError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      aria-label="오늘 옷차림 체감 후기"
      className="bg-white rounded-2xl shadow-card border border-slate-200/90 p-5 sm:p-6 space-y-5"
    >
      {/* 폼 상단 헤더 */}
      <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 flex-wrap gap-2">
        <div>
          <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900 tabular-nums">
            {titleText}
          </h2>
          <p className="text-[13px] text-slate-600 mt-0.5">
            {isGuest
              ? '게스트 평가도 저장되어 전체 추천에 반영됩니다.'
              : `${userName} 님의 체감 기록이 실시간 축적됩니다.`}
          </p>
        </div>

        {isGuest && onKakaoLogin && (
          <button
            type="button"
            onClick={onKakaoLogin}
            className="flex items-center gap-1.5 text-[13px] font-bold text-[#191919] bg-[#FEE500] hover:bg-[#FDD835] px-3 py-1.5 rounded-xl shadow-sm transition-colors duration-150 active:scale-95 cursor-pointer"
            title="카카오 로그인 시 나만의 과거 착용 기록 맞춤 추천 제공"
          >
            <span>카카오 로그인 연동</span>
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* 1. 체감 온도 평가 슬라이더 (-5 ~ +5) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <label className="text-sm font-bold text-slate-800 flex items-center gap-1.5 tabular-nums">
              <span>오늘 옷차림 체감</span>
              <span className="text-[13px] text-slate-500 font-medium">
                (기온 {currentTemp}°C)
              </span>
            </label>
            <span
              className={`text-[13px] font-bold px-2.5 py-1 rounded-lg border transition-colors duration-150 tabular-nums ${offsetInfo.color}`}
            >
              {offsetInfo.emoji} {offsetInfo.label}
            </span>
          </div>

          <div className="pt-1.5 px-0.5">
            <input
              type="range"
              min={-5}
              max={5}
              step={1}
              value={tempOffset}
              onChange={(e) => setTempOffset(Number(e.target.value))}
              aria-label="체감 온도 편차"
              className="w-full h-3 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-brand-600 focus:outline-none touch-manipulation"
            />
            {/* 눈금 라벨 (-5 ~ +5) */}
            <div className="flex justify-between text-[13px] text-slate-500 mt-2 font-medium tabular-nums">
              <span className="text-brand-700 font-bold">-5°C 추움</span>
              <span className="hidden sm:inline">-2.5°C</span>
              <span className="text-emerald-800 font-bold">0°C 적정</span>
              <span className="hidden sm:inline">+2.5°C</span>
              <span className="text-rose-600 font-bold">+5°C 더움</span>
            </div>
          </div>
        </div>

        {/* 2. 오늘 내 몸 컨디션 선택 */}
        <div className="space-y-2.5 pt-4 border-t border-slate-100">
          <label className="text-sm font-bold text-slate-800 block">
            오늘 컨디션
          </label>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {conditionOptions.map((cond) => {
              const isSelected = userCondition === cond.value;
              return (
                <button
                  key={cond.value}
                  type="button"
                  onClick={() => onChangeUserCondition(cond.value)}
                  aria-pressed={isSelected}
                  className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition-colors duration-150 ease-out touch-manipulation select-none cursor-pointer ${
                    isSelected
                      ? 'bg-brand-50/80 border-brand-500 text-brand-900 shadow-sm ring-1 ring-brand-500/20'
                      : 'bg-[#F8FAFC] text-slate-700 border-slate-200/80 hover:bg-[#EEF2F7] hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-sm mb-0.5">
                    {cond.icon}
                    <span>{cond.label}</span>
                  </div>
                  <span className="text-[13px] text-slate-500 font-normal">
                    {cond.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. 간단한 착용 한줄 메모 */}
        <div className="space-y-2 pt-4 border-t border-slate-100">
          <label
            htmlFor="feedback-memo"
            className="text-sm font-bold text-slate-800 flex items-center gap-1.5"
          >
            <MessageSquare className="w-4 h-4 text-slate-500" />
            <span>착용 한줄 메모 (선택)</span>
          </label>
          <input
            id="feedback-memo"
            type="text"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="예: 바람이 불어서 목도리 하길 잘했음, 실내에서는 다소 더웠음"
            className="w-full text-sm px-3.5 py-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-colors duration-150 placeholder:text-slate-400"
            maxLength={100}
          />
        </div>

        {/* 4. 제출 버튼 */}
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-sm text-white bg-brand-600 hover:bg-brand-700 active:scale-[0.99] transition-colors duration-150 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>체감 후기 저장 중...</span>
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>체감 기록 저장하기</span>
            </>
          )}
        </button>

        {/* 실패 에러 알림 배너 (입력값 보존) */}
        {feedbackError && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 text-[13px] text-rose-800 animate-fade-in">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1 font-medium space-y-0.5">
              <p>{feedbackError}</p>
              <p className="text-rose-700">
                입력하신 평가 점수와 메모는 그대로 유지되었습니다. 다시 저장을 눌러 시도해 주세요.
              </p>
            </div>
          </div>
        )}

        {/* 성공 피드백 알림 배너 */}
        {feedbackSuccess && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2 text-[13px] text-emerald-800 animate-fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="flex-1 font-medium space-y-0.5">
              <p>{feedbackSuccess.message}</p>
              {feedbackSuccess.syncWarning && (
                <p className="text-amber-800">{feedbackSuccess.syncWarning}</p>
              )}
            </div>
          </div>
        )}
      </form>
    </section>
  );
});

FeedbackForm.displayName = 'FeedbackForm';
