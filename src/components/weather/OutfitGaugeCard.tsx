'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { OutfitSelection } from '@/types/outfit';
import { OutfitLog, UserGender } from '@/types/database';
import {
  calculateTotalInsulation,
  scoreToCoverTemperature,
  getRelativeCoverStatus,
} from '@/lib/insulation';

interface OutfitGaugeCardProps {
  temperature: number;
  actualTemperature?: number;
  apparentTemperature?: number;
  selection: OutfitSelection;
  allLogs?: OutfitLog[];
  currentUser?: string;
  isLoggedIn?: boolean;
  gender?: UserGender;
  isManual?: boolean;
}

export const OutfitGaugeCard: React.FC<OutfitGaugeCardProps> = React.memo(
  ({ temperature, apparentTemperature, selection, isManual = false }) => {
    const fullCardRef = useRef<HTMLDivElement>(null);
    const isDockedRef = useRef(false);
    const [isDocked, setIsDocked] = useState(false);

    // 인플로우(In-Flow) 풀 카드 높이를 고정해 CLS 및 스크롤 바운스 0% 보장
    useEffect(() => {
      let ticking = false;
      const dockOffset = isManual ? 0 : 44;

      const checkScroll = () => {
        if (!fullCardRef.current) return;
        const rect = fullCardRef.current.getBoundingClientRect();
        const shouldDock = rect.bottom <= dockOffset + 62;
        if (isDockedRef.current !== shouldDock) {
          isDockedRef.current = shouldDock;
          setIsDocked(shouldDock);
          window.dispatchEvent(
            new CustomEvent('ondofit:gauge-dock', { detail: shouldDock })
          );
        }
      };

      const handleScroll = () => {
        if (!ticking) {
          requestAnimationFrame(() => {
            checkScroll();
            ticking = false;
          });
          ticking = true;
        }
      };

      window.addEventListener('scroll', handleScroll, { passive: true });
      window.addEventListener('resize', handleScroll);
      checkScroll();

      return () => {
        window.removeEventListener('scroll', handleScroll);
        window.removeEventListener('resize', handleScroll);
        if (isDockedRef.current) {
          isDockedRef.current = false;
          window.dispatchEvent(
            new CustomEvent('ondofit:gauge-dock', { detail: false })
          );
        }
      };
    }, [isManual]);

    // 보온 수치 점수 (Insulation Score) 실시간 계산
    const totalInsulationScore = useMemo(() => {
      return calculateTotalInsulation(selection);
    }, [selection]);

    // 보온 점수 -> 복장 적정 커버 기온 (°C) 환산
    const coverTemp = useMemo(() => {
      return scoreToCoverTemperature(totalInsulationScore);
    }, [totalInsulationScore]);

    // 현재 기준 온도(temperature) 대비 ±5°C 상대 범위 상태 산출
    const relativeStatus = useMemo(() => {
      return getRelativeCoverStatus(coverTemp, temperature);
    }, [coverTemp, temperature]);

    // 게이지 바 표시 범위: [temperature - 5, temperature + 5] (총 10°C 폭)
    const gaugeMinTemp = temperature - 5;
    const gaugeMaxTemp = temperature + 5;
    const rawCoverPct = ((coverTemp - gaugeMinTemp) / 10) * 100;
    const markerPct = Math.max(0, Math.min(100, rawCoverPct));
    const isLeftOverflow = coverTemp < gaugeMinTemp;
    const isRightOverflow = coverTemp > gaugeMaxTemp;

    const markerColorClass =
      relativeStatus.status === 'OVERHEATED'
        ? 'bg-rose-500'
        : relativeStatus.status === 'OPTIMAL'
        ? 'bg-emerald-600'
        : 'bg-sky-600';

    const renderGaugeTrack = () => (
      <div className="relative h-5 w-full select-none">
        {/* 1. 두꺼움 구간 */}
        <div
          className="absolute top-0 bottom-0 left-0 w-1/4 h-full flex items-center justify-center font-bold text-xs tracking-tight bg-rose-100/90 border-y border-l border-rose-400/80 rounded-l-full"
          title="두꺼움 (+2.5°C 이상 더움)"
        >
          <span className="text-rose-950 font-bold truncate px-1">두꺼움</span>
        </div>

        {/* 2. 적당함 구간 */}
        <div
          className="absolute top-0 bottom-0 left-1/4 w-1/2 h-full flex items-center justify-center font-bold text-xs tracking-tight bg-emerald-100/90 border border-emerald-400/80"
          title="적당함 (±2.5°C 이내 쾌적)"
        >
          <span className="text-emerald-950 font-bold truncate px-1">적당함</span>
        </div>

        {/* 3. 얇음 구간 */}
        <div
          className="absolute top-0 bottom-0 right-0 w-1/4 h-full flex items-center justify-center font-bold text-xs tracking-tight bg-sky-100/90 border-y border-r border-sky-400/80 rounded-r-full"
          title="얇음 (-2.5°C 이하 쌀쌀함)"
        >
          <span className="text-sky-950 font-bold truncate px-1">얇음</span>
        </div>

        {/* 중앙 50% 기준 세로선 */}
        <div className="absolute left-1/2 -translate-x-1/2 w-0.5 h-full bg-slate-900/70 z-10 pointer-events-none" />

        {/* 현재 마커 핀 */}
        <div
          className="absolute top-0 bottom-0 transition-[left] duration-200 ease-out z-20 pointer-events-none"
          style={{ left: `${markerPct}%` }}
        >
          <div className={`w-1 h-full -translate-x-1/2 shadow-sm ${markerColorClass}`} />
          <div
            className={`absolute -top-1 left-0 -translate-x-1/2 w-3.5 h-3.5 rounded-full ring-2 ring-white shadow-sm ${markerColorClass} ${
              isLeftOverflow || isRightOverflow ? 'ring-offset-1 ring-slate-900/30' : ''
            }`}
          />
        </div>
      </div>
    );

    const renderSummaryRow = () => (
      <div className="flex items-center justify-between gap-2 flex-wrap tabular-nums">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-sm text-slate-700 font-semibold truncate">
            현재 기준 기온{' '}
            <strong className="text-brand-700 font-bold">{temperature}°C</strong>
            {!isManual &&
              apparentTemperature !== undefined &&
              apparentTemperature !== temperature && (
                <span className="ml-1.5 text-[13px] text-slate-500 font-normal">
                  (체감 {apparentTemperature}°C)
                </span>
              )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`text-[13px] font-bold px-2.5 py-0.5 rounded-lg flex items-center gap-1 ${relativeStatus.badgeStyle}`}
          >
            <span>{relativeStatus.badgeText}</span>
            {relativeStatus.diff !== 0 && (
              <span className="font-extrabold">
                ({relativeStatus.diff > 0 ? `+${relativeStatus.diff}` : relativeStatus.diff}°C)
              </span>
            )}
          </span>
        </div>
      </div>
    );

    return (
      <>
        {/* 1. 기본 상태 인플로우(In-Flow) 카드 */}
        <section
          ref={fullCardRef}
          aria-label="옷차림 기준 온도 계산기"
          className={`w-full select-none bg-white rounded-2xl border border-slate-200/90 shadow-card p-4 sm:p-5 space-y-3 transition-opacity duration-150 ease-out ${
            isDocked ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
            <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900">
              옷차림 기준 온도 게이지
            </h2>
            <span className="text-[13px] font-medium text-slate-500 tabular-nums">
              커버 기온 약 {coverTemp}°C
            </span>
          </div>

          {renderSummaryRow()}
          {renderGaugeTrack()}

          <div className="flex items-center justify-between text-[13px] text-slate-600 font-medium pt-0.5 tabular-nums">
            <span className={isLeftOverflow ? 'text-rose-700 font-bold' : ''}>
              더 따뜻함 (+더움)
            </span>
            <span className="font-bold text-slate-800">기준 기온 {temperature}°C</span>
            <span className={isRightOverflow ? 'text-sky-700 font-bold' : ''}>
              더 시원함 (-추움)
            </span>
          </div>
        </section>

        {/* 2. 상단 고정 슬림 게이지 바 (도킹 시에만 마운트) */}
        {isDocked && (
          <div className="fixed left-0 right-0 z-50 pointer-events-none animate-fade-in top-[44px]">
            <div
              className={`max-w-2xl w-full mx-auto px-4 ${
                isManual ? '-mt-[44px]' : ''
              }`}
            >
              <div
                className={`w-full select-none bg-white/[0.97] pointer-events-auto ${
                  isManual ? 'rounded-b-2xl' : 'rounded-t-none rounded-b-2xl'
                } border-x border-b border-t border-slate-200/90 shadow-dock px-3.5 py-2.5 space-y-2`}
              >
                {renderSummaryRow()}
                {renderGaugeTrack()}
              </div>
            </div>
          </div>
        )}
      </>
    );
  }
);

OutfitGaugeCard.displayName = 'OutfitGaugeCard';
