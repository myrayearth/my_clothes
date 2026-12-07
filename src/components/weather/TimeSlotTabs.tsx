'use client';

import React, { useState, useEffect, useRef } from 'react';
import { TargetTimeSlot, TimeSlotWeatherItem } from '@/types/weather';
import { WeatherIcon } from '@/components/common/WeatherIcon';

interface TimeSlotTabsProps {
  timeSlots: Record<TargetTimeSlot, TimeSlotWeatherItem>;
  selectedSlot: TargetTimeSlot;
  onSelectSlot: (slot: TargetTimeSlot) => void;
  title?: string;
  badge?: React.ReactNode;
  visibleSlots?: TargetTimeSlot[];
  currentIsDay?: boolean;
}

const slotMeta: Record<TargetTimeSlot, { label: string; sub: string }> = {
  current: {
    label: '현재',
    sub: '실시간',
  },
  '08:00': {
    label: '08시',
    sub: '아침',
  },
  '13:00': {
    label: '13시',
    sub: '낮',
  },
  '19:00': {
    label: '19시',
    sub: '저녁',
  },
};

const DEFAULT_VISIBLE_SLOTS: TargetTimeSlot[] = ['current', '08:00', '13:00', '19:00'];

export const TimeSlotTabs: React.FC<TimeSlotTabsProps> = React.memo(
  ({
    timeSlots,
    selectedSlot,
    onSelectSlot,
    title = '시간대별 날씨',
    badge,
    visibleSlots = DEFAULT_VISIBLE_SLOTS,
    currentIsDay,
  }: TimeSlotTabsProps) => {
    const slots: TargetTimeSlot[] = visibleSlots;
    const fullCardRef = useRef<HTMLDivElement>(null);
    const [isDocked, setIsDocked] = useState(false);
    const [isGaugeDocked, setIsGaugeDocked] = useState(false);

    // 인플로우(In-Flow) 풀 카드의 높이는 절대 변경하지 않아 문서 높이 변화(CLS) 및 스크롤 바운스 0% 보장
    useEffect(() => {
      let ticking = false;

      const checkScroll = () => {
        if (!fullCardRef.current) return;
        const rect = fullCardRef.current.getBoundingClientRect();
        const shouldDock = rect.bottom <= 52;
        setIsDocked((prev) => (prev !== shouldDock ? shouldDock : prev));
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

      const handleGaugeDock = (e: Event) => {
        const customEvent = e as CustomEvent<boolean>;
        setIsGaugeDocked(Boolean(customEvent.detail));
      };

      window.addEventListener('scroll', handleScroll, { passive: true });
      window.addEventListener('resize', handleScroll);
      window.addEventListener('ondofit:gauge-dock', handleGaugeDock);
      checkScroll();

      return () => {
        window.removeEventListener('scroll', handleScroll);
        window.removeEventListener('resize', handleScroll);
        window.removeEventListener('ondofit:gauge-dock', handleGaugeDock);
      };
    }, []);

    return (
      <>
        {/* 1. 기본 상태 인플로우(In-Flow) 카드 */}
        <section
          ref={fullCardRef}
          aria-label={title}
          className={`w-full select-none bg-white rounded-2xl border border-slate-200/90 shadow-card p-4 sm:p-5 space-y-3 transition-opacity duration-150 ease-out ${
            isDocked ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900">
              {title}
            </h2>
            {badge}
          </div>

          <div
            className={`grid gap-2 sm:gap-2.5 ${
              slots.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'
            }`}
          >
            {slots.map((slot) => {
              const item = timeSlots[slot];
              if (!item) return null;
              const isSelected = selectedSlot === slot;
              const meta = slotMeta[slot];

              const hasApparent =
                typeof item.apparentTemperature === 'number' && !isNaN(item.apparentTemperature);
              const displayApparent = hasApparent ? item.apparentTemperature : item.temperature;

              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => onSelectSlot(slot)}
                  aria-pressed={isSelected}
                  className={`relative p-2.5 sm:p-3 rounded-xl border text-center transition-colors duration-150 ease-out active:scale-95 touch-manipulation cursor-pointer flex flex-col items-center justify-between min-h-[96px] ${
                    isSelected
                      ? 'bg-brand-50/80 border-brand-500 shadow-sm ring-1 ring-brand-500/20'
                      : 'bg-[#F8FAFC] hover:bg-[#EEF2F7] border-slate-200/80'
                  }`}
                >
                  <div className="flex items-center gap-1 text-[13px] font-semibold text-slate-600">
                    <span className={isSelected ? 'text-brand-800' : 'text-slate-800'}>
                      {meta.label}
                    </span>
                    <span className="text-slate-500 font-medium">({meta.sub})</span>
                  </div>

                  {/* 날씨 아이콘 & 체감 기온 */}
                  <div className="flex items-center justify-center gap-1.5 my-1.5 tabular-nums">
                    <WeatherIcon
                      weatherCode={item.weatherCode}
                      isDay={
                        slot === '19:00'
                          ? false
                          : slot === '08:00' || slot === '13:00'
                          ? true
                          : currentIsDay
                      }
                      size={22}
                      animated={false}
                      className="shrink-0"
                    />
                    <div className="flex items-baseline gap-0.5">
                      <span className="text-xs font-bold text-brand-600">체감</span>
                      <span
                        className="text-lg font-extrabold tracking-tight text-slate-900"
                        title={`체감 ${displayApparent}°C`}
                      >
                        {displayApparent}°
                      </span>
                    </div>
                  </div>

                  {/* 실제 기온 및 날씨 요약 */}
                  <div className="text-[13px] font-medium text-slate-600 leading-tight tabular-nums">
                    <span>기온 {item.temperature}°</span>
                    <span className="hidden sm:inline mx-1 text-slate-300">·</span>
                    <span className="hidden sm:inline">{item.weatherLabel}</span>
                  </div>

                  {isSelected && (
                    <div className="absolute -bottom-px left-1/2 -translate-x-1/2 w-8 h-1 bg-brand-600 rounded-t-full" />
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. 상단 고정 슬림 1줄 바 (도킹 시에만 마운트) */}
        {isDocked && (
          <div className="fixed top-0 left-0 right-0 z-50 pointer-events-none animate-fade-in">
            <div className="max-w-2xl w-full mx-auto px-4">
              <div
                className={`w-full select-none bg-white/[0.97] h-[44px] px-2.5 py-1 flex flex-col justify-center border-slate-200/90 pointer-events-auto ${
                  isGaugeDocked
                    ? 'rounded-t-2xl rounded-b-none border-t border-x border-b-0 shadow-none'
                    : 'rounded-b-2xl border-x border-b shadow-dock'
                }`}
              >
                <div
                  className={`grid gap-1 sm:gap-1.5 h-[34px] items-center ${
                    slots.length === 3 ? 'grid-cols-3' : 'grid-cols-4'
                  }`}
                >
                  {slots.map((slot) => {
                    const item = timeSlots[slot];
                    if (!item) return null;
                    const isSelected = selectedSlot === slot;
                    const meta = slotMeta[slot];

                    const hasApparent =
                      typeof item.apparentTemperature === 'number' &&
                      !isNaN(item.apparentTemperature);
                    const displayApparent = hasApparent
                      ? item.apparentTemperature
                      : item.temperature;

                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => onSelectSlot(slot)}
                        className={`flex items-center justify-center gap-1 sm:gap-1.5 h-[32px] px-1 rounded-xl text-[13px] font-bold transition-colors duration-150 ease-out active:scale-95 touch-manipulation cursor-pointer truncate tabular-nums ${
                          isSelected
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-[#EEF2F7] text-slate-700 hover:text-slate-900 hover:bg-slate-200/80'
                        }`}
                        title={`${meta.label} (${meta.sub}): 체감 ${displayApparent}°C (기온 ${item.temperature}°C)`}
                      >
                        <WeatherIcon
                          weatherCode={item.weatherCode}
                          isDay={
                            slot === '19:00'
                              ? false
                              : slot === '08:00' || slot === '13:00'
                              ? true
                              : currentIsDay
                          }
                          size={14}
                          animated={false}
                          className="shrink-0"
                        />
                        <span className="font-semibold">{meta.label}</span>
                        <span
                          className={`text-xs font-bold ${
                            isSelected ? 'text-brand-300' : 'text-brand-600'
                          }`}
                        >
                          체감
                        </span>
                        <span className="text-sm font-extrabold tracking-tight">
                          {displayApparent}°
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }
);

TimeSlotTabs.displayName = 'TimeSlotTabs';
