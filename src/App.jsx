import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  LayoutGrid, Calendar, Users, Wallet, BarChart3,
  Plus, Search, CheckCircle2, AlertCircle,
  Lock, Unlock, Download, Upload, Trash2, Edit3,
  ChevronRight, ChevronLeft, RotateCcw,
  Award, Coffee, Moon, Sun,
  Sparkles, PartyPopper, Package, DollarSign, X, Check, ClipboardList, Copy, LayoutTemplate
} from 'lucide-react';
import {
  cleanNumericInput,
  formatVND, toNum, todayLocal, uid, getShuttleTypes, getWaterItems, calculateSessionAllocation
} from './lib/allocation.js';
import { computeClubAnalytics, purgeSessions } from './lib/analytics.js';
import { starterData } from './data/initialData.js';
import {
  migrateData, createSaver, requestPersistence, getStorageInfo,
  loadDarkMode, saveDarkMode, SCHEMA_VERSION
} from './lib/storage.js';

const fmtBytes = (b) => (b == null ? '—' : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches);

// ==========================================
// DESIGN SYSTEM TOKENS (TickTick iOS Style)
// Primary: #4772FA | Accent: #FF9500 | Success: #34C759 | Danger: #FF3B30
// ==========================================

const STATUS_LABEL = { Draft: 'Nháp', Confirmed: 'Đã xác nhận', Closed: 'Đã khóa sổ' };
const MEMBER_STATUS_LABEL = { Active: 'Đang đánh', Inactive: 'Tạm nghỉ', Archived: 'Lưu trữ' };
const nowStamp = () => new Date().toLocaleString('vi-VN');
const lower = (v) => String(v ?? '').toLowerCase();
const moneyInput = (v) => cleanNumericInput(v, { allowDecimal: false });


const downloadBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a); // Firefox cần phần tử nằm trong DOM
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ==========================================
// MAIN APPLICATION COMPONENT
// ==========================================
const DEFAULT_BOOT = { data: null, backend: 'local', source: 'none', newer: false };

export default function BadmintonClubManagerApp({ boot = DEFAULT_BOOT }) {
  // Dữ liệu ban đầu: đọc từ IndexedDB lúc khởi động (main.jsx); máy mới -> danh sách thành viên, chưa có tài chính
  const [initial] = useState(() => boot.data || starterData());

  const [darkMode, setDarkMode] = useState(loadDarkMode);
  const [activeTab, setActiveTab] = useState('overview');

  // Core Persistent State
  const [members, setMembers] = useState(initial.members);
  const [sessions, setSessions] = useState(initial.sessions);
  const [templates, setTemplates] = useState(initial.templates || []);
  const [events, setEvents] = useState(initial.events);
  const [payments, setPayments] = useState(initial.payments);
  const [inventoryPurchases, setInventoryPurchases] = useState(initial.inventoryPurchases);
  const [ledgerAdjustments, setLedgerAdjustments] = useState(initial.ledgerAdjustments);

  // UI Navigation & Modals
  const [selectedSessionId, setSelectedSessionId] = useState(null);
  // Mẫu đang tạo / sửa (chưa lưu cho tới khi bấm "Lưu mẫu")
  const [templateDraft, setTemplateDraft] = useState(null);
  const [selectedMemberId, setSelectedMemberId] = useState(null);
  const [editingMemberInSession, setEditingMemberInSession] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [modalType, setModalType] = useState(null);
  const [purgeAllPayments, setPurgeAllPayments] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState('ALL');

  // Danh sách chi đánh cầu (Tổng quan)
  const [chiSessionId, setChiSessionId] = useState(null);
  const [chiFilter, setChiFilter] = useState('ALL'); // 'ALL' | 'UNPAID'
  const [chiMethod, setChiMethod] = useState('Bank Transfer');

  // Hộp thoại xác nhận trong app (thay window.confirm: không bị chặn trong iframe/PWA, giao diện đồng bộ iOS)
  const [confirmState, setConfirmState] = useState(null);
  const askConfirm = (message, onConfirm, { confirmLabel = 'Đồng ý', danger = false } = {}) =>
    setConfirmState({ message, onConfirm, confirmLabel, danger });

  // Form state cho các modal
  const [newMemberForm, setNewMemberForm] = useState({ fullName: '', nickname: '', phone: '', notes: '' });
  const [newPaymentForm, setNewPaymentForm] = useState({ memberId: '', amount: '200000', method: 'Bank Transfer', date: todayLocal(), note: 'Đóng tiền cầu' });
  const [newEventForm, setNewEventForm] = useState({ name: 'Tiệc tất niên CLB', date: todayLocal(), totalCost: '2500000', clubSponsoredAmount: '500000', participantIds: [] });
  const [newInvForm, setNewInvForm] = useState({ itemName: 'Ống cầu Hải Yến S70', quantity: '60', unitPrice: '24000' });

  const toastTimer = useRef(null);
  const showToast = (msg, type = 'success') => {
    // Huỷ timer cũ để toast mới không bị tắt sớm bởi timer của toast trước
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToastMessage({ msg, type });
    toastTimer.current = setTimeout(() => setToastMessage(null), 3200);
  };
  useEffect(() => () => toastTimer.current && clearTimeout(toastTimer.current), []);

  // ---------- Tự động lưu offline (IndexedDB, ghi gộp 400ms) ----------
  const [saveStatus, setSaveStatus] = useState({ state: 'saved' });
  const saverRef = useRef(null);
  if (!saverRef.current) saverRef.current = createSaver(boot.backend, setSaveStatus);

  useEffect(() => {
    saverRef.current.schedule({ members, sessions, templates, events, payments, inventoryPurchases, ledgerAdjustments });
  }, [members, sessions, templates, events, payments, inventoryPurchases, ledgerAdjustments]);

  // iOS có thể tắt app bất cứ lúc nào khi chạy nền -> ghi ngay khi app bị ẩn / đóng
  useEffect(() => {
    const flush = () => { saverRef.current.flush(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  // Thông báo một lần sau khi chuyển dữ liệu cũ từ localStorage sang IndexedDB
  useEffect(() => {
    if (boot.source === 'legacy' && boot.backend === 'idb') {
      showToast('Đã chuyển dữ liệu sang bộ nhớ mới (IndexedDB) – không còn giới hạn 5 MB.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Bản cập nhật app (Service Worker) ----------
  const [updateReady, setUpdateReady] = useState(() => Boolean(typeof window !== 'undefined' && window.__bcmWaitingSW));
  useEffect(() => {
    const onUpdate = () => setUpdateReady(true);
    window.addEventListener('bcm-sw-update', onUpdate);
    // Sự kiện có thể đã phát giữa lần render đầu và lúc gắn listener -> kiểm tra lại
    if (window.__bcmWaitingSW) setUpdateReady(true);
    return () => window.removeEventListener('bcm-sw-update', onUpdate);
  }, []);
  const applyUpdate = async () => {
    await saverRef.current.flush(); // lưu chắc chắn trước khi tải lại
    const worker = window.__bcmWaitingSW;
    if (!worker) { window.location.reload(); return; }
    window.__bcmApplyingUpdate = true;
    worker.postMessage('SKIP_WAITING');
  };

  // ---------- Thông tin bộ nhớ (hiển thị trong mục Backup) ----------
  const [storageInfo, setStorageInfo] = useState(null);
  const refreshStorageInfo = () => { getStorageInfo().then(setStorageInfo); };
  useEffect(() => {
    if (modalType === 'BACKUP') refreshStorageInfo();
  }, [modalType]);

  // Dark mode áp dụng cho cả <html> để vùng overscroll/nền không bị trắng
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    saveDarkMode(darkMode);
  }, [darkMode]);

  const handleUpdateMemberInfo = (memberId, updatedFields) => {
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, ...updatedFields } : m)));
  };

  const goTab = (tabId) => {
    setActiveTab(tabId);
    if (tabId !== 'sessions') setSelectedSessionId(null);
    if (tabId !== 'members') setSelectedMemberId(null);
    setEditingMemberInSession(null);
    window.scrollTo({ top: 0 });
  };

  const openSession = (id) => {
    setSelectedSessionId(id);
    setEditingMemberInSession(null);
    setActiveTab('sessions');
    window.scrollTo({ top: 0 });
  };

  // ==========================================
  // SMART SESSION GENERATOR (THÓI QUEN 2-5 BUỔI GẦN NHẤT & MẶC ĐỊNH 3 GIỜ)
  // ==========================================
  const smartHabit = useMemo(() => {
    const recentSessions = [...sessions]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 5);

    const windowSize = recentSessions.length;
    const freqMap = {};
    const waterHabitMap = {};

    recentSessions.forEach((sess) => {
      const seen = new Set();
      (sess.participants || []).forEach((p) => {
        if (seen.has(p.memberId)) return; // tránh đếm trùng nếu dữ liệu có bản ghi lặp
        seen.add(p.memberId);
        freqMap[p.memberId] = (freqMap[p.memberId] || 0) + 1;
        if (waterHabitMap[p.memberId] === undefined) waterHabitMap[p.memberId] = Boolean(p.drinkWater);
      });
    });

    const minFreq = windowSize >= 2 ? 2 : 1;
    let habitualMembers = members
      .filter((m) => m.status === 'Active' && (freqMap[m.id] || 0) >= minFreq)
      .sort((a, b) => (freqMap[b.id] || 0) - (freqMap[a.id] || 0));

    if (habitualMembers.length === 0) {
      habitualMembers = members
        .filter((m) => m.status === 'Active' && (freqMap[m.id] || 0) >= 1)
        .sort((a, b) => (freqMap[b.id] || 0) - (freqMap[a.id] || 0));
    }
    // Chưa có lịch sử buổi đánh nào (máy mới) -> gợi ý toàn bộ thành viên đang đánh
    if (habitualMembers.length === 0 && windowSize === 0) {
      habitualMembers = members.filter((m) => m.status === 'Active');
    }

    return {
      windowCount: windowSize,
      freqMap,
      buildParticipants: (startTime = '18:00', endTime = '21:00') => habitualMembers.map((m) => ({
        memberId: m.id,
        inputMode: 'DIRECT',
        startTime,
        endTime,
        hours: 3,
        personalShuttles: 0,
        drinkWater: waterHabitMap[m.id] !== undefined ? waterHabitMap[m.id] : true,
        waterQty: 1,
        customAdjustment: 0,
        habitCount: freqMap[m.id] || 0,
        note: `Thói quen: ${freqMap[m.id] || 0}/${windowSize} buổi gần nhất`
      }))
    };
  }, [sessions, members]);

  // ==========================================
  // MẪU BUỔI ĐÁNH (NHẬP THỦ CÔNG, LƯU LẠI DÙNG CHO CÁC BUỔI SAU)
  // ==========================================
  const blankTemplate = () => ({
    id: uid('T'),
    name: '',
    startTime: '',
    endTime: '',
    courtCount: '',
    durationHours: '',
    courtPricePerHour: '',
    extraCourts: [],
    customCourtTotal: null,
    courtAllocationMethod: 'BY_HOURS',
    shuttleTypes: [{ id: uid('ST'), name: '', quantity: '', unitPrice: '' }],
    sharedShuttleMethod: 'BY_HOURS',
    enablePersonalShuttles: false,
    waterItems: [{ id: uid('WI'), name: '', quantity: '', unitPrice: '' }],
    waterAllocationMethod: 'EQUAL_DRINKERS',
    otherExpenses: [],
    participants: [],
    notes: ''
  });

  const openNewTemplate = () => {
    setTemplateDraft({ ...blankTemplate(), isNew: true });
    setActiveTab('overview');
    window.scrollTo({ top: 0 });
  };

  const openEditTemplate = (tpl) => {
    setTemplateDraft(JSON.parse(JSON.stringify(tpl)));
    setActiveTab('overview');
    window.scrollTo({ top: 0 });
  };

  const saveTemplateDraft = () => {
    if (!templateDraft) return;
    const { isNew, ...draft } = templateDraft;
    const name = String(draft.name || '').trim() || `Mẫu ${templates.length + (isNew ? 1 : 0)}`;
    const saved = { ...draft, name, updatedAt: new Date().toISOString() };
    setTemplates((prev) => (prev.some((t) => t.id === saved.id) ? prev.map((t) => (t.id === saved.id ? saved : t)) : [...prev, saved]));
    setTemplateDraft(null);
    window.scrollTo({ top: 0 });
    showToast(`Đã lưu mẫu "${name}"!`);
  };

  const cancelTemplateDraft = () => {
    askConfirm('Thoát mà không lưu các thay đổi của mẫu này?', () => {
      setTemplateDraft(null);
      window.scrollTo({ top: 0 });
    }, { confirmLabel: 'Thoát', danger: true });
  };

  const deleteTemplate = (tpl) => {
    askConfirm(`Xoá mẫu "${tpl.name}"? Các buổi đã tạo từ mẫu này không bị ảnh hưởng.`, () => {
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
      showToast('Đã xoá mẫu.');
    }, { confirmLabel: 'Xoá', danger: true });
  };

  // Tạo buổi đánh (Nháp) từ mẫu: sao chép toàn bộ cấu hình + danh sách người, ngày = hôm nay
  const createSessionFromTemplate = (tpl) => {
    const now = new Date();
    const usable = new Set(members.filter((m) => m.status !== 'Archived').map((m) => m.id));
    const fresh = (list, prefix) => (list || []).map((x) => ({ ...x, id: uid(prefix) }));
    // eslint-disable-next-line no-unused-vars
    const { id, name, updatedAt, isNew, ...cfg } = tpl;
    const participants = (cfg.participants || [])
      .filter((p) => usable.has(p.memberId))
      .map((p) => ({ ...p, customAdjustment: 0 }));
    const skipped = (cfg.participants || []).length - participants.length;
    const newSess = {
      ...JSON.parse(JSON.stringify(cfg)),
      id: uid('S'),
      date: todayLocal(now),
      title: `${name || 'Buổi đánh'} – ${now.toLocaleDateString('vi-VN')}`,
      extraCourts: fresh(cfg.extraCourts, 'EC'),
      shuttleTypes: fresh(cfg.shuttleTypes, 'ST'),
      waterItems: fresh(cfg.waterItems, 'WI'),
      otherExpenses: fresh(cfg.otherExpenses, 'OE'),
      participants,
      status: 'Draft',
      notes: cfg.notes || '',
      editHistory: [{ timestamp: nowStamp(), action: `Tạo buổi từ mẫu "${name}"` }]
    };
    setSessions((prev) => [newSess, ...prev]);
    openSession(newSess.id);
    showToast(`Đã tạo buổi từ mẫu "${name}" (${participants.length} người)${skipped > 0 ? ` – bỏ qua ${skipped} TV đã lưu trữ` : ''}`);
  };

  // Loại cầu mặc định của buổi mới: giữ tên + giá các loại cầu của buổi gần nhất (số quả nhập lại)
  const latestSession = () => [...sessions].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  const defaultShuttleTypes = () => {
    const latest = latestSession();
    const prevTypes = latest ? getShuttleTypes(latest).filter((t) => toNum(t.unitPrice) > 0) : [];
    if (prevTypes.length === 0) return [{ id: uid('ST'), name: 'Cầu', unitPrice: 24000, quantity: 20 }];
    return prevTypes.map((t, i) => ({ id: uid('ST'), name: t.name || '', unitPrice: toNum(t.unitPrice), quantity: i === 0 ? 20 : 0 }));
  };

  // Nước / phụ phí của buổi mới: giữ loại + đơn giá của buổi gần nhất, số lượng để 0 (nhập theo thực tế)
  const defaultWaterItems = () => {
    const latest = latestSession();
    const prev = latest ? getWaterItems(latest).filter((w) => toNum(w.unitPrice) > 0) : [];
    if (prev.length === 0) return [{ id: uid('WI'), name: 'Nước suối', quantity: 0, unitPrice: 10000 }];
    return prev.map((w) => ({ id: uid('WI'), name: w.name || '', quantity: 0, unitPrice: toNum(w.unitPrice) }));
  };
  const defaultOtherExpenses = () => {
    const latest = latestSession();
    return (latest?.otherExpenses || [])
      .filter((e) => toNum(e.unitPrice) > 0)
      .map((e) => ({ id: uid('OE'), name: e.name || '', quantity: 0, unitPrice: toNum(e.unitPrice), amount: 0, method: e.method === 'BY_HOURS' ? 'BY_HOURS' : 'EQUAL' }));
  };

  const handleCreateSmartSession = () => {
    const newId = uid('S');
    const participants = smartHabit.buildParticipants();
    const now = new Date();
    const newSess = {
      id: newId,
      date: todayLocal(now),
      title: `Buổi đánh ngày ${now.toLocaleDateString('vi-VN')}`,
      startTime: '18:00',
      endTime: '21:00',
      courtCount: 3,
      durationHours: 3,
      courtPricePerHour: 100000,
      extraCourts: [],
      customCourtTotal: null,
      courtAllocationMethod: 'BY_HOURS',
      shuttleTypes: defaultShuttleTypes(),
      sharedShuttleMethod: 'BY_HOURS',
      enablePersonalShuttles: false,
      waterItems: defaultWaterItems(),
      waterAllocationMethod: 'EQUAL_DRINKERS',
      otherExpenses: defaultOtherExpenses(),
      status: 'Draft',
      notes: `Smart Session: Tự động lọc ${participants.length} thành viên dựa trên thói quen ${smartHabit.windowCount} buổi gần nhất (Mặc định 3 giờ).`,
      editHistory: [
        { timestamp: nowStamp(), action: `Smart tạo buổi đánh từ thói quen ${smartHabit.windowCount} buổi gần nhất` }
      ],
      participants
    };
    setSessions((prev) => [newSess, ...prev]);
    openSession(newId);
    showToast(`Smart tạo buổi: Đã thêm ${participants.length} TV quen thuộc (Mặc định 3 giờ)!`);
  };

  // ==========================================
  // MASTER FINANCIAL & LEDGER AGGREGATION
  // ==========================================
  const clubAnalytics = useMemo(
    () => computeClubAnalytics({ members, sessions, events, payments, inventoryPurchases, ledgerAdjustments }),
    [members, sessions, events, payments, inventoryPurchases, ledgerAdjustments]
  );

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => String(b.date).localeCompare(String(a.date))),
    [sessions]
  );

  // ==========================================
  // EXPORT CSV & BACKUP HANDLERS
  // ==========================================
  const handleExportCSV = () => {
    const headers = 'ID,HoTen,BietDanh,TrangThai,SoBuoi,TongGio,TongCau,PhaiDong,DaDong,CongNoHienTai';
    const rows = Object.values(clubAnalytics.memberLedgers).map((m) =>
      [m.id, m.fullName, m.nickname, m.status, m.sessionsCount, m.totalHours, m.totalShuttles, m.totalIncurred, m.totalPaid, m.balance]
        .map(csvCell).join(',')
    );
    const csvContent = '﻿' + [headers, ...rows].join('\n');
    downloadBlob(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), `BadmintonClub_Report_${todayLocal()}.csv`);
    showToast('Đã xuất file báo cáo CSV thành công!');
  };

  const handleDownloadBackup = () => {
    const data = {
      app: 'badminton-club-manager',
      schemaVersion: SCHEMA_VERSION, // dùng để migrate khi khôi phục ở phiên bản app sau này
      exportedAt: new Date().toISOString(),
      members, sessions, templates, events, payments, inventoryPurchases, ledgerAdjustments
    };
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `BCM_FullBackup_${todayLocal()}.json`);
    showToast('Đã tải xuống bản sao lưu toàn bộ dữ liệu!');
  };

  const applyData = (data) => {
    setMembers(data.members);
    setSessions(data.sessions);
    setTemplates(data.templates || []);
    setTemplateDraft(null);
    setEvents(data.events);
    setPayments(data.payments);
    setInventoryPurchases(data.inventoryPurchases);
    setLedgerAdjustments(data.ledgerAdjustments);
    setSelectedSessionId(null);
    setSelectedMemberId(null);
    setEditingMemberInSession(null);
  };

  const handleRestoreBackup = (e) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const migrated = migrateData(JSON.parse(event.target.result));
        if (!migrated) {
          showToast('File sao lưu không hợp lệ!', 'error');
          return;
        }
        const parsed = migrated.data;
        const newerNote = migrated.newer ? ' ⚠️ File được tạo bởi phiên bản app MỚI HƠN – một số dữ liệu có thể không hiển thị.' : '';
        askConfirm(
          `Khôi phục sẽ GHI ĐÈ toàn bộ dữ liệu hiện tại bằng ${parsed.members.length} thành viên, ${parsed.sessions.length} buổi đánh, ${parsed.payments.length} thanh toán. Tiếp tục?${newerNote}`,
          () => {
            applyData(parsed);
            setModalType(null);
            showToast('Khôi phục dữ liệu thành công!');
          },
          { confirmLabel: 'Khôi phục', danger: true }
        );
      } catch {
        showToast('Lỗi đọc file Backup!', 'error');
      } finally {
        input.value = ''; // cho phép chọn lại cùng một file
      }
    };
    reader.onerror = () => { showToast('Lỗi đọc file Backup!', 'error'); input.value = ''; };
    reader.readAsText(file);
  };

  // Xoá toàn bộ buổi đánh + tiền đã thu theo buổi (tuỳ chọn: xoá luôn mọi khoản thu khác)
  const openPurgeSessions = () => {
    setPurgeAllPayments(false);
    setModalType('PURGE_SESSIONS');
  };

  const handlePurgeSessions = () => {
    const r = purgeSessions({ sessions, payments }, { allPayments: purgeAllPayments });
    setSessions(r.sessions);
    setPayments(r.payments);
    setSelectedSessionId(null);
    setChiSessionId(null);
    setEditingMemberInSession(null);
    setModalType(null);
    showToast(`Đã xoá ${r.removedSessions} buổi đánh và ${r.removedPayments} khoản thu (${formatVND(r.removedAmount)}).`);
  };

  const handleResetSample = () => {
    askConfirm('Xoá TOÀN BỘ buổi đánh, khoản thu, sự kiện, kho cầu và đưa danh sách thành viên về 20 người ban đầu? Hãy tải Backup trước!', () => {
      applyData(starterData());
      setModalType(null);
      showToast('Đã xoá dữ liệu – bắt đầu lại từ danh sách thành viên ban đầu.');
    }, { confirmLabel: 'Xoá hết', danger: true });
  };

  // ==========================================
  // MODAL OPENERS (đảm bảo form luôn trỏ tới dữ liệu hợp lệ)
  // ==========================================
  const openPaymentModal = (memberId = null, amount = null) => {
    const validId = members.some((m) => m.id === memberId) ? memberId
      : members.some((m) => m.id === newPaymentForm.memberId) ? newPaymentForm.memberId
      : (members.find((m) => m.status === 'Active') || members[0])?.id || '';
    setNewPaymentForm((f) => ({
      ...f,
      memberId: validId,
      amount: amount != null ? String(amount) : f.amount,
      date: todayLocal()
    }));
    setModalType('NEW_PAYMENT');
  };

  const openEventModal = () => {
    setNewEventForm((f) => ({ ...f, date: todayLocal(), participantIds: members.filter((m) => m.status === 'Active').map((m) => m.id) }));
    setModalType('NEW_EVENT');
  };

  const deletePayment = (pay) => {
    const mem = members.find((m) => m.id === pay.memberId);
    askConfirm(`Xoá khoản thu ${formatVND(pay.amount)} của ${mem?.fullName || pay.memberId} (${pay.date})? Công nợ sẽ được tính lại.`, () => {
      setPayments((prev) => prev.filter((p) => p.id !== pay.id));
      showToast('Đã xoá khoản thu.');
    }, { confirmLabel: 'Xoá', danger: true });
  };

  const deleteEvent = (ev) => {
    askConfirm(`Xoá sự kiện "${ev.name}"? Phần chia tiền của các thành viên sẽ bị huỷ.`, () => {
      setEvents((prev) => prev.filter((e) => e.id !== ev.id));
      showToast('Đã xoá sự kiện.');
    }, { confirmLabel: 'Xoá', danger: true });
  };

  const deleteInventory = (inv) => {
    askConfirm(`Xoá lô nhập kho "${inv.itemName}" (${inv.quantity} quả)?`, () => {
      setInventoryPurchases((prev) => prev.filter((i) => i.id !== inv.id));
      showToast('Đã xoá lô nhập kho.');
    }, { confirmLabel: 'Xoá', danger: true });
  };

  // ==========================================
  // DANH SÁCH CHI ĐÁNH CẦU (THU TIỀN THEO TỪNG BUỔI)
  // ==========================================
  // Trạng thái từng người trong 1 buổi:
  //  PAID    – đã có khoản thu gắn với buổi này đủ số tiền
  //  PREPAID – tổng đã đóng >= tổng phải đóng (đóng trước/dư) -> tự trừ, không cần thu thêm
  //  PARTIAL – đã thu một phần cho buổi này
  //  UNPAID  – chưa thu
  // Số tiền cần thu = min(phần còn thiếu của buổi, công nợ tổng) để không tạo số dư ảo.
  const buildChiRows = (s) => {
    const calc = clubAnalytics.sessionCalculations[s.id];
    const paidMap = {};
    payments.forEach((p) => {
      if (p.sessionId === s.id) paidMap[p.memberId] = (paidMap[p.memberId] || 0) + toNum(p.amount);
    });
    const memberOf = (id) => members.find((m) => m.id === id);
    const nameCount = {};
    calc.memberBreakdowns.forEach((b) => {
      const n = memberOf(b.memberId)?.fullName;
      if (n) nameCount[n] = (nameCount[n] || 0) + 1;
    });
    return calc.memberBreakdowns.map((b) => {
      const mem = memberOf(b.memberId);
      const ledger = clubAnalytics.memberLedgers[b.memberId];
      const paid = paidMap[b.memberId] || 0;
      const remaining = Math.max(0, b.totalFee - paid);
      const toCollect = Math.min(remaining, ledger ? ledger.debtAmount : remaining);
      let status;
      if (remaining === 0) status = 'PAID';
      else if (s.status !== 'Draft' && toCollect === 0) status = 'PREPAID';
      else status = paid > 0 ? 'PARTIAL' : 'UNPAID';
      // Trùng tên (VD 2 bạn "Bin") -> dùng biệt danh để phân biệt
      const name = mem ? (nameCount[mem.fullName] > 1 && mem.nickname ? mem.nickname : mem.fullName) : b.memberId;
      return { memberId: b.memberId, name, fee: b.totalFee, paid, remaining, toCollect, status };
    });
  };

  const collectSessionFee = (s, rows) => {
    if (s.status === 'Draft') {
      showToast('Buổi đang là Nháp – hãy Xác nhận buổi đánh trước khi thu tiền!', 'error');
      return;
    }
    const due = rows.filter((r) => (r.status === 'UNPAID' || r.status === 'PARTIAL') && r.toCollect > 0);
    if (due.length === 0) return;
    const date = todayLocal();
    const newPays = due.map((r) => ({
      id: uid('P'),
      memberId: r.memberId,
      sessionId: s.id,
      date,
      amount: r.toCollect,
      method: chiMethod,
      type: 'SessionPayment',
      note: `Thu tiền buổi ${s.date}`
    }));
    setPayments((prev) => [...newPays, ...prev]);
    const total = due.reduce((a, r) => a + r.toCollect, 0);
    showToast(due.length === 1 ? `Đã thu ${formatVND(total)} từ ${due[0].name}` : `Đã thu ${formatVND(total)} từ ${due.length} người`);
  };

  const undoSessionCollect = (s, row) => {
    askConfirm(`Huỷ ghi nhận đã thu ${formatVND(row.paid)} của ${row.name} cho buổi ${s.date}?`, () => {
      setPayments((prev) => prev.filter((p) => !(p.sessionId === s.id && p.memberId === row.memberId)));
      showToast(`Đã huỷ khoản thu của ${row.name}`);
    }, { confirmLabel: 'Huỷ khoản thu', danger: true });
  };

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback cho http (không phải secure context) – VD mở qua IP LAN trên iPhone
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  };

  // ==========================================
  // SUB-COMPONENTS FOR EACH TAB
  // ==========================================
  const card = 'rounded-3xl bg-white dark:bg-[#1C1C1E] shadow-sm border border-slate-100 dark:border-slate-800';
  const numInputCls = 'w-full rounded-xl bg-white dark:bg-slate-700 px-2.5 py-2 text-base font-bold border border-slate-200/70 dark:border-slate-600 focus:outline-none focus:border-[#4772FA] disabled:opacity-60';

  const statusBadge = (status) => (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
      status === 'Closed' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
        : status === 'Confirmed' ? 'bg-blue-500/15 text-[#4772FA]'
        : 'bg-amber-500/15 text-amber-600'
    }`}>
      {STATUS_LABEL[status] || status}
    </span>
  );

  // 1. TAB OVERVIEW
  const renderOverviewTab = () => {
    if (templateDraft) return renderSessionEditor(templateDraft, { isTemplate: true });
    const recentSessions = sortedSessions.slice(0, 3);

    // Danh sách chi: mặc định buổi gần nhất đã xác nhận/khóa sổ
    const chiSession = sessions.find((s) => s.id === chiSessionId)
      || sortedSessions.find((s) => s.status !== 'Draft')
      || sortedSessions[0];
    const chiRows = chiSession ? buildChiRows(chiSession) : [];
    const isDue = (r) => r.status === 'UNPAID' || r.status === 'PARTIAL';
    const dueRows = chiRows.filter(isDue);
    const dueTotal = dueRows.reduce((a, r) => a + r.toCollect, 0);
    const doneCount = chiRows.length - dueRows.length;
    const chiTotal = chiRows.reduce((a, r) => a + r.fee, 0);
    const visibleRows = chiFilter === 'UNPAID' ? dueRows : chiRows;
    const gridRows = Math.max(1, Math.ceil(visibleRows.length / 4));
    const isChiDraft = chiSession?.status === 'Draft';
    const fmtShort = (n) => Math.round(toNum(n)).toLocaleString('vi-VN');
    const fmtDate = (d) => (d && d.length === 10 ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

    const handleCopyChi = async () => {
      if (!chiSession) return;
      const lines = [
        `Chi đánh cầu ${fmtDate(chiSession.date)} – ${chiSession.title}`,
        `Tổng: ${formatVND(chiTotal)} • ${chiRows.length} người`,
        ...chiRows.map((r, i) => `${i + 1}. ${r.name} ${fmtShort(r.fee)}${r.status === 'PAID' ? ' (đã đóng)' : r.status === 'PREPAID' ? ' (trừ tiền đóng trước)' : ''}`),
        `Còn thu: ${formatVND(dueTotal)}`
      ];
      const ok = await copyText(lines.join('\n'));
      showToast(ok ? 'Đã sao chép danh sách chi – dán vào nhóm Zalo/Messenger!' : 'Không sao chép được trên trình duyệt này', ok ? 'success' : 'error');
    };

    return (
      <div className="space-y-5 pb-28">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#4772FA] via-[#3B62E0] to-[#2848B8] p-6 text-white shadow-lg shadow-[#4772FA]/25">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-xs font-medium uppercase tracking-wider text-blue-100">Số dư Quỹ Thực Tế (Tiền mặt + Bank)</span>
              <h2 className={`mt-1 text-3xl font-extrabold tracking-tight ${clubAnalytics.actualFundBalance < 0 ? 'text-amber-200' : ''}`}>
                {formatVND(clubAnalytics.actualFundBalance)}
              </h2>
            </div>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-md">
              <Wallet className="h-6 w-6 text-white" />
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/15 pt-4 text-xs">
            <div>
              <span className="text-blue-100 block">Tổng thực thu (Đã đóng)</span>
              <span className="font-bold text-sm text-emerald-300">{clubAnalytics.totalCashIn > 0 ? "+" : ""}{formatVND(clubAnalytics.totalCashIn)}</span>
            </div>
            <div>
              <span className="text-blue-100 block">Tổng thực chi (Sân/Cầu/Nước/Tiệc)</span>
              <span className="font-bold text-sm text-amber-200">{clubAnalytics.totalActualCashOut > 0 ? "-" : ""}{formatVND(clubAnalytics.totalActualCashOut)}</span>
            </div>
          </div>

          {/* Chi tiết thực chi – cộng 4 dòng = Tổng thực chi, để đối chiếu từng khoản */}
          {clubAnalytics.totalActualCashOut > 0 && (
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-blue-100">
              {[
                ['Sân', clubAnalytics.totalCourtSpent],
                ['Cầu', clubAnalytics.totalShuttleSpent],
                ['Nước & phụ phí', clubAnalytics.totalWaterSpent + clubAnalytics.totalOtherSessionSpent],
                ['Tiệc & sự kiện', clubAnalytics.totalEventActualSpent]
              ].map(([label, amount]) => (
                <div key={label} className="flex justify-between gap-2">
                  <span>{label}</span>
                  <span className="font-semibold text-white">{formatVND(amount)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-black/20 px-3.5 py-2 text-xs">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4 text-amber-300 shrink-0" />
              Công nợ chưa thu ({clubAnalytics.debtorsCount} người):
            </span>
            <span className="font-bold text-amber-300">{formatVND(clubAnalytics.totalReceivable)}</span>
          </div>
        </div>

        <div>
          <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Thao tác nhanh</h3>
          <div className="grid grid-cols-4 gap-2">
            {[
              { label: 'Smart Tạo buổi', icon: Sparkles, cls: 'bg-[#4772FA]/10 text-[#4772FA]', onClick: handleCreateSmartSession },
              { label: 'Tạo mẫu', icon: LayoutTemplate, cls: 'bg-violet-500/10 text-violet-600', onClick: openNewTemplate },
              { label: 'Thu tiền / Quỹ', icon: DollarSign, cls: 'bg-emerald-500/10 text-emerald-600', onClick: () => openPaymentModal() },
              { label: 'Thêm TV', icon: Users, cls: 'bg-amber-500/10 text-amber-600', onClick: () => setModalType('NEW_MEMBER') }
            ].map(({ label, icon: Icon, cls, onClick }) => (
              <button
                key={label}
                onClick={onClick}
                className="flex flex-col items-center justify-center rounded-2xl bg-white dark:bg-[#1C1C1E] p-3 shadow-sm border border-slate-100 dark:border-slate-800 active:scale-95 transition"
              >
                <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${cls}`}>
                  <Icon className="h-5 w-5" />
                </div>
                <span className="mt-1.5 text-[11px] font-semibold text-center leading-tight">{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Mẫu buổi đánh */}
        <div className={`${card} p-4`}>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <LayoutTemplate className="h-4 w-4 text-violet-600" /> Mẫu buổi đánh ({templates.length})
            </h3>
            <button onClick={openNewTemplate} className="flex items-center gap-1 rounded-xl bg-violet-500/10 px-2.5 py-1.5 text-[11px] font-bold text-violet-600 active:scale-95">
              <Plus className="h-3.5 w-3.5" /> Tạo mẫu
            </button>
          </div>
          {templates.length === 0 ? (
            <p className="text-[11px] text-slate-400">Chưa có mẫu. Bấm “Tạo mẫu” để tự nhập sân, cầu, nước, người tham gia & giờ đánh rồi lưu lại dùng cho các buổi sau.</p>
          ) : (
            <div className="space-y-2">
              {templates.map((tpl) => {
                const tc = calculateSessionAllocation(tpl);
                return (
                  <div key={tpl.id} className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 border border-slate-200/60 dark:border-slate-700/60">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm truncate">{tpl.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {(tpl.participants || []).length} người • {toNum(tpl.courtCount)} sân × {toNum(tpl.durationHours)}h
                          {tpl.startTime ? ` • ${tpl.startTime}${tpl.endTime ? `–${tpl.endTime}` : ''}` : ''} • {tc.totalShuttlesUsed} quả cầu
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-extrabold text-violet-600">{formatVND(tc.grandTotalExpense)}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        onClick={() => createSessionFromTemplate(tpl)}
                        className="flex-1 flex items-center justify-center gap-1 rounded-xl bg-[#4772FA] py-1.5 text-[11px] font-bold text-white active:scale-95"
                      >
                        <Plus className="h-3.5 w-3.5" /> Tạo buổi từ mẫu
                      </button>
                      <button onClick={() => openEditTemplate(tpl)} className="rounded-xl bg-slate-200/70 dark:bg-slate-700 p-2 text-slate-600 dark:text-slate-300" title="Sửa mẫu">
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => deleteTemplate(tpl)} className="rounded-xl bg-rose-500/10 p-2 text-rose-500" title="Xoá mẫu">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] p-4 shadow-sm border border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
              <span>Tồn kho cầu</span>
              <Package className="h-4 w-4 text-[#4772FA]" />
            </div>
            {clubAnalytics.totalShuttlesBought === 0 ? (
              <>
                <div className="mt-1.5 text-xl font-bold">
                  {clubAnalytics.totalShuttlesConsumed} <span className="text-xs font-normal text-slate-400">quả đã dùng</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">Chưa nhập kho – tiền cầu tính chi theo từng buổi</div>
              </>
            ) : (
              <>
                <div className={`mt-1.5 text-xl font-bold ${clubAnalytics.remainingShuttlesInStock < 0 ? 'text-rose-500' : ''}`}>
                  {clubAnalytics.remainingShuttlesInStock} <span className="text-xs font-normal text-slate-400">quả</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  Đã mua: {clubAnalytics.totalShuttlesBought} • Đã dùng: {clubAnalytics.totalShuttlesConsumed}
                </div>
                {clubAnalytics.remainingShuttlesInStock < 0 && (
                  <div className="mt-1 text-[10px] font-semibold text-rose-500">Dùng vượt kho – phần thiếu đã tính chi theo giá từng buổi</div>
                )}
              </>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] p-4 shadow-sm border border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
              <span>Thành viên Active</span>
              <Users className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-1.5 text-xl font-bold">
              {members.filter((m) => m.status === 'Active').length} <span className="text-xs font-normal text-slate-400">/ {members.length} TV</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {members.filter((m) => m.status === 'Archived').length} lưu trữ • {members.filter((m) => m.status === 'Inactive').length} tạm nghỉ
            </div>
          </div>
        </div>

        {/* DANH SÁCH CHI ĐÁNH CẦU – lọc theo từng buổi, 4 cột xếp từ trên xuống, chạm để thu */}
        <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <ClipboardList className="h-4 w-4 text-[#4772FA]" />
              Danh sách chi đánh cầu
            </h3>
            <button
              disabled={!chiSession || isChiDraft || dueRows.length === 0}
              onClick={() => askConfirm(
                `Thu tất cả ${formatVND(dueTotal)} từ ${dueRows.length} người chưa đóng của buổi ${fmtDate(chiSession.date)} (${chiMethod === 'Cash' ? 'Tiền mặt' : 'Chuyển khoản'})?`,
                () => collectSessionFee(chiSession, dueRows),
                { confirmLabel: 'Thu tất cả' }
              )}
              className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm active:scale-95 disabled:bg-slate-300 dark:disabled:bg-slate-700"
            >
              Thu tất cả{dueRows.length > 0 ? ` (${dueRows.length})` : ''}
            </button>
          </div>

          {!chiSession ? (
            <p className="text-xs text-slate-400 py-3 text-center">Chưa có buổi đánh nào.</p>
          ) : (
            <div className="space-y-2.5">
              <select
                value={chiSession.id}
                onChange={(e) => { setChiSessionId(e.target.value); setChiFilter('ALL'); }}
                className="w-full rounded-xl bg-slate-50 dark:bg-slate-800 px-3 py-2 font-semibold border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-[#4772FA]"
              >
                {sortedSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fmtDate(s.date)} • {s.title}{s.status === 'Draft' ? ' (Nháp)' : ''}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2">
                  <span className="text-slate-400 block">Tổng chi ({chiRows.length} người)</span>
                  <b className="text-[#4772FA]">{fmtShort(chiTotal)}</b>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2">
                  <span className="text-slate-400 block">Đã đóng</span>
                  <b className="text-emerald-600">{doneCount}/{chiRows.length} người</b>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2">
                  <span className="text-slate-400 block">Còn phải thu</span>
                  <b className={dueTotal > 0 ? 'text-rose-500' : 'text-emerald-600'}>{fmtShort(dueTotal)}</b>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] font-bold">
                {[['ALL', `Tất cả (${chiRows.length})`], ['UNPAID', `Chưa đóng (${dueRows.length})`]].map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setChiFilter(key)}
                    className={`rounded-lg px-2.5 py-1 ${chiFilter === key ? 'bg-[#4772FA] text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  onClick={() => setChiMethod((m) => (m === 'Cash' ? 'Bank Transfer' : 'Cash'))}
                  className="ml-auto rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-slate-600 dark:text-slate-300"
                  title="Phương thức ghi nhận khi thu"
                >
                  {chiMethod === 'Cash' ? 'Tiền mặt' : 'Chuyển khoản'}
                </button>
                <button
                  onClick={handleCopyChi}
                  className="rounded-lg bg-slate-100 dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300"
                  title="Sao chép danh sách chi"
                  aria-label="Sao chép danh sách chi"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>

              {isChiDraft && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                  Buổi đang là <b>Nháp</b> – số tiền là dự kiến. <button className="underline font-bold" onClick={() => openSession(chiSession.id)}>Mở buổi để Xác nhận</button> rồi mới thu tiền.
                </div>
              )}

              {visibleRows.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center">
                  {chiRows.length === 0 ? 'Buổi này chưa có thành viên.' : 'Tuyệt vời! Mọi người đã đóng đủ tiền buổi này.'}
                </p>
              ) : (
                <div
                  className="grid gap-1.5"
                  style={{
                    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                    gridTemplateRows: `repeat(${gridRows}, auto)`,
                    gridAutoFlow: 'column'
                  }}
                >
                  {visibleRows.map((r) => {
                    const cls = r.status === 'PAID'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                      : r.status === 'PREPAID'
                        ? 'bg-[#4772FA]/5 border-[#4772FA]/25 text-[#4772FA]'
                        : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700';
                    const sub = r.status === 'PREPAID' ? 'trừ tiền trước'
                      : r.status === 'PAID' ? 'đã đóng'
                      : r.toCollect < r.remaining || r.status === 'PARTIAL' ? `còn ${fmtShort(r.toCollect)}`
                      : 'chạm để thu';
                    return (
                      <button
                        key={r.memberId}
                        onClick={() => {
                          if (r.status === 'PAID' && r.paid > 0) undoSessionCollect(chiSession, r);
                          else if (r.status === 'PREPAID') showToast(`${r.name} đã đóng trước – tự trừ vào số dư, không cần thu thêm.`);
                          else if (isDue(r)) collectSessionFee(chiSession, [r]);
                        }}
                        className={`min-w-0 rounded-xl border px-1.5 py-1.5 text-left active:scale-95 transition ${cls}`}
                        title={`${r.name}: ${formatVND(r.fee)}`}
                      >
                        <div className="flex items-center gap-0.5 text-[11px] font-semibold leading-tight">
                          <span className="truncate">{r.name}</span>
                          {r.status === 'PAID' && <Check className="h-3 w-3 shrink-0" />}
                        </div>
                        <div className={`text-[12px] font-extrabold tabular-nums leading-tight ${isDue(r) ? 'text-[#1C1C1E] dark:text-white' : ''} ${r.status === 'PAID' ? 'line-through decoration-1 opacity-70' : ''}`}>
                          {fmtShort(r.fee)}
                        </div>
                        <div className={`text-[9px] leading-tight truncate ${isDue(r) ? 'text-rose-500' : 'opacity-80'}`}>{sub}</div>
                      </button>
                    );
                  })}
                </div>
              )}

              <p className="text-[10px] text-slate-400">
                Chạm vào tên để ghi nhận đã thu • Chạm lại người đã đóng để huỷ • Xanh dương: đã đóng trước, tự trừ số dư.
              </p>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <Calendar className="h-4 w-4 text-[#4772FA]" />
              Buổi đánh gần đây
            </h3>
            <button onClick={() => goTab('sessions')} className="text-xs font-semibold text-[#4772FA]">
              Tất cả ({sessions.length})
            </button>
          </div>
          <div className="space-y-2.5">
            {recentSessions.length === 0 && <p className="text-xs text-slate-400 text-center py-3">Chưa có buổi đánh nào.</p>}
            {recentSessions.map((s) => {
              const calc = clubAnalytics.sessionCalculations[s.id];
              return (
                <div
                  key={s.id}
                  onClick={() => openSession(s.id)}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 cursor-pointer active:scale-[0.99] transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm">{s.date}</span>
                      {statusBadge(s.status)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {s.courtCount} sân • {s.participants.length} người • {calc.totalHours} giờ người • {calc.totalShuttlesUsed} quả cầu
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-sm text-[#4772FA]">{formatVND(calc.grandTotalExpense)}</div>
                    <ChevronRight className="h-4 w-4 text-slate-400 inline" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // 2. TAB SESSIONS
  // Màn hình chỉnh buổi đánh – dùng chung cho buổi đánh thật và mẫu buổi đánh (isTemplate)
  const renderSessionEditor = (activeSession, { isTemplate = false } = {}) => {
    {
      const calc = isTemplate ? calculateSessionAllocation(activeSession) : clubAnalytics.sessionCalculations[activeSession.id];
      const isClosed = !isTemplate && activeSession.status === 'Closed';
      const isDraft = !isTemplate && activeSession.status === 'Draft';
      const extraCourts = activeSession.extraCourts || [];
      const otherExpenses = activeSession.otherExpenses || [];

      // Luôn cập nhật dựa trên state mới nhất (prev) thay vì bản chụp activeSession của lần render
      const updateActiveSession = (updater, auditNote = null) => {
        if (isTemplate) {
          setTemplateDraft((prev) => (prev ? (typeof updater === 'function' ? updater(prev) : { ...prev, ...updater }) : prev));
          return;
        }
        if (isClosed) {
          showToast('Buổi đánh đã khóa sổ! Hãy bấm Mở khóa trước khi chỉnh sửa.', 'error');
          return;
        }
        setSessions((prev) => prev.map((s) => {
          if (s.id !== activeSession.id) return s;
          const updated = typeof updater === 'function' ? updater(s) : { ...s, ...updater };
          if (auditNote) {
            updated.editHistory = [{ timestamp: nowStamp(), action: auditNote }, ...(s.editHistory || [])];
          }
          return updated;
        }));
      };

      const updateParticipant = (memberId, fn) => updateActiveSession((s) => ({
        ...s,
        participants: s.participants.map((p) => (p.memberId === memberId ? fn(p) : p))
      }));

      const shuttleTypes = getShuttleTypes(activeSession);
      // Cập nhật 1 loại cầu (tự chuyển buổi dữ liệu cũ 1 giá sang dạng nhiều loại)
      const updateShuttleType = (typeId, field, value) => updateActiveSession((s) => ({
        ...s,
        shuttleTypes: getShuttleTypes(s).map((item) => (item.id === typeId ? { ...item, [field]: value } : item))
      }));

      const waterItems = getWaterItems(activeSession);
      const updateWaterItem = (id, field, value) => updateActiveSession((s) => ({
        ...s,
        waterItems: getWaterItems(s).map((item) => (item.id === id ? { ...item, [field]: value } : item))
      }));
      // Phụ phí: giữ amount = số lượng × đơn giá để dữ liệu luôn khớp
      const updateOtherExpense = (id, field, value) => updateActiveSession((s) => ({
        ...s,
        otherExpenses: (s.otherExpenses || []).map((item) => {
          if (item.id !== id) return item;
          const isLegacy = item.unitPrice === undefined || item.unitPrice === null;
          const next = { ...(isLegacy ? { ...item, quantity: 1, unitPrice: toNum(item.amount) } : item), [field]: value };
          next.amount = toNum(next.quantity) * toNum(next.unitPrice);
          return next;
        })
      }));

      // Thẻ nhập chung cho Cầu / Nước / Phụ phí: Loại – Số lượng – Đơn giá (thành tiền tự tính)
      const renderItemCards = ({ items, costs, labels, color, onChange, onRemove, minItems = 0, extra }) => (
        <div className="space-y-2">
          {items.map((it, idx) => (
            <div key={it.id} className={`rounded-xl bg-white dark:bg-slate-700/60 p-2.5 border ${color.border} dark:border-slate-600 space-y-2`}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-500 dark:text-slate-300">{labels.title} #{idx + 1}</span>
                <span className="flex items-center gap-1">
                  <span className={`font-bold ${color.text}`}>{formatVND(costs[idx])}</span>
                  {!isClosed && items.length > minItems && (
                    <button onClick={() => onRemove(it.id)} className="text-rose-500 p-1" title={`Xoá ${labels.title.toLowerCase()} này`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <label className="text-[10px] text-slate-400 block mb-0.5">{labels.name}</label>
                  <input
                    type="text"
                    disabled={isClosed}
                    placeholder={labels.namePlaceholder}
                    value={it.name ?? ''}
                    onChange={(e) => onChange(it.id, 'name', e.target.value)}
                    className={numInputCls.replace('font-bold', 'font-semibold')}
                  />
                </div>
                {[
                  [labels.qty, 'quantity'],
                  [labels.price, 'unitPrice']
                ].map(([label, field]) => (
                  <div key={field}>
                    <label className="text-[10px] text-slate-400 block mb-0.5">{label}</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      disabled={isClosed}
                      placeholder="0"
                      value={it[field] ?? ''}
                      onChange={(e) => onChange(it.id, field, moneyInput(e.target.value))}
                      className={numInputCls}
                    />
                  </div>
                ))}
                {extra && extra(it)}
              </div>
            </div>
          ))}
        </div>
      );

      const addButton = (label, color, onClick) => (
        <button
          onClick={onClick}
          className={`w-full flex items-center justify-center gap-1.5 rounded-xl border border-dashed ${color} py-2 text-xs font-bold active:scale-[0.99] transition`}
        >
          <Plus className="h-4 w-4" /> {label}
        </button>
      );

      const updateExtraCourt = (ecId, field, value) => updateActiveSession((s) => ({
        ...s,
        extraCourts: (s.extraCourts || []).map((item) => (item.id === ecId ? { ...item, [field]: value } : item))
      }));

      const setStatus = (nextStatus, logMsg, toast) => {
        setSessions((prev) => prev.map((s) => (s.id !== activeSession.id ? s : {
          ...s,
          status: nextStatus,
          editHistory: [{ timestamp: nowStamp(), action: logMsg }, ...(s.editHistory || [])]
        })));
        showToast(toast);
      };

      const toggleLockSession = () => {
        if (isClosed) {
          askConfirm('Mở khóa buổi đánh đã chốt sổ? Hành động sẽ được ghi vào Audit Log.', () => {
            setStatus('Confirmed', 'Mở khóa buổi đánh để chỉnh sửa dữ liệu tài chính', 'Đã mở khóa buổi đánh (Đã ghi Audit Log)');
          }, { confirmLabel: 'Mở khóa' });
        } else {
          if (activeSession.participants.length === 0) {
            showToast('Buổi đánh chưa có thành viên nào – không thể khóa sổ!', 'error');
            return;
          }
          setStatus('Closed', 'Khóa sổ buổi đánh (Chốt công nợ)', 'Đã khóa sổ buổi đánh & cập nhật công nợ!');
        }
      };

      const deleteSession = () => {
        askConfirm(`Xoá buổi đánh "${activeSession.title}"? Công nợ phát sinh từ buổi này sẽ bị huỷ (các khoản đã thu vẫn giữ làm số dư của thành viên).`, () => {
          setSessions((prev) => prev.filter((s) => s.id !== activeSession.id));
          setSelectedSessionId(null);
          showToast('Đã xoá buổi đánh.');
        }, { confirmLabel: 'Xoá', danger: true });
      };

      const participantIds = new Set(activeSession.participants.map((p) => p.memberId));
      const addableMembers = members
        .filter((m) => m.status !== 'Archived' && !participantIds.has(m.id))
        .sort((a, b) => (smartHabit.freqMap[b.id] || 0) - (smartHabit.freqMap[a.id] || 0));

      return (
        <div className="space-y-4 pb-28">
          {isTemplate ? (
            <div className="flex items-center justify-between gap-2">
              <button onClick={cancelTemplateDraft} className="flex items-center gap-1 text-sm font-semibold text-[#4772FA]">
                <ChevronLeft className="h-5 w-5" /> Huỷ
              </button>
              <button
                onClick={saveTemplateDraft}
                className="flex items-center gap-1.5 rounded-xl bg-[#4772FA] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm active:scale-95"
              >
                <Check className="h-3.5 w-3.5" /> Lưu mẫu
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button
                onClick={() => { setSelectedSessionId(null); setEditingMemberInSession(null); }}
                className="flex items-center gap-1 text-sm font-semibold text-[#4772FA]"
              >
                <ChevronLeft className="h-5 w-5" /> Danh sách buổi
              </button>
              <div className="flex items-center gap-2">
                {!isClosed && (
                  <button onClick={deleteSession} className="rounded-xl bg-rose-500/10 p-2 text-rose-500" title="Xoá buổi đánh">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                {isDraft && (
                  <button
                    onClick={() => {
                      if (activeSession.participants.length === 0) {
                        showToast('Hãy thêm thành viên trước khi xác nhận!', 'error');
                        return;
                      }
                      setStatus('Confirmed', 'Xác nhận buổi đánh (Bắt đầu tính công nợ)', 'Đã xác nhận buổi đánh – công nợ đã được ghi nhận!');
                    }}
                    className="flex items-center gap-1.5 rounded-xl bg-[#4772FA] px-3 py-1.5 text-xs font-bold text-white shadow-sm"
                  >
                    <Check className="h-3.5 w-3.5" /> Xác nhận
                  </button>
                )}
                <button
                  onClick={toggleLockSession}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold shadow-sm transition text-white ${isClosed ? 'bg-amber-500' : 'bg-emerald-600'}`}
                >
                  {isClosed ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {isClosed ? 'Mở khóa sổ' : 'Khóa sổ'}
                </button>
              </div>
            </div>
          )}

          {isTemplate && (
            <div className="rounded-2xl bg-[#4772FA]/10 border border-[#4772FA]/30 px-3.5 py-2.5 text-xs text-[#4772FA]">
              {activeSession.isNew ? 'Tạo mẫu mới' : 'Sửa mẫu'}: tự nhập sân, cầu, nước, phụ phí, người tham gia và giờ đánh, rồi bấm <b>Lưu mẫu</b>. Mẫu không tính vào công nợ hay quỹ.
            </div>
          )}

          {isDraft && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              Buổi đang ở trạng thái <b>Nháp</b>: chưa tính vào công nợ, quỹ và kho cầu. Bấm <b>Xác nhận</b> khi đã chốt danh sách.
            </div>
          )}

          <div className={`${card} p-5`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  isClosed ? 'bg-emerald-500/15 text-emerald-600' : 'bg-blue-500/15 text-[#4772FA]'
                }`}>
                  {isTemplate ? <LayoutTemplate className="h-3 w-3" /> : isClosed ? <Lock className="h-3 w-3" /> : <Edit3 className="h-3 w-3" />}
                  {isTemplate ? 'MẪU BUỔI ĐÁNH' : isClosed ? 'ĐÃ KHÓA SỔ (CLOSED)' : `ĐANG MỞ CHỈNH SỬA (${STATUS_LABEL[activeSession.status]})`}
                </span>
                <input
                  type="text"
                  disabled={isClosed}
                  placeholder={isTemplate ? 'Tên mẫu (VD: Tối thứ 3 – 3 sân)' : 'Tên buổi đánh'}
                  value={isTemplate ? (activeSession.name ?? '') : activeSession.title}
                  onChange={(e) => updateActiveSession(isTemplate ? { name: e.target.value } : { title: e.target.value })}
                  className="mt-1 block w-full bg-transparent text-base font-extrabold focus:outline-none border-b border-transparent focus:border-[#4772FA]"
                />
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 mt-1">
                  {!isTemplate && (
                    <input
                      type="date"
                      disabled={isClosed}
                      value={activeSession.date}
                      onChange={(e) => updateActiveSession({ date: e.target.value })}
                      className="bg-transparent font-medium focus:outline-none"
                    />
                  )}
                  <span className="flex items-center gap-1">
                    <input
                      type="time"
                      disabled={isClosed}
                      value={activeSession.startTime || ''}
                      onChange={(e) => updateActiveSession({ startTime: e.target.value })}
                      className="bg-transparent font-medium focus:outline-none w-[6.5rem]"
                    />
                    –
                    <input
                      type="time"
                      disabled={isClosed}
                      value={activeSession.endTime || ''}
                      onChange={(e) => updateActiveSession({ endTime: e.target.value })}
                      className="bg-transparent font-medium focus:outline-none w-[6.5rem]"
                    />
                  </span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[11px] text-slate-400 block">{isTemplate ? 'Chi phí dự kiến' : 'Tổng chi phí buổi'}</span>
                <span className="text-xl font-extrabold text-[#4772FA]">{formatVND(calc.grandTotalExpense)}</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-4 gap-2 text-center">
              {[
                ['Số người', activeSession.participants.length],
                ['Tổng giờ người', `${calc.totalHours}h`],
                ['Sân / giờ người', formatVND(calc.hourlyRatePerPerson)],
                ['Tổng cầu dùng', `${calc.totalShuttlesUsed} quả`]
              ].map(([label, val]) => (
                <div key={label} className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2">
                  <span className="text-[10px] text-slate-400 block">{label}</span>
                  <span className="text-sm font-bold break-words">{val}</span>
                </div>
              ))}
            </div>
            {calc.waterSponsoredCost > 0 && (
              <p className="mt-2 text-[11px] text-slate-400">Quỹ tài trợ tiền nước {formatVND(calc.waterSponsoredCost)} (không chia cho thành viên).</p>
            )}
          </div>

          {/* Cấu hình chi phí */}
          <div className={`${card} p-5 space-y-4`}>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <DollarSign className="h-4 w-4 text-[#4772FA]" />
              Cấu hình Chi Phí & Phương Pháp Phân Bổ
            </h3>

            {/* 1. Tiền Sân */}
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold block">1. Tiền Sân ({formatVND(calc.courtCost)})</span>
                  {calc.extraCourtsCost > 0 && (
                    <span className="text-[11px] text-slate-400">
                      Sân chính: {formatVND(calc.baseCourtCost)} + Phát sinh: {formatVND(calc.extraCourtsCost)}
                    </span>
                  )}
                </div>
                <select
                  disabled={isClosed}
                  value={activeSession.courtAllocationMethod}
                  onChange={(e) => updateActiveSession({ courtAllocationMethod: e.target.value })}
                  className="rounded-lg bg-white dark:bg-slate-700 px-2 py-1 font-semibold border border-slate-200 dark:border-slate-600"
                >
                  <option value="BY_HOURS">Theo giờ đánh</option>
                  <option value="EQUAL">Chia đều người</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {[
                  ['Số sân chính', 'courtCount', true],
                  ['Số giờ thuê', 'durationHours', true],
                  ['Giá/sân/giờ', 'courtPricePerHour', false]
                ].map(([label, field, decimal]) => (
                  <div key={field}>
                    <label className="text-[11px] text-slate-400 block mb-0.5">{label}</label>
                    <input
                      type="text"
                      inputMode={decimal ? 'decimal' : 'numeric'}
                      disabled={isClosed}
                      placeholder="0"
                      value={activeSession[field] ?? ''}
                      onChange={(e) => updateActiveSession({ [field]: cleanNumericInput(e.target.value, { allowDecimal: decimal }) })}
                      className={numInputCls}
                    />
                  </div>
                ))}
              </div>

              {extraCourts.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-slate-700">
                  <span className="text-[11px] font-bold text-[#4772FA] block">Sân phát sinh / Thuê thêm giờ ({extraCourts.length}):</span>
                  {extraCourts.map((ec, idx) => {
                    const subTotal = toNum(ec.courtCount) * toNum(ec.durationHours) * toNum(ec.pricePerHour);
                    return (
                      <div key={ec.id} className="rounded-xl bg-white dark:bg-slate-700/60 p-2.5 border border-blue-200/60 dark:border-slate-600 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-600 dark:text-slate-200">Đợt phát sinh #{idx + 1} ({formatVND(subTotal)})</span>
                          {!isClosed && (
                            <button
                              onClick={() => updateActiveSession((s) => ({ ...s, extraCourts: (s.extraCourts || []).filter((item) => item.id !== ec.id) }))}
                              className="text-rose-500 p-1 flex items-center gap-1 text-[11px] font-semibold"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Xoá
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            ['Số sân thêm', 'courtCount', true],
                            ['Giờ đánh thêm', 'durationHours', true],
                            ['Giá/sân/giờ', 'pricePerHour', false]
                          ].map(([label, field, decimal]) => (
                            <div key={field}>
                              <label className="text-[10px] text-slate-400 block mb-0.5">{label}</label>
                              <input
                                type="text"
                                inputMode={decimal ? 'decimal' : 'numeric'}
                                disabled={isClosed}
                                placeholder="0"
                                value={ec[field] ?? ''}
                                onChange={(e) => updateExtraCourt(ec.id, field, cleanNumericInput(e.target.value, { allowDecimal: decimal }))}
                                className="w-full rounded-lg bg-slate-50 dark:bg-slate-800 px-2 py-1.5 text-base font-bold border border-slate-200 dark:border-slate-600 focus:outline-none focus:border-[#4772FA]"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {!isClosed && (
                <button
                  onClick={() => updateActiveSession((s) => ({
                    ...s,
                    extraCourts: [
                      ...(s.extraCourts || []),
                      { id: uid('EC'), courtCount: 1, durationHours: 1, pricePerHour: toNum(s.courtPricePerHour) || 100000, note: 'Thuê thêm sân đánh thêm giờ' }
                    ]
                  }))}
                  className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#4772FA] bg-[#4772FA]/5 py-2 text-xs font-bold text-[#4772FA] active:scale-[0.99] transition"
                >
                  <Plus className="h-4 w-4" /> Thêm sân phát sinh (Thuê thêm sân / Đánh thêm giờ)
                </button>
              )}
            </div>

            {/* 2. Tiền Cầu */}
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">2. Tiền Cầu Chung ({formatVND(calc.totalShuttleCost)})</span>
                <select
                  disabled={isClosed}
                  value={activeSession.sharedShuttleMethod}
                  onChange={(e) => updateActiveSession({ sharedShuttleMethod: e.target.value })}
                  className="rounded-lg bg-white dark:bg-slate-700 px-2 py-1 font-semibold border border-slate-200 dark:border-slate-600"
                >
                  <option value="BY_HOURS">Chia theo giờ đánh</option>
                  <option value="EQUAL">Chia đều đầu người</option>
                </select>
              </div>
              {renderItemCards({
                items: shuttleTypes,
                costs: calc.shuttleTypeBreakdown.map((t) => t.cost),
                labels: { title: 'Loại cầu', name: 'Loại cầu', namePlaceholder: 'VD: Hải Yến S70', qty: 'Số quả dùng', price: 'Giá 1 quả' },
                color: { border: 'border-amber-200/70', text: 'text-amber-600' },
                minItems: 1,
                onChange: updateShuttleType,
                onRemove: (id) => updateActiveSession((s) => ({ ...s, shuttleTypes: getShuttleTypes(s).filter((item) => item.id !== id) }))
              })}
              {!isClosed && shuttleTypes.length < 5 && addButton('Thêm loại cầu (giá khác)', 'border-amber-500 bg-amber-500/5 text-amber-600', () => updateActiveSession((s) => {
                const cur = getShuttleTypes(s);
                return { ...s, shuttleTypes: [...cur, { id: uid('ST'), name: '', unitPrice: toNum(cur[cur.length - 1]?.unitPrice) || 24000, quantity: 0 }] };
              }))}
              <div className="pt-1 text-[11px] text-slate-500">
                Tổng cầu tính phí: <b>{calc.totalShuttlesUsed} quả</b> ({activeSession.sharedShuttleMethod === 'EQUAL' ? 'Chia đều đầu người' : 'Tự động chia theo số giờ đánh từng người'})
                {calc.shuttleTypeBreakdown.length > 1 && (
                  <div className="mt-0.5">
                    {calc.shuttleTypeBreakdown.map((t, i) => `${t.name || `Loại ${i + 1}`}: ${t.quantity} × ${formatVND(t.unitPrice)}`).join(' • ')}
                  </div>
                )}
              </div>
            </div>

            {/* 3. Tiền Nước */}
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">3. Tiền Nước ({formatVND(calc.waterGrossCost)})</span>
                <select
                  disabled={isClosed}
                  value={activeSession.waterAllocationMethod}
                  onChange={(e) => updateActiveSession({ waterAllocationMethod: e.target.value })}
                  className="rounded-lg bg-white dark:bg-slate-700 px-2 py-1 font-semibold border border-slate-200 dark:border-slate-600"
                >
                  <option value="EQUAL_DRINKERS">Chia người uống</option>
                  <option value="EQUAL_ALL">Chia tất cả</option>
                  <option value="BY_QUANTITY">Theo số chai</option>
                  <option value="SPONSORED">Quỹ tài trợ (0đ)</option>
                </select>
              </div>
              {renderItemCards({
                items: waterItems,
                costs: calc.waterItemBreakdown.map((w) => w.cost),
                labels: { title: 'Loại nước', name: 'Loại nước', namePlaceholder: 'VD: Nước suối, Revive, Trà đá', qty: 'Số lượng', price: 'Giá 1 chai/ly' },
                color: { border: 'border-emerald-200/70', text: 'text-emerald-600' },
                onChange: updateWaterItem,
                onRemove: (id) => updateActiveSession((s) => ({ ...s, waterItems: getWaterItems(s).filter((item) => item.id !== id) }))
              })}
              {!isClosed && waterItems.length < 8 && addButton('Thêm loại nước', 'border-emerald-500 bg-emerald-500/5 text-emerald-600', () => updateActiveSession((s) => {
                const cur = getWaterItems(s);
                return { ...s, waterItems: [...cur, { id: uid('WI'), name: '', quantity: 0, unitPrice: toNum(cur[cur.length - 1]?.unitPrice) || 10000 }] };
              }))}
              <div className="pt-1 text-[11px] text-slate-500">
                Tổng nước: <b>{calc.waterItemBreakdown.reduce((a, w) => a + w.quantity, 0)}</b> chai/ly
                {calc.waterSponsoredCost > 0 && <> • Quỹ tài trợ toàn bộ, thành viên không phải trả</>}
              </div>
              {activeSession.waterAllocationMethod === 'BY_QUANTITY' && (
                <p className="text-[11px] text-slate-400">Chạm vào số chai bên cạnh nút “Nước” của từng thành viên để chỉnh số lượng.</p>
              )}
            </div>

            {/* 4. Phụ phí */}
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-2.5">
              <span className="text-xs font-bold block">4. Phụ Phí ({formatVND(calc.otherCost)})</span>
              {otherExpenses.length === 0 && <p className="text-[11px] text-slate-400">Chưa có phụ phí (gửi xe, đồ ăn, thuê vợt...).</p>}
              {renderItemCards({
                items: otherExpenses.map((e) => (e.unitPrice === undefined || e.unitPrice === null ? { ...e, quantity: 1, unitPrice: e.amount } : e)),
                costs: calc.otherExpenseBreakdown.map((e) => e.cost),
                labels: { title: 'Phụ phí', name: 'Loại phụ phí', namePlaceholder: 'VD: Gửi xe, Đồ ăn', qty: 'Số lượng', price: 'Đơn giá' },
                color: { border: 'border-violet-200/70', text: 'text-violet-600' },
                onChange: updateOtherExpense,
                onRemove: (id) => updateActiveSession((s) => ({ ...s, otherExpenses: (s.otherExpenses || []).filter((item) => item.id !== id) })),
                extra: (it) => (
                  <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400">Cách chia</span>
                    <select
                      disabled={isClosed}
                      value={it.method === 'BY_HOURS' ? 'BY_HOURS' : 'EQUAL'}
                      onChange={(e) => updateOtherExpense(it.id, 'method', e.target.value)}
                      className="rounded-lg bg-slate-50 dark:bg-slate-800 px-2 py-1 font-semibold border border-slate-200 dark:border-slate-600"
                    >
                      <option value="EQUAL">Chia đều đầu người</option>
                      <option value="BY_HOURS">Chia theo giờ đánh</option>
                    </select>
                  </div>
                )
              })}
              {!isClosed && otherExpenses.length < 8 && addButton('Thêm phụ phí', 'border-violet-500 bg-violet-500/5 text-violet-600', () => updateActiveSession((s) => ({
                ...s,
                otherExpenses: [...(s.otherExpenses || []), { id: uid('OE'), name: '', quantity: 1, unitPrice: 0, amount: 0, method: 'EQUAL' }]
              })))}
            </div>
          </div>

          {/* Danh sách thành viên tham gia */}
          <div className={`${card} p-5`}>
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-[#4772FA]" />
                  Thành Viên Tham Gia ({activeSession.participants.length})
                </h3>
                <p className="text-[10px] text-slate-400">{isTemplate ? 'Tự chọn người và nhập giờ đánh' : 'Gợi ý từ 2–5 buổi gần nhất • Mặc định 3 giờ đánh'}</p>
              </div>
              {!isClosed && (
                <select
                  value=""
                  onChange={(e) => {
                    const mId = e.target.value;
                    if (!mId) return;
                    updateActiveSession((s) => {
                      if (s.participants.some((p) => p.memberId === mId)) return s;
                      return {
                        ...s,
                        participants: [
                          ...s.participants,
                          {
                            memberId: mId, inputMode: 'DIRECT', startTime: s.startTime, endTime: s.endTime,
                            hours: isTemplate ? '' : 3, personalShuttles: 0, drinkWater: true, waterQty: 1, customAdjustment: 0, note: ''
                          }
                        ]
                      };
                    });
                  }}
                  className="max-w-[45%] rounded-xl bg-[#4772FA]/10 px-2.5 py-1.5 font-bold text-[#4772FA]"
                >
                  <option value="">{isTemplate ? '+ Thêm người' : '+ Thêm người (3h)'}</option>
                  {addableMembers.map((m) => {
                    const freq = smartHabit.freqMap[m.id] || 0;
                    return (
                      <option key={m.id} value={m.id}>
                        {m.fullName} {freq > 0 ? `(${freq}/${smartHabit.windowCount} buổi gần nhất)` : `(${m.nickname || m.id})`}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            {!isClosed && !isTemplate && (
              <div className="mb-3 flex items-center gap-2">
                <button
                  onClick={() => {
                    const list = smartHabit.buildParticipants(activeSession.startTime, activeSession.endTime);
                    const apply = () => {
                      updateActiveSession({ participants: list });
                      showToast(`Đã lọc ${list.length} TV theo thói quen 2-5 buổi gần nhất (3 giờ)!`);
                    };
                    if (activeSession.participants.length > 0) {
                      askConfirm(`Thay danh sách hiện tại (${activeSession.participants.length} người) bằng ${list.length} TV theo thói quen?`, apply, { confirmLabel: 'Thay danh sách' });
                    } else {
                      apply();
                    }
                  }}
                  className="flex-1 flex items-center justify-center gap-1 rounded-xl bg-[#4772FA]/10 py-1.5 px-2.5 text-[11px] font-bold text-[#4772FA] active:scale-95 transition"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Lọc theo thói quen 2–5 buổi
                </button>
                <button
                  onClick={() => {
                    updateActiveSession((s) => ({ ...s, participants: s.participants.map((p) => ({ ...p, hours: 3 })) }));
                    showToast('Đã đặt mặc định 3 giờ cho toàn bộ danh sách!');
                  }}
                  className="rounded-xl bg-slate-100 dark:bg-slate-800 py-1.5 px-2.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 active:scale-95 transition"
                >
                  Tất cả = 3 giờ
                </button>
              </div>
            )}

            {calc.memberBreakdowns.length === 0 && (
              <p className="text-xs text-slate-400 text-center py-4">{isTemplate ? 'Chưa có thành viên. Chọn “+ Thêm người” rồi nhập giờ đánh cho từng người.' : 'Chưa có thành viên. Chọn “+ Thêm người” hoặc “Lọc theo thói quen”.'}</p>
            )}

            <div className="space-y-3">
              {calc.memberBreakdowns.map((b, idx) => {
                const mem = members.find((m) => m.id === b.memberId);
                const isEditingName = editingMemberInSession === b.memberId;
                const habitFreq = smartHabit.freqMap[b.memberId] || 0;

                return (
                  <div key={b.memberId} className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5 border border-slate-200/60 dark:border-slate-700/60">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        {isEditingName && mem ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={mem.fullName}
                              onChange={(e) => handleUpdateMemberInfo(b.memberId, { fullName: e.target.value })}
                              placeholder="Họ và tên"
                              className="w-full rounded-lg bg-white dark:bg-slate-700 px-2 py-1 font-bold border border-[#4772FA] focus:outline-none"
                            />
                            <button
                              onClick={() => {
                                if (!mem.fullName.trim()) handleUpdateMemberInfo(b.memberId, { fullName: mem.nickname || mem.id });
                                setEditingMemberInSession(null);
                                showToast('Đã lưu tên thành viên!');
                              }}
                              className="rounded-lg bg-[#4772FA] px-2.5 py-1 text-xs font-bold text-white shrink-0"
                            >
                              Xong
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-sm truncate">
                              {idx + 1}. {mem ? mem.fullName : `${b.memberId} (đã xoá)`}
                            </span>
                            {habitFreq >= 2 && (
                              <span className="rounded-md bg-[#4772FA]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#4772FA]">
                                {habitFreq}/{smartHabit.windowCount} buổi
                              </span>
                            )}
                            {mem && (
                              <button
                                onClick={() => setEditingMemberInSession(b.memberId)}
                                className="text-slate-400 hover:text-[#4772FA] p-1"
                                title="Chỉnh sửa tên thành viên"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-extrabold text-[#4772FA]">{formatVND(b.totalFee)}</span>
                        {!isClosed && (
                          <button
                            onClick={() => updateActiveSession((s) => ({ ...s, participants: s.participants.filter((p) => p.memberId !== b.memberId) }))}
                            className="text-slate-400 hover:text-rose-500 p-1"
                            title="Bỏ khỏi buổi đánh"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center gap-2">
                      <div className="flex-1 rounded-xl bg-white dark:bg-slate-700 px-3 py-1.5 flex items-center justify-between border border-slate-200/60 dark:border-slate-600">
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">Giờ đánh:</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            disabled={isClosed}
                            onClick={() => updateParticipant(b.memberId, (p) => ({ ...p, hours: Math.max(0.5, toNum(p.hours) - 0.5) }))}
                            className="h-7 w-7 rounded-lg bg-slate-100 dark:bg-slate-600 font-bold text-base flex items-center justify-center active:scale-95"
                          >-</button>
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={isClosed}
                            placeholder={isTemplate ? '0' : '3'}
                            value={b.hours ?? ''}
                            onChange={(e) => {
                              const val = cleanNumericInput(e.target.value);
                              updateParticipant(b.memberId, (p) => ({ ...p, hours: val }));
                            }}
                            className="w-10 text-center bg-transparent font-extrabold focus:outline-none"
                          />
                          <span className="text-xs font-bold text-slate-400 -ml-1">h</span>
                          <button
                            disabled={isClosed}
                            onClick={() => updateParticipant(b.memberId, (p) => ({ ...p, hours: toNum(p.hours) + 0.5 }))}
                            className="h-7 w-7 rounded-lg bg-slate-100 dark:bg-slate-600 font-bold text-base flex items-center justify-center active:scale-95"
                          >+</button>
                        </div>
                      </div>

                      <button
                        disabled={isClosed}
                        onClick={() => updateParticipant(b.memberId, (p) => ({ ...p, drinkWater: !p.drinkWater, waterQty: !p.drinkWater ? (toNum(p.waterQty) || 1) : p.waterQty }))}
                        className={`shrink-0 rounded-xl py-2 px-3 text-xs font-bold flex items-center gap-1 transition ${
                          b.drinkWater
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                            : 'bg-slate-200/80 dark:bg-slate-700 text-slate-400 line-through'
                        }`}
                        title={b.drinkWater ? 'Có uống nước (Chạm để tắt)' : 'Không uống nước (Chạm để bật)'}
                      >
                        <Coffee className="h-3.5 w-3.5" />
                        <span>Nước</span>
                      </button>
                      {activeSession.waterAllocationMethod === 'BY_QUANTITY' && b.drinkWater && (
                        <button
                          disabled={isClosed}
                          onClick={() => updateParticipant(b.memberId, (p) => ({ ...p, waterQty: ((toNum(p.waterQty) || 1) % 5) + 1 }))}
                          className="shrink-0 rounded-xl py-2 px-2.5 text-xs font-bold bg-emerald-500/15 text-emerald-600"
                          title="Số chai (chạm để tăng)"
                        >
                          ×{toNum(b.waterQty) || 1}
                        </button>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 text-[11px] text-slate-500 pt-2 border-t border-slate-200/50 dark:border-slate-700/50">
                      <span>Sân ({toNum(b.hours)}h): <b>{formatVND(b.courtFee)}</b></span>
                      <span>Cầu (~{b.effectiveShuttlesCount} quả): <b>{formatVND(b.shuttleFee)}</b></span>
                      <span>Nước & Khác: <b>{formatVND(b.waterFee + b.otherFee)}</b></span>
                    </div>
                    {b.roundingDiff !== 0 && (
                      <div className="mt-1 text-[10px] text-slate-400">* Gồm {b.roundingDiff > 0 ? '+' : ''}{b.roundingDiff}đ điều chỉnh làm tròn để tổng thu = tổng chi.</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {activeSession.editHistory && activeSession.editHistory.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] p-4 shadow-sm border border-slate-100 dark:border-slate-800">
              <h4 className="text-xs font-bold uppercase text-slate-400 mb-2">Lịch sử Khóa sổ & Chỉnh sửa (Audit Trail)</h4>
              <div className="space-y-1 text-xs text-slate-500">
                {activeSession.editHistory.map((h, i) => (
                  <div key={i}>• <b>{h.timestamp}:</b> {h.action}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }
  };

  const renderSessionsTab = () => {
    const activeSession = sessions.find((s) => s.id === selectedSessionId);
    if (activeSession) return renderSessionEditor(activeSession);

    return (
      <div className="space-y-4 pb-28">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold">Quản Lý Buổi Đánh</h2>
            <p className="text-xs text-slate-400">Tự động gợi ý người đánh từ 2–5 buổi gần nhất (3 giờ)</p>
          </div>
          <button
            onClick={handleCreateSmartSession}
            className="flex items-center gap-1 rounded-xl bg-[#4772FA] px-3.5 py-2 text-xs font-bold text-white shadow-sm active:scale-95 shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" /> Smart Tạo buổi
          </button>
        </div>

        <div className="space-y-3">
          {sortedSessions.length === 0 && <p className="text-xs text-slate-400 text-center py-6">Chưa có buổi đánh nào.</p>}
          {sortedSessions.map((s) => {
            const calc = clubAnalytics.sessionCalculations[s.id];
            return (
              <div key={s.id} onClick={() => openSession(s.id)} className={`${card} p-4 cursor-pointer active:scale-[0.99] transition`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-sm">{s.date}</span>
                    {statusBadge(s.status)}
                  </div>
                  <span className="font-extrabold text-base text-[#4772FA]">{formatVND(calc.grandTotalExpense)}</span>
                </div>
                <div className="mt-1 font-semibold text-xs">{s.title}</div>
                <div className="mt-2.5 grid grid-cols-4 gap-2 rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-2.5 text-center text-[11px]">
                  <div><span className="text-slate-400 block">Số sân</span><b>{s.courtCount} sân</b></div>
                  <div><span className="text-slate-400 block">Thành viên</span><b>{s.participants.length} người</b></div>
                  <div><span className="text-slate-400 block">Tổng giờ</span><b>{calc.totalHours}h</b></div>
                  <div><span className="text-slate-400 block">Cầu dùng</span><b>{calc.totalShuttlesUsed} quả</b></div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // 3. TAB MEMBERS
  const renderMembersTab = () => {
    const selectedMemberLedger = selectedMemberId ? clubAnalytics.memberLedgers[selectedMemberId] : null;

    if (selectedMemberLedger) {
      const m = selectedMemberLedger;
      // Thành viên có trong BẤT KỲ buổi nào (kể cả Nháp), sự kiện, thanh toán -> không được xoá cứng
      const hasAnyRecord =
        sessions.some((s) => s.participants.some((p) => p.memberId === m.id)) ||
        events.some((e) => (e.participants || []).some((p) => p.memberId === m.id)) ||
        payments.some((p) => p.memberId === m.id) ||
        ledgerAdjustments.some((a) => a.memberId === m.id);

      return (
        <div className="space-y-4 pb-28">
          <button onClick={() => setSelectedMemberId(null)} className="flex items-center gap-1 text-sm font-semibold text-[#4772FA]">
            <ChevronLeft className="h-5 w-5" /> Danh sách thành viên
          </button>

          <div className={`${card} p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                m.status === 'Active' ? 'bg-emerald-500/15 text-emerald-600' :
                m.status === 'Inactive' ? 'bg-amber-500/15 text-amber-600' : 'bg-slate-500/15 text-slate-500'
              }`}>
                {MEMBER_STATUS_LABEL[m.status] || m.status}
              </span>

              <div className="flex gap-1.5">
                <select
                  value={m.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value;
                    handleUpdateMemberInfo(m.id, { status: nextStatus });
                    showToast(`Đã chuyển trạng thái sang ${MEMBER_STATUS_LABEL[nextStatus]} (Bảo toàn lịch sử)`);
                  }}
                  className="rounded-xl bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 font-bold"
                >
                  <option value="Active">Active (Đang đánh)</option>
                  <option value="Inactive">Inactive (Tạm nghỉ)</option>
                  <option value="Archived">Archived (Lưu trữ)</option>
                </select>
                <button
                  onClick={() => {
                    if (hasAnyRecord) {
                      handleUpdateMemberInfo(m.id, { status: 'Archived' });
                      showToast('Thành viên đã có dữ liệu buổi đánh/thanh toán! Đã chuyển sang Lưu trữ để bảo vệ sổ cái.', 'error');
                    } else {
                      askConfirm(`Xoá vĩnh viễn thành viên ${m.fullName}?`, () => {
                        setMembers((prev) => prev.filter((item) => item.id !== m.id));
                        setSelectedMemberId(null);
                        showToast('Đã xóa thành viên chưa phát sinh giao dịch.');
                      }, { confirmLabel: 'Xoá', danger: true });
                    }
                  }}
                  className="rounded-xl bg-rose-500/10 p-2 text-rose-500"
                  title="Xóa hoặc Lưu trữ"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <div>
                <label className="text-[11px] font-semibold text-slate-400 block mb-0.5">Họ và tên thành viên (Chạm để sửa)</label>
                <input
                  type="text"
                  value={m.fullName}
                  onChange={(e) => handleUpdateMemberInfo(m.id, { fullName: e.target.value })}
                  onBlur={(e) => { if (!e.target.value.trim()) handleUpdateMemberInfo(m.id, { fullName: m.nickname || m.id }); }}
                  className="w-full rounded-xl bg-slate-50 dark:bg-slate-800/80 px-3 py-2 font-extrabold border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-[#4772FA]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-400 block mb-0.5">Biệt danh</label>
                  <input
                    type="text"
                    value={m.nickname}
                    onChange={(e) => handleUpdateMemberInfo(m.id, { nickname: e.target.value })}
                    className="w-full rounded-xl bg-slate-50 dark:bg-slate-800/80 px-3 py-2 font-semibold border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-[#4772FA]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-400 block mb-0.5">Số điện thoại</label>
                  <input
                    type="tel"
                    value={m.phone || ''}
                    onChange={(e) => handleUpdateMemberInfo(m.id, { phone: e.target.value })}
                    placeholder="Chưa cập nhật"
                    className="w-full rounded-xl bg-slate-50 dark:bg-slate-800/80 px-3 py-2 font-semibold border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-[#4772FA]"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-400 block mb-0.5">Ghi chú</label>
                <input
                  type="text"
                  value={m.notes || ''}
                  onChange={(e) => handleUpdateMemberInfo(m.id, { notes: e.target.value })}
                  placeholder="Thêm ghi chú cho thành viên..."
                  className="w-full rounded-xl bg-slate-50 dark:bg-slate-800/80 px-3 py-2 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-[#4772FA]"
                />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 text-center">
              <div>
                <span className="text-[10px] text-slate-400 block">Tổng phải đóng</span>
                <span className="text-sm font-bold">{formatVND(m.totalIncurred)}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">Đã thanh toán</span>
                <span className="text-sm font-bold text-emerald-600">{formatVND(m.totalPaid)}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">{m.balance < 0 ? 'Công nợ hiện tại' : 'Số dư đóng trước'}</span>
                <span className={`text-sm font-extrabold ${m.balance < 0 ? 'text-rose-500' : 'text-[#4772FA]'}`}>{formatVND(Math.abs(m.balance))}</span>
              </div>
            </div>

            <button
              onClick={() => openPaymentModal(m.id, m.debtAmount > 0 ? m.debtAmount : null)}
              className="w-full rounded-2xl bg-emerald-600 py-2.5 text-xs font-bold text-white flex items-center justify-center gap-1.5"
            >
              <DollarSign className="h-4 w-4" /> {m.debtAmount > 0 ? `Thu tiền (đang nợ ${formatVND(m.debtAmount)})` : 'Ghi nhận đóng tiền / nạp quỹ'}
            </button>

            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-2">
                <span className="text-slate-400 block">Số buổi đánh</span>
                <span className="font-bold">{m.sessionsCount} buổi</span>
              </div>
              <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-2">
                <span className="text-slate-400 block">Tổng giờ đánh</span>
                <span className="font-bold">{m.totalHours} giờ</span>
              </div>
              <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-2">
                <span className="text-slate-400 block">Cầu phân bổ</span>
                <span className="font-bold">{m.totalShuttles} quả</span>
              </div>
            </div>
          </div>

          <div className={`${card} p-4`}>
            <h3 className="text-sm font-bold mb-2.5">Lịch sử tham gia buổi đánh ({m.sessionHistory.length})</h3>
            <div className="space-y-2">
              {m.sessionHistory.length === 0 && <p className="text-xs text-slate-400">Chưa có buổi đánh đã xác nhận.</p>}
              {m.sessionHistory.map((sh) => (
                <div
                  key={sh.sessionId}
                  onClick={() => openSession(sh.sessionId)}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 text-xs cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">{sh.date} - {sh.title}</div>
                    <div className="text-slate-400">{sh.hours} giờ • {sh.shuttles} quả cầu • {STATUS_LABEL[sh.status]}</div>
                  </div>
                  <div className="font-bold text-[#4772FA] shrink-0">{formatVND(sh.totalFee)}</div>
                </div>
              ))}
            </div>
          </div>

          {m.eventHistory.length > 0 && (
            <div className={`${card} p-4`}>
              <h3 className="text-sm font-bold mb-2.5">Sự kiện / Tiệc ({m.eventHistory.length})</h3>
              <div className="space-y-2">
                {m.eventHistory.map((eh) => (
                  <div key={eh.eventId} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold truncate">{eh.name}</div>
                      <div className="text-slate-400">{eh.date}</div>
                    </div>
                    <div className="font-bold text-purple-500 shrink-0">{formatVND(eh.fee)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className={`${card} p-4`}>
            <h3 className="text-sm font-bold mb-2.5">Lịch sử đóng tiền ({m.paymentHistory.length})</h3>
            <div className="space-y-2">
              {m.paymentHistory.length === 0 && <p className="text-xs text-slate-400">Chưa có khoản thu nào.</p>}
              {m.paymentHistory.map((ph) => (
                <div key={ph.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold">{ph.date} ({ph.method === 'Cash' ? 'Tiền mặt' : 'Chuyển khoản'})</div>
                    <div className="text-slate-400 truncate">{ph.note}</div>
                  </div>
                  <div className="font-bold text-emerald-600 shrink-0">+{formatVND(ph.amount)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    const q = lower(memberSearch.trim());
    const filteredMembers = Object.values(clubAnalytics.memberLedgers).filter((m) => {
      const matchSearch = !q || lower(m.fullName).includes(q) || lower(m.nickname).includes(q) || lower(m.phone).includes(q);
      if (!matchSearch) return false;
      if (memberFilter === 'ALL') return true;
      if (memberFilter === 'DEBT') return m.debtAmount > 0;
      return m.status === memberFilter;
    });

    return (
      <div className="space-y-4 pb-28">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-extrabold">Thành Viên ({members.length})</h2>
            <p className="text-xs text-slate-400">Hỗ trợ cơ chế Archive bảo toàn lịch sử tài chính</p>
          </div>
          <button onClick={() => setModalType('NEW_MEMBER')} className="rounded-xl bg-[#4772FA] px-3.5 py-2 text-xs font-bold text-white shadow-sm">
            + Thêm TV
          </button>
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              placeholder="Tìm tên, biệt danh, SĐT..."
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              className="w-full rounded-xl bg-white dark:bg-[#1C1C1E] pl-9 pr-3 py-2 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-[#4772FA]"
            />
          </div>
          <select
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
            className="rounded-xl bg-white dark:bg-[#1C1C1E] px-3 py-2 font-semibold border border-slate-200 dark:border-slate-800"
          >
            <option value="ALL">Tất cả</option>
            <option value="Active">Active</option>
            <option value="DEBT">Đang nợ</option>
            <option value="Inactive">Tạm nghỉ</option>
            <option value="Archived">Đã lưu trữ</option>
          </select>
        </div>

        <div className="space-y-2.5">
          {filteredMembers.length === 0 && <p className="text-xs text-slate-400 text-center py-6">Không tìm thấy thành viên phù hợp.</p>}
          {filteredMembers.map((m) => (
            <div
              key={m.id}
              onClick={() => setSelectedMemberId(m.id)}
              className="flex items-center justify-between gap-2 rounded-2xl bg-white dark:bg-[#1C1C1E] p-3.5 shadow-sm border border-slate-100 dark:border-slate-800 cursor-pointer active:scale-[0.99] transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-bold text-sm ${
                  m.status === 'Active' ? 'bg-[#4772FA]/10 text-[#4772FA]' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                }`}>
                  {(m.fullName.trim().split(/\s+/).pop() || '?').slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm truncate">{m.fullName}</span>
                    {m.status !== 'Active' && (
                      <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-500 shrink-0">
                        {MEMBER_STATUS_LABEL[m.status]}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 truncate">
                    {m.nickname} • {m.sessionsCount} buổi • {m.totalHours}h • {m.totalShuttles} cầu
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                {m.balance < 0 ? (
                  <span className="block text-xs font-bold text-rose-500">Nợ {formatVND(m.debtAmount)}</span>
                ) : m.balance > 0 ? (
                  <span className="block text-xs font-bold text-emerald-600">Dư +{formatVND(m.creditAmount)}</span>
                ) : (
                  <span className="block text-xs font-semibold text-slate-400">Đã tất toán</span>
                )}
                <span className="text-[10px] text-slate-400">Chi tiết &rarr;</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // 4. TAB FINANCE
  const renderFinanceTab = () => {
    const sortedPayments = [...payments].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return (
      <div className="space-y-5 pb-28">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold">Tài Chính & Sổ Cái</h2>
            <p className="text-xs text-slate-400">Thanh toán, sự kiện đặc biệt & kho cầu</p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button onClick={() => openPaymentModal()} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm">+ Thu</button>
            <button onClick={openEventModal} className="rounded-xl bg-[#4772FA] px-3 py-2 text-xs font-bold text-white shadow-sm">+ Sự kiện</button>
          </div>
        </div>

        <div className={`${card} p-5 space-y-3`}>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Phân tách dòng tiền minh bạch (Cashflow vs Accrual)</h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <span className="text-slate-400 block">Chuyển khoản (Bank)</span>
              <span className="text-sm font-bold text-[#4772FA]">{formatVND(clubAnalytics.cashInByBank)}</span>
            </div>
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <span className="text-slate-400 block">Tiền mặt (Cash)</span>
              <span className="text-sm font-bold text-emerald-600">{formatVND(clubAnalytics.cashInByHand)}</span>
            </div>
            <div className="rounded-2xl bg-rose-500/5 border border-rose-500/20 p-3">
              <span className="text-rose-500 block">Tổng Công Nợ Phải Thu</span>
              <span className="text-sm font-extrabold text-rose-500">{formatVND(clubAnalytics.totalReceivable)}</span>
            </div>
            <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/20 p-3">
              <span className="text-emerald-600 block">Tiền TV Đóng Dư (Kỳ sau)</span>
              <span className="text-sm font-extrabold text-emerald-600">{formatVND(clubAnalytics.totalPrepaidCredit)}</span>
            </div>
          </div>
        </div>

        <div className={`${card} p-5`}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <Package className="h-4 w-4 text-[#4772FA]" /> Quản Lý Kho Cầu Lông
              </h3>
              <p className="text-[11px] text-slate-400">Tách biệt tiền mua cầu nhập kho và số cầu tiêu thụ từng buổi</p>
            </div>
            <button onClick={() => setModalType('NEW_INVENTORY')} className="rounded-xl bg-[#4772FA]/10 px-3 py-1.5 text-xs font-bold text-[#4772FA] shrink-0">
              + Nhập kho
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs mb-3">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <span className="text-slate-400 block">Tổng mua vào</span>
              <span className="font-bold text-sm">{clubAnalytics.totalShuttlesBought} quả</span>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <span className="text-slate-400 block">Đã dùng</span>
              <span className="font-bold text-sm text-amber-600">{clubAnalytics.totalShuttlesConsumed} quả</span>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <span className="text-slate-400 block">Tồn kho</span>
              <span className={`font-bold text-sm ${clubAnalytics.remainingShuttlesInStock < 0 ? 'text-rose-500' : 'text-emerald-600'}`}>{clubAnalytics.remainingShuttlesInStock} quả</span>
            </div>
          </div>
          {inventoryPurchases.map((inv) => (
            <div key={inv.id} className="flex items-center justify-between gap-2 text-xs py-2 border-t border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <div className="font-semibold truncate">{inv.itemName}</div>
                <div className="text-slate-400">{inv.date} • {inv.quantity} quả x {formatVND(inv.unitPrice)}</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <span className="font-bold">{formatVND(inv.totalCost)}</span>
                <button onClick={() => deleteInventory(inv)} className="p-1 text-slate-400 hover:text-rose-500" title="Xoá"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
          ))}
        </div>

        <div className={`${card} p-5`}>
          <h3 className="text-sm font-bold flex items-center gap-1.5 mb-3">
            <PartyPopper className="h-4 w-4 text-amber-500" /> Sự Kiện Đặc Biệt & Liên Hoan ({events.length})
          </h3>
          <div className="space-y-3">
            {events.length === 0 && <p className="text-xs text-slate-400">Chưa có sự kiện nào.</p>}
            {events.map((ev) => {
              const evCalc = clubAnalytics.eventCalculations[ev.id];
              const perHead = ev.participants.length ? Math.floor(evCalc.netToSplit / ev.participants.length) : 0;
              return (
                <div key={ev.id} className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm">{ev.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="font-extrabold text-[#4772FA]">{formatVND(ev.totalCost)}</span>
                      <button onClick={() => deleteEvent(ev)} className="p-1 text-slate-400 hover:text-rose-500" title="Xoá"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                  <div className="text-slate-500">
                    Ngày: {ev.date} • Quỹ tài trợ: <b>{formatVND(evCalc.sponsored)}</b> • Còn lại chia {ev.participants.length} người: <b>{formatVND(evCalc.netToSplit)}</b>
                    {ev.allocationMethod !== 'CUSTOM' && ev.participants.length > 0 && <> (~{formatVND(perHead)}/người)</>}
                  </div>
                  <div className="text-slate-400 truncate">
                    {ev.participants.map((p) => members.find((m) => m.id === p.memberId)?.fullName || p.memberId).join(', ')}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className={`${card} p-5`}>
          <h3 className="text-sm font-bold mb-3">Lịch Sử Thanh Toán ({payments.length})</h3>
          <div className="space-y-2.5">
            {sortedPayments.length === 0 && <p className="text-xs text-slate-400">Chưa có khoản thu nào.</p>}
            {sortedPayments.map((p) => {
              const mem = members.find((m) => m.id === p.memberId);
              return (
                <div key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold">{mem ? mem.fullName : p.memberId}</div>
                    <div className="text-slate-400 truncate">{p.date} • {p.method === 'Cash' ? 'Tiền mặt' : 'Chuyển khoản'} • {p.note}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="font-extrabold text-emerald-600">+{formatVND(p.amount)}</span>
                    <button onClick={() => deletePayment(p)} className="p-1 text-slate-400 hover:text-rose-500" title="Xoá"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // 5. TAB REPORTS
  const renderReportsTab = () => {
    const ledgers = Object.values(clubAnalytics.memberLedgers);
    const sortedByHours = [...ledgers].filter((m) => m.totalHours > 0).sort((a, b) => b.totalHours - a.totalHours).slice(0, 5);

    const categories = [
      { label: 'Tiền thuê sân', amount: clubAnalytics.totalCourtSpent, color: 'bg-[#4772FA]' },
      { label: 'Tiền cầu lông', amount: clubAnalytics.totalShuttleSpent, color: 'bg-amber-500' },
      { label: 'Tiệc & Sự kiện đặc biệt', amount: clubAnalytics.totalEventActualSpent, color: 'bg-purple-500' },
      { label: 'Nước uống & Phụ phí', amount: clubAnalytics.totalWaterSpent + clubAnalytics.totalOtherSessionSpent, color: 'bg-emerald-500' }
    ];
    const totalCostAllCategories = categories.reduce((a, c) => a + c.amount, 0);

    return (
      <div className="space-y-5 pb-28">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold">Báo Cáo & Lưu Trữ</h2>
            <p className="text-xs text-slate-400">Thống kê chi phí, xếp hạng & Backup Offline</p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button onClick={handleExportCSV} className="flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white">
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
            <button onClick={() => setModalType('BACKUP')} className="flex items-center gap-1 rounded-xl bg-[#4772FA] px-3 py-2 text-xs font-bold text-white">
              <Upload className="h-3.5 w-3.5" /> Backup
            </button>
            <button onClick={openPurgeSessions} className="flex items-center gap-1 rounded-xl bg-rose-500 px-3 py-2 text-xs font-bold text-white">
              <Trash2 className="h-3.5 w-3.5" /> Xóa
            </button>
          </div>
        </div>

        <div className={`${card} p-5 space-y-3`}>
          <h3 className="text-sm font-bold">Cơ Cấu Chi Phí Toàn Nhóm ({formatVND(totalCostAllCategories)})</h3>
          {categories.map((item) => {
            const pct = totalCostAllCategories > 0 ? (item.amount / totalCostAllCategories) * 100 : 0;
            return (
              <div key={item.label} className="space-y-1 text-xs">
                <div className="flex justify-between gap-2 font-semibold">
                  <span>{item.label} ({Math.round(pct)}%)</span>
                  <span>{formatVND(item.amount)}</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className={`h-full ${item.color}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4">
          <div className={`${card} p-4`}>
            <h3 className="text-xs font-bold uppercase text-slate-400 mb-3 flex items-center gap-1.5">
              <Award className="h-4 w-4 text-amber-500" /> Top Thành Viên Đánh Nhiều Giờ Nhất
            </h3>
            <div className="space-y-2.5">
              {sortedByHours.length === 0 && <p className="text-xs text-slate-400">Chưa có dữ liệu.</p>}
              {sortedByHours.map((m, i) => (
                <div key={m.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold truncate">{i + 1}. {m.fullName}</span>
                  <span className="font-bold text-[#4772FA] shrink-0">{m.totalHours} giờ ({m.sessionsCount} buổi)</span>
                </div>
              ))}
            </div>
          </div>

        </div>
      </div>
    );
  };

  // ==========================================
  // MODALS
  // ==========================================
  const modalInput = 'w-full rounded-xl bg-slate-100 dark:bg-slate-800 p-2.5 font-semibold focus:outline-none focus:ring-2 focus:ring-[#4772FA]/40';
  const MODAL_TITLES = {
    NEW_MEMBER: 'Thêm Thành Viên Mới',
    NEW_PAYMENT: 'Ghi Nhận Đóng Tiền / Nạp Quỹ',
    NEW_EVENT: 'Tạo Sự Kiện / Liên Hoan Nhóm',
    NEW_INVENTORY: 'Nhập Kho Cầu Lông Mới',
    BACKUP: 'Sao Lưu & Khôi Phục Dữ Liệu',
    PURGE_SESSIONS: 'Xóa Toàn Bộ Buổi Đánh'
  };

  const eventNet = Math.max(0, toNum(newEventForm.totalCost) - toNum(newEventForm.clubSponsoredAmount));
  const eventCount = newEventForm.participantIds.length;

  return (
    <div className={darkMode ? 'dark' : ''}>
      <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#F4F6FA] dark:bg-[#0F1015] text-[#1C1C1E] dark:text-[#F2F2F7] font-sans transition-colors">
        <header className="sticky top-0 z-30 backdrop-blur-xl bg-white/85 dark:bg-[#1C1C1E]/85 border-b border-slate-200/70 dark:border-slate-800 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="mx-auto max-w-md flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#4772FA] text-white font-black shadow-sm shadow-[#4772FA]/30">B</div>
              <div>
                <h1 className="text-sm font-extrabold tracking-tight leading-none">Badminton Manager</h1>
                <span className="text-[10px] font-medium text-slate-400">iOS Native Edition • Offline-First</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setDarkMode((d) => !d)}
                className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2 text-slate-600 dark:text-slate-300"
                aria-label="Đổi giao diện sáng/tối"
              >
                {darkMode ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* Cảnh báo cố định (không tự tắt như toast) */}
        {(saveStatus.state === 'error' || updateReady || boot.newer) && (
          <div className="mx-auto max-w-md px-4 pt-3 space-y-2">
            {saveStatus.state === 'error' && (
              <div role="alert" className="rounded-2xl bg-rose-600 px-3.5 py-2.5 text-xs text-white shadow-lg">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span className="font-semibold">Chưa lưu được dữ liệu vào máy! Các thay đổi gần đây có thể mất khi đóng app. Hãy Thử lại hoặc tải Backup ngay.</span>
                </div>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => saverRef.current.retry()} className="flex-1 rounded-xl bg-white/20 py-1.5 font-bold">Thử lại</button>
                  <button onClick={handleDownloadBackup} className="flex-1 rounded-xl bg-white py-1.5 font-bold text-rose-600">Tải Backup</button>
                </div>
              </div>
            )}
            {updateReady && (
              <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#4772FA] px-3.5 py-2.5 text-xs text-white shadow-lg">
                <span className="font-semibold">Đã có phiên bản mới của app.</span>
                <button onClick={applyUpdate} className="shrink-0 rounded-xl bg-white px-3 py-1.5 font-bold text-[#4772FA]">Cập nhật</button>
              </div>
            )}
            {boot.newer && (
              <div className="rounded-2xl bg-amber-500/15 border border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                Dữ liệu trên máy được tạo bởi phiên bản app mới hơn bản đang chạy. Hãy cập nhật app trước khi chỉnh sửa để tránh mất dữ liệu.
              </div>
            )}
          </div>
        )}

        {toastMessage && (
          <div className="fixed top-16 inset-x-0 z-[60] mx-auto max-w-sm px-4 pointer-events-none" role="status">
            <div className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-xs font-bold text-white shadow-xl ${
              toastMessage.type === 'error' ? 'bg-rose-600' : 'bg-slate-900 dark:bg-[#4772FA]'
            }`}>
              {toastMessage.type === 'error' ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
              <span>{toastMessage.msg}</span>
            </div>
          </div>
        )}

        <main className="mx-auto max-w-md px-4 pt-4">
          {activeTab === 'overview' && renderOverviewTab()}
          {activeTab === 'sessions' && renderSessionsTab()}
          {activeTab === 'members' && renderMembersTab()}
          {activeTab === 'finance' && renderFinanceTab()}
          {activeTab === 'reports' && renderReportsTab()}
        </main>

        {modalType && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-4"
            onClick={(e) => { if (e.target === e.currentTarget) setModalType(null); }}
          >
            <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#1C1C1E] p-5 shadow-2xl max-h-[85vh] overflow-y-auto space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-extrabold text-base">{MODAL_TITLES[modalType]}</h3>
                <button onClick={() => setModalType(null)} className="rounded-full p-1 text-slate-400" aria-label="Đóng">
                  <X className="h-5 w-5" />
                </button>
              </div>

              {modalType === 'NEW_MEMBER' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Họ và tên *</label>
                    <input type="text" placeholder="VD: Nguyễn Hải Đăng" value={newMemberForm.fullName}
                      onChange={(e) => setNewMemberForm({ ...newMemberForm, fullName: e.target.value })} className={modalInput} />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Biệt danh</label>
                    <input type="text" placeholder="VD: Đăng Astrox" value={newMemberForm.nickname}
                      onChange={(e) => setNewMemberForm({ ...newMemberForm, nickname: e.target.value })} className={modalInput} />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Số điện thoại</label>
                    <input type="tel" placeholder="090..." value={newMemberForm.phone}
                      onChange={(e) => setNewMemberForm({ ...newMemberForm, phone: e.target.value })} className={modalInput} />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Ghi chú</label>
                    <input type="text" value={newMemberForm.notes}
                      onChange={(e) => setNewMemberForm({ ...newMemberForm, notes: e.target.value })} className={modalInput} />
                  </div>
                  <button
                    onClick={() => {
                      const fullName = newMemberForm.fullName.trim();
                      if (!fullName) { showToast('Vui lòng nhập họ tên!', 'error'); return; }
                      const nickname = newMemberForm.nickname.trim() || fullName.split(/\s+/).pop();
                      const save = () => {
                        const newM = {
                          id: uid('M'),
                          fullName,
                          nickname,
                          phone: newMemberForm.phone.trim(),
                          joinDate: todayLocal(),
                          status: 'Active',
                          notes: newMemberForm.notes.trim()
                        };
                        setMembers((prev) => [newM, ...prev]);
                        setNewMemberForm({ fullName: '', nickname: '', phone: '', notes: '' });
                        setModalType(null);
                        showToast(`Đã thêm thành viên ${newM.fullName}`);
                      };
                      if (members.some((m) => lower(m.fullName) === lower(fullName) && lower(m.nickname) === lower(nickname))) {
                        askConfirm(`Đã có thành viên "${fullName}" (${nickname}). Vẫn thêm?`, save, { confirmLabel: 'Vẫn thêm' });
                      } else {
                        save();
                      }
                    }}
                    className="w-full rounded-2xl bg-[#4772FA] py-3 font-bold text-white"
                  >
                    Lưu Thành Viên
                  </button>
                </div>
              )}

              {modalType === 'NEW_PAYMENT' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Chọn thành viên</label>
                    <select
                      value={newPaymentForm.memberId}
                      onChange={(e) => setNewPaymentForm({ ...newPaymentForm, memberId: e.target.value })}
                      className={modalInput}
                    >
                      {members.map((m) => {
                        const l = clubAnalytics.memberLedgers[m.id];
                        return (
                          <option key={m.id} value={m.id}>
                            {m.fullName}{m.nickname && m.nickname !== m.fullName ? ` (${m.nickname})` : ''} — {l.balance < 0 ? `Nợ ${formatVND(l.debtAmount)}` : `Dư ${formatVND(l.creditAmount)}`}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-slate-400 block mb-1">Số tiền đóng (VNĐ)</label>
                      <input type="text" inputMode="numeric" placeholder="Nhập số tiền..." value={newPaymentForm.amount}
                        onChange={(e) => setNewPaymentForm({ ...newPaymentForm, amount: moneyInput(e.target.value) })} className={modalInput} />
                      <span className="text-[10px] text-slate-400">{formatVND(newPaymentForm.amount)}</span>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Ngày đóng</label>
                      <input type="date" value={newPaymentForm.date}
                        onChange={(e) => setNewPaymentForm({ ...newPaymentForm, date: e.target.value })} className={modalInput} />
                    </div>
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Phương thức</label>
                    <select value={newPaymentForm.method} onChange={(e) => setNewPaymentForm({ ...newPaymentForm, method: e.target.value })} className={modalInput}>
                      <option value="Bank Transfer">Chuyển khoản ngân hàng</option>
                      <option value="Cash">Tiền mặt</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Ghi chú</label>
                    <input type="text" value={newPaymentForm.note}
                      onChange={(e) => setNewPaymentForm({ ...newPaymentForm, note: e.target.value })} className={modalInput} />
                  </div>
                  <button
                    onClick={() => {
                      const amount = toNum(newPaymentForm.amount);
                      if (amount <= 0) { showToast('Số tiền phải lớn hơn 0!', 'error'); return; }
                      if (!members.some((m) => m.id === newPaymentForm.memberId)) { showToast('Vui lòng chọn thành viên!', 'error'); return; }
                      const p = {
                        id: uid('P'),
                        memberId: newPaymentForm.memberId,
                        date: newPaymentForm.date || todayLocal(),
                        amount,
                        method: newPaymentForm.method,
                        type: 'Payment',
                        note: newPaymentForm.note.trim()
                      };
                      setPayments((prev) => [p, ...prev]);
                      setModalType(null);
                      showToast('Đã ghi nhận thanh toán & cập nhật công nợ!');
                    }}
                    className="w-full rounded-2xl bg-emerald-600 py-3 font-bold text-white"
                  >
                    Xác Nhận Thu Tiền
                  </button>
                </div>
              )}

              {modalType === 'NEW_EVENT' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Tên sự kiện / Tiệc</label>
                    <input type="text" value={newEventForm.name}
                      onChange={(e) => setNewEventForm({ ...newEventForm, name: e.target.value })} className={modalInput} />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Ngày tổ chức</label>
                    <input type="date" value={newEventForm.date}
                      onChange={(e) => setNewEventForm({ ...newEventForm, date: e.target.value })} className={modalInput} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-slate-400 block mb-1">Tổng chi phí</label>
                      <input type="text" inputMode="numeric" placeholder="0" value={newEventForm.totalCost}
                        onChange={(e) => setNewEventForm({ ...newEventForm, totalCost: moneyInput(e.target.value) })} className={modalInput} />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Quỹ nhóm tài trợ</label>
                      <input type="text" inputMode="numeric" placeholder="0" value={newEventForm.clubSponsoredAmount}
                        onChange={(e) => setNewEventForm({ ...newEventForm, clubSponsoredAmount: moneyInput(e.target.value) })} className={modalInput} />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-400">Người tham gia ({eventCount})</label>
                      <div className="flex gap-2">
                        <button className="text-[#4772FA] font-bold"
                          onClick={() => setNewEventForm({ ...newEventForm, participantIds: members.filter((m) => m.status === 'Active').map((m) => m.id) })}>
                          Tất cả Active
                        </button>
                        <button className="text-slate-400 font-bold" onClick={() => setNewEventForm({ ...newEventForm, participantIds: [] })}>Bỏ chọn</button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2">
                      {members.filter((m) => m.status !== 'Archived').map((m) => {
                        const checked = newEventForm.participantIds.includes(m.id);
                        return (
                          <label key={m.id} className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 cursor-pointer ${checked ? 'bg-[#4772FA]/10 text-[#4772FA] font-bold' : ''}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setNewEventForm((f) => ({
                                ...f,
                                participantIds: checked ? f.participantIds.filter((id) => id !== m.id) : [...f.participantIds, m.id]
                              }))}
                              className="h-4 w-4 accent-[#4772FA]"
                            />
                            <span className="truncate">{m.nickname || m.fullName}</span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-slate-500">
                      Chia {formatVND(eventNet)} cho {eventCount} người ≈ <b>{formatVND(eventCount ? Math.floor(eventNet / eventCount) : 0)}</b>/người
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      if (!newEventForm.name.trim()) { showToast('Vui lòng nhập tên sự kiện!', 'error'); return; }
                      if (toNum(newEventForm.totalCost) <= 0) { showToast('Tổng chi phí phải lớn hơn 0!', 'error'); return; }
                      if (eventCount === 0) { showToast('Hãy chọn ít nhất 1 người tham gia!', 'error'); return; }
                      const ev = {
                        id: uid('EV'),
                        name: newEventForm.name.trim(),
                        date: newEventForm.date || todayLocal(),
                        totalCost: toNum(newEventForm.totalCost),
                        clubSponsoredAmount: Math.min(toNum(newEventForm.clubSponsoredAmount), toNum(newEventForm.totalCost)),
                        payerMemberId: null,
                        paidFromClubCash: true,
                        allocationMethod: 'EQUAL',
                        notes: '',
                        participants: newEventForm.participantIds.map((memberId) => ({ memberId, customShare: 0 }))
                      };
                      setEvents((prev) => [ev, ...prev]);
                      setModalType(null);
                      showToast('Đã tạo sự kiện đặc biệt & phân bổ chi phí!');
                    }}
                    className="w-full rounded-2xl bg-[#4772FA] py-3 font-bold text-white"
                  >
                    Tạo Sự Kiện & Chia Tiền
                  </button>
                </div>
              )}

              {modalType === 'NEW_INVENTORY' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Tên lô cầu mua vào</label>
                    <input type="text" value={newInvForm.itemName}
                      onChange={(e) => setNewInvForm({ ...newInvForm, itemName: e.target.value })} className={modalInput} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-slate-400 block mb-1">Số lượng (quả)</label>
                      <input type="text" inputMode="numeric" placeholder="0" value={newInvForm.quantity}
                        onChange={(e) => setNewInvForm({ ...newInvForm, quantity: moneyInput(e.target.value) })} className={modalInput} />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Đơn giá / quả</label>
                      <input type="text" inputMode="numeric" placeholder="0" value={newInvForm.unitPrice}
                        onChange={(e) => setNewInvForm({ ...newInvForm, unitPrice: moneyInput(e.target.value) })} className={modalInput} />
                    </div>
                  </div>
                  <p className="text-slate-500">Thành tiền: <b>{formatVND(toNum(newInvForm.quantity) * toNum(newInvForm.unitPrice))}</b></p>
                  <button
                    onClick={() => {
                      const qty = toNum(newInvForm.quantity);
                      const price = toNum(newInvForm.unitPrice);
                      if (qty <= 0) { showToast('Số lượng phải lớn hơn 0!', 'error'); return; }
                      const inv = {
                        id: uid('INV'),
                        date: todayLocal(),
                        itemName: newInvForm.itemName.trim() || 'Lô cầu',
                        quantity: qty,
                        unitPrice: price,
                        totalCost: qty * price,
                        method: 'Bank Transfer',
                        note: ''
                      };
                      setInventoryPurchases((prev) => [inv, ...prev]);
                      setModalType(null);
                      showToast(`Đã nhập kho thêm ${inv.quantity} quả cầu!`);
                    }}
                    className="w-full rounded-2xl bg-[#4772FA] py-3 font-bold text-white"
                  >
                    Xác Nhận Nhập Kho
                  </button>
                </div>
              )}

              {modalType === 'PURGE_SESSIONS' && (() => {
                const sessionPays = payments.filter((p) => p.sessionId);
                const otherPays = payments.filter((p) => !p.sessionId);
                const sum = (list) => list.reduce((a, p) => a + toNum(p.amount), 0);
                const nothing = sessions.length === 0 && sessionPays.length === 0 && (!purgeAllPayments || otherPays.length === 0);
                return (
                  <div className="space-y-4 text-xs">
                    <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3 space-y-1.5 text-rose-700 dark:text-rose-300">
                      <div className="font-bold">Sẽ xoá vĩnh viễn:</div>
                      <div className="flex justify-between gap-2"><span>Buổi đánh (kể cả Nháp, đã khoá sổ)</span><b>{sessions.length} buổi</b></div>
                      <div className="flex justify-between gap-2"><span>Khoản thu theo buổi</span><b>{sessionPays.length} khoản • {formatVND(sum(sessionPays))}</b></div>
                      <div className="flex justify-between gap-2"><span>Công nợ phát sinh từ các buổi</span><b>Về 0</b></div>
                    </div>
                    <label className="flex items-start gap-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={purgeAllPayments}
                        onChange={(e) => setPurgeAllPayments(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-rose-500"
                      />
                      <span>
                        <b>Xoá luôn các khoản thu khác</b> (đóng quỹ trước, đóng lẻ không gắn với buổi): {otherPays.length} khoản • {formatVND(sum(otherPays))}
                        <span className="block text-slate-400 mt-0.5">Bỏ chọn thì các khoản này được giữ lại làm số dư của thành viên.</span>
                      </span>
                    </label>
                    <p className="text-slate-500">
                      Giữ nguyên: danh sách thành viên, mẫu buổi đánh, sự kiện/tiệc và kho cầu. Không thể hoàn tác – nên tải Backup trước khi xoá.
                    </p>
                    <button onClick={handleDownloadBackup} className="w-full rounded-2xl bg-slate-100 dark:bg-slate-800 py-2.5 font-bold text-[#4772FA] flex items-center justify-center gap-2">
                      <Download className="h-4 w-4" /> Tải Backup trước khi xoá
                    </button>
                    <button
                      disabled={nothing}
                      onClick={handlePurgeSessions}
                      className="w-full rounded-2xl bg-rose-500 py-3 font-bold text-white flex items-center justify-center gap-2 disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" /> {nothing ? 'Không có gì để xoá' : 'Xóa vĩnh viễn'}
                    </button>
                  </div>
                );
              })()}

              {modalType === 'BACKUP' && (
                <div className="space-y-4 text-xs">
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-1.5">
                    <div className="font-bold text-slate-600 dark:text-slate-300">Bộ nhớ trên máy</div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Nơi lưu</span>
                      <b>{boot.backend === 'idb' ? 'IndexedDB (không giới hạn 5 MB)' : 'localStorage dự phòng (~5 MB)'}</b>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Đã dùng</span>
                      <b>{fmtBytes(storageInfo?.usage)}{storageInfo?.quota ? ` / ${fmtBytes(storageInfo.quota)}` : ''}</b>
                    </div>
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-slate-400">Chống tự xoá</span>
                      {storageInfo?.persisted ? (
                        <b className="text-emerald-600">Đã bảo vệ</b>
                      ) : (
                        <button
                          onClick={async () => {
                            const ok = await requestPersistence();
                            refreshStorageInfo();
                            showToast(ok ? 'iOS đã cho phép giữ dữ liệu vĩnh viễn.' : 'Chưa được cấp quyền – hãy cài app ra Màn hình chính rồi thử lại.', ok ? 'success' : 'error');
                          }}
                          className="rounded-lg bg-[#4772FA]/10 px-2 py-1 font-bold text-[#4772FA]"
                        >
                          Chưa – Bật bảo vệ
                        </button>
                      )}
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Trạng thái lưu</span>
                      <b className={saveStatus.state === 'error' ? 'text-rose-500' : 'text-emerald-600'}>
                        {saveStatus.state === 'error' ? 'Lỗi – chưa lưu' : saveStatus.state === 'saving' ? 'Đang lưu…' : 'Đã lưu'}
                      </b>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Phiên bản dữ liệu</span>
                      <b>v{SCHEMA_VERSION}</b>
                    </div>
                  </div>
                  {!isStandalone() && (
                    <div className="rounded-2xl bg-[#4772FA]/5 border border-[#4772FA]/20 p-3 text-slate-600 dark:text-slate-300">
                      <b className="text-[#4772FA]">Cài app lên iPhone để dùng offline:</b> mở bằng Safari → nút Chia sẻ → “Thêm vào MH chính”. App sẽ mở được cả khi không có mạng và iOS giữ dữ liệu bền hơn.
                    </div>
                  )}
                  <p className="text-slate-500">
                    Dữ liệu được tự động lưu trên máy này. Hãy tải bản sao lưu JSON định kỳ để cất vào iCloud Drive / Google Drive phòng khi đổi máy hoặc xoá dữ liệu trình duyệt.
                  </p>
                  <button onClick={handleDownloadBackup} className="w-full rounded-2xl bg-[#4772FA] py-3 font-bold text-white flex items-center justify-center gap-2">
                    <Download className="h-4 w-4" /> Tải Xuống Bản Backup (.json)
                  </button>
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
                    <label className="block font-bold mb-2">Khôi phục từ file Backup:</label>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleRestoreBackup}
                      className="w-full text-xs file:mr-3 file:rounded-xl file:border-0 file:bg-slate-200 dark:file:bg-slate-700 file:px-3 file:py-2 file:font-bold"
                    />
                  </div>
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
                    <button onClick={handleResetSample} className="w-full rounded-2xl bg-rose-500/10 py-2.5 font-bold text-rose-500 flex items-center justify-center gap-2">
                      <RotateCcw className="h-4 w-4" /> Xoá hết, bắt đầu lại
                    </button>
                  </div>
                </div>
              )}

            </div>
          </div>
        )}

        {confirmState && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm p-6"
            onClick={(e) => { if (e.target === e.currentTarget) setConfirmState(null); }}
          >
            <div role="alertdialog" aria-modal="true" className="w-full max-w-xs rounded-3xl bg-white dark:bg-[#1C1C1E] p-5 shadow-2xl text-center space-y-4">
              <p className="text-sm font-semibold leading-relaxed">{confirmState.message}</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setConfirmState(null)}
                  className="rounded-2xl bg-slate-100 dark:bg-slate-800 py-2.5 text-sm font-bold text-slate-600 dark:text-slate-300"
                >
                  Huỷ
                </button>
                <button
                  autoFocus
                  onClick={() => {
                    const fn = confirmState.onConfirm;
                    setConfirmState(null);
                    fn();
                  }}
                  className={`rounded-2xl py-2.5 text-sm font-bold text-white ${confirmState.danger ? 'bg-rose-500' : 'bg-[#4772FA]'}`}
                >
                  {confirmState.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        )}

        <nav className="fixed bottom-0 inset-x-0 z-40 backdrop-blur-xl bg-white/90 dark:bg-[#1C1C1E]/90 border-t border-slate-200/80 dark:border-slate-800 pb-safe">
          <div className="mx-auto max-w-md grid grid-cols-5 py-2">
            {[
              { id: 'overview', label: 'Tổng quan', icon: LayoutGrid },
              { id: 'sessions', label: 'Buổi đánh', icon: Calendar },
              { id: 'members', label: 'Thành viên', icon: Users },
              { id: 'finance', label: 'Tài chính', icon: Wallet },
              { id: 'reports', label: 'Báo cáo', icon: BarChart3 }
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => goTab(tab.id)}
                  className={`flex flex-col items-center justify-center py-1 transition ${isActive ? 'text-[#4772FA]' : 'text-slate-400 hover:text-slate-600'}`}
                >
                  <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.5px]' : 'stroke-[1.8px]'}`} />
                  <span className="mt-1 text-[10px] font-bold">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
