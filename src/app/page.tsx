'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef, useDeferredValue } from 'react';
import Image from 'next/image';
import { ProcessedWeatherData, TargetTimeSlot, DailyForecastItem } from '@/types/weather';
import { OutfitSelection } from '@/types/outfit';
import { OutfitLog, UserCondition, UserProfile, UserGender } from '@/types/database';
import { LocationInfo } from '@/types/location';
import { fetchWeatherData } from '@/lib/weather';
import { getOutfitRuleByTemperature } from '@/lib/outfit';
import { calculateWeightedRecommendations, CalculatedOutfitOptions } from '@/lib/recommendation';
import {
  fetchAllOutfitLogs,
  saveActiveUser,
  supabase,
} from '@/lib/storage';
import { getSavedLocation, saveLocation, getCurrentLocation, getPlaceNameFromCoords, DEFAULT_LOCATION } from '@/lib/location';
import { getEffectiveDateStringForTimeZone } from '@/lib/dateUtils';
import { syncKakaoUserProfile, signInWithKakao, checkServerAdminStatus } from '@/lib/auth';
import { findMatchingRecallLogs } from '@/lib/matcher';

import { LocationBar } from '@/components/layout/LocationBar';
import { WeatherOverview } from '@/components/weather/WeatherOverview';
import { TimeSlotTabs } from '@/components/weather/TimeSlotTabs';
import { OutfitGaugeCard } from '@/components/weather/OutfitGaugeCard';
import { DailyForecast } from '@/components/weather/DailyForecast';
import { OutfitSelector } from '@/components/OutfitSelector';
import { FeedbackForm } from '@/components/FeedbackForm';
import { HistoryRecallCard } from '@/components/HistoryRecallCard';
import { KakaoAuthBar } from '@/components/auth/KakaoAuthBar';

import { RefreshCw, AlertCircle } from 'lucide-react';

export type RecommendationMode = 'LIVE_MODE' | 'DAILY_FORECAST_MODE' | 'MANUAL_MODE';

export default function HomePage() {
  const [location, setLocation] = useState<LocationInfo>(DEFAULT_LOCATION);
  const [weather, setWeather] = useState<ProcessedWeatherData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // 추천 기준 모드 ('LIVE_MODE' | 'DAILY_FORECAST_MODE' | 'MANUAL_MODE')
  const [recommendationMode, setRecommendationMode] = useState<RecommendationMode>('LIVE_MODE');

  // 성별 선택 ('male' | 'female', 기본값: 남성)
  const [selectedGender, setSelectedGender] = useState<UserGender>('male');

  // 전체 사용자(커뮤니티/게스트) 의견 포함 여부 (SSR 안전 초기화 후 클라이언트에서 동기화)
  const [includeGuestData, setIncludeGuestData] = useState<boolean>(false);

  // 현재 선택된 시간대 탭 ('current' | '08:00' | '13:00' | '19:00')
  const [selectedSlot, setSelectedSlot] = useState<TargetTimeSlot>('current');

  // 수동 입력 기온 상태 (기본값: 15°C)
  const [manualTemp, setManualTemp] = useState<number>(15);

  // 주간 예보 선택된 날짜 문자열 및 파생 항목
  const [selectedForecastDate, setSelectedForecastDate] = useState<string | null>(null);
  const selectedForecastItem = useMemo(
    () => weather?.dailyForecast.find((d) => d.date === selectedForecastDate) ?? null,
    [weather, selectedForecastDate]
  );

  // 사용자 프로필 및 카카오 인증 상태
  const [activeUser, setActiveUser] = useState<string>('게스트');
  const [authProfile, setAuthProfile] = useState<UserProfile | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  // 과거 복장 로그 데이터베이스 목록
  const [outfitLogs, setOutfitLogs] = useState<OutfitLog[]>([]);

  // 사용자 현재 컨디션 상태 ('정상', '피곤', '감기', '활동량많음')
  const [userCondition, setUserCondition] = useState<UserCondition>('정상');

  // 시간대별 사용자의 복장 선택 상태 ('current', '08:00', '13:00', '19:00')
  const [outfitSelections, setOutfitSelections] = useState<Record<TargetTimeSlot, OutfitSelection>>({
    'current': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
    '08:00': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
    '13:00': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
    '19:00': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
  });

  // 수동 점검 복장 선택 상태
  const [manualSelection, setManualSelection] = useState<OutfitSelection>({
    outer: [],
    top: ['기본 반팔'],
    bottom: ['기본 긴바지'],
    items: [],
  });

  // 예보 복장 선택 상태 (08:00, 13:00, 19:00)
  const [forecastSelections, setForecastSelections] = useState<Record<string, OutfitSelection>>({
    '08:00': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
    '13:00': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
    '19:00': { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
  });

  // 최신 상태 유지를 위한 Ref 참조 (불필요한 리렌더 및 이펙트 루프 방지)
  const outfitLogsRef = useRef(outfitLogs);
  outfitLogsRef.current = outfitLogs;

  const activeUserRef = useRef(activeUser);
  activeUserRef.current = activeUser;

  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;

  const authProfileRef = useRef(authProfile);
  authProfileRef.current = authProfile;

  const selectedGenderRef = useRef(selectedGender);
  selectedGenderRef.current = selectedGender;

  const manualTempRef = useRef(manualTemp);
  manualTempRef.current = manualTemp;

  const includeGuestDataRef = useRef(includeGuestData);
  includeGuestDataRef.current = includeGuestData;

  const recommendationModeRef = useRef(recommendationMode);
  recommendationModeRef.current = recommendationMode;

  const selectedForecastDateRef = useRef(selectedForecastDate);
  selectedForecastDateRef.current = selectedForecastDate;

  const selectedForecastItemRef = useRef(selectedForecastItem);
  selectedForecastItemRef.current = selectedForecastItem;

  const syncedUserIdRef = useRef<string | null>(null);
  const inFlightAuthUserIdRef = useRef<string | null>(null);
  const logsRequestSeqRef = useRef(0);
  const authSessionSeqRef = useRef(0);
  const weatherRequestSeqRef = useRef(0);
  const locationRequestSeqRef = useRef(0);
  const loadedCoordsKeyRef = useRef<string | null>(null);
  const weatherRef = useRef<ProcessedWeatherData | null>(weather);
  weatherRef.current = weather;
  const locationRef = useRef<LocationInfo>(location);
  locationRef.current = location;
  const isLoadingRef = useRef<boolean>(isLoading);
  isLoadingRef.current = isLoading;
  const lastBoundaryRefreshKeyRef = useRef<string | null>(null);

  // 로컬 성별 및 커뮤니티 의견 포함 설정 불러오기
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedGender = localStorage.getItem('weather_outfit_user_gender') as UserGender | null;
      if (savedGender === 'male' || savedGender === 'female') {
        setSelectedGender(savedGender);
        selectedGenderRef.current = savedGender;
      }
      const savedIncludeGuest = localStorage.getItem('ondo_fit_include_guest_data') === 'true';
      if (savedIncludeGuest) {
        includeGuestDataRef.current = true;
        setIncludeGuestData(true);
      }
    }
  }, []);

  const handleGenderChange = useCallback((gender: UserGender) => {
    setSelectedGender(gender);
    selectedGenderRef.current = gender;
    if (typeof window !== 'undefined') {
      localStorage.setItem('weather_outfit_user_gender', gender);
    }
  }, []);

  // 과거 로그 데이터 로드 함수 (요청 순서 보장 및 커뮤니티 의견 포함 여부 반영)
  const loadLogs = useCallback(
    async (
      overrideUserName?: string,
      overrideUserId?: string,
      overrideIncludeGuest?: boolean
    ) => {
      const reqSeq = ++logsRequestSeqRef.current;
      try {
        const isExplicitGuest =
          overrideUserName === '게스트' || overrideUserName === '기본 사용자';
        const targetUser =
          overrideUserName ||
          (isAuthenticatedRef.current && authProfileRef.current ? authProfileRef.current.name : '게스트');
        const targetUserId = isExplicitGuest
          ? undefined
          : overrideUserId ||
            (isAuthenticatedRef.current && authProfileRef.current ? authProfileRef.current.id : undefined);
        const includeCommunity =
          overrideIncludeGuest !== undefined ? overrideIncludeGuest : includeGuestDataRef.current;
        const logs = await fetchAllOutfitLogs(targetUser, targetUserId, includeCommunity);
        if (reqSeq !== logsRequestSeqRef.current) return [];
        setOutfitLogs(logs);
        return logs;
      } catch (err) {
        console.error('과거 로그 불러오기 실패:', err);
        return [];
      }
    },
    []
  );

  const handleToggleIncludeGuestData = useCallback(() => {
    const next = !includeGuestDataRef.current;
    includeGuestDataRef.current = next;
    setIncludeGuestData(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('ondo_fit_include_guest_data', String(next));
    }
    void loadLogs(undefined, undefined, next);
  }, [loadLogs]);

  // 기온별 커뮤니티 누적 집계 데이터 로드 및 추천값 동적 반영
  const loadAggregatedData = useCallback(
    (weatherData: ProcessedWeatherData, currentLogs?: OutfitLog[]) => {
      const logs = currentLogs ?? outfitLogsRef.current;
      const slots: TargetTimeSlot[] = ['current', '08:00', '13:00', '19:00'];
      const newSelections: Partial<Record<TargetTimeSlot, OutfitSelection>> = {};

      slots.forEach((slot) => {
        const slotItem = weatherData.timeSlots[slot];
        if (!slotItem) return;
        // 체감 기온 기준 우선 (산출 불가 시 실제 기온으로 폴백)
        const hasApparent = typeof slotItem.apparentTemperature === 'number' && !isNaN(slotItem.apparentTemperature);
        const slotTemp = hasApparent ? slotItem.apparentTemperature : slotItem.temperature;
        const rule = getOutfitRuleByTemperature(slotTemp);

        // 개인화 및 오염 방지 가중치 추천 산출
        const result = calculateWeightedRecommendations(
          rule,
          logs,
          slotTemp,
          activeUserRef.current,
          isAuthenticatedRef.current,
          selectedGenderRef.current,
          includeGuestDataRef.current
        );
        newSelections[slot] = result.defaults;
      });

      setOutfitSelections(newSelections as Record<TargetTimeSlot, OutfitSelection>);
    },
    []
  );

  // 수동 온도 변경 핸들러 (1°C 변경 시 실시간 복장 추천 및 보온 범위 재계산)
  const handleManualTempChange = useCallback(
    (temp: number) => {
      setManualTemp(temp);
      const rule = getOutfitRuleByTemperature(temp);
      const rec = calculateWeightedRecommendations(
        rule,
        outfitLogsRef.current,
        temp,
        activeUserRef.current,
        isAuthenticatedRef.current,
        selectedGenderRef.current,
        includeGuestDataRef.current
      );
      setManualSelection(rec.defaults);
    },
    []
  );

  // 주간 예보 일자별 시간대(08:00, 13:00, 19:00) 추천 조합 재계산
  const recalculateForecastSelections = useCallback(
    (day: DailyForecastItem, currentLogs?: OutfitLog[]) => {
      const logs = currentLogs ?? outfitLogsRef.current;
      const morningTemp = day.apparentTempMin ?? day.tempMin;
      const dayTemp = day.apparentTempMax ?? day.tempMax;
      const eveningTemp = Math.round((morningTemp + dayTemp) / 2);

      const morningRec = calculateWeightedRecommendations(
        getOutfitRuleByTemperature(morningTemp),
        logs,
        morningTemp,
        activeUserRef.current,
        isAuthenticatedRef.current,
        selectedGenderRef.current,
        includeGuestDataRef.current
      );
      const dayRec = calculateWeightedRecommendations(
        getOutfitRuleByTemperature(dayTemp),
        logs,
        dayTemp,
        activeUserRef.current,
        isAuthenticatedRef.current,
        selectedGenderRef.current,
        includeGuestDataRef.current
      );
      const eveningRec = calculateWeightedRecommendations(
        getOutfitRuleByTemperature(eveningTemp),
        logs,
        eveningTemp,
        activeUserRef.current,
        isAuthenticatedRef.current,
        selectedGenderRef.current,
        includeGuestDataRef.current
      );

      setForecastSelections({
        '08:00': morningRec.defaults,
        '13:00': dayRec.defaults,
        '19:00': eveningRec.defaults,
      });
    },
    []
  );

  // 날씨 데이터 가져오기 함수 (도시 변경 정합성 및 비동기 응답 순서 보장)
  const loadWeather = useCallback(
    async (loc: LocationInfo, options?: { forceRefresh?: boolean }) => {
      const reqSeq = ++weatherRequestSeqRef.current;
      const coordsKey = `${loc.latitude.toFixed(4)},${loc.longitude.toFixed(4)}`;
      const isLocationChanged =
        loadedCoordsKeyRef.current !== null && loadedCoordsKeyRef.current !== coordsKey;

      if (isLocationChanged) {
        weatherRef.current = null;
        setWeather(null);
        setSelectedForecastDate(null);
        selectedForecastDateRef.current = null;
      }

      isLoadingRef.current = true;
      setIsLoading(true);
      setError(null);
      try {
        const data = await fetchWeatherData(loc.latitude, loc.longitude, options);
        if (reqSeq !== weatherRequestSeqRef.current) return;

        loadedCoordsKeyRef.current = coordsKey;
        lastBoundaryRefreshKeyRef.current = null;

        if (recommendationModeRef.current === 'DAILY_FORECAST_MODE') {
          const currentForecastDate = selectedForecastDateRef.current;
          const matchedDay = currentForecastDate
            ? data.dailyForecast.find((d) => d.date === currentForecastDate)
            : undefined;

          if (!matchedDay) {
            setRecommendationMode('LIVE_MODE');
            recommendationModeRef.current = 'LIVE_MODE';
            setSelectedForecastDate(null);
            selectedForecastDateRef.current = null;
            setSelectedSlot('current');
          }
        }

        // 수동 점검 기본값도 현재 체감 기온(산출 불가 시 실제 기온)으로 동기화 (추천 계산은 아래 useEffect에서 단일 수행)
        const curApparent = data.currentApparentTemp;
        const curTemp = Math.round(data.currentTemp);
        const curTarget =
          typeof curApparent === 'number' && !isNaN(curApparent)
            ? Math.round(curApparent)
            : curTemp;
        manualTempRef.current = curTarget;
        setManualTemp(curTarget);
        weatherRef.current = data;
        setWeather(data);
      } catch (err: unknown) {
        if (reqSeq !== weatherRequestSeqRef.current) return;
        console.error('날씨 데이터 로드 실패:', err);
        if (loadedCoordsKeyRef.current !== coordsKey) {
          loadedCoordsKeyRef.current = null;
          weatherRef.current = null;
          setWeather(null);
          setSelectedForecastDate(null);
          selectedForecastDateRef.current = null;
          if (recommendationModeRef.current === 'DAILY_FORECAST_MODE') {
            setRecommendationMode('LIVE_MODE');
            recommendationModeRef.current = 'LIVE_MODE';
            setSelectedSlot('current');
          }
        }
        const message = err instanceof Error ? err.message : '날씨 정보를 불러오는 중 오류가 발생했습니다.';
        setError(message);
      } finally {
        if (reqSeq === weatherRequestSeqRef.current) {
          isLoadingRef.current = false;
          setIsLoading(false);
        }
      }
    },
    []
  );

  // 성별, 로그 데이터, 사용자 상태, 커뮤니티 의견 포함 여부 변경 시 추천 복장 즉시 재계산 (날씨 API 재호출 없음)
  useEffect(() => {
    if (weather) {
      loadAggregatedData(weather, outfitLogs);
      handleManualTempChange(manualTempRef.current);
      if (selectedForecastItemRef.current) {
        recalculateForecastSelections(selectedForecastItemRef.current, outfitLogs);
      }
    }
  }, [
    selectedGender,
    outfitLogs,
    activeUser,
    isAuthenticated,
    includeGuestData,
    weather,
    loadAggregatedData,
    handleManualTempChange,
    recalculateForecastSelections,
  ]);

  // 주간 예보 미래 일자(D+1 ~ D+6) 클릭 핸들러 (최저/최고 체감 기온 추천 갱신)
  const handleSelectForecastDate = useCallback(
    (date: string, day: DailyForecastItem) => {
      setRecommendationMode('DAILY_FORECAST_MODE');
      recommendationModeRef.current = 'DAILY_FORECAST_MODE';
      setSelectedForecastDate(date);
      selectedForecastDateRef.current = date;
      if (selectedSlot === 'current') {
        setSelectedSlot('13:00'); // 예보 선택 시 기본 낮(최고 기온)으로 포커스
      }
      recalculateForecastSelections(day, outfitLogsRef.current);
    },
    [selectedSlot, recalculateForecastSelections]
  );

  // 실시간 오늘 날씨 모드로 복귀 핸들러
  const handleSwitchLive = useCallback((slot: TargetTimeSlot = 'current') => {
    setRecommendationMode('LIVE_MODE');
    recommendationModeRef.current = 'LIVE_MODE';
    setSelectedForecastDate(null);
    selectedForecastDateRef.current = null;
    setSelectedSlot(slot);
  }, []);

  // 수동 점검 모드로 전환 핸들러
  const handleSwitchManual = useCallback(() => {
    setRecommendationMode('MANUAL_MODE');
    recommendationModeRef.current = 'MANUAL_MODE';
    setSelectedForecastDate(null);
    selectedForecastDateRef.current = null;
    handleManualTempChange(manualTemp);
  }, [handleManualTempChange, manualTemp]);

  const resetToGuestSession = useCallback(async () => {
    authSessionSeqRef.current += 1;
    inFlightAuthUserIdRef.current = null;
    if (syncedUserIdRef.current === 'guest') return;
    logsRequestSeqRef.current += 1;
    syncedUserIdRef.current = 'guest';
    isAuthenticatedRef.current = false;
    authProfileRef.current = null;
    activeUserRef.current = '게스트';
    setIsAuthenticated(false);
    setAuthProfile(null);
    setActiveUser('게스트');
    setIsAdmin(false);
    setOutfitLogs([]);
    saveActiveUser('게스트');
    await loadLogs('게스트', undefined);
  }, [loadLogs]);

  // Supabase Auth 세션 및 상태 변화 리스너 (카카오 로그인 연동 - 마운트 시 1회만 등록)
  useEffect(() => {
    let isMounted = true;

    const client = supabase;
    if (!client) {
      syncedUserIdRef.current = 'guest';
      inFlightAuthUserIdRef.current = null;
      setIsAdmin(false);
      saveActiveUser('게스트');
      void loadLogs('게스트', undefined);
      return;
    }

    const syncAuthUser = async (
      sessionUser: Parameters<typeof syncKakaoUserProfile>[0],
      forceSync: boolean = false
    ) => {
      if (
        !forceSync &&
        (syncedUserIdRef.current === sessionUser.id ||
          inFlightAuthUserIdRef.current === sessionUser.id)
      ) {
        return;
      }

      const authSeq = ++authSessionSeqRef.current;
      inFlightAuthUserIdRef.current = sessionUser.id;

      // 계정 전환(A -> B) 즉시 이전 사용자의 로그 요청 순번 무효화 및 프로필·로그·관리자 UI 비우기
      if (
        syncedUserIdRef.current !== null &&
        syncedUserIdRef.current !== 'guest' &&
        syncedUserIdRef.current !== sessionUser.id
      ) {
        logsRequestSeqRef.current += 1;
        syncedUserIdRef.current = null;
        authProfileRef.current = null;
        isAuthenticatedRef.current = false;
        activeUserRef.current = '게스트';
        setAuthProfile(null);
        setIsAuthenticated(false);
        setActiveUser('게스트');
        setIsAdmin(false);
        setOutfitLogs([]);
        saveActiveUser('게스트');
      }

      try {
        const [profile, serverIsAdmin] = await Promise.all([
          syncKakaoUserProfile(sessionUser),
          checkServerAdminStatus(true),
        ]);
        if (!isMounted || authSeq !== authSessionSeqRef.current) return;

        // 비동기 동기화 중 로그아웃이나 계정 전환이 발생하지 않았는지 최신 세션 재확인 후 완료 ID·활성 키 기록
        const { data: latestSessionData, error: latestSessionError } =
          await client.auth.getSession();
        if (
          latestSessionError ||
          !isMounted ||
          authSeq !== authSessionSeqRef.current ||
          latestSessionData.session?.user?.id !== sessionUser.id
        ) {
          return;
        }

        syncedUserIdRef.current = sessionUser.id;
        authProfileRef.current = profile;
        isAuthenticatedRef.current = true;
        activeUserRef.current = profile.name;
        setAuthProfile(profile);
        setIsAuthenticated(true);
        setActiveUser(profile.name);
        setIsAdmin(serverIsAdmin);
        saveActiveUser({ id: profile.id, name: profile.name });
        await loadLogs(profile.name, profile.id);
      } catch (e: unknown) {
        if (authSeq === authSessionSeqRef.current) {
          logsRequestSeqRef.current += 1;
          syncedUserIdRef.current = null;
          authProfileRef.current = null;
          isAuthenticatedRef.current = false;
          activeUserRef.current = '게스트';
          setAuthProfile(null);
          setIsAuthenticated(false);
          setActiveUser('게스트');
          setIsAdmin(false);
          setOutfitLogs([]);
          saveActiveUser('게스트');
        }
        console.error('카카오 프로필 동기화 에러:', e);
      } finally {
        if (authSeq === authSessionSeqRef.current) {
          inFlightAuthUserIdRef.current = null;
        }
      }
    };

    // 1. 기존 세션 확인
    client.auth.getSession().then(async ({ data: { session } }) => {
      if (!isMounted) return;
      if (session?.user) {
        await syncAuthUser(session.user);
      } else {
        await resetToGuestSession();
      }
    });

    // 2. Auth 상태 변화 리스너 (초기 세션은 위 getSession() 1회만 처리해 중복 동기화 방지)
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange(async (event, session) => {
      if (!isMounted || event === 'INITIAL_SESSION') return;
      if ((event === 'SIGNED_IN' || event === 'USER_UPDATED') && session?.user) {
        await syncAuthUser(session.user, event === 'USER_UPDATED');
      } else if (event === 'SIGNED_OUT') {
        await resetToGuestSession();
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [loadLogs, resetToGuestSession]);

  // 관리자 페이지 등에서 평가 수정/삭제 시 동기화 리스너
  useEffect(() => {
    const handleLogsChanged = () => {
      loadLogs();
    };

    window.addEventListener('weather_outfit_logs_changed', handleLogsChanged);
    window.addEventListener('storage', handleLogsChanged);

    return () => {
      window.removeEventListener('weather_outfit_logs_changed', handleLogsChanged);
      window.removeEventListener('storage', handleLogsChanged);
    };
  }, [loadLogs]);

  const isInitialLocationLoadedRef = useRef(false);

  // 초기 위치 설정 및 논블로킹 Geolocation 감지 (서울 기본/저장 좌표를 즉시 먼저 로드)
  useEffect(() => {
    if (isInitialLocationLoadedRef.current) return;
    isInitialLocationLoadedRef.current = true;

    const saved = getSavedLocation();
    if (saved) {
      locationRef.current = saved;
      setLocation(saved);
      void loadWeather(saved);

      if (
        saved.isCurrentLocation &&
        saved.name === '내 현재 위치' &&
        saved.latitude &&
        saved.longitude
      ) {
        const locSeq = ++locationRequestSeqRef.current;
        getPlaceNameFromCoords(saved.latitude, saved.longitude)
          .then((place) => {
            if (locSeq !== locationRequestSeqRef.current) return;
            const upgraded: LocationInfo = {
              ...saved,
              name: place.fullName,
              country: place.country,
              admin1: place.city,
            };
            saveLocation(upgraded);
            locationRef.current = upgraded;
            setLocation(upgraded);
          })
          .catch(() => {
            // 역지오코딩 실패 시 기존 좌표 날씨 유지
          });
      }
    } else {
      // 첫 방문 시 기본 위치(서울) 날씨를 즉시 먼저 조회해 초기 화면 지연을 차단
      locationRef.current = DEFAULT_LOCATION;
      setLocation(DEFAULT_LOCATION);
      void loadWeather(DEFAULT_LOCATION);

      const locSeq = ++locationRequestSeqRef.current;
      getCurrentLocation()
        .then((cur) => {
          if (locSeq !== locationRequestSeqRef.current) return;
          saveLocation(cur);
          locationRef.current = cur;
          setLocation(cur);
          void loadWeather(cur);
        })
        .catch((err: unknown) => {
          if (locSeq !== locationRequestSeqRef.current) return;
          const msg = err instanceof Error ? err.message : '알 수 없는 오류';
          console.log('GPS 자동 감지 생략 (서울 기본 유지):', msg);
        });
    }
  }, [loadWeather]);

  // 위치 변경 핸들러 (진행 중인 초기 GPS/역지오코딩 콜백 즉시 무효화)
  const handleLocationChange = useCallback(
    (newLoc: LocationInfo) => {
      locationRequestSeqRef.current += 1;
      locationRef.current = newLoc;
      setLocation(newLoc);
      void loadWeather(newLoc);
    },
    [loadWeather]
  );

  const handleLocationIntentStart = useCallback(() => {
    locationRequestSeqRef.current += 1;
  }, []);

  // 도시 현지 시각 경계(02:00 롤오버 날짜, 06:00/19:00 주야, 정각 시간대) 전환 시 자동 갱신
  const checkTimeBoundaryAndRefresh = useCallback(() => {
    const currentWeather = weatherRef.current;
    if (!currentWeather || isLoadingRef.current) return;

    const { effectiveDateStr, hour } = getEffectiveDateStringForTimeZone(
      new Date(),
      currentWeather.timezone
    );
    const nextIsDay = hour >= 6 && hour < 19;
    const isDateChanged = effectiveDateStr !== currentWeather.effectiveDate;
    const isDayPhaseChanged = nextIsDay !== currentWeather.currentIsDay;
    const isHourChanged =
      currentWeather.fetchedHour !== undefined && hour !== currentWeather.fetchedHour;

    if (!isDateChanged && !isDayPhaseChanged && !isHourChanged) {
      return;
    }

    const targetLoc = locationRef.current;
    const boundaryKey = `${targetLoc.latitude.toFixed(4)},${targetLoc.longitude.toFixed(4)}|${currentWeather.timezone ?? 'local'}|${effectiveDateStr}|${nextIsDay ? 'day' : 'night'}|${hour}`;
    if (lastBoundaryRefreshKeyRef.current === boundaryKey) {
      return;
    }

    lastBoundaryRefreshKeyRef.current = boundaryKey;
    void loadWeather(targetLoc);
  }, [loadWeather]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkTimeBoundaryAndRefresh();
      }
    };

    const handleFocus = () => {
      checkTimeBoundaryAndRefresh();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    const intervalId = window.setInterval(checkTimeBoundaryAndRefresh, 60_000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.clearInterval(intervalId);
    };
  }, [checkTimeBoundaryAndRefresh]);

  // 모드별 복장 선택 변경 핸들러
  const handleCurrentOutfitChange = useCallback(
    (newSelection: OutfitSelection) => {
      if (recommendationMode === 'MANUAL_MODE') {
        setManualSelection(newSelection);
      } else if (recommendationMode === 'DAILY_FORECAST_MODE') {
        const slot = selectedSlot === 'current' ? '13:00' : selectedSlot;
        setForecastSelections((prev) => ({
          ...prev,
          [slot]: newSelection,
        }));
      } else {
        setOutfitSelections((prev) => ({
          ...prev,
          [selectedSlot]: newSelection,
        }));
      }
    },
    [recommendationMode, selectedSlot]
  );

  const handleToggleWeatherMode = useCallback(
    (mode: 'live' | 'manual') => {
      if (mode === 'manual') {
        handleSwitchManual();
      } else {
        handleSwitchLive('current');
      }
    },
    [handleSwitchLive, handleSwitchManual]
  );

  const handleSelectCurrentWeather = useCallback(() => {
    handleSwitchLive('current');
  }, [handleSwitchLive]);

  const handleSelectLiveSlot = useCallback((slot: TargetTimeSlot) => {
    setSelectedSlot(slot);
    setRecommendationMode('LIVE_MODE');
    recommendationModeRef.current = 'LIVE_MODE';
    setSelectedForecastDate(null);
    selectedForecastDateRef.current = null;
  }, []);

  const handleRefresh = useCallback(() => {
    void loadWeather(locationRef.current, { forceRefresh: true });
    void loadLogs();
  }, [loadWeather, loadLogs]);

  const handleAuthSignOut = useCallback(() => {
    void resetToGuestSession();
  }, [resetToGuestSession]);

  const handleLogsRefresh = useCallback(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleKakaoLoginClick = useCallback(() => signInWithKakao(), []);

  // 모드별 활성화된 기준 기온(체감 우선), 실제 기온, 시간대 라벨, 코디 선택 계산
  const effectiveData = useMemo(() => {
    if (recommendationMode === 'MANUAL_MODE') {
      return {
        targetTemp: manualTemp,
        temperature: manualTemp,
        apparentTemperature: manualTemp,
        timeSlotLabel: `수동 설정 (${manualTemp}°C)`,
        slotKey: 'manual',
        selection: manualSelection,
      };
    }

    if (recommendationMode === 'DAILY_FORECAST_MODE' && selectedForecastItem) {
      const slot = selectedSlot === 'current' ? '13:00' : selectedSlot;
      const morningApp = selectedForecastItem.apparentTempMin ?? selectedForecastItem.tempMin;
      const dayApp = selectedForecastItem.apparentTempMax ?? selectedForecastItem.tempMax;
      const eveningApp = Math.round((morningApp + dayApp) / 2);

      const target = slot === '08:00' ? morningApp : slot === '13:00' ? dayApp : eveningApp;
      const actual = slot === '08:00' ? selectedForecastItem.tempMin : slot === '13:00' ? selectedForecastItem.tempMax : Math.round((selectedForecastItem.tempMin + selectedForecastItem.tempMax) / 2);
      const subLabel = slot === '08:00' ? '아침(최저)' : slot === '13:00' ? '낮(최고)' : '저녁';

      return {
        targetTemp: target,
        temperature: actual,
        apparentTemperature: target,
        timeSlotLabel: `${selectedForecastItem.dayName} ${subLabel}`,
        slotKey: slot,
        selection:
          forecastSelections[slot] || { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
      };
    }

    // LIVE_MODE
    const currentSlotWeather = weather ? weather.timeSlots[selectedSlot] : null;
    const actualTemp = currentSlotWeather ? currentSlotWeather.temperature : 15;
    const rawApparent = currentSlotWeather ? currentSlotWeather.apparentTemperature : undefined;
    const apparentTemp = (typeof rawApparent === 'number' && !isNaN(rawApparent)) ? rawApparent : actualTemp;
    const targetTemp = apparentTemp;
    const label =
      selectedSlot === 'current'
        ? '실시간 현재'
        : selectedSlot === '08:00'
        ? '08시 (아침)'
        : selectedSlot === '13:00'
        ? '13시 (낮)'
        : '19시 (저녁)';

    return {
      targetTemp,
      temperature: actualTemp,
      apparentTemperature: apparentTemp,
      timeSlotLabel: label,
      slotKey: selectedSlot,
      selection:
        outfitSelections[selectedSlot] || { outer: [], top: ['기본 반팔'], bottom: ['기본 긴바지'], items: [] },
    };
  }, [
    recommendationMode,
    manualTemp,
    manualSelection,
    selectedForecastItem,
    selectedSlot,
    forecastSelections,
    weather,
    outfitSelections,
  ]);

  const deferredTargetTemp = useDeferredValue(effectiveData.targetTemp);

  // 현재 활성 온도 기준 추천 옵션 메모이제이션 (OutfitSelector 중복 계산 방지)
  const activeRecommendation = useMemo<CalculatedOutfitOptions | undefined>(() => {
    if (!weather) return undefined;
    const targetTemp = effectiveData.targetTemp;
    const rule = getOutfitRuleByTemperature(targetTemp);
    return calculateWeightedRecommendations(
      rule,
      outfitLogs,
      targetTemp,
      activeUser,
      isAuthenticated,
      selectedGender,
      includeGuestData
    );
  }, [
    weather,
    effectiveData.targetTemp,
    outfitLogs,
    activeUser,
    isAuthenticated,
    selectedGender,
    includeGuestData,
  ]);

  // 주간 예보 시간대 슬롯 맵 메모이제이션
  const forecastTimeSlots = useMemo(() => {
    if (!selectedForecastItem) return null;
    const midActual = Math.round((selectedForecastItem.tempMin + selectedForecastItem.tempMax) / 2);
    const midApparent = Math.round(
      ((selectedForecastItem.apparentTempMin ?? selectedForecastItem.tempMin) +
        (selectedForecastItem.apparentTempMax ?? selectedForecastItem.tempMax)) /
        2
    );
    return {
      current: {
        slot: 'current' as const,
        timeString: '13:00',
        temperature: selectedForecastItem.tempMax,
        apparentTemperature: selectedForecastItem.apparentTempMax ?? selectedForecastItem.tempMax,
        weatherCode: selectedForecastItem.weatherCode,
        weatherLabel: selectedForecastItem.weatherLabel,
      },
      '08:00': {
        slot: '08:00' as const,
        timeString: '08:00',
        temperature: selectedForecastItem.tempMin,
        apparentTemperature: selectedForecastItem.apparentTempMin ?? selectedForecastItem.tempMin,
        weatherCode: selectedForecastItem.weatherCode,
        weatherLabel: selectedForecastItem.weatherLabel,
      },
      '13:00': {
        slot: '13:00' as const,
        timeString: '13:00',
        temperature: selectedForecastItem.tempMax,
        apparentTemperature: selectedForecastItem.apparentTempMax ?? selectedForecastItem.tempMax,
        weatherCode: selectedForecastItem.weatherCode,
        weatherLabel: selectedForecastItem.weatherLabel,
      },
      '19:00': {
        slot: '19:00' as const,
        timeString: '19:00',
        temperature: midActual,
        apparentTemperature: midApparent,
        weatherCode: selectedForecastItem.weatherCode,
        weatherLabel: selectedForecastItem.weatherLabel,
      },
    };
  }, [selectedForecastItem]);

  // 과거 착용 기록 매칭: 현재 체감 기온 기준 매칭 계산 (수동 슬라이더 조작 시 지연 반영)
  const matchedRecalls = useMemo(() => {
    return findMatchingRecallLogs(
      outfitLogs,
      deferredTargetTemp,
      userCondition,
      activeUser
    );
  }, [outfitLogs, deferredTargetTemp, userCondition, activeUser]);

  return (
    <div className="min-h-screen bg-[#F4F6FA] flex flex-col">
      {/* 1. 상단 위치 탐색 바 및 서비스 마스트헤드 */}
      <section className="w-full">
        <LocationBar
          currentLocation={location}
          onLocationChange={handleLocationChange}
          isLoadingWeather={isLoading}
          onLocationIntentStart={handleLocationIntentStart}
        />

        <div className="max-w-2xl w-full mx-auto px-4 pt-5 space-y-5">
          {/* 서비스 마스트헤드, 성별 세그먼트, 카카오 인증 바 & 새로고침 */}
          <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl overflow-hidden shadow-card border border-slate-200/90 bg-white flex items-center justify-center shrink-0">
                <Image
                  src="/logo.png"
                  alt="Ondo Fit"
                  width={36}
                  height={36}
                  priority
                  className="w-full h-full object-cover"
                />
              </div>
              <div>
                <h1 className="text-xl font-extrabold tracking-[-0.03em] text-slate-900 leading-none">
                  Ondo Fit
                </h1>
                <p className="text-[13px] text-slate-600 mt-1">
                  체감 온도 기반 맞춤 복장 추천
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-center flex-wrap justify-end">
              {/* 남성 / 여성 성별 세그먼트 토글 */}
              <div className="flex items-center bg-[#EEF2F7] p-0.5 rounded-xl border border-slate-200/80">
                <button
                  type="button"
                  onClick={() => handleGenderChange('male')}
                  className={`px-3 py-1.5 text-[13px] font-bold rounded-lg transition-colors duration-150 ease-out active:scale-95 touch-manipulation cursor-pointer ${
                    selectedGender === 'male'
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="남성 전용 추천 (여성 전용 복장 제외)"
                >
                  남성
                </button>
                <button
                  type="button"
                  onClick={() => handleGenderChange('female')}
                  className={`px-3 py-1.5 text-[13px] font-bold rounded-lg transition-colors duration-150 ease-out active:scale-95 touch-manipulation cursor-pointer ${
                    selectedGender === 'female'
                      ? 'bg-rose-500 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="여성 추천 (모든 복장 허용)"
                >
                  여성
                </button>
              </div>

              <KakaoAuthBar
                currentProfile={authProfile}
                isAuthenticated={isAuthenticated}
                isAdmin={isAdmin}
                onAuthChange={handleAuthSignOut}
              />

              <button
                type="button"
                onClick={handleRefresh}
                disabled={isLoading}
                className="p-2 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200/90 rounded-xl shadow-card transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                title="날씨 및 기록 새로고침"
                aria-label="날씨 및 기록 새로고침"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </header>

          {/* 에러 상태 안내 */}
          {error && (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-rose-800 text-sm">
              <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">날씨 정보를 가져오지 못했습니다.</p>
                <p className="text-[13px] text-rose-700 mt-0.5">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadWeather(location, { forceRefresh: true })}
                  className="mt-2 text-[13px] font-semibold text-rose-700 underline underline-offset-2 cursor-pointer"
                >
                  다시 시도하기
                </button>
              </div>
            </div>
          )}

          {/* 2. 상단 단일 통합 날씨 카드 */}
          {weather ? (
            <WeatherOverview
              weather={weather}
              isLoading={isLoading}
              selectedSlot={selectedSlot}
              isActive={recommendationMode === 'LIVE_MODE' && selectedSlot === 'current'}
              isReturnMode={recommendationMode !== 'LIVE_MODE' || selectedSlot !== 'current'}
              onSelectCurrent={handleSelectCurrentWeather}
              isManual={recommendationMode === 'MANUAL_MODE'}
              manualTemp={manualTemp}
              onManualTempChange={handleManualTempChange}
              onToggleMode={handleToggleWeatherMode}
            />
          ) : isLoading ? (
            <div className="w-full bg-white rounded-2xl p-6 border border-slate-200/90 shadow-card animate-pulse space-y-4">
              <div className="flex items-center justify-between">
                <div className="h-5 bg-slate-200 rounded w-24" />
                <div className="h-7 bg-slate-200 rounded-xl w-32" />
              </div>
              <div className="flex items-center justify-between">
                <div className="space-y-2">
                  <div className="h-12 bg-slate-200 rounded w-28" />
                  <div className="h-4 bg-slate-200 rounded w-24" />
                </div>
                <div className="w-16 h-16 bg-slate-200 rounded-2xl" />
              </div>
              <div className="h-4 bg-slate-100 rounded w-40 pt-2" />
            </div>
          ) : null}
        </div>
      </section>

      {/* 2. 메인 플로우 컨테이너 */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 pt-5 pb-8 flex flex-col gap-5">
        {isLoading && !weather && (
          <div className="space-y-5 animate-pulse">
            <div className="grid grid-cols-6 gap-2 bg-white p-3 rounded-2xl border border-slate-200/90 shadow-card">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-24 bg-slate-100 rounded-xl" />
              ))}
            </div>
            <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-card space-y-3">
              <div className="h-4 bg-slate-200 rounded w-40" />
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="h-20 bg-slate-100 rounded-xl" />
                ))}
              </div>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-card space-y-3">
              <div className="h-4 bg-slate-200 rounded w-48" />
              <div className="h-6 bg-slate-100 rounded-full w-full" />
            </div>
          </div>
        )}

        {/* 3. 주간 예보 */}
        {weather && (
          <DailyForecast
            forecasts={weather.dailyForecast}
            selectedDate={recommendationMode === 'DAILY_FORECAST_MODE' ? selectedForecastItem?.date : null}
            onSelectDate={handleSelectForecastDate}
          />
        )}

        {/* 4. 시간대별 탭 */}
        {weather && (
          recommendationMode === 'MANUAL_MODE' ? null : recommendationMode === 'DAILY_FORECAST_MODE' &&
            selectedForecastItem &&
            forecastTimeSlots ? (
            <TimeSlotTabs
              timeSlots={forecastTimeSlots}
              selectedSlot={selectedSlot === 'current' ? '13:00' : selectedSlot}
              onSelectSlot={setSelectedSlot}
              title={`${selectedForecastItem.dayName} 시간대별 날씨`}
              visibleSlots={['08:00', '13:00', '19:00']}
            />
          ) : (
            <TimeSlotTabs
              timeSlots={weather.timeSlots}
              selectedSlot={selectedSlot}
              onSelectSlot={handleSelectLiveSlot}
              title="시간대별 날씨"
              visibleSlots={['current', '08:00', '13:00', '19:00']}
              currentIsDay={weather.currentIsDay}
            />
          )
        )}

        {/* 5. 옷차림 기준 온도 계산기 게이지 카드 */}
        {weather && (
          <OutfitGaugeCard
            temperature={effectiveData.targetTemp}
            actualTemperature={effectiveData.temperature}
            apparentTemperature={effectiveData.apparentTemperature}
            selection={effectiveData.selection}
            isManual={recommendationMode === 'MANUAL_MODE'}
          />
        )}

        {/* 6. 지난 날씨 착용 기록 카드 */}
        {weather && matchedRecalls.length > 0 && (
          <HistoryRecallCard
            recalls={matchedRecalls}
            onApplyOutfit={handleCurrentOutfitChange}
            currentUserName={activeUser}
            isAdmin={isAdmin}
            onLogDeleted={handleLogsRefresh}
          />
        )}

        {/* 7. 복장 추천 및 칩 커스터마이징 컴포넌트 */}
        {weather && (
          <OutfitSelector
            temperature={effectiveData.targetTemp}
            actualTemperature={effectiveData.temperature}
            apparentTemperature={effectiveData.apparentTemperature}
            timeSlotLabel={effectiveData.timeSlotLabel}
            selection={effectiveData.selection}
            onChangeSelection={handleCurrentOutfitChange}
            allLogs={outfitLogs}
            currentUser={activeUser}
            isLoggedIn={isAuthenticated}
            gender={selectedGender}
            includeGuestData={includeGuestData}
            onToggleIncludeGuestData={handleToggleIncludeGuestData}
            precomputedRecommendation={activeRecommendation}
          />
        )}

        {/* 8. 오늘의 복장 체감 평가 & 피드백 폼 */}
        {weather && recommendationMode !== 'DAILY_FORECAST_MODE' && (
          <FeedbackForm
            userName={isAuthenticated && authProfile ? authProfile.name : '게스트'}
            userId={isAuthenticated && authProfile ? authProfile.id : undefined}
            isAuthenticated={isAuthenticated}
            currentTemp={effectiveData.temperature}
            apparentTemp={effectiveData.apparentTemperature}
            timeSlot={effectiveData.slotKey}
            locationName={location.name}
            currentOutfit={effectiveData.selection}
            onLogSaved={handleLogsRefresh}
            userCondition={userCondition}
            onChangeUserCondition={setUserCondition}
            onKakaoLogin={handleKakaoLoginClick}
            gender={selectedGender}
            effectiveDayNumber={weather.effectiveDayNumber}
          />
        )}
      </main>

      {/* 푸터 */}
      <footer className="py-6 text-center text-[13px] text-slate-500 border-t border-slate-200/80 mt-6">
        <p>
          Weather data provided by{' '}
          <a
            href="https://open-meteo.com/"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:text-slate-800"
          >
            Open-Meteo
          </a>
        </p>
        <p className="mt-1">Ondo Fit · v0.41.1</p>
      </footer>
    </div>
  );
}
