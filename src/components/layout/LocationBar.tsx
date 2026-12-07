'use client';

import React, { useState, useEffect, useRef } from 'react';
import { MapPin, Navigation, Search, Loader2, X } from 'lucide-react';
import { LocationInfo } from '@/types/location';
import { getCurrentLocation, searchCities, saveLocation } from '@/lib/location';

interface LocationBarProps {
  currentLocation: LocationInfo;
  onLocationChange: (loc: LocationInfo) => void;
  isLoadingWeather?: boolean;
  onLocationIntentStart?: () => void;
}

export const LocationBar: React.FC<LocationBarProps> = React.memo(
  ({
    currentLocation,
    onLocationChange,
    isLoadingWeather = false,
    onLocationIntentStart,
  }) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<LocationInfo[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [isLocating, setIsLocating] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const searchSeqRef = useRef(0);
    const locateSeqRef = useRef(0);
    const isMountedRef = useRef(true);

    // 바깥 클릭 시 자동완성 닫기 및 언마운트 시 타이머 정리
    useEffect(() => {
      isMountedRef.current = true;
      function handleClickOutside(event: MouseEvent) {
        if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
          setIsDropdownOpen(false);
        }
      }
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        isMountedRef.current = false;
        locateSeqRef.current += 1;
        document.removeEventListener('mousedown', handleClickOutside);
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
        }
        if (errorTimerRef.current) {
          clearTimeout(errorTimerRef.current);
        }
      };
    }, []);

    // 검색어 입력 시 디바운스 적용
    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value;
      setSearchQuery(val);
      setErrorMessage(null);

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      searchSeqRef.current += 1;
      const currentSeq = searchSeqRef.current;

      if (!val.trim()) {
        setIsSearching(false);
        setSearchResults([]);
        setIsDropdownOpen(false);
        return;
      }

      setIsSearching(true);
      debounceTimerRef.current = setTimeout(async () => {
        try {
          const results = await searchCities(val);
          if (currentSeq !== searchSeqRef.current) return;
          setSearchResults(results);
          setIsDropdownOpen(true);
        } catch (err) {
          if (currentSeq !== searchSeqRef.current) return;
          console.error(err);
        } finally {
          if (currentSeq === searchSeqRef.current) {
            setIsSearching(false);
          }
        }
      }, 350);
    };

    // 현재 위치 버튼 클릭
    const handleGetCurrentLocation = async () => {
      onLocationIntentStart?.();
      const reqSeq = ++locateSeqRef.current;
      setIsLocating(true);
      setErrorMessage(null);
      if (errorTimerRef.current) {
        clearTimeout(errorTimerRef.current);
      }
      try {
        const loc = await getCurrentLocation();
        if (reqSeq !== locateSeqRef.current || !isMountedRef.current) return;
        saveLocation(loc);
        onLocationChange(loc);
      } catch (err: unknown) {
        if (reqSeq !== locateSeqRef.current || !isMountedRef.current) return;
        const msg = err instanceof Error ? err.message : '현재 위치를 불러올 수 없습니다.';
        setErrorMessage(msg);
        errorTimerRef.current = setTimeout(() => {
          if (isMountedRef.current) {
            setErrorMessage(null);
          }
        }, 4000);
      } finally {
        if (reqSeq === locateSeqRef.current && isMountedRef.current) {
          setIsLocating(false);
        }
      }
    };

    // 검색 결과 도시 선택
    const handleSelectCity = (city: LocationInfo) => {
      locateSeqRef.current += 1;
      setIsLocating(false);
      setErrorMessage(null);
      if (errorTimerRef.current) {
        clearTimeout(errorTimerRef.current);
      }
      saveLocation(city);
      onLocationChange(city);
      setSearchQuery('');
      setSearchResults([]);
      setIsDropdownOpen(false);
    };

    return (
      <div className="w-full bg-white/[0.97] sticky top-0 z-30 border-b border-slate-200/90 px-4 py-2.5 shadow-sm">
        <div className="max-w-2xl mx-auto flex flex-col gap-2">
          {/* 상단: 현재 선택된 위치 라벨 및 현재 위치 가져오기 버튼 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-slate-900 font-semibold text-sm min-w-0">
              <MapPin className="w-4 h-4 text-brand-600 shrink-0" />
              <span
                className={`truncate max-w-[230px] sm:max-w-sm ${
                  isLocating ? 'text-slate-500 animate-pulse' : ''
                }`}
              >
                {isLocating ? '현재 위치 확인 중...' : currentLocation.name}
              </span>
              {currentLocation.isCurrentLocation &&
                !currentLocation.name.startsWith('내 현재 위치') && (
                  <span className="text-[13px] text-brand-600 font-medium shrink-0">
                    · 현재 위치
                  </span>
                )}
            </div>

            <button
              type="button"
              onClick={handleGetCurrentLocation}
              disabled={isLocating || isLoadingWeather}
              className="flex items-center gap-1.5 text-[13px] text-slate-700 hover:text-slate-900 bg-[#EEF2F7] hover:bg-slate-200/80 active:scale-95 transition-colors duration-150 ease-out px-3 py-1.5 rounded-xl font-semibold disabled:opacity-50 shrink-0 cursor-pointer"
              title="GPS로 현재 위치 감지"
            >
              {isLocating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600" />
              ) : (
                <Navigation className="w-3.5 h-3.5 text-brand-600" />
              )}
              <span>{isLocating ? '감지 중' : '내 위치'}</span>
            </button>
          </div>

          {/* 하단: 도시/지역명 검색 인풋창 */}
          <div ref={containerRef} className="relative w-full">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={handleInputChange}
                onFocus={() => {
                  if (searchResults.length > 0) setIsDropdownOpen(true);
                }}
                placeholder="도시나 지역명 검색 (예: 서울, 강남, 부산, Tokyo)..."
                className="w-full pl-9 pr-9 py-2 bg-[#EEF2F7] hover:bg-slate-200/60 focus:bg-white text-sm text-slate-900 placeholder-slate-500 rounded-xl border border-transparent focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 outline-none transition-colors duration-150"
              />
              {isSearching && (
                <Loader2 className="w-4 h-4 text-slate-500 animate-spin absolute right-3" />
              )}
              {!isSearching && searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                    setIsDropdownOpen(false);
                  }}
                  className="absolute right-3 text-slate-500 hover:text-slate-700"
                  aria-label="검색어 지우기"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* 자동완성 드롭다운 */}
            {isDropdownOpen && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl shadow-card-hover border border-slate-200 overflow-hidden z-50 animate-scale-in">
                {searchResults.length > 0 ? (
                  <ul className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                    {searchResults.map((city, idx) => (
                      <li key={`${city.name}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => handleSelectCity(city)}
                          className="w-full text-left px-4 py-2.5 text-sm hover:bg-brand-50/70 transition-colors duration-150 flex items-center justify-between group cursor-pointer"
                        >
                          <span className="text-slate-800 group-hover:text-brand-800 font-medium">
                            {city.name}
                          </span>
                          <span className="text-[13px] text-slate-500 tabular-nums">
                            {city.latitude.toFixed(2)}°, {city.longitude.toFixed(2)}°
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="p-4 text-center text-[13px] text-slate-600">
                    '{searchQuery}'에 대한 검색 결과가 없습니다.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 에러 피드백 메시지 */}
          {errorMessage && (
            <div className="text-[13px] text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-xl flex items-center justify-between">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-rose-500 hover:text-rose-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
);

LocationBar.displayName = 'LocationBar';
