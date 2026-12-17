import {
  AlertCircle,
  Archive,
  CheckCircle2,
  DatabaseBackup,
  FilePlus2,
  Layers,
  LogOut,
  Menu,
  Palette,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmModal } from './components/ConfirmModal';
import { ForcePasswordChangeView } from './components/ForcePasswordChangeView';
import { LoginView } from './components/LoginView';
import { QuoteViewModal } from './components/QuoteViewModal';
import { SettingsBackupModal } from './components/SettingsBackupModal';

// Heavy workspace views are code-split and loaded on demand.
const AdminView = lazy(() => import('./components/AdminView').then((m) => ({ default: m.AdminView })));
const CustomerQuoteView = lazy(() =>
  import('./components/CustomerQuoteView').then((m) => ({ default: m.CustomerQuoteView }))
);
const IssuedQuotesView = lazy(() =>
  import('./components/IssuedQuotesView').then((m) => ({ default: m.IssuedQuotesView }))
);
const MetalColorsView = lazy(() =>
  import('./components/MetalColorsView').then((m) => ({ default: m.MetalColorsView }))
);
const MetalProductsView = lazy(() =>
  import('./components/MetalProductsView').then((m) => ({ default: m.MetalProductsView }))
);
const ServicesView = lazy(() =>
  import('./components/ServicesView').then((m) => ({ default: m.ServicesView }))
);

const VIEW_FALLBACK = (
  <div className="flex items-center justify-center py-16 text-xs font-medium text-slate-500">
    Loading view...
  </div>
);
import { roleHasPermission, type PermissionKey } from '../shared/permissions.ts';
import { DEFAULT_QUOTE_KIND, QUOTE_KIND_WORDS, type QuoteKind } from '../shared/quoteKind.ts';
import type { CopiedSizeResolution } from '../shared/size.ts';
import type {
  AppTab,
  AuthUser,
  IssuedQuoteDetail,
  MetalColor,
  MetalProduct,
  QuoteDraftLine,
  QuoteDraftState,
  Service,
  ToastMessage,
} from './types';
import { apiFetch, setUnauthorizedHandler } from './utils/api';
import { describeCopiedQuote } from './utils/copyNotice';
import { todayIsoDate } from './utils/format';
import { reorderByIds } from './utils/reorder';

function createEmptyDraft(): QuoteDraftState {
  return {
    // A cleared draft is neither kind: the empty state's two buttons are what start a table
    // (ADR-0021). Recording the kind on the first Line is what makes it a quote of one kind.
    kind: null,
    customer_name: '',
    customer_address: '',
    seller_name: '',
    quote_date: todayIsoDate(),
    down_payment_pct: null,
    senior_discount_pct: null,
    // A new quote records a quantity and a note on every Line until the seller says otherwise.
    without_quantity_and_notes: false,
    items: [],
    copiedFromQuoteNumber: null,
  };
}

function hasPermission(user: AuthUser | null, key: PermissionKey): boolean {
  if (!user || !user.is_active) return false;
  return roleHasPermission(user.role, user.permissions, key);
}

interface CopyQuoteApiResponse {
  customer_name: string;
  customer_address: string;
  seller_name: string;
  down_payment_pct: number | null;
  senior_discount_pct: number | null;
  quote_date: string;
  source_quote_number: string;
  /** The Components the copy left out, by the name they were sold under (ADR-0005). */
  dropped_components?: string[];
  items: Array<{
    product_id: number | null;
    material_type: string;
    sizeResolution: CopiedSizeResolution;
    color_id: number | null;
    /** Null when the Product is Fixed Price: such a Line has no quantity to carry. */
    quantity: number | null;
    note: string;
    productIssue: 'unavailable' | 'deleted' | 'no-colors' | null;
    colorIssue: 'unavailable' | 'deleted' | null;
    fallbackProductName: string;
    fallbackColorName: string;
    fallbackColorHex: string;
    /** The Components sold beneath this Product, carried across rather than flattened. */
    components: Array<{
      product_id: number | null;
      material_type: string;
      size_id: number | null;
      color_id: number | null;
      quantity: number | null;
      in_total: boolean;
      productIssue: 'unavailable' | 'deleted' | 'no-colors' | null;
      fallbackProductName: string;
      fallbackColorName: string;
    }>;
  }>;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('quote');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [colors, setColors] = useState<MetalColor[]>([]);
  const [products, setProducts] = useState<MetalProduct[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  // Only the newest catalog read may write state, so a slow read cannot land on top of a save.
  const catalogReadRef = useRef(0);

  const [draft, setDraft] = useState<QuoteDraftState>(createEmptyDraft);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<AppTab | null>(null);
  const [confirmClearDraftOpen, setConfirmClearDraftOpen] = useState(false);
  /** The other kind of quote asked for, while the draft holds something to lose. */
  const [pendingKindChange, setPendingKindChange] = useState<QuoteKind | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeQuoteDetail, setActiveQuoteDetail] = useState<IssuedQuoteDetail | null>(null);
  const [quotesRefreshSignal, setQuotesRefreshSignal] = useState(0);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const resetSessionUiState = useCallback(() => {
    setActiveQuoteDetail(null);
    setSettingsOpen(false);
    setPendingTabSwitch(null);
    setConfirmClearDraftOpen(false);
    setPendingKindChange(null);
    setMobileMenuOpen(false);
    setDraft(createEmptyDraft());
    setColors([]);
    setProducts([]);
    setServices([]);
  }, []);

  // Register global 401 session-expiration handler
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setCurrentUser(null);
      resetSessionUiState();
      setSessionNotice('Your session expired or was signed out. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [resetSessionUiState]);

  // Verify existing session cookie on startup
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (!active) return;
        if (res.ok) {
          const data = (await res.json()) as { user?: AuthUser };
          if (data.user) {
            setCurrentUser(data.user);
            setSessionNotice(null);
          }
        }
      } catch {
        // Stay on login screen if unreachable
      } finally {
        if (active) setAuthChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const canCustomerQuote = hasPermission(currentUser, 'customer_quote');
  const canViewIssued = hasPermission(currentUser, 'issued_quotes_view');
  const canManageIssued = hasPermission(currentUser, 'issued_quotes_manage');
  const canViewProducts = hasPermission(currentUser, 'products_view');
  const canManageProducts = hasPermission(currentUser, 'products_manage');
  const canViewServices = hasPermission(currentUser, 'services_view');
  const canManageServices = hasPermission(currentUser, 'services_manage');
  const canViewColors = hasPermission(currentUser, 'colors_view');
  const canManageColors = hasPermission(currentUser, 'colors_manage');
  const canReorderCatalog = hasPermission(currentUser, 'catalog_reorder');
  const canExport = hasPermission(currentUser, 'exports');
  const canBackupSettings = hasPermission(currentUser, 'backup_settings');
  const isAdmin = currentUser?.role === 'admin';

  const navItems = useMemo(() => {
    const items: Array<{ id: AppTab; label: string; icon: typeof FilePlus2 }> = [];
    if (canCustomerQuote) items.push({ id: 'quote', label: 'Customer Quote', icon: FilePlus2 });
    if (canViewIssued) items.push({ id: 'issued', label: 'Issued Quotes', icon: Archive });
    if (canViewProducts) items.push({ id: 'products', label: 'Products', icon: Layers });
    // Work sits directly beneath the goods it is sold beside.
    if (canViewServices) items.push({ id: 'services', label: 'Services', icon: Wrench });
    if (canViewColors) items.push({ id: 'colors', label: 'Colors', icon: Palette });
    if (isAdmin) items.push({ id: 'admin', label: 'Admin', icon: ShieldCheck });
    return items;
  }, [canCustomerQuote, canViewIssued, canViewProducts, canViewServices, canViewColors, isAdmin]);

  // Ensure activeTab always points to an allowed tab
  useEffect(() => {
    if (!currentUser || navItems.length === 0) return;
    if (!navItems.some((item) => item.id === activeTab)) {
      setActiveTab(navItems[0].id);
    }
  }, [currentUser, navItems, activeTab]);

  const loadCatalogs = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!currentUser) return;
      const needColors = canViewColors || canCustomerQuote;
      const needProducts = canViewProducts || canCustomerQuote;
      // A Service Quote picks its work from the catalog, so quoting asks for it as products do.
      const needServices = canViewServices || canCustomerQuote;

      if (!needColors && !needProducts && !needServices) {
        setColors([]);
        setProducts([]);
        setServices([]);
        return;
      }

      const read = ++catalogReadRef.current;
      // A silent read keeps the table exactly as drawn — no skeleton — so the list can be
      // re-read behind a save without the page appearing to reload.
      if (!options.silent) setCatalogLoading(true);
      try {
        const [colorsRes, productsRes, servicesRes] = await Promise.all([
          needColors ? apiFetch('/api/colors') : Promise.resolve(null),
          needProducts ? apiFetch('/api/products') : Promise.resolve(null),
          needServices ? apiFetch('/api/services') : Promise.resolve(null),
        ]);

        if (
          (colorsRes && !colorsRes.ok) ||
          (productsRes && !productsRes.ok) ||
          (servicesRes && !servicesRes.ok)
        ) {
          throw new Error('Failed to load catalog data.');
        }

        const [colorsData, productsData, servicesData] = await Promise.all([
          colorsRes ? (colorsRes.json() as Promise<MetalColor[]>) : Promise.resolve([]),
          productsRes ? (productsRes.json() as Promise<MetalProduct[]>) : Promise.resolve([]),
          servicesRes ? (servicesRes.json() as Promise<Service[]>) : Promise.resolve([]),
        ]);

        if (read !== catalogReadRef.current) return;
        setColors(colorsData);
        setProducts(productsData);
        setServices(servicesData);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to load catalog.');
      } finally {
        if (!options.silent) setCatalogLoading(false);
      }
    },
    [currentUser, canViewColors, canViewProducts, canViewServices, canCustomerQuote, notify]
  );

  useEffect(() => {
    if (currentUser) {
      void loadCatalogs();
    }
  }, [currentUser, loadCatalogs]);

  /** Re-reads both catalogs without touching `catalogLoading`: the table stays on screen. */
  const refreshCatalogsSilently = useCallback(() => loadCatalogs({ silent: true }), [loadCatalogs]);

  // --- Catalog writes that land in the table itself -------------------------------
  // Every save hands back the row it wrote, so the list takes it directly. Only a change that
  // can reach a *different* row (a Product's declarations) asks for the silent re-read above.
  //
  // A write also outranks every read already in flight: that read would answer with a row
  // older than this one, so it is dropped instead of allowed to overwrite what was just saved.
  const writeColors = useCallback((update: (prev: MetalColor[]) => MetalColor[]) => {
    catalogReadRef.current += 1;
    setColors(update);
  }, []);

  const writeProducts = useCallback((update: (prev: MetalProduct[]) => MetalProduct[]) => {
    catalogReadRef.current += 1;
    setProducts(update);
  }, []);

  const writeServices = useCallback((update: (prev: Service[]) => Service[]) => {
    catalogReadRef.current += 1;
    setServices(update);
  }, []);

  const handleColorSaved = useCallback(
    (saved: MetalColor) => {
      writeColors((prev) => {
        const index = prev.findIndex((c) => c.id === saved.id);
        if (index === -1) return [...prev, saved]; // the server appends a new Color last
        const next = [...prev];
        next[index] = saved;
        return next;
      });
    },
    [writeColors]
  );

  const handleColorRemoved = useCallback(
    (id: number) => {
      writeColors((prev) => prev.filter((c) => c.id !== id));
    },
    [writeColors]
  );

  const handleColorOrderSaved = useCallback(
    (ids: number[]) => {
      writeColors((prev) => reorderByIds(prev, ids));
    },
    [writeColors]
  );

  const handleProductSaved = useCallback(
    (saved: MetalProduct) => {
      writeProducts((prev) => {
        const index = prev.findIndex((p) => p.id === saved.id);
        if (index === -1) return [...prev, saved]; // the server appends a new Product last
        const next = [...prev];
        next[index] = saved;
        return next;
      });
    },
    [writeProducts]
  );

  const handleProductPatched = useCallback(
    (id: number, patch: Partial<MetalProduct>) => {
      writeProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    },
    [writeProducts]
  );

  const handleProductRemoved = useCallback(
    (id: number) => {
      writeProducts((prev) => prev.filter((p) => p.id !== id));
    },
    [writeProducts]
  );

  const handleProductOrderSaved = useCallback(
    (ids: number[]) => {
      writeProducts((prev) => reorderByIds(prev, ids));
    },
    [writeProducts]
  );

  const handleServiceSaved = useCallback(
    (saved: Service) => {
      writeServices((prev) => {
        const index = prev.findIndex((s) => s.id === saved.id);
        if (index === -1) return [...prev, saved]; // the server appends a new Service last
        const next = [...prev];
        next[index] = saved;
        return next;
      });
    },
    [writeServices]
  );

  const handleServicePatched = useCallback(
    (id: number, patch: Partial<Service>) => {
      writeServices((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    },
    [writeServices]
  );

  const handleServiceRemoved = useCallback(
    (id: number) => {
      writeServices((prev) => prev.filter((s) => s.id !== id));
    },
    [writeServices]
  );

  const handleServiceOrderSaved = useCallback(
    (ids: number[]) => {
      writeServices((prev) => reorderByIds(prev, ids));
    },
    [writeServices]
  );

  const isDraftDirty = Boolean(
    currentUser && (draft.items.length > 0 || draft.customer_name.trim() !== '')
  );

  // Warn if closing browser tab with an unissued quote draft
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDraftDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDraftDirty]);

  const handleLoginSuccess = (user: AuthUser) => {
    setSessionNotice(null);
    setCurrentUser(user);
    if (user.role === 'admin' || user.permissions.customer_quote) {
      setActiveTab('quote');
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear client state even if request failed
    } finally {
      setCurrentUser(null);
      resetSessionUiState();
      setSessionNotice(null);
    }
  };

  /**
   * Asks for the other kind of quote. Changing it clears everything the draft holds, so it is
   * always asked rather than done — even a draft with no rows may carry a customer, a date or a
   * share of the total, and none of them is worth losing to a stray click (ADR-0021).
   */
  const requestKindChange = (kind: QuoteKind) => {
    if ((draft.kind ?? DEFAULT_QUOTE_KIND) === kind) return;
    setPendingKindChange(kind);
  };

  const requestTabChange = (target: AppTab) => {
    setMobileMenuOpen(false);
    if (target === activeTab) return;
    if (activeTab === 'quote' && isDraftDirty) {
      setPendingTabSwitch(target);
      return;
    }
    setActiveTab(target);
  };

  const confirmLeaveDraft = () => {
    const target = pendingTabSwitch;
    setDraft(createEmptyDraft());
    setPendingTabSwitch(null);
    if (target) {
      setActiveTab(target);
    }
  };

  const handleQuoteIssued = (detail: IssuedQuoteDetail) => {
    setDraft(createEmptyDraft());
    setQuotesRefreshSignal((n) => n + 1);
    setActiveQuoteDetail(detail);
  };

  const handleCopyToNewQuote = async (quoteId: number) => {
    try {
      const res = await apiFetch(`/api/quotes/${quoteId}/copy`, { method: 'POST' });
      const data = (await res.json()) as CopyQuoteApiResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to copy quote.');
      }

      const mappedItems: QuoteDraftLine[] = data.items.map((item, idx) => ({
        kind: 'product',
        rowKey: `copied-${Date.now()}-${idx}`,
        product_id: item.product_id,
        material_type: item.material_type ?? '',
        sizeResolution: item.sizeResolution,
        color_id: item.color_id,
        // The quantity comes across; the Unit is read from today's Product instead, so a
        // Product that changed how it sells reprices honestly (ADR-0011). A Product that has
        // become Fixed Price carries no quantity, so the row opens with an empty one.
        quantity_input: item.quantity === null ? '' : String(item.quantity),
        note_input: item.note ?? '',
        // The Components come across under the Product that carried them, re-read from
        // today's catalog and flagged like any Line — never flattened into Lines of their own.
        components: item.components.map((component) => ({
          product_id: component.product_id,
          material_type: component.material_type ?? '',
          size_id: component.size_id,
          color_id: component.color_id,
          quantity_input: component.quantity === null ? '' : String(component.quantity),
          in_total: component.in_total,
          // Why the catalog could not re-link the Component, so the row says Unavailable
          // rather than claiming a withheld Product was deleted.
          productIssue: component.productIssue,
          fallbackProductName: component.fallbackProductName,
          fallbackColorName: component.fallbackColorName,
        })),
        productIssue: item.productIssue,
        colorIssue: item.colorIssue,
        fallbackProductName: item.fallbackProductName,
        fallbackColorName: item.fallbackColorName,
        fallbackColorHex: item.fallbackColorHex,
      }));

      setDraft({
        // An archived Line is a Product's, so the draft it builds is a Product Quote.
        kind: 'product',
        customer_name: data.customer_name,
        customer_address: data.customer_address ?? '',
        seller_name: data.seller_name,
        quote_date: data.quote_date,
        down_payment_pct: data.down_payment_pct ?? null,
        senior_discount_pct: data.senior_discount_pct ?? null,
        // The copy carries the Lines' quantities across, so it starts out recording them.
        without_quantity_and_notes: false,
        items: mappedItems,
        copiedFromQuoteNumber: data.source_quote_number,
      });
      setActiveQuoteDetail(null);
      setActiveTab('quote');
      notify(
        'success',
        describeCopiedQuote(data.source_quote_number, data.dropped_components ?? [])
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to copy quote.');
    }
  };

  const handleRestored = async () => {
    setDraft(createEmptyDraft());
    await loadCatalogs();
    setQuotesRefreshSignal((n) => n + 1);
    try {
      const res = await apiFetch('/api/auth/me');
      if (res.ok) {
        const data = (await res.json()) as { user?: AuthUser };
        if (data.user) setCurrentUser(data.user);
      }
    } catch {
      // Ignore refresh failure
    }
  };

  const headerTitleMap: Record<AppTab, string> = {
    quote: 'Customer Quote',
    issued: 'Issued Quotes',
    products: 'Products',
    services: 'Services',
    colors: 'Colors',
    admin: 'Admin',
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[var(--color-canvas)] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3.5 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            <img
              src="/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg"
              alt="AdelCo Inc."
              className="h-9 w-9 object-contain"
            />
          </div>
          <p className="text-xs font-medium text-slate-500">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginView onLoginSuccess={handleLoginSuccess} sessionNotice={sessionNotice} />;
  }

  // Accounts flagged with must_change_password (e.g. the seeded default admin) are locked
  // to this screen until they set a new password — enforced server-side as well.
  if (currentUser.must_change_password) {
    return <ForcePasswordChangeView currentUser={currentUser} onDone={setCurrentUser} />;
  }

  const userInitial = (currentUser.display_name || currentUser.username || 'U').charAt(0).toUpperCase();

  return (
    <div className="min-h-screen bg-[var(--color-canvas)] text-slate-900 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/45 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Workspace Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-slate-200/80 bg-white shadow-sm transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Company Brand Lockup */}
        <div className="flex h-16 items-center justify-between border-b border-slate-100 px-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#eef4fc] p-1.5 ring-1 ring-[#084091]/10">
              <img
                src="/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg"
                alt="AdelCo Inc. Logo"
                className="h-full w-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <span className="block truncate font-display text-base font-bold tracking-tight text-[#084091] whitespace-nowrap">
                AdelCo Inc.
              </span>
              <span className="block truncate text-[10px] font-medium uppercase tracking-wider text-slate-400">
                Home Services
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="ui-icon-btn lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 px-3.5 py-4" aria-label="Primary">
          <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Workspace
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => requestTabChange(item.id)}
                className={`group flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold whitespace-nowrap transition-all ${
                  active
                    ? 'bg-[#084091] text-white shadow-sm shadow-[#084091]/20'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    active ? 'text-white' : 'text-slate-400 group-hover:text-slate-600'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Utility: Settings, with the backup archive for the administrator, plus the
            signed-in user and sign out. */}
        <div className="border-t border-slate-100 p-3.5 space-y-2.5">
          {canBackupSettings && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setSettingsOpen(true);
              }}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 whitespace-nowrap transition-colors"
            >
              <DatabaseBackup className="h-4 w-4 shrink-0 text-[#2a6f3b]" />
              <span>{isAdmin ? 'Backup & Settings' : 'Settings'}</span>
            </button>
          )}

          <div className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 p-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#084091]/10 font-display text-xs font-bold text-[#084091]">
                {userInitial}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-slate-900">
                  {currentUser.display_name}
                </div>
                <div className="truncate font-mono text-[10px] text-slate-500">
                  @{currentUser.username} · {isAdmin ? 'Admin' : 'User'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 shadow-2xs hover:border-red-200 hover:bg-red-50 hover:text-red-700 transition-colors"
              title="Sign Out"
            >
              <LogOut className="h-3 w-3" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-8 border-b border-slate-200/80 bg-white/90 px-6 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-bold text-slate-900 truncate whitespace-nowrap">
              {navItems.length > 0 ? headerTitleMap[activeTab] : 'Workspace Access'}
            </h1>
          </div>
        </header>

        {/* Active View Canvas */}
        <main className="flex-1 p-5 sm:p-6 lg:p-7">
          <div className="mx-auto max-w-[1320px] space-y-5">
            {navItems.length === 0 ? (
              <div className="ui-card px-6 py-14 text-center">
                <h2 className="text-sm font-semibold text-slate-900">No Modules Enabled</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Your account currently has no workspace modules enabled. Contact your administrator to adjust permissions.
                </p>
              </div>
            ) : (
              <Suspense fallback={VIEW_FALLBACK}>
                {activeTab === 'quote' && canCustomerQuote && (
                  <CustomerQuoteView
                    draft={draft}
                    onChangeDraft={setDraft}
                    products={products}
                    colors={colors}
                    services={services}
                    canExport={canExport}
                    onQuoteIssued={handleQuoteIssued}
                    onClearDraftConfirmed={() => setConfirmClearDraftOpen(true)}
                    onRequestKindChange={requestKindChange}
                    onNotify={notify}
                  />
                )}

                {activeTab === 'issued' && canViewIssued && (
                  <IssuedQuotesView
                    onOpenQuoteDetail={setActiveQuoteDetail}
                    onCopyToNewQuote={handleCopyToNewQuote}
                    onStartNewQuote={() => setActiveTab('quote')}
                    onNotify={notify}
                    refreshSignal={quotesRefreshSignal}
                    canManage={canManageIssued}
                    canExport={canExport}
                    canCreateQuote={canCustomerQuote}
                  />
                )}

                {activeTab === 'products' && canViewProducts && (
                  <MetalProductsView
                    products={products}
                    colors={colors}
                    loading={catalogLoading}
                    canManage={canManageProducts}
                    canReorder={canReorderCatalog}
                    canExport={canExport}
                    onSaved={handleProductSaved}
                    onPatched={handleProductPatched}
                    onRemoved={handleProductRemoved}
                    onOrderSaved={handleProductOrderSaved}
                    onRefresh={refreshCatalogsSilently}
                    onNotify={notify}
                  />
                )}

                {activeTab === 'services' && canViewServices && (
                  <ServicesView
                    services={services}
                    loading={catalogLoading}
                    canManage={canManageServices}
                    canReorder={canReorderCatalog}
                    canExport={canExport}
                    onSaved={handleServiceSaved}
                    onPatched={handleServicePatched}
                    onRemoved={handleServiceRemoved}
                    onOrderSaved={handleServiceOrderSaved}
                    onNotify={notify}
                  />
                )}

                {activeTab === 'colors' && canViewColors && (
                  <MetalColorsView
                    colors={colors}
                    loading={catalogLoading}
                    canManage={canManageColors}
                    canReorder={canReorderCatalog}
                    canExport={canExport}
                    onSaved={handleColorSaved}
                    onRemoved={handleColorRemoved}
                    onOrderSaved={handleColorOrderSaved}
                    onNotify={notify}
                  />
                )}

                {activeTab === 'admin' && isAdmin && (
                  <AdminView
                    currentUser={currentUser}
                    onCurrentUserUpdated={setCurrentUser}
                    onNotify={notify}
                  />
                )}
              </Suspense>
            )}
          </div>
        </main>
      </div>

      {/* Modals */}
      <QuoteViewModal
        detail={activeQuoteDetail}
        onClose={() => setActiveQuoteDetail(null)}
        onCopyToNewQuote={handleCopyToNewQuote}
        onNotify={notify}
        canExport={canExport}
        canCopy={canManageIssued && canCustomerQuote}
      />

      {canBackupSettings && (
        <SettingsBackupModal
          open={settingsOpen}
          canManageBackups={isAdmin}
          onClose={() => setSettingsOpen(false)}
          onRestored={handleRestored}
          onNotify={notify}
        />
      )}

      <ConfirmModal
        open={pendingTabSwitch !== null}
        title="Unsaved Quote Draft"
        message="You have an unissued quote in progress. If you leave Customer Quote now without issuing or exporting, your current draft items will be cleared. Leave anyway?"
        confirmLabel="Leave Without Saving"
        cancelLabel="Stay on Quote"
        tone="danger"
        onConfirm={confirmLeaveDraft}
        onCancel={() => setPendingTabSwitch(null)}
      />

      <ConfirmModal
        open={pendingKindChange !== null}
        title={`Switch to a ${QUOTE_KIND_WORDS[pendingKindChange ?? DEFAULT_QUOTE_KIND]}?`}
        message="Changing the kind of quote clears everything this draft holds - its rows and the customer details you have typed - and starts the other table. This cannot be undone."
        confirmLabel="Switch and clear"
        onConfirm={() => {
          setDraft({ ...createEmptyDraft(), kind: pendingKindChange });
          setPendingKindChange(null);
        }}
        onCancel={() => setPendingKindChange(null)}
      />

      <ConfirmModal
        open={confirmClearDraftOpen}
        title="Clear Quote Draft?"
        message="Are you sure you want to clear all items and customer details from the current unissued quote?"
        confirmLabel="Clear Draft"
        tone="danger"
        onConfirm={() => {
          setDraft(createEmptyDraft());
          setConfirmClearDraftOpen(false);
        }}
        onCancel={() => setConfirmClearDraftOpen(false)}
      />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-lg backdrop-blur-sm ${
                t.type === 'success'
                  ? 'border-emerald-200 bg-white/95 text-slate-900'
                  : 'border-red-200 bg-red-50/95 text-red-800'
              }`}
            >
              {t.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2a6f3b]" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              )}
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
