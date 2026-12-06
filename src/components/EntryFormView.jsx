import React, { useState, useMemo, useCallback, useRef } from 'react';
import { PlusCircle, CalendarDays, MapPin, Store, Package, Database, Wallet, Info, ChevronDown, Save } from '../lucideIcons';
import { addDoc, collection } from 'firebase/firestore';
import { db } from '../firebase';
import { formatPercent, getGradeStyle, getDecisionLabelByGrade, calculateDecisionScore, calculateRootCause, formatSmartNumber } from '../utils/decisionEngine';
import { playUiSound, speakSaveSuccess } from '../utils/audioUtils';

function EntryFormView({ purchases, items, branches, vendors, showMsg, t, lang, settings, getRecordTimestamp, getLocalizedDecisionLabel }) {
  const EMPTY_LIST = Object.freeze([]);
  const [formData, setFormData] = useState({ 
    date: new Date().toISOString().split('T')[0], code: '', price: '', qty: '1', vendor: '', branch: ''
  });
  const [loading, setLoading] = useState(false);
  const [managerApproved, setManagerApproved] = useState(false);
  const [showAdvancedPricing, setShowAdvancedPricing] = useState(false);
  const saveGuardRef = useRef(null);
  const lastInputSoundAtRef = useRef(0);
  const managerApprovalThreshold = Number(settings?.managerApprovalThreshold) > 0
    ? Number(settings.managerApprovalThreshold)
    : 5000;
  const selectedItem = useMemo(() => items.find(i => i.code === formData.code), [items, formData.code]);

  const playInputSound = useCallback(() => {
    const now = Date.now();
    if (now - lastInputSoundAtRef.current < 70) return;
    lastInputSoundAtRef.current = now;
    playUiSound('input');
  }, []);

  const setFormField = useCallback((field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    if (managerApproved) setManagerApproved(false);
    playInputSound();
  }, [playInputSound, managerApproved]);

  const itemPurchases = useMemo(() => {
    if (!formData.code) return EMPTY_LIST;
    return purchases
      .filter(p => p.code === formData.code)
      .map(p => ({ ...p, dateValue: getRecordTimestamp(p) }))
      .sort((a, b) => a.dateValue - b.dateValue);
  }, [purchases, formData.code]);

  const currentPrice = Number(formData.price || 0);
  const qtyValue = Number(formData.qty || 0);
  const liveTotal = Number.isFinite(currentPrice) && Number.isFinite(qtyValue) ? (currentPrice * qtyValue) : 0;
  const inlineValidation = useMemo(() => {
    const qtyRaw = String(formData.qty || '').trim();
    const priceRaw = String(formData.price || '').trim();
    const qtyParsed = Number(qtyRaw);
    const priceParsed = Number(priceRaw);

    const qtyError = qtyRaw && (!Number.isFinite(qtyParsed) || qtyParsed <= 0)
      ? (lang === 'ar' ? 'الكمية يجب أن تكون رقما موجبا' : 'Quantity must be a positive number')
      : '';
    const priceError = priceRaw && (!Number.isFinite(priceParsed) || priceParsed <= 0)
      ? (lang === 'ar' ? 'السعر يجب أن يكون رقما موجبا' : 'Price must be a positive number')
      : '';

    return { qtyError, priceError };
  }, [formData.qty, formData.price, lang]);

  // ✅ احسب التحليل أولاً للحصول على avgPrice المتسق
  const liveAnalysis = useMemo(() => {
    if (!formData.price || !formData.code || itemPurchases.length === 0) return null;
    return calculateDecisionScore(currentPrice, itemPurchases, { ...settings, currentQuantity: qtyValue });
  }, [currentPrice, itemPurchases, formData.code, formData.price, settings, qtyValue]);

  // ✅ استخدم avgPrice من liveAnalysis (نفس الحسابات)
  const avgPrice = liveAnalysis?.avgPrice || null;
  const referencePrice = avgPrice && avgPrice > 0 ? avgPrice : null;
  const referenceChange = referencePrice && Number.isFinite(currentPrice) ? (currentPrice - referencePrice) : null;
  const referencePercent = referencePrice && referencePrice > 0 ? (referenceChange / referencePrice) : null;
  const estimatedExtraCost = referenceChange && referenceChange > 0 && Number.isFinite(qtyValue)
    ? (referenceChange * qtyValue)
    : 0;
  const requiresManagerApproval = estimatedExtraCost >= managerApprovalThreshold;

  const liveRootCause = useMemo(() => {
    if (!formData.price || !formData.code || itemPurchases.length === 0 || !formData.branch || !formData.vendor) return null;
    return calculateRootCause(
      {
        code: formData.code,
        branch: formData.branch,
        vendor: formData.vendor,
        name: selectedItem?.name,
        price: currentPrice,
      },
      itemPurchases,
      settings
    );
  }, [formData.price, formData.code, formData.branch, formData.vendor, itemPurchases, settings, selectedItem?.name, currentPrice]);
  const withTimeout = (promise, ms, timeoutMessage) => {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(timeoutMessage)), ms))
    ]);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!formData.code || !formData.price || !formData.vendor || !formData.branch) {
      const missing = [];
      if (!formData.code) missing.push(lang === 'ar' ? 'المادة' : 'Item');
      if (!formData.price) missing.push(lang === 'ar' ? 'السعر' : 'Price');
      if (!formData.vendor) missing.push(lang === 'ar' ? 'المورد' : 'Vendor');
      if (!formData.branch) missing.push(lang === 'ar' ? 'الفرع' : 'Branch');
      showMsg(
        lang === 'ar' ? 'الرجاء ملء جميع الحقول' : 'Please fill all fields',
        'warning',
        lang === 'ar' ? `مفقود: ${missing.join('، ')}` : `Missing: ${missing.join(', ')}`
      );
      return;
    }

    const curP = Number(formData.price);
    const qtyVal = Number(formData.qty);
    if (!Number.isFinite(curP) || curP <= 0 || !Number.isFinite(qtyVal) || qtyVal <= 0) {
      const issues = [];
      if (!Number.isFinite(curP) || curP <= 0) issues.push(lang === 'ar' ? 'السعر: يجب أن يكون موجب' : 'Price: must be positive');
      if (!Number.isFinite(qtyVal) || qtyVal <= 0) issues.push(lang === 'ar' ? 'الكمية: يجب أن تكون موجبة' : 'Quantity: must be positive');
      showMsg(
        lang === 'ar' ? 'بيانات غير صحيحة' : 'Invalid data',
        'error',
        issues.join('\n')
      );
      return;
    }

    setLoading(true);
    if (saveGuardRef.current) clearTimeout(saveGuardRef.current);
    saveGuardRef.current = setTimeout(() => {
      setLoading(false);
      showMsg(
        lang === 'ar' ? 'العملية استغرقت وقتاً طويلاً، تحقق من الاتصال ثم أعد المحاولة' : 'The operation took too long, please check connection and retry',
        'error'
      );
    }, 130000);

    try {
      const selectedItem = items.find(i => i.code === formData.code);
      const analysis = calculateDecisionScore(curP, itemPurchases, { ...settings, currentQuantity: qtyVal });
      const fallbackGrade = analysis?.grade || 'C';
      const fallbackDecision = getDecisionLabelByGrade(fallbackGrade);
      const referenceAvg = analysis?.avgPrice || 0;
      const diff = referenceAvg > 0 ? (curP - referenceAvg) : 0;
      const approvalImpact = referenceAvg > 0 && diff > 0 ? diff * qtyVal : 0;

      if (approvalImpact >= managerApprovalThreshold && !managerApproved) {
        showMsg(
          lang === 'ar' ? 'مطلوب اعتماد مدير' : 'Manager approval required',
          'warning',
          lang === 'ar'
            ? `الأثر المالي الزائد ${formatSmartNumber(approvalImpact, 0)} SAR ويتجاوز حد ${formatSmartNumber(managerApprovalThreshold, 0)} SAR. فعّل موافقة المدير قبل الحفظ.`
            : `Extra impact ${formatSmartNumber(approvalImpact, 0)} SAR exceeds threshold ${formatSmartNumber(managerApprovalThreshold, 0)} SAR. Confirm manager approval before saving.`
        );
        setLoading(false);
        if (saveGuardRef.current) {
          clearTimeout(saveGuardRef.current);
          saveGuardRef.current = null;
        }
        return;
      }

      const root = calculateRootCause(
        {
          code: formData.code,
          branch: formData.branch,
          vendor: formData.vendor,
          name: selectedItem?.name,
          price: curP,
        },
        itemPurchases,
        settings
      );
      const decisionReasonAr = analysis?.reasons?.[0]?.ar || null;
      const decisionReasonEn = analysis?.reasons?.[0]?.en || null;

      await withTimeout(
        addDoc(collection(db, 'purchases'), {
        ...formData,
        name: selectedItem?.name || 'Unknown',
        price: curP,
        qty: qtyVal,
        total: curP * qtyVal,
        diff: diff,
        status: fallbackGrade,
        score: analysis?.score ?? null,
        grade: fallbackGrade,
        decisionAr: analysis?.decisionAr ?? (fallbackDecision === 'Buy Now' ? 'اشتر الآن' : fallbackDecision === 'Monitor' ? 'راقب' : 'لا تشتر'),
        decisionEn: analysis?.decisionEn ?? fallbackDecision,
        reasonAr: decisionReasonAr,
        reasonEn: decisionReasonEn,
        causeSource: root?.source ?? null,
        causeAr: root?.causeAr ?? null,
        causeEn: root?.causeEn ?? null,
        recommendationAr: root?.recommendationAr ?? null,
        recommendationEn: root?.recommendationEn ?? null,
        managerApprovalRequired: approvalImpact >= managerApprovalThreshold,
        managerApproved: approvalImpact >= managerApprovalThreshold ? managerApproved : null,
        managerApprovalThreshold,
        managerApprovalImpact: approvalImpact,
        timestamp: Date.now()
        }),
        20000,
        lang === 'ar' ? 'انتهت مهلة الحفظ، تحقق من الاتصال وحاول مجدداً' : 'Save timed out, check your connection and try again'
      );

      setFormData({ ...formData, code: '', price: '', qty: '1' });
      setManagerApproved(false);
      showMsg(
        lang === 'ar' ? '✓ تم الحفظ بنجاح' : '✓ Saved successfully',
        'success',
        lang === 'ar' ? `${formData.code} · ${formData.branch}` : `${formData.code} · ${formData.branch}`
      );
      speakSaveSuccess(lang);
    } catch (err) { 
      // Log error only in development
      if (import.meta.env.DEV) {
        console.error('Save error:', err);
      }
      if (err.code === 'permission-denied') {
        showMsg(
          lang === 'ar' ? '🔒 خطأ في الصلاحيات' : '🔒 Permission Denied',
          'error',
          lang === 'ar' ? 'لا توجد صلاحية لك للحفظ. تحقق من إعدادات الحساب' : 'You lack permission to save. Check your account settings'
        );
      } else if (err.code === 'unavailable') {
        showMsg(
          lang === 'ar' ? '🌐 الخدمة غير متاحة' : '🌐 Service Unavailable',
          'error',
          lang === 'ar' ? 'خادم قاعدة البيانات غير متاح الآن، حاول مجددا' : 'Database server is down. Please retry'
        );
      } else {
        showMsg(
          lang === 'ar' ? '❌ فشل الحفظ' : '❌ Save Failed',
          'error',
          err?.message || (lang === 'ar' ? 'حدث خطأ غير متوقع' : 'Unexpected error occurred')
        );
      }
    } finally {
      if (saveGuardRef.current) {
        clearTimeout(saveGuardRef.current);
        saveGuardRef.current = null;
      }
      setLoading(false);
    }
  };

  return (
     <div className="max-w-6xl mx-auto animate-in zoom-in duration-300 space-y-4">
       <form onSubmit={handleSave} className="bg-[linear-gradient(180deg,rgba(255,255,255,0.99),rgba(246,249,252,0.99))] rounded-[28px] shadow-[0_20px_50px_rgba(15,23,42,0.08)] border border-slate-200 overflow-hidden">
         <div className="bg-[linear-gradient(135deg,#1f2a3a_0%,#334968_100%)] p-4 phone:p-5 tablet:p-6 text-white flex flex-col phone:flex-row justify-between phone:items-start gap-3">
           <div className="flex items-start gap-3 phone:gap-4 min-w-0">
             <div className="w-12 h-12 rounded-2xl bg-white/10 ring-1 ring-white/10 grid place-items-center shrink-0">
               <PlusCircle className="text-blue-200" size={24}/>
             </div>
             <div className="min-w-0">
               <div className="flex flex-wrap items-center gap-2 mb-1">
                 <span className="px-2.5 py-1 rounded-full bg-white/10 text-[10px] font-black tracking-[0.16em] uppercase">{lang === 'ar' ? 'إدخال تشغيلي' : 'Operational entry'}</span>
                 <span className="px-2.5 py-1 rounded-full bg-blue-500/20 text-[10px] font-black tracking-[0.16em] uppercase text-blue-100">Live Costing</span>
               </div>
               <h2 className="text-xl phone:text-2xl font-black whitespace-normal break-words">{t('entry')}</h2>
               <p className="mt-1 text-xs phone:text-sm text-slate-200 font-medium whitespace-normal break-words">{lang === 'ar' ? 'سجل عملية الشراء مع القرار السعري الفوري والمراجعة المرجعية' : 'Record a purchase with live pricing guidance and reference review'}</p>
             </div>
           </div>
          </div>

         <div className="p-4 phone:p-6 tablet:p-8 laptop:p-10 space-y-5 tablet:space-y-6">
           <div className="erp-toolbar p-4 tablet:p-5">
             <div className="flex items-center gap-2 mb-4">
               <CalendarDays size={16} className="text-slate-500"/>
               <h3 className="text-sm phone:text-base font-black text-slate-800">{lang === 'ar' ? 'بيانات العملية' : 'Transaction details'}</h3>
             </div>
             <div className="grid grid-cols-1 tablet:grid-cols-2 gap-4 tablet:gap-6">
                <div className="space-y-2">
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2"><CalendarDays size={14}/> {t('date')}</label>
                   <input type="date" required className="input-field" value={formData.date} onChange={e=>setFormField('date', e.target.value)} />
                </div>
                <div className="space-y-2">
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2"><MapPin size={14}/> {t('branch')}</label>
                   <select required className="input-field" value={formData.branch} onChange={e=>setFormField('branch', e.target.value)}>
                      <option value="">-- {t('branch')} --</option>
                      {branches.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                   </select>
                </div>
             </div>
                </div>

                 <div className="erp-toolbar p-4 tablet:p-5 space-y-2">
                   <div className="flex items-center gap-2 mb-1">
                    <Store size={16} className="text-slate-500"/>
                    <h3 className="text-sm phone:text-base font-black text-slate-800">{lang === 'ar' ? 'المورد' : 'Supplier'}</h3>
                   </div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2"><Store size={14}/> {t('vendor')}</label>
               <select required className="input-field" value={formData.vendor} onChange={e=>setFormField('vendor', e.target.value)}>
                   <option value="">-- {t('vendor')} --</option>
                   {vendors.map(v => <option key={v.id} value={v.name}>{v.name}</option>)}
                </select>
             </div>

                 <div className="erp-toolbar p-4 tablet:p-5">
                  <div className="flex items-center gap-2 mb-4">
                    <Package size={16} className="text-slate-500"/>
                    <h3 className="text-sm phone:text-base font-black text-slate-800">{lang === 'ar' ? 'تفاصيل الصنف والتسعير' : 'Item and pricing details'}</h3>
                  </div>
                  <div className="grid grid-cols-1 tablet:grid-cols-3 gap-4 tablet:gap-6">
                <div className="space-y-2">
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2"><Package size={14}/> {t('item')}</label>
                   <select required className="input-field border-blue-200" value={formData.code} onChange={e=>setFormField('code', e.target.value)}>
                      <option value="">-- {t('item')} --</option>
                      {items.map(i => <option key={i.id} value={i.code}>{i.name} (#{i.code})</option>)}
                   </select>
                </div>
                <div className="space-y-2">
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2"><Database size={14}/> {t('qty')}</label>
                   <input type="number" required className={`input-field text-center ${inlineValidation.qtyError ? 'border-red-300 ring-1 ring-red-100' : ''}`} value={formData.qty} onChange={e=>setFormField('qty', e.target.value)} />
                   {inlineValidation.qtyError && (
                     <p className="text-[10px] font-black text-red-600">{inlineValidation.qtyError}</p>
                   )}
                </div>
                <div className="space-y-2">
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2"><Wallet size={14}/> {t('price')}</label>
                   <div className="relative">
                    <input type="number" step="0.01" required className={`input-field text-blue-600 pl-14 text-lg phone:text-xl ${inlineValidation.priceError ? 'border-red-300 ring-1 ring-red-100' : ''}`} value={formData.price} onChange={e=>setFormField('price', e.target.value)} placeholder="0.00" />
                      <span className="absolute left-4 top-4 font-black text-slate-300 text-xs">SAR</span>
                   </div>
                   {inlineValidation.priceError && (
                     <p className="text-[10px] font-black text-red-600">{inlineValidation.priceError}</p>
                   )}
                </div>
               </div>
             </div>

             {selectedItem && formData.price && (
               <div className="space-y-4">
                 {/* Main decision block */}
                 {liveAnalysis ? (
                   <div className={`p-4 phone:p-5 tablet:p-6 rounded-2xl border-2 ${getGradeStyle(liveAnalysis.grade).border} ${getGradeStyle(liveAnalysis.grade).bg}`}>
                     <div className="flex flex-col tablet:flex-row items-start justify-between gap-4 mb-5">
                       <div>
                         <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1">{t('purchase_analysis')}</p>
                         <div className="flex items-center gap-3">
                           <div>
                             <p className={`text-base phone:text-lg font-black ${getGradeStyle(liveAnalysis.grade).text}`}>
                                 {lang === 'ar'
                                   ? (liveAnalysis.decisionAr || liveAnalysis.decisionEn || getLocalizedDecisionLabel(liveAnalysis.grade, true))
                                   : (liveAnalysis.decisionEn || liveAnalysis.decisionAr || getLocalizedDecisionLabel(liveAnalysis.grade, false))}
                             </p>
                             <p className="text-[11px] phone:text-xs font-bold text-slate-500">
                               {lang === 'ar' ? 'مؤشر قرار الشراء' : 'Purchase decision index'}: {liveAnalysis.score > 0 ? '+' : ''}{formatSmartNumber(liveAnalysis.score, 1)} · {liveAnalysis.sampleCount} {t('samples')}
                             </p>
                           </div>
                         </div>
                       </div>
                       <div className="text-right bg-white/60 px-4 py-3 rounded-xl w-full tablet:w-auto">
                         <p className="text-[10px] font-black text-slate-500 uppercase mb-1">{lang==='ar'?'إجمالي الفاتورة':'Invoice Total'}</p>
                         <p className="text-lg phone:text-xl font-black text-slate-900 tabular-nums break-all">{liveTotal.toLocaleString('en-US',{maximumFractionDigits:2})} <span className="text-xs font-bold text-slate-400">SAR</span></p>
                           {estimatedExtraCost > 0 && (
                             <p className="mt-1 text-[11px] font-black text-red-700">
                               {lang === 'ar'
                                 ? `تكلفة زائدة متوقعة: ${formatSmartNumber(estimatedExtraCost, 0)} SAR`
                                 : `Expected extra cost: ${formatSmartNumber(estimatedExtraCost, 0)} SAR`}
                             </p>
                           )}
                       </div>
                     </div>

                     {/* Reason */}
                     {liveAnalysis.reasons.length > 0 && (
                       <div className="px-4 py-3 bg-white/60 rounded-xl text-xs phone:text-sm text-slate-700 font-bold">
                         <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">{t('reason')}</span>
                         <span>{lang === 'ar' ? (liveAnalysis.reasons[0]?.ar || liveAnalysis.reasons[0]?.en) : (liveAnalysis.reasons[0]?.en || liveAnalysis.reasons[0]?.ar)}</span>
                       </div>
                     )}

                     {liveRootCause && (
                       <div className="px-4 py-3 bg-white/70 rounded-xl text-xs phone:text-sm border border-slate-200">
                         <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">{t('cause')}</span>
                         <p className="font-black text-slate-700 mb-1">{lang === 'ar' ? liveRootCause.causeAr : liveRootCause.causeEn}</p>
                         <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mt-2 mb-1">{t('recommendation')}</span>
                         <p className="font-bold text-slate-600">{lang === 'ar' ? liveRootCause.recommendationAr : liveRootCause.recommendationEn}</p>
                       </div>
                     )}
                   </div>
                 ) : (
                   <div className="p-5 rounded-2xl border-2 border-slate-200 bg-slate-50 text-center">
                     <Info size={20} className="text-slate-400 mx-auto mb-2"/>
                     <p className="text-sm font-bold text-slate-500">{t('no_history')}</p>
                   </div>
                 )}

                 {(liveAnalysis || referencePrice != null) && (
                   <div className="elevated-card p-3 md:p-4">
                     <button
                       type="button"
                       onClick={() => setShowAdvancedPricing((v) => !v)}
                       className="w-full flex items-center justify-between text-sm font-semibold text-slate-700"
                     >
                       <span>{lang === 'ar' ? 'تفاصيل المقارنة السعرية' : 'Advanced price details'}</span>
                       <ChevronDown size={16} className={`transition-transform ${showAdvancedPricing ? 'rotate-180' : ''}`} />
                     </button>
                     {showAdvancedPricing && (
                       <div className="mt-3 space-y-3">
                         {liveAnalysis && (
                           <div className="grid grid-cols-1 phone:grid-cols-2 laptop:grid-cols-4 gap-3">
                             {[
                               { label: t('avg_price_hist'), val: formatSmartNumber(liveAnalysis.avgPrice, 2), color: 'text-slate-700' },
                               { label: t('min_price'), val: formatSmartNumber(liveAnalysis.minPrice, 2), color: 'text-emerald-700' },
                               { label: t('max_price'), val: formatSmartNumber(liveAnalysis.maxPrice, 2), color: 'text-red-700' },
                               { label: t('last_purchase_price'), val: formatSmartNumber(liveAnalysis.lastPrice, 2), color: 'text-blue-700' },
                             ].map(item => (
                               <div key={item.label} className="bg-white rounded-lg border border-slate-200 p-3 text-center">
                                 <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{item.label}</p>
                                 <p className={`mt-2 text-lg font-black tabular-nums ${item.color}`}>{item.val} <span className="text-xs text-slate-300">SAR</span></p>
                               </div>
                             ))}
                           </div>
                         )}

                         {referencePrice != null && (
                           <div className="grid grid-cols-1 phone:grid-cols-2 gap-3">
                             <div className="bg-white rounded-lg border border-slate-200 p-3">
                               <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{t('price_change_value')}</p>
                               <p className={`mt-2 text-lg tablet:text-xl font-black tabular-nums break-all ${referenceChange != null && referenceChange > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                 {referenceChange != null ? formatSmartNumber(referenceChange, 2) : '—'} <span className="text-sm text-slate-400">SAR</span>
                               </p>
                             </div>
                             <div className="bg-white rounded-lg border border-slate-200 p-3">
                               <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{t('price_change_percent')}</p>
                               <p className={`mt-2 text-lg tablet:text-xl font-black tabular-nums break-all ${referencePercent != null && referencePercent > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                 {referencePercent != null ? formatPercent(referencePercent, 1) : '—'}
                               </p>
                             </div>
                           </div>
                         )}
                       </div>
                     )}
                   </div>
                 )}
               </div>
             )}

             {requiresManagerApproval && (
               <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
                 <p className="text-xs font-black text-amber-800">
                   {lang === 'ar'
                     ? `يتطلب اعتماد مدير لأن التكلفة الزائدة المتوقعة (${formatSmartNumber(estimatedExtraCost, 0)} SAR) تتجاوز حد ${formatSmartNumber(managerApprovalThreshold, 0)} SAR.`
                     : `Manager approval is required because expected extra cost (${formatSmartNumber(estimatedExtraCost, 0)} SAR) exceeds ${formatSmartNumber(managerApprovalThreshold, 0)} SAR.`}
                 </p>
                 <label className="mt-2 inline-flex items-center gap-2 text-xs font-bold text-amber-900">
                   <input
                     type="checkbox"
                     className="h-4 w-4"
                     checked={managerApproved}
                     onChange={(e) => setManagerApproved(e.target.checked)}
                   />
                   {lang === 'ar' ? 'تمت مراجعة واعتماد المدير لهذه الفاتورة' : 'Manager has reviewed and approved this invoice'}
                 </label>
               </div>
             )}

             <div className="hidden tablet:flex flex-col tablet:flex-row gap-4 pt-8 border-t-2 border-slate-50">
                 <button type="button" disabled={loading} onClick={()=>{ setFormData({...formData, code:'', price:''}); setManagerApproved(false); }} className="btn-surface tablet:order-1 order-2 flex-1 py-3 bg-white text-slate-500 rounded-md border border-slate-200 font-semibold flex justify-center items-center gap-2 transition-colors hover:bg-slate-50 disabled:opacity-50">{t('clear')}</button>
                 <button type="submit" disabled={loading} className="btn-surface tablet:order-2 order-1 flex-[2] py-3.5 bg-blue-600 text-white rounded-md font-semibold text-base tablet:text-lg flex justify-center items-center gap-3 shadow-sm transition-colors hover:bg-blue-700 active:scale-[0.99] disabled:opacity-50">
                   {loading ? <div className="w-6 h-6 border-4 border-white/30 border-t-white animate-spin rounded-full"></div> : <><Save size={24}/> {t('save')}</>}
                </button>
             </div>
             <div className="tablet:hidden -mx-1 pt-2">
               <div className="rounded-[22px] border border-slate-200/90 bg-white/95 backdrop-blur px-3 py-3 shadow-[0_16px_32px_rgba(15,23,42,0.12)]">
                 <div className="flex items-center justify-between gap-3 mb-3">
                   <div className="min-w-0">
                     <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">{lang === 'ar' ? 'إجراء سريع' : 'Quick action'}</p>
                     <p className="text-xs font-bold text-slate-600 break-words">{lang === 'ar' ? 'احفظ العملية أو امسح الحقول بسرعة' : 'Save this entry or reset the fields quickly'}</p>
                   </div>
                   <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-right shrink-0">
                     <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">{lang === 'ar' ? 'الإجمالي' : 'Total'}</p>
                     <p className="text-sm font-black text-slate-900 tabular-nums">{formatSmartNumber(liveTotal, 2)} <span className="text-[10px] text-slate-400">SAR</span></p>
                   </div>
                 </div>
                 <div className="grid grid-cols-2 gap-2">
                   <button type="button" disabled={loading} onClick={()=>{ setFormData({...formData, code:'', price:''}); setManagerApproved(false); }} className="btn-surface py-3 bg-white text-slate-500 rounded-xl border border-slate-200 font-semibold flex justify-center items-center gap-2 transition-colors hover:bg-slate-50 disabled:opacity-50">{t('clear')}</button>
                   <button type="submit" disabled={loading} className="btn-surface py-3 bg-blue-600 text-white rounded-xl font-semibold flex justify-center items-center gap-2 shadow-sm transition-colors hover:bg-blue-700 active:scale-[0.99] disabled:opacity-50">
                     {loading ? <div className="w-5 h-5 border-4 border-white/30 border-t-white animate-spin rounded-full"></div> : <><Save size={18}/> {t('save')}</>}
                   </button>
                 </div>
               </div>
             </div>
          </div>
       </form>
    </div>
  );
}

// ==========================================
// 4. شاشة السجل التاريخي (Database)
// ==========================================

export default EntryFormView;
