import { useCallback, useMemo, useState } from 'react';
import { Database, PlusCircle, RotateCcw, Search, ChevronDown, Store, Trash2, Download, SlidersHorizontal, Building2 } from '../lucideIcons';
import EmptyState from '../components/EmptyState';
import { calculateDecisionScore, calculateRootCause, enrichPurchasesWithScores, formatSmartNumber, getGradeStyle } from '../utils/decisionEngine';
import { softDeleteRecord, restoreRecord } from '../services/recordLifecycle';

const EMPTY_LIST = Object.freeze([]);

const getRecordTimestamp = (record) => {
  const ts = Number(record?.timestamp);
  if (Number.isFinite(ts) && ts > 0) return ts;
  if (record?.date) {
    const parsed = new Date(record.date).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
};

const getSafePurchaseTotal = (record) => {
  const storedTotal = Number(record?.total);
  if (Number.isFinite(storedTotal)) return storedTotal;

  const price = cleanPriceValue(record?.price);
  const qty = Number(record?.qty) || 1;
  return price !== null ? price * qty : 0;
};

const getLocalizedDecisionLabel = (grade, ar) => {
  const base = getDecisionLabelByGrade(grade);
  if (!ar) return base;
  const normalized = String(base || '').trim().toLowerCase();
  if (normalized === 'buy now') return 'اشتر الآن';
  if (normalized === 'monitor') return 'راقب';
  if (normalized === 'do not buy') return 'لا تشتر';
  return base;
};

const normalizeSearchValue = (value) => {
  if (value == null) return '';
  return String(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ؤ]/g, 'و')
    .replace(/[ئ]/g, 'ي')
    .replace(/[ى]/g, 'ي')
    .replace(/[ة]/g, 'ه')
    .trim();
};

export default function DatabaseView({ purchases, deletedPurchases = [], enrichedPurchases, userRole = 'none', isActive = true, showMsg, t, lang, settings, onQuickAdd }) {
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedDeal, setSelectedDeal] = useState(null);
  const [expandedCardId, setExpandedCardId] = useState(null);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [isRestoringDeleted, setIsRestoringDeleted] = useState(false);
  const [showRecycleBin, setShowRecycleBin] = useState(false);
  const ar = lang === 'ar';
  const canWrite = userRole === 'admin' || userRole === 'data_entry';
  const canRestore = userRole === 'admin';

  const handleDeleteRecord = useCallback(async (record) => {
    if (!canWrite || !record?.id || !confirm(t('delete_confirm'))) return;
    try {
      await softDeleteRecord('purchases', record.id);
      showMsg(ar ? 'تم نقل الفاتورة إلى سلة المحذوفات' : 'Invoice moved to recycle bin', 'success');
    } catch (error) {
      showMsg(ar ? 'تعذر حذف الفاتورة بأمان' : 'Could not safely delete invoice', 'error', error?.message || '');
    }
  }, [ar, canWrite, showMsg, t]);

  const handleRestoreRecord = useCallback(async (record) => {
    if (!canRestore || !record?.id || isRestoringDeleted) return;
    setIsRestoringDeleted(true);
    try {
      await restoreRecord('purchases', record.id);
      showMsg(ar ? 'تمت استعادة الفاتورة' : 'Invoice restored', 'success');
    } catch (error) {
      showMsg(ar ? 'تعذرت استعادة الفاتورة' : 'Could not restore invoice', 'error', error?.message || '');
    } finally {
      setIsRestoringDeleted(false);
    }
  }, [ar, canRestore, isRestoringDeleted, showMsg]);

  const cleanVendorLabel = useCallback((vendor) => {
    const raw = String(vendor || '').trim();
    if (!raw) return '—';
    const cleaned = raw.replace(/^(?:مورد|supplier)\s*[:-]?\s*/i, '').trim();
    return cleaned || raw;
  }, []);

  const cleanItemLabel = useCallback((item, code) => {
    const raw = String(item || '').trim();
    if (!raw) return code || '—';
    const cleaned = raw.replace(/^(?:صنف|item)\s*[:-]?\s*/i, '').trim();
    return cleaned || raw;
  }, []);

  const formatDateDisplay = useCallback((value) => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString('en-GB');
  }, []);

  const sourcePurchases = isActive ? purchases : EMPTY_LIST;
  const enriched = useMemo(
    () => (isActive ? (enrichedPurchases || enrichPurchasesWithScores(sourcePurchases, settings)) : EMPTY_LIST),
    [isActive, enrichedPurchases, sourcePurchases, settings]
  );

  const filtered = useMemo(() => {
    let list = enriched;
    const normalizedQuery = normalizeSearchValue(search);
    // text + date filters
    list = list.filter((p) => {
      if (!normalizedQuery) return true;
      return (
        normalizeSearchValue(p.vendor).includes(normalizedQuery) ||
        normalizeSearchValue(p.name).includes(normalizedQuery) ||
        normalizeSearchValue(p.code).includes(normalizedQuery)
      );
    }).filter(p => {
      if (!fromDate && !toDate) return true;
      const date = new Date(p.date).setHours(0,0,0,0);
      const from = fromDate ? new Date(fromDate).setHours(0,0,0,0) : null;
      const to = toDate ? new Date(toDate).setHours(0,0,0,0) : null;
      if (from && date < from) return false;
      if (to && date > to) return false;
      return true;
    });
    return [...list].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
  }, [enriched, search, fromDate, toDate]);

  const clearFilters = useCallback(() => {
    setSearch('');
    setFromDate('');
    setToDate('');
    setShowAdvancedFilters(false);
  }, []);

  const visibleSummary = useMemo(() => ({
    total: filtered.length,
    highRisk: filtered.filter((p) => Number.isFinite(Number(p.score)) && Number(p.score) < (settings.gradeC ?? -10)).length,
  }), [filtered, settings.gradeC]);

  const filteredTotalValue = useMemo(
    () => filtered.reduce((sum, p) => {
      const fallbackTotal = Number(p.price || 0) * Number(p.qty || 0);
      const resolvedTotal = p.total ?? fallbackTotal;
      return sum + Number(resolvedTotal || 0);
    }, 0),
    [filtered]
  );

  const averageScore = useMemo(() => {
    const scores = filtered.map((p) => Number(p.score)).filter(Number.isFinite);
    if (!scores.length) return null;
    return scores.reduce((sum, value) => sum + value, 0) / scores.length;
  }, [filtered]);

  const uniqueVendorCount = useMemo(() => {
    const values = filtered
      .map((p) => cleanVendorLabel(p.vendor))
      .filter((value) => value && value !== '—');
    return new Set(values).size;
  }, [filtered, cleanVendorLabel]);

  const latestRecordDate = filtered[0]?.date ? formatDateDisplay(filtered[0].date) : '—';

  const exportExcel = () => {
    const header = `Date,Branch,Vendor,Item,Code,Price,Qty,Total,Score,Grade,Decision,Cause,Recommendation\n`;
    const rows = filtered.map(p => `${p.date},${p.branch},${p.vendor},${p.name},${p.code},${p.price},${p.qty},${p.total},${p.score ?? ''},${p.grade ?? p.status ?? ''},${ar ? (p.decisionAr ?? '') : (p.decisionEn ?? '')},${ar ? (p.causeAr ?? '') : (p.causeEn ?? '')},${ar ? (p.recommendationAr ?? '') : (p.recommendationEn ?? '')}`).join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.setAttribute("download", "purchase_log.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const deleteAll = async () => {
    if (!canWrite) return;
    const count = purchases.length;
    if (!count) {
      showMsg(ar ? 'لا توجد سجلات للحذف' : 'No records to delete', 'warning');
      return;
    }
    const confirmed = confirm(ar
      ? `سيتم نقل ${count} فاتورة إلى سلة المحذوفات مع تسجيل كل عملية. هل تريد المتابعة؟`
      : `${count} invoices will be moved to the recycle bin and audited. Continue?`);
    if (!confirmed) return;
    try {
      for (let offset = 0; offset < purchases.length; offset += 10) {
        const chunk = purchases.slice(offset, offset + 10);
        await Promise.all(chunk.map((record) => softDeleteRecord('purchases', record.id)));
      }
      showMsg(ar ? 'تم نقل الفواتير إلى سلة المحذوفات' : 'Invoices moved to recycle bin', 'success', String(count));
    } catch (error) {
      showMsg(ar ? 'تعذر إكمال الحذف الآمن' : 'Safe delete could not be completed', 'error', error?.message || '');
    }
  };

  // Build deal analysis for selected item
  const dealAnalysis = useMemo(() => {
    if (!selectedDeal) return null;
    const history = purchases
      .filter(p => p.code === selectedDeal.code && p.id !== selectedDeal.id)
      .map(p => ({ price: p.price }));
    return calculateDecisionScore(selectedDeal.price, history, settings);
  }, [selectedDeal, purchases, settings]);

  const dealRootCause = useMemo(() => {
    if (!selectedDeal) return null;
    const history = purchases.filter(p => p.code === selectedDeal.code && p.id !== selectedDeal.id);
    return calculateRootCause(selectedDeal, history, settings);
  }, [selectedDeal, purchases, settings]);

  return (
    <div className="max-w-7xl mx-auto space-y-4 animate-in fade-in duration-700">
      {/* Deal Analysis Modal */}
      {selectedDeal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-3 phone:p-4" onClick={() => setSelectedDeal(null)}>
          <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full p-4 phone:p-6 tablet:p-8 relative max-h-[88vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <button onClick={() => setSelectedDeal(null)} className="btn-surface absolute top-4 left-4 p-2 text-slate-400 hover:text-red-500 transition-colors"><X size={20}/></button>
            <h3 className="font-black text-lg phone:text-xl mb-1">{t('analyze_deal')}</h3>
            <p className="text-xs phone:text-sm text-slate-500 mb-3">{cleanItemLabel(selectedDeal.name, selectedDeal.code)} — {cleanVendorLabel(selectedDeal.vendor)} — {formatDateDisplay(selectedDeal.date)}</p>
            <div className="mb-5 flex flex-wrap gap-2 text-[11px] font-semibold text-slate-600">
              {selectedDeal.branch && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 bg-slate-50">
                  <Building2 size={12} />
                  {ar ? `الفرع المشتري: ${selectedDeal.branch}` : `Buying branch: ${selectedDeal.branch}`}
                </span>
              )}
              {selectedDeal.vendor && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 bg-white">
                  <Store size={12} />
                  {cleanVendorLabel(selectedDeal.vendor)}
                </span>
              )}
            </div>
            {dealAnalysis ? (
              <div className="space-y-4">
                <div className={`p-5 rounded-2xl border-2 ${getGradeStyle(dealAnalysis.grade).border} ${getGradeStyle(dealAnalysis.grade).bg}`}>
                  <div className="flex items-center gap-4">
                    <div>
                      <p className={`text-lg phone:text-xl font-black ${getGradeStyle(dealAnalysis.grade).text}`}>
                        {ar
                          ? (dealAnalysis.decisionAr || dealAnalysis.decisionEn || getLocalizedDecisionLabel(dealAnalysis.grade, true))
                          : (dealAnalysis.decisionEn || dealAnalysis.decisionAr || getLocalizedDecisionLabel(dealAnalysis.grade, false))}
                      </p>
                      <p className="text-xs phone:text-sm text-slate-500">{t('score')}: {dealAnalysis.score > 0 ? '+' : ''}{formatSmartNumber(dealAnalysis.score, 1)}</p>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 phone:grid-cols-2 gap-3">
                  {[
                    [t('avg_price_hist'), formatSmartNumber(dealAnalysis.avgPrice, 2)],
                    [t('min_price'), formatSmartNumber(dealAnalysis.minPrice, 2)],
                    [t('max_price'), formatSmartNumber(dealAnalysis.maxPrice, 2)],
                    [t('last_purchase_price'), formatSmartNumber(dealAnalysis.lastPrice, 2)],
                  ].map(([label, val]) => (
                    <div key={label} className="bg-slate-50 rounded-xl p-3 border">
                      <p className="text-[10px] font-black uppercase text-slate-400">{label}</p>
                      <p className="text-base phone:text-lg font-black text-slate-800 break-all">{val} SAR</p>
                    </div>
                  ))}
                </div>
                {dealAnalysis.reasons.length > 0 && (
                  <div className="px-4 py-3 bg-slate-50 rounded-xl border text-sm">
                    <p className="font-black text-slate-500 uppercase text-[10px] mb-1">{t('reason')}</p>
                    <p className="font-bold text-slate-700">{ar ? (dealAnalysis.reasons[0]?.ar || dealAnalysis.reasons[0]?.en) : (dealAnalysis.reasons[0]?.en || dealAnalysis.reasons[0]?.ar)}</p>
                  </div>
                )}
                {dealRootCause && (
                  <div className="px-4 py-3 bg-blue-50 rounded-xl border border-blue-200 text-sm">
                    <p className="font-black text-blue-500 uppercase text-[10px] mb-1">{t('cause')}</p>
                    <p className="font-black text-slate-800 mb-2">{ar ? dealRootCause.causeAr : dealRootCause.causeEn}</p>
                    <p className="font-black text-blue-500 uppercase text-[10px] mb-1">{t('recommendation')}</p>
                    <p className="font-bold text-slate-700">{ar ? dealRootCause.recommendationAr : dealRootCause.recommendationEn}</p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-center text-slate-400 font-bold py-8">{t('no_history')}</p>
            )}
          </div>
        </div>
      )}

      <div className="elevated-card overflow-hidden p-4 phone:p-5 md:p-6 bg-[linear-gradient(135deg,rgba(255,255,255,0.99),rgba(245,248,252,0.99))]">
        <div className="flex flex-col laptop:flex-row laptop:items-end laptop:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="erp-subtle-chip">{ar ? 'سجل تشغيلي' : 'Operations log'}</span>
              <span className="erp-subtle-chip">{visibleSummary.total} {t('results')}</span>
              {visibleSummary.highRisk > 0 && <span className="erp-subtle-chip status-high">{visibleSummary.highRisk} {t('high_risk')}</span>}
            </div>
            <h2 className="text-xl md:text-2xl font-black text-slate-900">{ar ? 'قاعدة بيانات المشتريات' : 'Purchase database'}</h2>
            <p className="mt-1 text-sm text-slate-500 font-medium break-words">{ar ? 'تابع السجل الكامل، حلل الصفقات، وراجع السلوك السعري بسرعة.' : 'Review the full log, analyze deals, and track pricing behavior quickly.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={exportExcel} className="btn-surface px-4 py-2.5 bg-emerald-50 text-emerald-700 rounded-xl border border-emerald-200 font-semibold flex items-center justify-center gap-2 hover:bg-emerald-100 transition-colors text-sm">
              <Download size={16}/> {t('export')}
            </button>
            {canWrite && <button onClick={onQuickAdd} className="btn-surface px-4 py-2.5 bg-blue-600 text-white rounded-xl border border-blue-600 font-semibold flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors text-sm">
              <PlusCircle size={16}/> {t('add_purchase')}
            </button>}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 laptop:grid-cols-4 gap-3">
          {[
            { key: 'value', label: ar ? 'القيمة الظاهرة' : 'Visible value', value: `${formatSmartNumber(filteredTotalValue, 0)} SAR`, tone: 'text-slate-900' },
            { key: 'vendors', label: ar ? 'الموردون النشطون' : 'Active vendors', value: uniqueVendorCount, tone: 'text-[#4d6e9d]' },
            { key: 'score', label: ar ? 'متوسط المؤشر' : 'Average score', value: averageScore != null ? `${averageScore > 0 ? '+' : ''}${formatSmartNumber(averageScore, 1)}` : '—', tone: averageScore != null && averageScore < 0 ? 'text-red-600' : 'text-emerald-600' },
            { key: 'latest', label: ar ? 'آخر عملية ظاهرة' : 'Latest visible record', value: latestRecordDate, tone: 'text-slate-700' },
          ].map((stat) => (
            <div key={stat.key} className="rounded-2xl border border-slate-200 bg-white/85 px-4 py-3 shadow-[0_10px_22px_rgba(15,23,42,0.05)] min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 whitespace-normal break-words">{stat.label}</p>
              <p className={`mt-2 text-sm phone:text-[15px] font-bold whitespace-normal break-words ${stat.tone}`}>{stat.value}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-md flex flex-col md:h-[calc(100vh-280px)] overflow-hidden">
        {/* Toolbar */}
        <div className="p-3 phone:p-4 tablet:p-5 border-b bg-slate-50/50 space-y-3">
          <div className="flex flex-col phone:flex-row gap-2">
            <div className="relative w-full grow group">
              <input type="text" placeholder={t('search')} className="input-field pl-4 pr-11 py-2.5 rounded-xl w-full" value={search} onChange={e=>setSearch(e.target.value)} />
              <Search size={18} className="absolute right-3 top-3 text-slate-300"/>
            </div>

          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((v) => !v)}
              className="btn-surface px-3 py-2 bg-white text-slate-600 rounded-xl border border-slate-200 font-semibold text-xs flex items-center gap-2"
            >
              <SlidersHorizontal size={14}/>
              {t('advanced_filters')}
              <ChevronDown size={14} className={`transition-transform ${showAdvancedFilters ? 'rotate-180' : ''}`} />
            </button>
            <span className="erp-subtle-chip">{`${visibleSummary.total} ${t('results')}`}</span>
            <span className={`erp-subtle-chip ${visibleSummary.highRisk > 0 ? 'status-high' : ''}`}>{`${visibleSummary.highRisk} ${t('high_risk')}`}</span>
            {deletedPurchases.length > 0 && userRole === 'admin' && (
              <button type="button" onClick={() => setShowRecycleBin((value) => !value)} className="erp-subtle-chip status-watch">
                {ar ? `سلة المحذوفات: ${deletedPurchases.length}` : `Recycle bin: ${deletedPurchases.length}`}
              </button>
            )}
          </div>

          {showAdvancedFilters && (
            <div className="space-y-2 pt-1">
              <div className="grid grid-cols-1 phone:grid-cols-2 tablet:grid-cols-[1fr_auto_1fr] gap-2 items-center w-full">
                <input type="date" className="input-field p-2 text-sm" value={fromDate} onChange={e=>setFromDate(e.target.value)}/>
                <span className="hidden tablet:block text-slate-400 font-bold text-center">→</span>
                <input type="date" className="input-field p-2 text-sm" value={toDate} onChange={e=>setToDate(e.target.value)}/>
              </div>
              <div className="grid grid-cols-1 phone:grid-cols-2 gap-2">
                <button onClick={exportExcel} className="btn-surface px-3 py-2.5 bg-emerald-50 text-emerald-700 rounded-xl border border-emerald-100 font-semibold flex items-center justify-center gap-2 hover:bg-emerald-100 transition-colors text-sm w-full">
                  <Download size={16}/> {t('export')}
                </button>
                <button onClick={clearFilters} className="btn-surface px-3 py-2.5 bg-white text-slate-600 rounded-xl border border-slate-200 font-semibold flex items-center justify-center gap-2 hover:bg-slate-50 transition-colors text-sm w-full">
                  <RotateCcw size={16}/> {t('reset_filters')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {canWrite && <button onClick={deleteAll} className="text-xs text-red-600 font-semibold hover:text-red-700 inline-flex items-center gap-1.5">
                  <Trash2 size={14}/> {ar ? 'نقل الكل إلى سلة المحذوفات' : 'Move all to recycle bin'}
                </button>}

              </div>
            </div>
          )}
        </div>

        {showRecycleBin && canRestore && (
        <section className="elevated-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-slate-900">{ar ? 'سلة المحذوفات' : 'Recycle bin'}</h3>
            <span className="text-xs text-slate-500">{deletedPurchases.length}</span>
          </div>
          {deletedPurchases.map((record) => (
            <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
              <div className="min-w-0">
                <p className="font-bold text-slate-800">{record.name || record.code}</p>
                <p className="text-xs text-slate-500">{record.vendor || '—'} · {record.date || '—'}</p>
              </div>
              <button type="button" disabled={isRestoringDeleted} onClick={() => handleRestoreRecord(record)} className="btn-surface rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 disabled:opacity-50">
                {ar ? 'استعادة' : 'Restore'}
              </button>
            </div>
          ))}
        </section>
      )}

      <div className="md:hidden flex-1 overflow-auto no-scrollbar p-2.5 space-y-3 bg-slate-50/40">
          {filtered.map(p => {
            const gs = getGradeStyle(p.grade);
            const dec = ar
              ? (p.decisionAr || p.decisionEn || getLocalizedDecisionLabel(p.grade || p.status, true))
              : (p.decisionEn || p.decisionAr || getLocalizedDecisionLabel(p.grade || p.status, false));
            return (
              <div key={p.id} className="bg-white rounded-2xl border border-slate-200 p-3 shadow-[0_8px_18px_rgba(15,23,42,0.05)] space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[9px] font-black text-blue-500 mb-0.5">#{p.code}</p>
                    <p className="font-black text-slate-800 text-xs phone:text-sm whitespace-normal break-words">{cleanItemLabel(p.name, p.code)}</p>
                    <p className="text-[11px] text-slate-500 font-bold mt-1 whitespace-normal break-words">{cleanVendorLabel(p.vendor)}</p>
                    <p className="text-[11px] text-slate-400 font-bold mt-1 whitespace-nowrap">{formatDateDisplay(p.date)}</p>
                  </div>
                  <span className={`inline-flex items-center whitespace-nowrap px-2 py-1 rounded-lg font-black text-[11px] border shrink-0 ${gs.badge}`}>{dec}</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <p className="text-[9px] font-black text-slate-400 uppercase">{t('price')}</p>
                    <p className="mt-0.5 text-xs font-black text-slate-800 break-all">{p.price?.toFixed(2)} SAR</p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <p className="text-[9px] font-black text-slate-400 uppercase">{t('score')}</p>
                    <p className={`mt-0.5 text-xs font-black ${p.score >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{p.score != null ? `${p.score > 0 ? '+' : ''}${formatSmartNumber(p.score, 1)}` : '—'}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <p className="text-[9px] font-black text-slate-400 uppercase">{t('qty')}</p>
                    <p className="mt-0.5 text-xs font-black text-slate-800">{formatSmartNumber(p.qty, 0)}</p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <p className="text-[9px] font-black text-slate-400 uppercase">{ar ? 'الإجمالي' : 'Total'}</p>
                    <p className="mt-0.5 text-xs font-black text-slate-800 break-all">{formatSmartNumber(p.total ?? (Number(p.price || 0) * Number(p.qty || 0)), 2)} SAR</p>
                  </div>
                </div>

                <div className="space-y-1.5 pt-0.5">
                  <button onClick={() => setSelectedDeal(p)} className="btn-surface w-full px-3 py-2 rounded-md bg-blue-600 text-white border border-blue-600 font-semibold text-xs flex items-center justify-center gap-2">
                    <Search size={16}/> {t('analyze_deal')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedCardId(expandedCardId === p.id ? null : p.id)}
                    className="w-full text-xs font-semibold text-slate-600 flex items-center justify-center gap-1"
                  >
                    {expandedCardId === p.id ? t('hide_details') : t('show_details')}
                    <ChevronDown size={14} className={`transition-transform ${expandedCardId === p.id ? 'rotate-180' : ''}`} />
                  </button>
                </div>

                {expandedCardId === p.id && (
                  <div className="space-y-2 text-[11px] border-t border-slate-100 pt-2">
                    <div>
                      <p className="font-black text-slate-400 uppercase text-[10px] mb-1">{t('cause')}</p>
                      <p className="font-semibold text-slate-700 break-words">{ar ? (p.causeAr || '—') : (p.causeEn || '—')}</p>
                    </div>
                    <div>
                      <p className="font-black text-slate-400 uppercase text-[10px] mb-1">{t('recommendation')}</p>
                      <p className="font-semibold text-slate-600 break-words">{ar ? (p.recommendationAr || '—') : (p.recommendationEn || '—')}</p>
                    </div>
                    {canWrite && <button onClick={() => handleDeleteRecord(p)} className="w-full mt-1 px-3 py-2 rounded-md bg-red-50 text-red-700 border border-red-100 font-semibold text-sm flex items-center justify-center gap-2">
                      <Trash2 size={16}/> {t('delete')}
                    </button>}
                  </div>
                )}
              </div>
            );
          })}
          {filtered.length === 0 && (
            <EmptyState
              isRTL={ar}
              icon={<Database size={44} />}
              title={t('no_results_for_filters')}
              message={t('broaden_search_hint')}
              action={{ label: t('reset_filters'), onClick: clearFilters }}
              secondaryAction={canWrite ? { label: t('add_purchase'), onClick: onQuickAdd } : undefined}
            />
          )}
        </div>

        <div className="hidden md:block flex-1 overflow-auto no-scrollbar bg-white">
          <table className="w-full text-right text-xs md:text-sm min-w-[1080px] xl:min-w-0 border-separate border-spacing-0">
            <thead className="bg-[linear-gradient(180deg,#2b3d56_0%,#334968_100%)] text-white sticky top-0 z-10">
              <tr>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60">{t('date')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60">{t('vendor')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60">{t('item')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60 text-center">{t('price')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60 text-center">{t('score')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60 text-center">{t('signal')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60 text-center w-[260px]">{t('cause')}</th>
                <th className="p-4 font-black uppercase tracking-widest text-[10px] opacity-60 text-center w-[260px]">{t('recommendation')}</th>
                <th className="p-4 w-24"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-8 text-center">
                    <EmptyState
                      isRTL={ar}
                      icon={<Database size={48} />}
                      title={t('no_matching_results')}
                      message={t('adjust_filters_or_add')}
                      action={{ label: t('reset_filters'), onClick: clearFilters }}
                      secondaryAction={canWrite ? { label: t('add_purchase'), onClick: onQuickAdd } : undefined}
                    />
                  </td>
                </tr>
              )}
              {filtered.map(p => {
                const gs = getGradeStyle(p.grade);
                const dec = ar
                  ? (p.decisionAr || p.decisionEn || getLocalizedDecisionLabel(p.grade || p.status, true))
                  : (p.decisionEn || p.decisionAr || getLocalizedDecisionLabel(p.grade || p.status, false));
                return (
                  <tr key={p.id} className="hover:bg-blue-50/50 transition-all group align-top">
                    <td className="p-4 font-bold text-slate-500 tabular-nums whitespace-nowrap">{formatDateDisplay(p.date)}</td>
                    <td className="p-4 font-black text-slate-900">{cleanVendorLabel(p.vendor)}</td>
                    <td className="p-4">
                      <span className="text-[10px] font-black text-blue-500 block">#{p.code}</span>
                      <span className="font-black text-slate-700">{cleanItemLabel(p.name, p.code)}</span>
                    </td>
                    <td className="p-4 text-center font-black tabular-nums">{p.price?.toFixed(2)}</td>
                    <td className="p-4 text-center">
                      {p.score != null ? (
                        <span className={`font-black text-sm tabular-nums ${p.score >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                          {p.score > 0 ? '+' : ''}{formatSmartNumber(p.score, 1)}
                        </span>
                      ) : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="p-4 text-center">
                      <span className={`inline-flex items-center whitespace-nowrap px-2 py-1 rounded-lg font-black text-[11px] border ${gs.badge}`}>{dec}</span>
                    </td>
                    <td className="p-4 text-start align-top max-w-[260px] w-[260px]">
                      <span className="block text-[12px] font-semibold text-slate-700 whitespace-normal break-words leading-6">{ar ? (p.causeAr || '—') : (p.causeEn || '—')}</span>
                    </td>
                    <td className="p-4 text-start align-top max-w-[260px] w-[260px]">
                      <span className="block text-[12px] font-semibold text-slate-600 whitespace-normal break-words leading-6">{ar ? (p.recommendationAr || '—') : (p.recommendationEn || '—')}</span>
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-2 justify-center">
                        <button onClick={() => setSelectedDeal(p)} className="text-blue-200 hover:text-blue-600 transition-all" title={t('analyze_deal')}><Search size={16}/></button>
                        {canWrite && <button onClick={() => handleDeleteRecord(p)} className="text-red-200 hover:text-red-500 transition-all" title={t('delete')}><Trash2 size={16}/></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// --- المكونات UI ---

function StatCard({ title, val, unit = null, icon, color }) {
  return (
    <div className={`relative min-w-0 p-4 phone:p-5 md:p-6 rounded-[22px] border border-slate-200 bg-[linear-gradient(180deg,rgba(255,255,255,0.98),rgba(247,250,252,0.98))] shadow-[0_12px_30px_rgba(15,23,42,0.06)] transition-all hover:shadow-[0_20px_40px_rgba(15,23,42,0.09)] hover:border-slate-300 group overflow-hidden ${color}`}>
      <div className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,#d8e4f3_0%,#5f83b4_45%,#d8e4f3_100%)] opacity-80"></div>
      <div className="relative z-10 min-w-0">
        <div className="flex justify-between items-start mb-5 gap-3">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 whitespace-normal break-words">{title}</span>
            <div className="mt-2 w-10 h-[2px] rounded-full bg-slate-200"></div>
          </div>
          <div className="p-2.5 bg-[linear-gradient(135deg,#f5f8fc_0%,#e8eef7_100%)] text-[#4d6e9d] rounded-xl ring-1 ring-slate-200 group-hover:bg-[linear-gradient(135deg,#edf3fb_0%,#dde8f7_100%)] transition-colors">{icon}</div>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-end gap-x-2 gap-y-1 min-w-0 max-w-full">
            <span className="text-[1.65rem] phone:text-3xl md:text-[2.2rem] leading-none font-black text-slate-900 tabular-nums whitespace-normal break-all">{val}</span>
            {unit && <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400 pb-1 whitespace-normal break-words">{unit}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

