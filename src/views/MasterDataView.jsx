import { useCallback, useMemo, useState } from 'react';
import { PlusCircle, Save, RotateCcw, Search, Trash2, Zap } from '../lucideIcons';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { softDeleteRecord, restoreRecord, setUserRole as provisionUserRole } from '../services/recordLifecycle';
import { DEFAULT_ENGINE_SETTINGS, getDecisionLabelByGrade, getGradeStyle } from '../utils/decisionEngine';

export default function MasterDataView({ items, branches, vendors, deletedRecords = {}, auditLogs = [], userRole = 'none', showMsg, t, lang, engineSettings, setEngineSettings }) {
  const ar = lang === 'ar';
  const [tab, setTab] = useState('items');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [localSettings, setLocalSettings] = useState(() => ({ ...DEFAULT_ENGINE_SETTINGS, ...engineSettings }));
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [editingPrice, setEditingPrice] = useState('');
  const [restoringRecordId, setRestoringRecordId] = useState(null);
  const [targetUserId, setTargetUserId] = useState('');
  const [targetUserRole, setTargetUserRole] = useState('data_entry');
  const [isSavingRole, setIsSavingRole] = useState(false);

  const nextItemCode = useMemo(() => {
    const codes = items.map(x => parseInt(x.code, 10)).filter(n => !isNaN(n));
    const max = codes.length ? Math.max(...codes) : 0;
    return String(max + 1).padStart(3, '0');
  }, [items]);

  const activeRecords = tab === 'items' ? items : tab === 'vendors' ? vendors : branches;
  const deletedActiveRecords = tab === 'engine' ? [] : (deletedRecords[tab] || []);
  const filteredActiveRecords = useMemo(() => {
    const q = String(searchTerm || '').trim().toLowerCase();
    if (!q) return activeRecords;
    return activeRecords.filter((record) => {
      const nameText = String(record?.name || '').toLowerCase();
      const codeText = String(record?.code || '').toLowerCase();
      return nameText.includes(q) || codeText.includes(q);
    });
  }, [activeRecords, searchTerm]);
  const normalizeMasterName = useCallback((value) => String(value || '').trim().toLowerCase(), []);
  const hasDuplicateName = useCallback((candidate, excludeId = null) => {
    const normalizedCandidate = normalizeMasterName(candidate);
    if (!normalizedCandidate) return false;
    return activeRecords.some((record) => normalizeMasterName(record.name) === normalizedCandidate && record.id !== excludeId);
  }, [activeRecords, normalizeMasterName]);

  const weightSum = localSettings.priceWeight + localSettings.consistencyWeight + localSettings.trendWeight;
  const weightsValid = weightSum === 100;
  const thresholdsValid = localSettings.gradeA > localSettings.gradeB && localSettings.gradeB > localSettings.gradeC;

  const handleSaveSettings = () => {
    if (!weightsValid || !thresholdsValid) return;
    setEngineSettings(localSettings);
    showMsg(
      ar ? '✓ الإعدادات محفوظة' : '✓ Settings Saved',
      'success',
      ar ? 'تم تحديث أوزان وعتبات الدرجات' : 'Scoring engine updated'
    );
  };

  const resetSettings = () => {
    setLocalSettings({ ...DEFAULT_ENGINE_SETTINGS });
  };

  const handleAdd = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    if (hasDuplicateName(trimmedName)) {
      showMsg(
        ar ? 'الاسم مكرر' : 'Duplicate name',
        'warning',
        ar ? 'يوجد سجل بنفس الاسم بالفعل' : 'A record with the same name already exists'
      );
      return;
    }
    try {
      let typeLabel = '';
      if (tab === 'items') {
        await addDoc(collection(db, 'items'), { name: trimmedName, code: nextItemCode, initialPrice: Number(price) || 0 });
        typeLabel = ar ? 'مادة جديدة' : 'New item';
      } else if (tab === 'vendors') {
        await addDoc(collection(db, 'vendors'), { name: trimmedName });
        typeLabel = ar ? 'مورد جديد' : 'New vendor';
      } else if (tab === 'branches') {
        await addDoc(collection(db, 'branches'), { name: trimmedName });
        typeLabel = ar ? 'فرع جديد' : 'New branch';
      }
      setName('');
      setPrice('');
      showMsg(
        ar ? '✓ تمت الإضافة' : '✓ Added',
        'success',
        `${typeLabel}: ${trimmedName}`
      );
    } catch {
      showMsg(
        ar ? '❌ فشلت الإضافة' : '❌ Add Failed',
        'error',
        ar ? 'تعذر الوصول إلى قاعدة البيانات' : 'Database error'
      );
    }
  };

  const startEditing = (record) => {
    setEditingId(record.id);
    setEditingName(record.name || '');
    setEditingPrice(record.initialPrice != null ? String(record.initialPrice) : '');
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditingName('');
    setEditingPrice('');
  };

  const handleEditSave = async (record) => {
    const trimmedName = editingName.trim();
    if (!trimmedName) return;
    if (hasDuplicateName(trimmedName, record.id)) {
      showMsg(
        ar ? 'الاسم مكرر' : 'Duplicate name',
        'warning',
        ar ? 'يوجد سجل آخر بنفس الاسم، اختر اسمًا مختلفًا' : 'Another record already uses this name'
      );
      return;
    }

    try {
      const payload = { name: trimmedName };
      if (tab === 'items') {
        payload.initialPrice = Number(editingPrice) || 0;
      }

      await updateDoc(doc(db, tab, record.id), payload);
      showMsg(
        ar ? '✓ تم التعديل' : '✓ Updated',
        'success',
        ar ? `تم تحديث ${trimmedName}` : `${trimmedName} updated successfully`
      );
      cancelEditing();
    } catch {
      showMsg(
        ar ? '❌ فشل التعديل' : '❌ Update Failed',
        'error',
        ar ? 'تعذر حفظ التغييرات في قاعدة البيانات' : 'Could not save changes to database'
      );
    }
  };

  const handleDeleteRecord = async (record) => {
    const label = record?.name || record?.code || (ar ? 'هذا السجل' : 'this record');
    if (userRole !== 'admin' || !confirm(ar
      ? `سيتم نقل ${label} إلى سلة المحذوفات مع تسجيل العملية. هل تريد المتابعة؟`
      : `${label} will be moved to the recycle bin and audited. Continue?`)) return;

    try {
      await softDeleteRecord(tab, record.id);
      if (editingId === record.id) cancelEditing();
      showMsg(ar ? 'تم نقل السجل إلى سلة المحذوفات' : 'Record moved to recycle bin', 'success');
    } catch (error) {
      showMsg(ar ? 'تعذر حذف السجل بأمان' : 'Could not safely delete record', 'error', error?.message || '');
    }
  };

  const handleProvisionRole = async () => {
    const userId = targetUserId.trim();
    if (userRole !== 'admin' || !userId || isSavingRole) return;
    setIsSavingRole(true);
    try {
      await provisionUserRole(userId, targetUserRole);
      showMsg(ar ? 'تم تحديث صلاحية المستخدم' : 'User role updated', 'success', ar ? 'يجب على المستخدم تحديث جلسة الدخول لتطبيق الصلاحية الجديدة.' : 'The user must refresh their sign-in session for the new role to take effect.');
      setTargetUserId('');
    } catch (error) {
      showMsg(ar ? 'تعذر تحديث الصلاحية' : 'Could not update user role', 'error', error?.message || '');
    } finally {
      setIsSavingRole(false);
    }
  };

  const handleRestoreMasterRecord = async (record) => {
    if (userRole !== 'admin' || !record?.id || restoringRecordId) return;
    setRestoringRecordId(record.id);
    try {
      await restoreRecord(tab, record.id);
      showMsg(ar ? 'تمت استعادة السجل' : 'Record restored', 'success');
    } catch (error) {
      showMsg(ar ? 'تعذرت استعادة السجل' : 'Could not restore record', 'error', error?.message || '');
    } finally {
      setRestoringRecordId(null);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="elevated-card p-1 flex gap-1">
        {[
          { key: 'items', label: ar ? 'الأصناف' : 'Items' },
          { key: 'vendors', label: ar ? 'الموردين' : 'Vendors' },
          { key: 'branches', label: ar ? 'الفروع' : 'Branches' },
          { key: 'users', label: ar ? 'الصلاحيات' : 'User roles' },
          { key: 'audit', label: ar ? 'سجل التدقيق' : 'Audit log' },
          { key: 'engine', label: ar ? 'إعدادات التقييم' : 'Engine Settings' },
        ].map((tabItem) => (
          <button
            key={tabItem.key}
            onClick={() => setTab(tabItem.key)}
            className={`btn-surface flex-1 px-3 py-2.5 rounded-xl text-xs font-black transition-all ${tab === tabItem.key ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100'}`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>
      {tab === 'users' ? (
        <section className="max-w-2xl space-y-4 p-4 phone:p-6 tablet:p-8">
          <div>
            <h3 className="text-lg font-black text-slate-900">{ar ? 'إدارة صلاحيات المستخدمين' : 'Manage user roles'}</h3>
            <p className="mt-1 text-xs text-slate-500">{ar ? 'أدخل Firebase Auth UID للمستخدم. لا تستخدم البريد أو اسم العرض كمعرّف. يتم تسجيل كل تغيير في سجل التدقيق.' : 'Enter the user Firebase Auth UID. Do not use email or display name as the identifier. Every role change is recorded in the audit log.'}</p>
          </div>
          <input value={targetUserId} onChange={(event) => setTargetUserId(event.target.value)} placeholder="Firebase Auth UID" className="input-field w-full" autoComplete="off" />
          <select value={targetUserRole} onChange={(event) => setTargetUserRole(event.target.value)} className="input-field w-full">
            <option value="admin">{ar ? 'مدير — كل الصلاحيات' : 'Admin — full access'}</option>
            <option value="data_entry">{ar ? 'مدخل بيانات — المشتريات' : 'Data entry — purchases'}</option>
            <option value="viewer">{ar ? 'مشاهد — قراءة فقط' : 'Viewer — read only'}</option>
          </select>
          <button type="button" onClick={handleProvisionRole} disabled={!targetUserId.trim() || isSavingRole} className="btn-surface rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-50">
            {isSavingRole ? (ar ? 'جارٍ تحديث الصلاحية...' : 'Updating role...') : (ar ? 'حفظ الصلاحية' : 'Save role')}
          </button>
          <p className="text-xs leading-6 text-amber-700">{ar ? 'تنبيه: منح صلاحية المدير يسمح بالوصول الكامل وتعديل البيانات واستعادتها وإدارة الصلاحيات.' : 'Warning: Admin access permits full data access, modification, restoration, and role management.'}</p>
        </section>
      ) : tab === 'audit' ? (
        <section className="space-y-3 p-4 phone:p-6 tablet:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-black text-slate-900">{ar ? 'سجل التدقيق الموثوق' : 'Trusted audit log'}</h3>
              <p className="text-xs text-slate-500">{ar ? 'آخر 100 تغيير حذف واستعادة، منشأة من الخادم وغير قابلة للتعديل من المتصفح.' : 'Latest 100 delete and restore events, written by the server and immutable to browser clients.'}</p>
            </div>
            <span className="erp-subtle-chip">{auditLogs.length} {ar ? 'حدث' : 'events'}</span>
          </div>
          {auditLogs.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-500">{ar ? 'لا توجد أحداث تدقيق بعد.' : 'No audit events yet.'}</p>
          ) : auditLogs.map((event) => {
            const eventDate = event.createdAt?.toDate ? event.createdAt.toDate() : null;
            const actionLabel = event.action === 'soft_delete' ? (ar ? 'حذف آمن' : 'Soft delete') : (ar ? 'استعادة' : 'Restore');
            return (
              <article key={event.id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-slate-800">{actionLabel} · {event.entityCollection}/{event.entityId}</strong>
                  <time className="text-xs text-slate-500">{eventDate ? eventDate.toLocaleString(ar ? 'ar-SA' : 'en-GB') : '—'}</time>
                </div>
                <p className="text-xs text-slate-500">{ar ? 'بواسطة' : 'Actor'}: {event.actorEmail || event.actorUid || '—'}</p>
              </article>
            );
          })}
        </section>
      ) : tab === 'engine' ? (
        <div className="p-4 phone:p-6 tablet:p-8 laptop:p-12 space-y-6 tablet:space-y-8 max-w-2xl">
          <div>
            <h3 className="text-xl font-black text-slate-800 flex items-center gap-2 mb-1">
              <Zap className="text-blue-500" size={22}/> {t('engine_settings')}
            </h3>
            <p className="text-sm text-slate-400 font-bold">
              {ar ? 'تحكم في المعادلة التي يستخدمها النظام لتقييم كل عملية شراء' : 'Control the formula the engine uses to score each purchase'}
            </p>
          </div>
          <div className="space-y-5 bg-slate-50 rounded-2xl p-4 phone:p-6 border-2 border-slate-100">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-4">
              {ar ? 'أوزان المعادلة' : 'Formula Weights'} —{' '}
              <span className={weightsValid ? 'text-emerald-600' : 'text-red-600'}>
                {ar ? `المجموع: ${weightSum}/100` : `Sum: ${weightSum}/100`}
              </span>
            </p>
            {[
              { key: 'priceWeight', label: t('price_weight'), color: 'bg-red-400', desc: ar ? 'تأثير فرق السعر عن المتوسط' : 'Impact of price vs. avg' },
              { key: 'consistencyWeight', label: t('consistency_weight'), color: 'bg-blue-400', desc: ar ? 'مكافأة ثبات الأسعار' : 'Reward for price stability' },
              { key: 'trendWeight', label: t('trend_weight'), color: 'bg-amber-400', desc: ar ? 'خصم عند ارتفاع السعر مع الوقت' : 'Penalty when price keeps rising' },
            ].map(({ key, label, color, desc }) => (
              <div key={key} className="space-y-2">
                <div className="flex flex-col phone:flex-row justify-between phone:items-center gap-2">
                  <div>
                    <span className="font-black text-slate-700 text-sm">{label}</span>
                    <p className="text-[10px] text-slate-400 font-bold">{desc}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number" min="0" max="100" step="5"
                      className="w-16 text-center font-black text-slate-700 border-2 border-slate-200 rounded-lg py-1 text-sm focus:border-blue-400 focus:outline-none"
                      value={localSettings[key]}
                      onChange={e => setLocalSettings(prev => ({ ...prev, [key]: Math.max(0, Math.min(100, Number(e.target.value))) }))}
                    />
                    <span className="text-slate-400 font-bold text-sm">%</span>
                  </div>
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full transition-all duration-300 ${color}`} style={{ width: `${Math.min(100, localSettings[key])}%` }}></div>
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-4 bg-slate-50 rounded-2xl p-4 phone:p-6 border-2 border-slate-100">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-4">
              {t('grade_thresholds')}
              {!thresholdsValid && <span className="text-red-500 mr-2">{ar ? ' — يجب A > B > C' : ' — must be A > B > C'}</span>}
            </p>
            {[
              { key: 'gradeA', grade: 'A', label: ar ? 'حد Buy Now' : 'Buy Now threshold', gs: getGradeStyle('A') },
              { key: 'gradeB', grade: 'B', label: ar ? 'حد Monitor' : 'Monitor threshold', gs: getGradeStyle('B') },
              { key: 'gradeC', grade: 'C', label: ar ? 'حد Do Not Buy' : 'Do Not Buy threshold', gs: getGradeStyle('C') },
            ].map(({ key, grade, label, gs }) => (
              <div key={key} className="flex flex-col phone:flex-row phone:items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`px-2 h-8 rounded-lg font-black text-xs flex items-center justify-center border ${gs.badge}`}>{getDecisionLabelByGrade(grade)}</span>
                  <span className="font-bold text-slate-600 text-sm break-words">{label}</span>
                </div>
                <input
                  type="number" step="1"
                  className={`w-24 text-center font-black border-2 rounded-lg py-2 text-sm focus:outline-none ${gs.border} ${gs.bg} ${gs.text}`}
                  value={localSettings[key]}
                  onChange={e => setLocalSettings(prev => ({ ...prev, [key]: Number(e.target.value) }))}
                />
              </div>
            ))}
            <div className="mt-4 p-4 rounded-xl border border-slate-200 bg-white">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-3">{ar ? 'القرارات المقابلة' : 'Corresponding Decisions'}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { grade: 'A', dec: ar ? 'اشتر الآن' : 'Buy Now' },
                  { grade: 'B', dec: ar ? 'راقب' : 'Monitor' },
                  { grade: 'C', dec: ar ? 'لا تشتر' : 'Do Not Buy' },
                  { grade: 'D', dec: ar ? 'لا تشتر' : 'Do Not Buy' },
                ].map(({ grade, dec }) => {
                  const gs = getGradeStyle(grade);
                  return (
                    <div key={grade} className={`flex items-center justify-between px-3 py-2 rounded-lg border ${gs.border} ${gs.bg}`}>
                      <span className={`font-black text-xs ${gs.text}`}>{getDecisionLabelByGrade(grade)}</span>
                      <span className={`font-bold text-xs ${gs.text}`}>{dec}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="space-y-4 bg-slate-50 rounded-2xl p-4 phone:p-6 border-2 border-slate-100">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">
              {ar ? 'إعدادات المخاطر' : 'Risk Settings'}
            </p>
            <div className="grid grid-cols-1 tablet:grid-cols-3 gap-3">
              <div className="bg-white border rounded-xl p-4">
                <p className="text-[10px] font-black text-slate-400 uppercase mb-1">{t('risky_threshold')}</p>
                <input
                  type="number" min="0.02" max="0.5" step="0.01"
                  className="w-full input-field py-2 text-center font-black"
                  value={localSettings.riskyThreshold}
                  onChange={e => setLocalSettings(prev => ({ ...prev, riskyThreshold: Number(e.target.value) }))}
                />
                <p className="text-[10px] text-slate-400 mt-1 font-bold">{ar ? 'مثال: 0.10 = 10%' : 'Example: 0.10 = 10%'}</p>
              </div>
              <div className="bg-white border rounded-xl p-4">
                <p className="text-[10px] font-black text-slate-400 uppercase mb-1">{t('bad_supplier_threshold')}</p>
                <input
                  type="number" min="-50" max="20" step="1"
                  className="w-full input-field py-2 text-center font-black"
                  value={localSettings.badSupplierThreshold}
                  onChange={e => setLocalSettings(prev => ({ ...prev, badSupplierThreshold: Number(e.target.value) }))}
                />
                <p className="text-[10px] text-slate-400 mt-1 font-bold">{ar ? 'أي مورد أقل من هذا الحد يعتبر خطير' : 'Vendors below this average are flagged risky'}</p>
              </div>
              <div className="bg-white border rounded-xl p-4">
                <p className="text-[10px] font-black text-slate-400 uppercase mb-1">{t('sensitivity')}</p>
                <input
                  type="number" min="0.5" max="2" step="0.1"
                  className="w-full input-field py-2 text-center font-black"
                  value={localSettings.sensitivity}
                  onChange={e => setLocalSettings(prev => ({ ...prev, sensitivity: Number(e.target.value) }))}
                />
                <p className="text-[10px] text-slate-400 mt-1 font-bold">{ar ? 'كلما زادت القيمة زادت صرامة الإنذار' : 'Higher value means stricter alerts'}</p>
              </div>
            </div>
          </div>
          <div className="flex flex-col tablet:flex-row gap-4">
            <button onClick={resetSettings} className="btn-surface flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-black flex items-center justify-center gap-2 hover:bg-slate-200 transition-all">
              <RotateCcw size={18}/> {ar ? 'إعادة تعيين' : 'Reset'}
            </button>
            <button
              onClick={handleSaveSettings}
              disabled={!weightsValid || !thresholdsValid}
              className="btn-surface flex-[2] py-4 bg-blue-600 text-white rounded-2xl font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-95">
              <Save size={20}/> {t('save_settings')}
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 phone:p-6 tablet:p-8 laptop:p-12">
          <div className="mb-4 phone:mb-5">
            <div className="relative">
              <Search size={16} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${ar ? 'right-3' : 'left-3'}`} />
              <input
                type="text"
                placeholder={
                  tab === 'items'
                    ? (ar ? 'بحث في الأصناف بالاسم أو الكود...' : 'Search items by name or code...')
                    : tab === 'vendors'
                    ? (ar ? 'بحث في الموردين...' : 'Search vendors...')
                    : (ar ? 'بحث في الفروع...' : 'Search branches...')
                }
                className={`input-field w-full ${ar ? 'pr-10' : 'pl-10'}`}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col tablet:flex-row gap-4 tablet:gap-5 mb-8 tablet:mb-10 bg-blue-50/50 p-4 phone:p-6 tablet:p-8 rounded-2xl border-2 border-blue-100">
            <input type="text" placeholder="Name" className="input-field flex-[2]" value={name} onChange={e=>setName(e.target.value)} />
            {tab==='items' && (
              <>
                <input type="text" placeholder="Code" className="input-field flex-1 bg-slate-50 text-slate-500" value={nextItemCode} readOnly />
                <input type="number" placeholder={t('ref_price')} className="input-field flex-1" value={price} onChange={e=>setPrice(e.target.value)} />
              </>
            )}
            <button onClick={handleAdd} className="btn-surface w-full tablet:w-auto px-6 tablet:px-10 py-4 bg-blue-600 text-white rounded-2xl font-black shadow-xl hover:bg-blue-700 transition-all flex items-center justify-center gap-3 shrink-0 active:scale-95"><PlusCircle size={22}/> Add</button>
          </div>
          {deletedActiveRecords.length > 0 && userRole === 'admin' && (
            <section className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-black text-slate-800">{ar ? 'سلة المحذوفات' : 'Recycle bin'}</h3>
                <span className="text-xs text-slate-500">{deletedActiveRecords.length}</span>
              </div>
              {deletedActiveRecords.map((record) => (
                <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-100 bg-white p-3">
                  <span className="font-bold text-slate-700">{record.name || record.code}</span>
                  <button type="button" disabled={restoringRecordId === record.id} onClick={() => handleRestoreMasterRecord(record)} className="btn-surface rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 disabled:opacity-50">
                    {restoringRecordId === record.id ? (ar ? 'جارٍ الاستعادة...' : 'Restoring...') : (ar ? 'استعادة' : 'Restore')}
                  </button>
                </div>
              ))}
            </section>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredActiveRecords.map(x => {
              const isEditing = editingId === x.id;
              return (
                <div key={x.id} className="p-5 border-2 border-slate-100 rounded-3xl bg-white flex flex-col gap-4 group hover:border-blue-400 transition-all shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      {x.code && <span className="text-[10px] font-black text-blue-500 mb-1 leading-none block">#{x.code}</span>}
                      {isEditing ? (
                        <div className="space-y-3">
                          <input
                            type="text"
                            className="input-field w-full"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            placeholder={ar ? 'اسم السجل' : 'Record name'}
                          />
                          {tab === 'items' && (
                            <>
                              <input
                                type="text"
                                className="input-field w-full bg-slate-50 text-slate-500"
                                value={x.code || ''}
                                readOnly
                              />
                              <input
                                type="number"
                                className="input-field w-full"
                                value={editingPrice}
                                onChange={(e) => setEditingPrice(e.target.value)}
                                placeholder={t('ref_price')}
                              />
                            </>
                          )}
                        </div>
                      ) : (
                        <>
                          <span className="font-black text-slate-700 text-sm md:text-base block">{x.name}</span>
                          {x.initialPrice > 0 && <span className="text-[9px] font-bold text-slate-400 mt-1 uppercase block">REF: {x.initialPrice} SAR</span>}
                        </>
                      )}
                    </div>
                    <button onClick={() => handleDeleteRecord(x)} className="btn-surface text-slate-200 hover:text-red-500 p-2 bg-slate-50 rounded-xl transition-all active:scale-90"><Trash2 size={18}/></button>
                  </div>
                  <div className="flex gap-2">
                    {isEditing ? (
                      <>
                        <button onClick={() => handleEditSave(x)} className="btn-surface flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-xl font-black text-xs flex items-center justify-center gap-2 hover:bg-blue-700 transition-all">
                          <Save size={16}/> {ar ? 'حفظ التعديل' : 'Save'}
                        </button>
                        <button onClick={cancelEditing} className="btn-surface px-4 py-2.5 bg-slate-100 text-slate-600 rounded-xl font-black text-xs flex items-center justify-center gap-2 hover:bg-slate-200 transition-all">
                          <X size={16}/> {ar ? 'إلغاء' : 'Cancel'}
                        </button>
                      </>
                    ) : (
                      <button onClick={() => startEditing(x)} className="btn-surface flex-1 px-4 py-2.5 bg-slate-100 text-slate-700 rounded-xl font-black text-xs hover:bg-slate-200 transition-all">
                        {ar ? 'تعديل' : 'Edit'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredActiveRecords.length === 0 && (
              <div className="sm:col-span-2 lg:col-span-3 p-6 rounded-2xl border border-slate-200 bg-slate-50 text-center">
                <p className="text-sm font-bold text-slate-500">
                  {ar ? 'لا توجد نتائج مطابقة للبحث' : 'No matching records found'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

