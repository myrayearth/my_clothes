'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { MatchedRecallRecord, OutfitLog } from '@/types/database';
import { OutfitCategory, OutfitSelection } from '@/types/outfit';
import { formatScoreTemp } from '@/lib/matcher';
import {
  isDiscontinuedItem,
  migrateOutfitSelection,
  getDiscontinuedItemsInLog,
  parseOuterItems,
} from '@/lib/dataMigration';
import { deleteTemperatureEvaluation } from '@/lib/storage';
import {
  Sparkles,
  Snowflake,
  Flame,
  CheckCircle2,
  Calendar,
  CornerDownRight,
  User,
  X,
  ChevronRight,
  History,
  Edit2,
  Trash2,
  AlertTriangle,
  Loader2,
} from 'lucide-react';

const EvaluationEditModal = dynamic(
  () => import('@/components/outfit/EvaluationEditModal').then((m) => m.EvaluationEditModal),
  { ssr: false }
);

interface HistoryRecallCardProps {
  recalls: MatchedRecallRecord[];
  onApplyOutfit: (outfit: OutfitSelection) => void;
  currentUserName: string;
  isAdmin?: boolean;
  onLogDeleted?: () => void;
}

export const HistoryRecallCard: React.FC<HistoryRecallCardProps> = React.memo(({
  recalls,
  onApplyOutfit,
  currentUserName,
  isAdmin = false,
  onLogDeleted,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [appliedFeedback, setAppliedFeedback] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<OutfitLog | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showFeedback = (message: string, durationMs = 2500) => {
    setAppliedFeedback(message);
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setAppliedFeedback(null);
    }, durationMs);
  };

  // 1. 대표 리콜 항목 선정 (체감 편차 |score|가 0에 가장 가까운 최적 평가 항목)
  const { bestRecall, avgScoreFormatted, recallRangeLabel } = useMemo(() => {
    if (!recalls || recalls.length === 0) {
      return { bestRecall: null, avgScoreFormatted: '0.0°C', recallRangeLabel: '±2.5°C' };
    }

    const sortedBySuitability = [...recalls].sort((a, b) => {
      const diffA = Math.abs(a.log.score);
      const diffB = Math.abs(b.log.score);
      if (diffA !== diffB) return diffA - diffB;
      return new Date(b.log.created_at).getTime() - new Date(a.log.created_at).getTime();
    });

    const best = sortedBySuitability[0];
    const totalScore = recalls.reduce((sum, r) => sum + r.log.score, 0);
    const avg = totalScore / recalls.length;
    const avgFormatted = avg > 0 ? `+${avg.toFixed(1)}°C` : `${avg.toFixed(1)}°C`;
    const maxAbsDiff = Math.max(...recalls.map((r) => Math.abs(r.tempDiff)));

    return {
      bestRecall: best,
      avgScoreFormatted: avgFormatted,
      recallRangeLabel: maxAbsDiff <= 2.5 ? '±2.5°C' : '±3.5°C',
    };
  }, [recalls]);

  if (!recalls || recalls.length === 0 || !bestRecall) {
    return null;
  }

  const bestTop = Array.isArray(bestRecall.log.selected_top)
    ? bestRecall.log.selected_top
    : [bestRecall.log.selected_top];
  const bestBottom = Array.isArray(bestRecall.log.selected_bottom)
    ? bestRecall.log.selected_bottom
    : [bestRecall.log.selected_bottom];
  const bestOuter = parseOuterItems(bestRecall.log.selected_outer);

  const bestOutfit: OutfitSelection = {
    outer: bestOuter,
    top: bestTop,
    bottom: bestBottom,
    items: bestRecall.log.selected_items || [],
  };

  const renderItemWithBadge = (item: string) => {
    if (!item || item === '없음' || item === '미착용' || item.trim() === '') return <span>없음</span>;
    const discontinued = isDiscontinuedItem(item);
    return (
      <span className="inline-flex items-center gap-1">
        <span>{item}</span>
        {discontinued && (
          <span className="text-[10px] font-normal text-slate-500 bg-slate-200/90 px-1 py-0.2 rounded border border-slate-300">
            [단종/구버전]
          </span>
        )}
      </span>
    );
  };

  const handleApply = (outfit: OutfitSelection, label?: string) => {
    const migrated = migrateOutfitSelection(outfit);
    onApplyOutfit(migrated);
    showFeedback(label || '코디가 복장 선택기에 적용되었습니다.', 2500);
  };

  const handleReplaceAndApply = (
    log: OutfitLog,
    discontinued: { category: OutfitCategory; oldItem: string; replacement: string }[]
  ) => {
    if (discontinued.length === 0) return;

    let outerList = parseOuterItems(log.selected_outer);
    let newTop = Array.isArray(log.selected_top) ? [...log.selected_top] : [log.selected_top];
    let newBottom = Array.isArray(log.selected_bottom) ? [...log.selected_bottom] : [log.selected_bottom];
    let newItems = Array.isArray(log.selected_items) ? [...log.selected_items] : [];

    for (const d of discontinued) {
      if (d.category === 'outer') {
        outerList = outerList.map((o) => (o === d.oldItem ? d.replacement : o));
      } else if (d.category === 'top') {
        newTop = newTop.map((t) => (t === d.oldItem ? d.replacement : t));
      } else if (d.category === 'bottom') {
        newBottom = newBottom.map((b) => (b === d.oldItem ? d.replacement : b));
      } else if (d.category === 'items') {
        newItems = newItems.map((it) => (it === d.oldItem ? d.replacement : it));
      }
    }

    const replacedOutfit: OutfitSelection = {
      outer: Array.from(new Set(outerList.filter((o) => Boolean(o) && o !== '없음'))),
      top: Array.from(new Set(newTop.filter(Boolean))),
      bottom: Array.from(new Set(newBottom.filter(Boolean))),
      items: Array.from(new Set(newItems.filter((it) => Boolean(it) && it !== '없음'))),
    };

    onApplyOutfit(replacedOutfit);
    showFeedback(
      `단종된 '${discontinued[0].oldItem}' 대신 '${discontinued[0].replacement}' 코디가 현재 복장 선택기에 적용되었습니다.`,
      3500
    );
  };

  const handleDelete = async (log: OutfitLog) => {
    if (!isAdmin) {
      alert('관리자 계정만 기록을 삭제할 수 있습니다.');
      return;
    }
    const confirmMsg = `'${log.user_name}' 님의 ${log.target_temp}°C 착용 평가 기록을 정말 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`;
    if (!window.confirm(confirmMsg)) {
      return;
    }

    setDeletingId(log.id);
    try {
      const res = await deleteTemperatureEvaluation(log);
      if (res.success) {
        showFeedback('착용 평가 기록이 안전하게 삭제되었습니다.', 3000);
        onLogDeleted?.();
      } else {
        alert(res.error || '삭제 중 오류가 발생했습니다.');
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : '삭제 처리 중 오류가 발생했습니다.';
      alert(message);
    } finally {
      setDeletingId(null);
    }
  };

  const bestDiscontinued = bestRecall ? getDiscontinuedItemsInLog(bestRecall.log) : [];

  return (
    <section className="w-full" aria-label="지난 날씨 착용 기록">
      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-card transition-colors duration-150 ease-out hover:border-brand-300">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          {/* 좌측 정보 영역 */}
          <div className="space-y-2 min-w-0">
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-brand-600 shrink-0" />
                <span>{currentUserName} 님의 지난 착용 기록</span>
              </h2>
              <span className="text-[13px] font-medium text-slate-600 tabular-nums">
                유사 기온 {recalls.length}건 ({recallRangeLabel}) · 평균 체감{' '}
                <strong className="text-brand-700 font-semibold">{avgScoreFormatted}</strong>
              </span>
            </div>

            {/* 대표 1위 코디 요약 표시 */}
            <div className="flex items-center gap-2 text-sm text-slate-700 flex-wrap">
              <span className="text-[13px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg tabular-nums shrink-0">
                가장 만족한 옷차림 ({formatScoreTemp(bestRecall.log.score)})
              </span>
              <span className="font-medium text-slate-900 flex items-center gap-1.5 flex-wrap">
                <span>
                  외투:{' '}
                  <strong>
                    {bestOuter.length > 0
                      ? bestOuter.map((o, i) => (
                          <React.Fragment key={i}>
                            {i > 0 && ' + '}
                            {renderItemWithBadge(o)}
                          </React.Fragment>
                        ))
                      : '없음'}
                  </strong>
                </span>
                <span className="text-slate-300">·</span>
                <span>
                  상의:{' '}
                  <strong>
                    {bestTop.map((t, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && ' + '}
                        {renderItemWithBadge(t)}
                      </React.Fragment>
                    ))}
                  </strong>
                </span>
                <span className="text-slate-300">·</span>
                <span>
                  하의:{' '}
                  <strong>
                    {bestBottom.map((b, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && ' + '}
                        {renderItemWithBadge(b)}
                      </React.Fragment>
                    ))}
                  </strong>
                </span>
                {bestRecall.log.selected_items && bestRecall.log.selected_items.length > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span>
                      소품:{' '}
                      {bestRecall.log.selected_items.map((it, i) => (
                        <React.Fragment key={i}>
                          {i > 0 && ', '}
                          {renderItemWithBadge(it)}
                        </React.Fragment>
                      ))}
                    </span>
                  </>
                )}
              </span>
            </div>
          </div>

          {/* 우측 버튼 액션 영역 */}
          <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
            <button
              type="button"
              onClick={() => handleApply(bestOutfit, '대표 추천 코디가 적용되었습니다.')}
              className="px-3.5 py-2 text-[13px] font-semibold rounded-xl bg-brand-600 hover:bg-brand-700 text-white transition-colors duration-150 ease-out shadow-sm active:scale-95 touch-manipulation flex items-center gap-1.5 cursor-pointer"
              title="가장 만족도 높았던 옷차림 바로 적용"
            >
              <CornerDownRight className="w-3.5 h-3.5" />
              <span>이 옷차림 적용</span>
            </button>

            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="px-3 py-2 text-[13px] font-semibold rounded-xl bg-[#EEF2F7] hover:bg-slate-200/80 text-slate-800 transition-colors duration-150 ease-out active:scale-95 touch-manipulation flex items-center gap-1 cursor-pointer tabular-nums"
            >
              <History className="w-3.5 h-3.5 text-slate-600" />
              <span>전체 {recalls.length}건</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            </button>
          </div>
        </div>

        {/* 대표 코디 내 단종 아이템 대체 추천 안내 */}
        {bestDiscontinued.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap text-[13px] text-amber-900">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                단종된 <strong>'{bestDiscontinued[0].oldItem}'</strong> 대신 비슷한{' '}
                <strong>'{bestDiscontinued[0].replacement}'</strong>(으)로 대체하시겠습니까?
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleReplaceAndApply(bestRecall.log, bestDiscontinued)}
                className="px-2.5 py-1 text-[13px] font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white shadow-sm active:scale-95 transition-colors duration-150 cursor-pointer"
              >
                대체 적용
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setEditingRecord(bestRecall.log)}
                  className="px-2.5 py-1 text-[13px] font-semibold rounded-lg bg-[#EEF2F7] hover:bg-slate-200 text-slate-800 active:scale-95 transition-colors duration-150 cursor-pointer"
                  title="관리자 전용: DB 기록 영구 수정"
                >
                  기록 수정
                </button>
              )}
            </div>
          </div>
        )}

        {appliedFeedback && (
          <div className="mt-3 text-[13px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl flex items-center gap-1.5 animate-fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{appliedFeedback}</span>
          </div>
        )}
      </div>

      {/* 상세 팝업(모달) */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 animate-fade-in"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-dock border border-slate-200 w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 모달 헤더 */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-[#F8FAFC]">
              <div className="flex items-center gap-2.5">
                <History className="w-4 h-4 text-brand-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {currentUserName} 님의 지난 옷차림 체감 기록
                  </h3>
                  <p className="text-[13px] text-slate-600 tabular-nums">
                    비슷한 기온 기록 {recalls.length}건 · 평균 체감 {avgScoreFormatted}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 rounded-xl transition-colors duration-150 cursor-pointer"
                title="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 모달 본문 (헤어라인 디바이더 리스트) */}
            <div className="overflow-y-auto divide-y divide-slate-100 max-h-[calc(88vh-130px)]">
              {recalls.map((item, idx) => {
                const { log, category, categoryTitle, categoryBadge, guidanceMessage } = item;
                const formattedDate = new Date(log.created_at).toLocaleDateString('ko-KR', {
                  year: 'numeric',
                  month: 'numeric',
                  day: 'numeric',
                });

                let themeStyles = {
                  rowTint: 'bg-emerald-50/35',
                  badge: 'bg-emerald-600 text-white',
                  icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />,
                  button: 'bg-emerald-600 hover:bg-emerald-700 text-white',
                };

                if (category === 'cold_warning') {
                  themeStyles = {
                    rowTint: 'bg-sky-50/40',
                    badge: 'bg-sky-600 text-white',
                    icon: <Snowflake className="w-4 h-4 text-sky-600 shrink-0" />,
                    button: 'bg-sky-600 hover:bg-sky-700 text-white',
                  };
                } else if (category === 'warm_warning') {
                  themeStyles = {
                    rowTint: 'bg-amber-50/40',
                    badge: 'bg-amber-600 text-white',
                    icon: <Flame className="w-4 h-4 text-amber-600 shrink-0" />,
                    button: 'bg-amber-600 hover:bg-amber-700 text-white',
                  };
                }

                const topArray = Array.isArray(log.selected_top)
                  ? log.selected_top
                  : [log.selected_top];
                const bottomArray = Array.isArray(log.selected_bottom)
                  ? log.selected_bottom
                  : [log.selected_bottom];
                const outerArray = parseOuterItems(log.selected_outer);

                const targetOutfit: OutfitSelection = {
                  outer: outerArray,
                  top: topArray,
                  bottom: bottomArray,
                  items: log.selected_items || [],
                };

                const itemDiscontinued = getDiscontinuedItemsInLog(log);

                return (
                  <div
                    key={log.id || idx}
                    className={`p-4 sm:p-5 space-y-2.5 ${themeStyles.rowTint}`}
                  >
                    {/* 상단 상태 및 날짜 */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        {themeStyles.icon}
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-md ${themeStyles.badge}`}
                        >
                          {categoryTitle}
                        </span>
                        <span className="text-[13px] font-semibold text-slate-800 tabular-nums">
                          {categoryBadge}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 text-[13px] text-slate-600 font-medium tabular-nums">
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {formattedDate} ({log.target_temp}°C)
                        </span>
                      </div>
                    </div>

                    {/* 안내 메시지 */}
                    <p className="text-sm font-medium leading-relaxed text-slate-800">
                      {guidanceMessage}
                    </p>

                    {/* 당시 착용 복장 요약 (중첩 카드 없이 깔끔한 인라인 메타 + 의류 목록) */}
                    <div className="space-y-1.5 pt-1 text-[13px] text-slate-700">
                      <div className="flex items-center gap-3 text-slate-600 font-medium">
                        <span className="flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-slate-500" />
                          {log.user_name}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span>컨디션 {log.condition}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                        <span className="bg-white/90 border border-slate-200/80 px-2.5 py-0.5 rounded-lg">
                          외투:{' '}
                          <strong>
                            {outerArray.length > 0
                              ? outerArray.map((o, i) => (
                                  <React.Fragment key={i}>
                                    {i > 0 && ' + '}
                                    {renderItemWithBadge(o)}
                                  </React.Fragment>
                                ))
                              : '없음'}
                          </strong>
                        </span>
                        <span className="bg-white/90 border border-slate-200/80 px-2.5 py-0.5 rounded-lg">
                          상의:{' '}
                          <strong>
                            {topArray.map((t, i) => (
                              <React.Fragment key={i}>
                                {i > 0 && ' + '}
                                {renderItemWithBadge(t)}
                              </React.Fragment>
                            ))}
                          </strong>
                        </span>
                        <span className="bg-white/90 border border-slate-200/80 px-2.5 py-0.5 rounded-lg">
                          하의:{' '}
                          <strong>
                            {bottomArray.map((b, i) => (
                              <React.Fragment key={i}>
                                {i > 0 && ' + '}
                                {renderItemWithBadge(b)}
                              </React.Fragment>
                            ))}
                          </strong>
                        </span>
                        {log.selected_items && log.selected_items.length > 0 && (
                          <span className="bg-white/90 border border-slate-200/80 px-2.5 py-0.5 rounded-lg">
                            소품:{' '}
                            {log.selected_items.map((it, i) => (
                              <React.Fragment key={i}>
                                {i > 0 && ', '}
                                {renderItemWithBadge(it)}
                              </React.Fragment>
                            ))}
                          </span>
                        )}
                      </div>

                      {log.memo && (
                        <p className="text-[13px] text-slate-600 italic pl-2.5 border-l-2 border-slate-300 mt-1">
                          &ldquo;{log.memo}&rdquo;
                        </p>
                      )}
                    </div>

                    {/* 단종 아이템 대체 안내 */}
                    {itemDiscontinued.length > 0 && (
                      <div className="pt-2 flex items-center justify-between gap-2 flex-wrap text-[13px] text-amber-900">
                        <div className="flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>
                            단종된 <strong>'{itemDiscontinued[0].oldItem}'</strong> 대신{' '}
                            <strong>'{itemDiscontinued[0].replacement}'</strong> 추천
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleReplaceAndApply(log, itemDiscontinued)}
                            className="px-2.5 py-1 text-xs font-bold rounded-lg bg-amber-600 hover:bg-amber-700 text-white shadow-sm active:scale-95 transition-colors duration-150 cursor-pointer"
                          >
                            대체 적용
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => setEditingRecord(log)}
                              className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 active:scale-95 transition-colors duration-150 cursor-pointer"
                              title="관리자 전용: DB 기록 영구 수정"
                            >
                              기록 수정
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 액션 버튼 영역 */}
                    <div className="pt-1 flex items-center justify-end gap-2 flex-wrap">
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => setEditingRecord(log)}
                            className="flex items-center gap-1 text-[13px] font-semibold px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition-colors duration-150 active:scale-95 touch-manipulation cursor-pointer"
                            title="이 착용 평가 기록 수정 (관리자 전용)"
                          >
                            <Edit2 className="w-3.5 h-3.5 text-slate-500" />
                            <span>수정</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(log)}
                            disabled={deletingId === log.id}
                            className="flex items-center gap-1 text-[13px] font-semibold px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 transition-colors duration-150 active:scale-95 touch-manipulation cursor-pointer disabled:opacity-50"
                            title="이 착용 평가 기록 삭제 (관리자 전용)"
                          >
                            {deletingId === log.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                            )}
                            <span>삭제</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          handleApply(targetOutfit, `${formattedDate} 코디가 적용되었습니다.`);
                        }}
                        className={`flex items-center justify-center gap-1.5 text-[13px] font-semibold px-3 py-1.5 rounded-xl transition-colors duration-150 shadow-sm active:scale-95 touch-manipulation cursor-pointer ${themeStyles.button}`}
                      >
                        <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
                        <span>이 옷차림 적용하기</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 모달 푸터 */}
            <div className="px-5 py-3 border-t border-slate-100 bg-[#F8FAFC] flex items-center justify-between">
              <span className="text-[13px] text-slate-600">
                원하는 옷차림을 적용해 비교해보세요.
              </span>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-1.5 text-[13px] font-semibold rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 과거 평가 기록 수정 모달 (관리자 전용 - 동적 로드) */}
      {editingRecord && (
        <EvaluationEditModal
          isOpen={true}
          onClose={() => setEditingRecord(null)}
          record={editingRecord}
          sourceTable="outfit_logs"
          isAdmin={isAdmin}
          onSuccess={(syncWarning) => {
            showFeedback(
              syncWarning
                ? `착용 평가 기록이 수정되었습니다. (${syncWarning})`
                : '착용 평가 기록이 성공적으로 수정되었습니다.',
              syncWarning ? 4500 : 3000
            );
            onLogDeleted?.();
          }}
        />
      )}
    </section>
  );
});

HistoryRecallCard.displayName = 'HistoryRecallCard';