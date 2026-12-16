"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { ContextualSupport } from "@/components/contextual-support";
import { useServiceDrag } from "./use-service-drag";
import "./services-compact.css";
import "./services-editor-compact.css";
import { CompactFilters, dismissCompactFilters } from "@/components/compact-filters";
import { DeleteServicesButton } from "./delete-services-button";
import { invalidateServicesCatalogForMutation } from "@/lib/services-catalog-runtime";

import {
  createServiceAction,
  saveServiceConfigsAction,
} from "@/app/services/actions";
import {
  validateServiceConfig,
} from "@/lib/service-contract";
import { normalizeSearchText, searchTextMatches } from "@/lib/search-normalization";
import { groupServiceCatalog, isBookingOrderService, moveInList, serializeServiceOrder, serviceCategoryKey, serviceOrderSnapshot } from "@/lib/service-order";
import type {
  SaveServiceConfigsResult,
  ServiceConfigFieldErrors,
  ServiceConfigInput,
  ServiceBookingStaff,
  ServicesWorkspaceData,
  ServiceWorkspaceService,
} from "@/types/service";
import { ServicePhotoEditor } from "./service-photo-editor";
import { ServiceCategoryField } from "./service-category-field";
import { ServiceBookingStaffPicker } from "./service-booking-staff-picker";
import { ServiceAddOnPicker } from "./service-addon-picker";
import { isAddOnCategory as isAddOnCategoryDraft, isCatalogAddOn } from "@/lib/service-addons";
import { useRouter } from "next/navigation";
import {
  Activity,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";

type StatusFilter = "active" | "all" | "inactive" | "needs_setup" | "online";

type ServicesManagerProps = {
  data: ServicesWorkspaceData | null;
  pending?: boolean;
  error?: string;
  onRetry?: () => void | Promise<void>;
  initialServiceId: string | null;
  embedded?: boolean;
  expectedSalonId?: string;
  catalogScope?: string;
  onSaved?: () => void | Promise<void>;
};

// Used only for safe local derivations before the original reader resolves.
// Pending renders never expose these as counts, an empty catalog or authority.
const UNRESOLVED_WORKSPACE: ServicesWorkspaceData = { services: [], staff: [], addOnLinks: [], canManage: false };

const EMPTY_CREATE_DRAFT: Omit<ServiceConfigInput, "serviceId"> = {
  imageEnabled:false,imagePath:null,priceIsStarting:false,showDurationOnBooking:true,
  newAddOns: [],
  addOnServiceIds: [],
  basePrice: 0,
  bookingStaffIds: [],
  category: null,
  description: null,
  durationMinutes: 30,
  isActive: true,
  name: "",
  onlineBookingEnabled: false,
};

function classNames(...values: Array<false | null | string | undefined>) {
  return values.filter(Boolean).join(" ");
}

function money(value: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    style: "currency",
  }).format(value);
}

function serviceConfig(service: ServiceWorkspaceService): ServiceConfigInput {
  return {
    imageEnabled:service.image_enabled===true,imagePath:service.image_path??null,priceIsStarting:service.price_is_starting===true,
    newAddOns: [],
    addOnServiceIds: [...service.addOnServiceIds],
    basePrice: Number(service.base_price),
    bookingStaffIds: [...service.bookingStaffIds],
    category: service.category,
    description: service.description,
    durationMinutes: service.duration_minutes,
    isActive: service.is_active,
    name: service.name,
    onlineBookingEnabled: service.online_booking_enabled,
    showDurationOnBooking: service.show_duration_on_booking !== false,
    serviceId: service.id,
  };
}

function normalizedConfigKey(config: ServiceConfigInput) {
  return JSON.stringify({
    ...config,
    addOnServiceIds: [...config.addOnServiceIds],
    bookingStaffIds: [...config.bookingStaffIds],
    category: config.category?.trim() || null,
    description: config.description?.trim() || null,
    name: config.name.trim(),
  });
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}

function draftReadiness(
  config: ServiceConfigInput,
  data: ServicesWorkspaceData,
) {
  const selectedStaff = data.staff.filter((member) =>
    config.bookingStaffIds.includes(member.id),
  );
  const readyStaffCount = selectedStaff.filter((member) => member.bookingReady).length;
  const ready =
    config.isActive &&
    config.onlineBookingEnabled &&
    readyStaffCount > 0;

  return {
    bookingStaffCount: selectedStaff.length,
    label: !config.isActive
      ? "Unavailable"
      : !config.onlineBookingEnabled
        ? "Disabled"
        : readyStaffCount === 0
          ? "Needs setup"
          : "Ready",
    needsSetup: config.onlineBookingEnabled && !ready,
    ready,
    readyStaffCount,
  };
}

function Toggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const __vt = useWorkspaceTranslation();

  return (
    <button
      aria-checked={checked}
      aria-label={__vt(label)}
      className="services-toggle"
      data-state={checked ? "on" : "off"}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      role="switch"
      type="button"
    >
      <span aria-hidden="true" />
    </button>
  );
}

function FieldError({
  errors,
  field,
}: {
  errors: ServiceConfigFieldErrors;
  field: keyof ServiceConfigFieldErrors;
}) {
  return errors[field] ? (
    <span className="services-field-error"><WorkspaceText text={errors[field]!} /></span>
  ) : null;
}

function serviceConfigForSave(config: ServiceConfigInput): ServiceConfigInput {
  return isAddOnCategoryDraft(config.category) ? { ...config, addOnServiceIds: [], newAddOns: [] } : config;
}

function ServiceEditor({
  canManage, config, data, errors, onChange, onImageBusy,
  creating = false, expectedSalonId, onStaffCreated, onStaffBusy,
}: {
  canManage: boolean;
  config: ServiceConfigInput;
  data: ServicesWorkspaceData;
  errors: ServiceConfigFieldErrors;
  onChange: (patch: Partial<ServiceConfigInput>) => void;
  onImageBusy: (busy: boolean) => void;
  creating?: boolean;
  expectedSalonId?: string;
  onStaffCreated?: (staff: ServiceBookingStaff) => void;
  onStaffBusy?: (busy: boolean) => void;
}) {
  const t = useWorkspaceTranslation();
  const categories = ["Add-ons", ...data.services.map(item => item.category?.trim()).filter((item): item is string => Boolean(item))];
  const addOnCount = config.addOnServiceIds.length + (config.newAddOns?.length ?? 0);
  const salonId = expectedSalonId ?? data.salonId;
  const needsBookingStaff = config.isActive && config.onlineBookingEnabled &&
    !isAddOnCategoryDraft(config.category) && draftReadiness(config, data).readyStaffCount === 0;
  return (
    <div className="service-editor service-editor--detail">
      <div className="service-detail-core">
        <label className="services-field">
          <span><WorkspaceText text="Name" /></span>
          <input disabled={!canManage} maxLength={120} value={config.name} onChange={event => onChange({ name: event.target.value })} />
          <FieldError errors={errors} field="name" />
        </label>
        <div>
          <ServiceCategoryField value={config.category} categories={categories} disabled={!canManage} onChange={category => onChange({ category })} />
          <FieldError errors={errors} field="category" />
        </div>
        <div>
          <label className="services-field">
            <span><WorkspaceText text="Price" /></span>
            <span className="services-number-field">
              <span aria-hidden="true">$</span>
              <input disabled={!canManage} type="number" min={0} step="0.01" value={config.basePrice} onChange={event => onChange({ basePrice: Number(event.target.value) })} />
            </span>
            <FieldError errors={errors} field="basePrice" />
          </label>
          <label className="service-price-starting">
            <input type="checkbox" disabled={!canManage} checked={config.priceIsStarting === true} onChange={event => onChange({ priceIsStarting: event.target.checked })} />
            <WorkspaceText text="Starting price (+)" />
          </label>
        </div>
        <label className="services-field">
          <span><WorkspaceText text="Duration" /></span>
          <span className="services-number-field services-number-field--suffix">
            <input disabled={!canManage} type="number" min={1} max={1440} step={1} value={config.durationMinutes} onChange={event => onChange({ durationMinutes: Number(event.target.value) })} />
            <span aria-hidden="true"><WorkspaceText text="min" /></span>
          </span>
          <FieldError errors={errors} field="durationMinutes" />
        </label>
      </div>

      <section className="service-detail-group">
        <h3><WorkspaceText text="Status" /></h3>
        <div className="service-detail-status">
          <div className="service-editor__setting">
            <span><WorkspaceText text="Active" /></span>
            <Toggle checked={config.isActive} disabled={!canManage}
              label={t(creating ? "Set new service active state" : "Set service active state")}
              onChange={checked => onChange({ isActive: checked, ...(!checked ? { onlineBookingEnabled: false } : {}) })} />
          </div>
          <div className="service-editor__setting">
            <span><WorkspaceText text="Online booking" /></span>
            <Toggle checked={config.onlineBookingEnabled} disabled={!canManage || !config.isActive}
              label={t(creating ? "Enable online booking for new service" : "Enable online booking")}
              onChange={checked => onChange({ onlineBookingEnabled: checked })} />
          </div>
          <div className="service-editor__setting service-duration-visibility">
            <span><WorkspaceText text="Show duration to customers" /></span>
            <Toggle checked={config.showDurationOnBooking !== false} disabled={!canManage}
              label={t("Show duration to customers")}
              onChange={checked => onChange({ showDurationOnBooking: checked })} />
          </div>
        </div>
        {needsBookingStaff ? <p className="services-inline-warning" role="status"><WorkspaceText text="Select a staff member who accepts online bookings so customers can book this service." /></p> : null}
      </section>

      <section className="service-detail-group">
        <h3><WorkspaceText text="More details" /></h3>
        <details className="service-editor-disclosure" open={errors.description ? true : undefined}>
          <summary><WorkspaceText text="Description & photo" /><span className="service-detail-fold-meta" aria-hidden="true">&#8250;</span></summary>
          <div className="service-editor-disclosure__body">
            <label className="services-field">
              <span><WorkspaceText text="Description" /></span>
              <textarea disabled={!canManage} rows={3} maxLength={2000} value={config.description ?? ""} onChange={event => onChange({ description: event.target.value || null })} />
              <FieldError errors={errors} field="description" />
            </label>
            <ServicePhotoEditor enabled={config.imageEnabled === true} path={config.imagePath} disabled={!canManage}
              expectedSalonId={salonId} onChange={onChange} onBusyChange={onImageBusy} />
          </div>
        </details>

        <details className="service-editor-disclosure" hidden={creating && !config.onlineBookingEnabled} open={errors.bookingStaffIds ? true : undefined}>
          <summary aria-label={t("Staff")}>
            <WorkspaceText text="Staff who perform the service" />
            <span className="service-detail-fold-meta">{config.bookingStaffIds.length} <WorkspaceText text="selected" /> <span aria-hidden="true">&#8250;</span></span>
          </summary>
          <div className="service-editor-disclosure__body">
            {creating && onStaffBusy && onStaffCreated ? <ServiceBookingStaffPicker staff={data.staff} selectedIds={config.bookingStaffIds} disabled={!canManage}
              canCreate={data.canManageStaff === true} expectedSalonId={salonId}
              onChange={bookingStaffIds => onChange({ bookingStaffIds })} onBusyChange={onStaffBusy} onCreated={onStaffCreated} />
            : <>
              <div className="booking-option-list">
                {data.staff.map(member => <label className="booking-option-row booking-option-row--with-avatar" key={member.id}>
                  <input type="checkbox" disabled={!canManage || (!member.isActive && !config.bookingStaffIds.includes(member.id))}
                    checked={config.bookingStaffIds.includes(member.id)}
                    onChange={event => onChange({ bookingStaffIds: event.target.checked ? [...config.bookingStaffIds, member.id] : config.bookingStaffIds.filter(id => id !== member.id) })} />
                  <span className="booking-option-row__avatar" aria-hidden="true">{initials(member.displayName)}</span>
                  <span className="booking-option-row__body"><strong>{member.displayName}</strong><span><WorkspaceText text={member.bookingReady ? "Online booking enabled" : member.isActive ? "Online booking off" : "Inactive professional"} /></span></span>
                </label>)}
              </div>
            </>}
            <FieldError errors={errors} field="bookingStaffIds" />
          </div>
        </details>

        {!isAddOnCategoryDraft(config.category) ? (
          <details className="service-editor-disclosure" open={errors.addOnServiceIds ? true : undefined}>
            <summary><WorkspaceText text="Add-ons" /><span className="service-detail-fold-meta">{addOnCount} <span aria-hidden="true">&#8250;</span></span></summary>
            <div className="service-editor-disclosure__body">
              <ServiceAddOnPicker parentServiceId={config.serviceId} services={data.services} selectedIds={config.addOnServiceIds} newAddOns={config.newAddOns ?? []} disabled={!canManage}
                onChange={(addOnServiceIds, newAddOns) => onChange({ addOnServiceIds, newAddOns })} />
              <FieldError errors={errors} field="addOnServiceIds" />
            </div>
          </details>
        ) : null}
      </section>
    </div>
  );
}

function CreateServiceDrawer({
  data,
  embedded = false,
  expectedSalonId,
  canManage,
  onClose,
  onCreated,
  onStaffCreated,
  initialCategory,
}: {
  data: ServicesWorkspaceData;
  expectedSalonId?: string;
  initialCategory?: string | null;
  embedded?: boolean;
  canManage: boolean;
  onClose: () => void;
  onCreated: (serviceId: string, category: string | null) => void | Promise<void>;
  onStaffCreated: (staff: ServiceBookingStaff) => void;
}) {
  const __vt = useWorkspaceTranslation();

  const [baseline] = useState<ServiceConfigInput>({ ...EMPTY_CREATE_DRAFT, category: initialCategory ?? null, serviceId: null });
  const [draft, setDraft] = useState(baseline);
  const dirty = normalizedConfigKey(draft) !== normalizedConfigKey(baseline);
  const [result, setResult] = useState<SaveServiceConfigsResult | null>(null);
  const [isPending, startTransition] = useTransition();
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [imageUploading,setImageUploading]=useState(false);
  const busy = isPending || creatingStaff || imageUploading;
  const [attempted, setAttempted] = useState(false);
  const savedConfig = serviceConfigForSave(draft);
  const errors = attempted ? validateServiceConfig(savedConfig).fieldErrors : {};
  const creationRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (embedded) creationRef.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [embedded]);

  function closeWithConfirmation() {
    if (!busy && (!dirty || window.confirm(__vt("Discard this new service draft?")))) onClose();
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy && (!dirty || window.confirm(__vt("Discard this new service draft?")))) onClose();
    }

    if (embedded) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, dirty, onClose, embedded, __vt]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setAttempted(true);
    const validation = validateServiceConfig(savedConfig);

    if (!validation.valid || !canManage) {
      setResult({
        message:
          Object.values(validation.fieldErrors)[0] ??
          "You do not have permission to create services.",
        ok: false,
      });
      return;
    }

    setResult(null);
    startTransition(async () => {
      let response: SaveServiceConfigsResult;
      try { response = await createServiceAction(savedConfig, expectedSalonId ?? data.salonId); }
      catch { setResult({ ok: false, message: "Could not create service. Your changes are still here. Please try again." }); return; }
      setResult(response);

      if (response.ok && response.serviceIds[0]) {
        await onCreated(response.serviceIds[0], draft.category?.trim() || null);
      }
    });
  }

  return (
    <div ref={creationRef} className={embedded ? "service-create-inline" : "service-drawer-backdrop"} role="presentation" data-settings-dirty={dirty || undefined}
      onKeyDown={embedded ? (event) => { if (event.key === "Escape") { event.stopPropagation(); closeWithConfirmation(); } } : undefined}>

      <aside
        aria-labelledby="new-service-title"
        aria-modal={embedded ? undefined : true}
        className="service-drawer"
        role={embedded ? "region" : "dialog"}
      >
        <header className="service-detail-header">
          <button type="button" className="service-detail-back" aria-label={__vt("Close new service drawer")} disabled={busy} onClick={closeWithConfirmation}>&#8249;</button>
          <h2 id="new-service-title"><WorkspaceText text="New service" /></h2>
        </header>

        <form className="service-drawer__form" onSubmit={submit}>
          <fieldset className="service-drawer__content" disabled={!canManage || busy}>
            {result && !result.ok ? (
              <p className="services-message services-message--error">
                <WorkspaceText text={result.message} />
              </p>
            ) : null}

            <ServiceEditor
              creating
              canManage={canManage && !busy}
              config={{ ...draft, serviceId: null }}
              data={data}
              errors={errors}
              expectedSalonId={expectedSalonId}
              onChange={patch => setDraft(current => ({ ...current, ...patch }))}
              onImageBusy={setImageUploading}
              onStaffBusy={setCreatingStaff}
              onStaffCreated={onStaffCreated}
            />
          </fieldset>

          <footer className="service-detail-footer">
            <button
              className="services-button services-button--secondary"
              disabled={busy}
              onClick={onClose}
              type="button"
            >
              <WorkspaceText text="Cancel" />
            </button>
            <button
              className="services-button services-button--primary"
              disabled={busy}
              type="submit"
            >
              <WorkspaceText text={isPending ? "Creating..." : "Create service"} />
            </button>
          </footer>
        </form>
      </aside>
    </div>
  );
}

function serviceCatalogUrl(salonId: string | undefined, embedded: boolean) {
  const url = new URL(window.location.href);
  if (embedded) {
    return salonId && url.pathname === "/settings" && url.searchParams.get("section") === "salon-" + salonId + "-services" ? url : null;
  }
  return url.pathname === "/services" ? url : null;
}

export function ServicesManager({
  data: workspace,
  pending = false,
  error,
  onRetry,
  initialServiceId,
  embedded = false,
  expectedSalonId,
  catalogScope,
  onSaved,
}: ServicesManagerProps) {
  const awaitingData = pending || !workspace;
  const initialData = awaitingData ? UNRESOLVED_WORKSPACE : workspace;
  const __vt = useWorkspaceTranslation();
  const catalogSalonIds = [...new Set(initialData.services.map(service => service.salon_id))];
  const catalogSalonId = expectedSalonId ?? (catalogSalonIds.length === 1 ? catalogSalonIds[0] : undefined);
  const invalidateCatalogMutation = () => invalidateServicesCatalogForMutation(catalogScope, catalogSalonId);

  const [imageUploading,setImageUploading]=useState(false);
  const router = useRouter();
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [selection, setSelection] = useState<{salonId?: string; ids: string[]}>({ids: []});
  const [selecting, setSelecting] = useState(false);
  const [selectionPurpose, setSelectionPurpose] = useState<"move" | "delete">("delete");
  const [bulkCategory, setBulkCategory] = useState<string | null>(null);
  const [reviewingMove, setReviewingMove] = useState(false);
  const [createdStaff, setCreatedStaff] = useState<Array<ServiceBookingStaff & {catalogSalonId?:string}>>([]);
  const data = useMemo(()=>({...initialData, services: initialData.services.filter(service => !removedIds.includes(service.id)), staff:[...initialData.staff,...createdStaff.filter(member=>member.catalogSalonId===catalogSalonId&&!initialData.staff.some(existing=>existing.id===member.id))]}),[initialData,createdStaff,catalogSalonId,removedIds]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const initiallyRequestedService = data.services.find(service => service.id === initialServiceId);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [expandedServiceId, setExpandedServiceId] = useState<string | null>(
    initialServiceId,
  );
  const [editorPlacement, setEditorPlacement] = useState<{id:string; category:string|null} | null>(null);
  const [drafts, setDrafts] = useState<Record<string, ServiceConfigInput>>({});
  const [serviceErrors, setServiceErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<SaveServiceConfigsResult | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createMounted, setCreateMounted] = useState(false);
  // Settings retains its sections with Activity. An inline creation form is
  // a draft there, so pausing the section must not dismiss and unmount it.
  useTransientOverlay(() => setShowCreate(false), showCreate && !embedded);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [arrangedCategories, setArrangedCategories] = useState<Record<string, string | null>>({});
  const [serviceOrder, setServiceOrder] = useState<string[] | null>(null);
  const [categoryOrder, setCategoryOrder] = useState<string[] | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [requestedServiceId, setRequestedServiceId] = useState(initialServiceId);
  if (requestedServiceId !== initialServiceId) {
    setRequestedServiceId(initialServiceId);
    setExpandedServiceId(initialServiceId);
    setEditorPlacement(null);
    if (initialServiceId) {
      setShowCreate(false);
      setReordering(false);
      setSelecting(false);
      setQuery("");
      setCategory("all");
      setStatus("all");
      setCollapsed(new Set());
    }
  }
  const catalogRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function restoreServiceDetail() {
      const url = serviceCatalogUrl(catalogSalonId, embedded);
      if (!url) return;
      const id = url.searchParams.get("service");
      if (id) {
        setShowCreate(false);
        setReordering(false);
        setSelecting(false);
      }
      setExpandedServiceId(id);
      setEditorPlacement(null);
    }

    window.addEventListener("popstate", restoreServiceDetail);
    return () => window.removeEventListener("popstate", restoreServiceDetail);
  }, [catalogSalonId, embedded]);

  function openServiceDetail(id: string, category: string | null) {
    setEditorPlacement({ id, category });
    setExpandedServiceId(id);
    const url = serviceCatalogUrl(catalogSalonId, embedded);
    if (url && url.searchParams.get("service") !== id) {
      const hadDetail = url.searchParams.has("service");
      url.searchParams.set("service", id);
      const href = url.pathname + url.search + url.hash;
      if (hadDetail) {
        window.history.replaceState({ fromServiceCatalog: window.history.state?.fromServiceCatalog === true }, "", href);
      } else {
        window.history.pushState({ fromServiceCatalog: true }, "", href);
      }
    }
    requestAnimationFrame(() => detailRef.current?.querySelector<HTMLButtonElement>(".service-detail-back")?.focus({ preventScroll: true }));
  }

  function closeServiceDetail(useHistory = true) {
    setExpandedServiceId(null);
    const url = serviceCatalogUrl(catalogSalonId, embedded);
    if (url?.searchParams.has("service")) {
      if (useHistory && window.history.state?.fromServiceCatalog === true) {
        window.history.back();
      } else {
        url.searchParams.delete("service");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
    }
    requestAnimationFrame(() => {
      const row = catalogRef.current?.querySelector<HTMLElement>('[data-order-service="' + CSS.escape(expandedServiceId ?? "") + '"]');
      (row?.querySelector<HTMLButtonElement>("button.service-row__open") ?? catalogRef.current?.querySelector<HTMLInputElement>('input[type="search"]'))?.focus({ preventScroll: true });
    });
  }
  const [preview, setPreview] = useState(false);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const [orderAnnouncement, setOrderAnnouncement] = useState("");

  const [isPending, startTransition] = useTransition();
  const dirtyIds = Object.keys(drafts);
  const selectedIds = selection.salonId === catalogSalonId ? selection.ids.filter(id => data.services.some(service => service.id === id)) : [];
  const setSelectedIds = (ids: string[]) => setSelection({salonId: catalogSalonId, ids});
  const normalizedQuery = normalizeSearchText(query);
  const selectedServices = data.services.filter(service => selectedIds.includes(service.id));
  const movingServices = bulkCategory === null ? [] : selectedServices.filter(service => serviceCategoryKey(service.category) !== bulkCategory);
  const bulkLimit = selectionPurpose === "move" ? 100 : 500;
  const bulkTooLarge = (selectionPurpose === "move" ? movingServices.length : selectedServices.length) > bulkLimit;

  const effectiveConfigs = useMemo(
    () =>
      new Map(
        data.services.map((service) => [
          service.id,
          drafts[service.id] ?? serviceConfig(service),
        ]),
      ),
    [data.services, drafts],
  );
  const originalCategoryOrder = groupServiceCatalog(data.services).map(group => group.key);
  const effectiveCategoryOrder = [...new Set([
    ...originalCategoryOrder,
    ...data.services.map(service => serviceCategoryKey(effectiveConfigs.get(service.id)?.category ?? null)),
  ])];
  const groups = groupServiceCatalog(data.services.map(service => ({ ...service,
    category: effectiveConfigs.get(service.id)?.category ?? null,
    name: effectiveConfigs.get(service.id)?.name ?? service.name,
  })), null, effectiveCategoryOrder);
  // Keep the edited row in its original category while the editor is open.
  const displayGroups = groupServiceCatalog(data.services.map(service => ({ ...service,
    category: service.id === expandedServiceId
      ? (editorPlacement?.id === service.id ? editorPlacement.category : service.category)
      : effectiveConfigs.get(service.id)?.category ?? null,
    name: effectiveConfigs.get(service.id)?.name ?? service.name,
  })), null, effectiveCategoryOrder);
  const arrangeGroups = groupServiceCatalog(
    data.services.filter(isBookingOrderService).map(service => ({
      ...service,
      category: Object.hasOwn(arrangedCategories, service.id) ? arrangedCategories[service.id] : service.category,
    })),
    serviceOrder,
    [...new Set([...(categoryOrder ?? originalCategoryOrder), ...Object.values(arrangedCategories).map(serviceCategoryKey)])],
  );
  const selectedService = data.services.find(service => service.id === expandedServiceId);
  const selectedConfig = selectedService && effectiveConfigs.get(selectedService.id);
  const hasDetail = !awaitingData && (showCreate || Boolean(selectedService && selectedConfig));
  const orderDirty = data.services.some(service => isBookingOrderService(service) && drafts[service.id] &&
    serviceCategoryKey(drafts[service.id].category) !== serviceCategoryKey(service.category));
  const arrangedOrderDirty = serviceOrder !== null || categoryOrder !== null;
  const hasChanges = dirtyIds.length > 0 || arrangedOrderDirty;
  const filtered = Boolean(normalizedQuery || category !== "all" || status !== "all");
  const canReorder = data.canManage && reordering && !isPending && !imageUploading;
  useEffect(() => {
    if (preview) previewDialog.current?.showModal();
  }, [preview]);
  const categories = groups.map(group => group.key || "Uncategorized");
  const visibleServices = data.services.filter((service) => {
    const config = effectiveConfigs.get(service.id) ?? serviceConfig(service);
    const readiness = draftReadiness(config, data);
    const bookingService = !isCatalogAddOn({ ...service, category: config.category });
    const matchesQuery =
      !normalizedQuery ||
      searchTextMatches(
        [config.name, config.category, config.description],
        normalizedQuery,
      );
    const matchesCategory =
      category === "all" || (config.category?.trim() || "Uncategorized") === category ||
      (service.id === expandedServiceId && (editorPlacement?.id === service.id ? editorPlacement.category?.trim() || "Uncategorized" : service.category?.trim() || "Uncategorized") === category);
    const matchesStatus =
      status === "all" ||
      (status === "active" && config.isActive) ||
      (status === "inactive" && !config.isActive) ||
      (status === "online" && bookingService && config.isActive && config.onlineBookingEnabled) ||
      (status === "needs_setup" && bookingService && readiness.needsSetup);

    return matchesQuery && matchesCategory && matchesStatus;
  });

  useEffect(() => {
    if (!hasChanges) {
      return;
    }

    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }

    function confirmNavigation(event: MouseEvent) {
      const target = event.target;
      const anchor =
        target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;

      if (
        !anchor ||
        anchor.target === "_blank" ||
        anchor.download ||
        anchor.href === window.location.href
      ) {
        return;
      }

      const destination = new URL(anchor.href);
      if (embedded && anchor.closest(".settings-hub") && destination.origin === window.location.origin &&
        destination.pathname === "/settings" && destination.searchParams.has("section")) return;

      if (!window.confirm(__vt("Discard unsaved service changes and leave this page?"))) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [hasChanges, embedded, __vt]);

  useEffect(() => {
    if (!message?.ok) return;
    const timer = window.setTimeout(() => setMessage(current => current?.ok ? null : current), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);

  function moveCategory(key: string, to: number) {
    if (!canReorder) return;
    const from = arrangeGroups.findIndex(group => group.key === key);
    if (from === to || to < 0 || to >= arrangeGroups.length) return;
    setCategoryOrder(moveInList(arrangeGroups.map(group => group.key), from, to));
    setOrderAnnouncement(__vt("Category moved. Save changes to apply."));
  }

  function stageCategory(serviceId: string, category: string) {
    const baseline = data.services.find(service => service.id === serviceId);
    if (!baseline) return;
    setArrangedCategories(current => {
      const next = { ...current };
      if (serviceCategoryKey(baseline.category) === category) delete next[serviceId];
      else next[serviceId] = category || null;
      return next;
    });
  }

  function moveService(id: string, targetId: string, targetCategory?: string) {
    if (!canReorder || id === targetId) return;
    const ids = arrangeGroups.flatMap(group => group.services.map(service => service.id));
    if (!ids.includes(id) || !ids.includes(targetId)) return;
    setServiceOrder(moveInList(ids, ids.indexOf(id), ids.indexOf(targetId)));
    if (targetCategory !== undefined) stageCategory(id, targetCategory);
    setOrderAnnouncement(__vt("Service moved. Save changes to apply."));
  }

  function moveToCategory(id: string, key: string) {
    if (!canReorder) return;
    const service = data.services.find(item => item.id === id);
    if (!service || !isBookingOrderService(service)) return;
    stageCategory(id, key);
    const ids = arrangeGroups.flatMap(group => group.services.map(item => item.id)).filter(item => item !== id);
    const target = arrangeGroups.find(group => group.key === key)?.services.filter(item => item.id !== id).at(-1)?.id;
    ids.splice(target ? ids.indexOf(target) + 1 : ids.length, 0, id);
    setServiceOrder(ids);
    setOrderAnnouncement(__vt("Service moved. Save changes to apply."));
  }

  const { handleProps } = useServiceDrag({enabled: canReorder && !imageUploading, onDrop: (source, target) => {
    if (source.kind === "category") moveCategory(source.key, arrangeGroups.findIndex(group => group.key === target.categoryKey));
    else if (target.serviceId) moveService(source.key, target.serviceId, target.categoryKey);
    else moveToCategory(source.key, target.categoryKey);
  }});
  function dragHandle(kind: "category" | "service", key: string, name: string) {
    return canReorder ? <button {...handleProps(kind,key)} className="services-drag-handle" type="button" aria-label={__vt(`Drag ${name}`)}>⠿</button> : null;
  }
  function chooseAction(event: React.MouseEvent<HTMLButtonElement>, action: "arrange" | "move" | "delete" | "preview") {
    dismissCompactFilters(event.currentTarget);
    if (action === "preview") { setPreview(true); return; }
    setSelectedIds([]); closeServiceDetail(false);
    setBulkCategory(null); setReviewingMove(false);
    if (action === "arrange") { setSelecting(false); setReordering(true); }
    else { setReordering(false); setSelectionPurpose(action); setSelecting(true); }
  }

  function updateService(
    service: ServiceWorkspaceService,
    patch: Partial<ServiceConfigInput>,
  ) {
    const baseline = serviceConfig(service);
    setDrafts((current) => {
      const next = {
        ...(current[service.id] ?? baseline),
        ...patch,
      };

      if (normalizedConfigKey(next) === normalizedConfigKey(baseline)) {
        const remaining = { ...current };
        delete remaining[service.id];
        return remaining;
      }

      return { ...current, [service.id]: next };
    });
    setServiceErrors((current) => {
      const remaining = { ...current };
      delete remaining[service.id];
      return remaining;
    });
    setMessage(null);
  }

  async function servicesDeleted(ids: string[]) {
    setRemovedIds(current => [...new Set([...current, ...ids])]);
    setSelectedIds([]); closeServiceDetail(false);
    setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id))));
    setMessage({ok: true, serviceIds: ids, message: `${ids.length} service${ids.length === 1 ? "" : "s"} deleted.`});
    await invalidateCatalogMutation(); await refreshAfterSave();
  }
  async function refreshAfterSave() {
    try {
      if (onSaved) await onSaved();
      else router.refresh();
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
      setMessage({ ok: false, message: "Saved, but the service list could not refresh. Reload the list to see the latest values." });
    }
  }

  function saveAll(
    scopedDrafts?: Record<string, ServiceConfigInput>,
    afterSave?: () => void,
    arrangement?: typeof arrangeGroups,
  ) {
    const changes = scopedDrafts ?? drafts;
    const savingIds = Object.keys(changes);
    if (awaitingData || !data.canManage || isPending || imageUploading || (!savingIds.length && !arrangement)) return;
    const mustSaveOrder = Boolean(arrangement) || data.services.some(service =>
      isBookingOrderService(service) && changes[service.id] &&
      serviceCategoryKey(changes[service.id].category) !== serviceCategoryKey(service.category),
    );
    // Write only the exact changes selected by the current action.
    const orderGroups = arrangement ?? (mustSaveOrder
      ? groupServiceCatalog(
        data.services.map(service => changes[service.id] ? { ...service, category: changes[service.id].category } : service),
        null,
        [...new Set([...originalCategoryOrder, ...Object.values(changes).map(change => serviceCategoryKey(change.category))])],
      )
      : groups);
    const configs = savingIds.map(serviceId => serviceConfigForSave(changes[serviceId]));
    const firstInvalid = configs.find(
      (config) => !validateServiceConfig(config).valid,
    );

    if (firstInvalid) {
      if (!afterSave) setExpandedServiceId(firstInvalid.serviceId ?? null);
      setQuery(""); setStatus("all"); setCategory("all");
      setCollapsed(current => { const next = new Set(current); next.delete(serviceCategoryKey(firstInvalid.category)); return next; });
      setMessage({
        message: "Review the highlighted fields before saving.",
        ok: false,
      });
      return;
    }

    setMessage(null);
    startTransition(async () => {
      let response: SaveServiceConfigsResult;
      try { response = await saveServiceConfigsAction(configs, expectedSalonId, mustSaveOrder ? {
        expected: serviceOrderSnapshot(data.services), next: serializeServiceOrder(orderGroups),
      } : undefined); }
      catch { setMessage({ ok: false, message: "Could not save services. Your changes are still here. Please try again." }); return; }
      setMessage(response);

      if (response.ok) {
        await invalidateCatalogMutation();
        if (arrangement) {
          const saved = new Map(configs.map(config => [config.serviceId, config]));
          setDrafts(current => {
            const next = { ...current };
            for (const service of data.services) {
              const draft = current[service.id], persisted = saved.get(service.id);
              if (!draft || !persisted || serviceCategoryKey(draft.category) !== serviceCategoryKey(service.category)) continue;
              next[service.id] = { ...draft, category: persisted.category };
              if (normalizedConfigKey(serviceConfigForSave(next[service.id])) === normalizedConfigKey(persisted)) delete next[service.id];
            }
            return next;
          });
          discardArrangement();
        } else {
          setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => !savingIds.includes(id))));
        }
        setServiceErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => !savingIds.includes(id))));
        await refreshAfterSave();
        afterSave?.();
      } else {
        setServiceErrors(
          response.serviceErrors ??
            Object.fromEntries(
              savingIds.map((serviceId) => [serviceId, response.message]),
            ),
        );
      }
    });
  }

  function closeSelection() {
    setSelecting(false);
    setSelectedIds([]);
    setReviewingMove(false);
    setBulkCategory(null);
  }

  function saveBulkMove() {
    if (bulkCategory === null || bulkTooLarge || movingServices.some(service => drafts[service.id])) return;
    const changes: Record<string, ServiceConfigInput> = {};
    for (const service of movingServices) {
      changes[service.id] = {
        ...serviceConfig(service),
        category: bulkCategory || null,
        ...(isAddOnCategoryDraft(bulkCategory) ? { addOnServiceIds: [], newAddOns: [] } : {}),
      };
    }
    saveAll(changes, closeSelection);
  }

  function cancelServiceEdit(serviceId: string) {
    setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== serviceId)));
    setServiceErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== serviceId)));
    setMessage(null);
    closeServiceDetail();
  }

  function discardArrangement() {
    setOrderAnnouncement("");
    setServiceOrder(null);
    setCategoryOrder(null);
    setArrangedCategories({});
    setReordering(false);
  }

  function saveArrangement() {
    const moved = Object.fromEntries(data.services.filter(service => Object.hasOwn(arrangedCategories, service.id))
      .map(service => [service.id, { ...serviceConfig(service), category: arrangedCategories[service.id] }]));
    saveAll(moved, undefined, arrangeGroups);
  }

  function discardAll() {
    setDrafts({});
    setServiceErrors({});
    setMessage(null);
  }

  function closeCreate() {
    setShowCreate(false);
    setCreateMounted(false);
  }

  async function handleCreated(serviceId: string, createdCategory: string | null) {
    setCategory(createdCategory || "Uncategorized");
    setQuery("");
    setStatus("all");
    await invalidateCatalogMutation();
    closeCreate();
    const requestedId = serviceCatalogUrl(catalogSalonId, embedded)?.searchParams.get("service");
    if (!requestedId) openServiceDetail(serviceId, createdCategory);
    setMessage({ message: "Service created.", ok: true, serviceIds: [serviceId] });
    if (embedded) await refreshAfterSave();
    if (!embedded) { router.replace(`/services?service=${serviceId}`); }
  }

  return (
    <main className={embedded ? "services-page services-compact settings-inline-services" : "services-page services-compact"} data-service-detail={hasDetail || undefined} data-settings-dirty={hasChanges || undefined}>
      <div className="services-page__frame services-page__content">
        {!awaitingData && refreshFailed ? <button type="button" className="services-button" disabled={isPending || imageUploading} onClick={() => startTransition(async () => { if (onSaved) await refreshAfterSave(); else { router.refresh(); setRefreshFailed(false); } })}><WorkspaceText text="Reload service list" /></button> : null}


        {!awaitingData && initialServiceId && !initiallyRequestedService ? (
          <p role="status" className="services-message">
            <WorkspaceText text="This service is no longer available in this salon." />
          </p>
        ) : null}

        {!awaitingData && !data.canManage ? (
          <p className="services-message">
            <WorkspaceText text="You have read-only access to the service catalog." />
          </p>
        ) : null}

        {!awaitingData && message ? (
          <p
            role={message.ok ? "status" : "alert"}
            className={classNames(
              "services-message",
              message.ok
                ? "services-message--success"
                : "services-message--error",
            )}
          >
            <WorkspaceText text={message.message} />
          </p>
        ) : null}

        <div className="service-workspace-panes">
        <div ref={catalogRef} className="service-workspace-catalog">
        <fieldset disabled={awaitingData} className="m-0 min-w-0 border-0 p-0">
        <header className="services-compact-header"><h1><WorkspaceText text="Services & prices" /></h1><div className="services-compact-header__actions">
          {data.canManage && <button className="services-button services-button--primary" aria-label={__vt(createMounted && !showCreate ? "Resume new service" : "New service")} disabled={showCreate || isPending || imageUploading || reordering} onClick={() => { closeServiceDetail(false); setSelecting(false); setCreateMounted(true); setShowCreate(true); }} type="button">{createMounted && !showCreate ? <WorkspaceText text="Resume" /> : <>+ <WorkspaceText text="New" /></>}</button>}
          {!reordering ? <CompactFilters label={__vt("Service actions")} icon={<span aria-hidden="true">⋯</span>}>
            <div className="services-action-menu">
              {data.canManage && <><button type="button" disabled={isPending || imageUploading} onClick={event => chooseAction(event,"arrange")}><WorkspaceText text="Arrange categories & services" /></button>
              <button type="button" disabled={isPending || imageUploading} onClick={event => chooseAction(event,"move")}><WorkspaceText text="Select to move category…" /></button>
              <button type="button" disabled={isPending || imageUploading} onClick={event => chooseAction(event,"delete")}><WorkspaceText text="Select to delete…" /></button></>}
              <button type="button" onClick={event => chooseAction(event,"preview")}><WorkspaceText text="Preview booking" /></button>
            </div>
          </CompactFilters> : null}
          {!awaitingData && !embedded && <ContextualSupport />}
        </div></header>
        {!reordering && <div className="services-compact-search">
          <label className="services-search min-w-0 flex-1">
            <span className="sr-only"><WorkspaceText text="Search services" /></span>
            <input
              onChange={(event) => setQuery(event.target.value)}
              placeholder={__vt("Search services")}
              type="search"
              value={query}
            />
          </label>
          <CompactFilters label={__vt("Service filters")} active={category !== "all" || status !== "all"}>
            <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="mb-1 block text-xs font-medium"><WorkspaceText text="Category" /></span>
            <select className="h-11 w-full rounded-lg border border-zinc-300 bg-white px-2"
              onChange={(event) => setCategory(event.target.value)}
              value={category}
            >
              <option value="all"><WorkspaceText text="All categories" /></option>
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-xs font-medium"><WorkspaceText text="Status" /></span>
            <select className="h-11 w-full rounded-lg border border-zinc-300 bg-white px-2"
              onChange={(event) => setStatus(event.target.value as StatusFilter)}
              value={status}
            >
              <option value="all"><WorkspaceText text="All statuses" /></option>
              <option value="active"><WorkspaceText text="Active" /></option>
              <option value="inactive"><WorkspaceText text="Inactive" /></option>
              <option value="online"><WorkspaceText text="Online" /></option>
              <option value="needs_setup"><WorkspaceText text="Needs setup" /></option>
            </select>
          </label>
            </div>
          </CompactFilters>
        </div>}
        </fieldset>
        {awaitingData ? <section className="services-page__empty" aria-busy={!error}>
          {error ? <div role="alert"><p><WorkspaceText text={error} /></p>{onRetry && <button type="button" className="services-button services-button--secondary" onClick={() => void onRetry()}><WorkspaceText text="Try again" /></button>}</div> : <p role="status"><WorkspaceText text="Loading services…" /></p>}
        </section> : <>
        <span className="sr-only" role="status">{orderAnnouncement}</span>
        {reordering && <div className="services-mode-bar"><span><WorkspaceText text={filtered ? "Showing all services to arrange. Filters resume when you close." : "Drag to reorder, or use the move buttons."} /></span><button type="button" className="services-text-action" disabled={isPending || imageUploading} onClick={discardArrangement}><WorkspaceText text="Close arranging" /></button></div>}
        {filtered && !reordering && <div className="services-mode-bar"><span>{visibleServices.length} <WorkspaceText text="matching services" /></span><button type="button" className="services-text-action" onClick={() => {setQuery("");setCategory("all");setStatus("all");}}><WorkspaceText text="Clear filters" /></button></div>}
        {selecting && data.canManage && <section className="services-bulk-actions" aria-label={__vt("Selected services")}>
          <div className="services-mode-bar">
            <strong><WorkspaceText text={selectionPurpose === "move" ? reviewingMove ? "Review category change" : "Select services to move" : "Select services to delete"} /></strong>
            <button type="button" className="services-text-action" disabled={isPending || imageUploading} onClick={closeSelection}><WorkspaceText text="Cancel" /></button>
          </div>
          {reviewingMove && bulkCategory !== null ? (
            <div className="service-bulk-review">
              <p><WorkspaceText text="Move to category" /> <strong><WorkspaceText text={bulkCategory || "Uncategorized"} /></strong></p>
              <ul>
                {movingServices.map(service => <li key={service.id}>{service.name} · <WorkspaceText text={service.category || "Uncategorized"} /></li>)}
              </ul>
              <div className="services-category-actions">
                <button type="button" className="services-text-action" disabled={isPending} onClick={() => setReviewingMove(false)}><WorkspaceText text="Back to selection" /></button>
                <button type="button" className="services-button services-button--primary" disabled={isPending || imageUploading || bulkTooLarge || !movingServices.length || movingServices.some(service => drafts[service.id])} onClick={saveBulkMove}><WorkspaceText text={isPending ? "Saving..." : "Save move"} /></button>
              </div>
            </div>
          ) : <div className="services-bulk-actions__controls">
            <label><input type="checkbox" aria-label={__vt("Select all visible services")}
              disabled={isPending || imageUploading || !visibleServices.length}
              checked={visibleServices.length > 0 && visibleServices.every(service => selectedIds.includes(service.id))}
              onChange={event => setSelectedIds(event.target.checked ? [...new Set([...selectedIds, ...visibleServices.map(service => service.id)])] : selectedIds.filter(id => !visibleServices.some(service => service.id === id)))} /> <WorkspaceText text="Select all results" /></label>
            <span>{selectedIds.length} <WorkspaceText text="selected" /></span>
            {selectedServices.some(service => !visibleServices.some(visible => visible.id === service.id)) ? (
              <span role="status">{selectedServices.filter(service => !visibleServices.some(visible => visible.id === service.id)).length} <WorkspaceText text="selected outside these results" /></span>
            ) : null}
            {selectionPurpose === "delete" ? (
              <DeleteServicesButton key={catalogSalonId} ids={selectedIds} expectedSalonId={catalogSalonId}
                names={selectedServices.map(service => ({ name: service.name, category: service.category }))}
                disabled={isPending || imageUploading || bulkTooLarge || selectedIds.some(id => Boolean(drafts[id]))} onDeleted={servicesDeleted} />
            ) : <>
              <select aria-label={__vt("Destination category")} value={bulkCategory === null ? "" : "category:" + bulkCategory} onChange={event => setBulkCategory(event.target.value.slice("category:".length))}>
                <option value="" disabled><WorkspaceText text="Choose a category" /></option>
                <option value="category:"><WorkspaceText text="Uncategorized" /></option>
                {groups.filter(group => group.key).map(group => <option key={group.key} value={"category:" + group.key}>{group.label}</option>)}
              </select>
              <button type="button" className="services-text-action" disabled={!movingServices.length || movingServices.some(service => drafts[service.id]) || bulkTooLarge || isPending || imageUploading} onClick={() => setReviewingMove(true)}><WorkspaceText text="Review move" /></button>
            </>}
          </div>}
          {bulkTooLarge ? <p role="status"><WorkspaceText text={selectionPurpose === "move" ? "Select at most 100 services to move at once." : "Select at most 500 services to delete at once."} /></p> : null}
          {(selectionPurpose === "delete" ? selectedServices : movingServices).some(service => Boolean(drafts[service.id])) && <p><WorkspaceText text={selectionPurpose === "delete" ? "Save or cancel changes to the selected services before deleting." : "Save or cancel changes to the selected services before moving."} /></p>}
        </section>}
        {(reordering ? arrangeGroups.length === 0 : data.services.length === 0) ? (
          <section className="services-page__empty">
            <h2><WorkspaceText text="No services yet" /></h2>
            <p><WorkspaceText text="Create the first service when the salon catalog is ready." /></p>
          </section>
        ) : !reordering && visibleServices.length === 0 ? (
          <section className="services-page__empty">
            <h2><WorkspaceText text="No matching services" /></h2>
            <p><WorkspaceText text="Try a different search, category, or status." /></p>
          </section>
        ) : (
          <section className="services-list" aria-label={__vt("Salon services")}>
            <div className="services-list__rows">
              {(reordering ? arrangeGroups : displayGroups).map((group, groupIndex) => {
                const matching = reordering ? group.services : group.services.filter(service => visibleServices.some(item => item.id === service.id));
                if (!matching.length) return null;
                return <section className="services-category" key={group.key} data-order-category={group.key} aria-label={group.label}>
                  <header className="services-category__header">
                    {dragHandle("category", group.key, group.label)}
                    <button type="button" className="services-category__title" aria-expanded={(!collapsed.has(group.key) || (filtered && !reordering))} onClick={() => setCollapsed(current => {
                      const next = new Set(current); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next;
                    })}><strong><WorkspaceText text={group.label}/></strong><span>{matching.length}</span><span aria-hidden="true">{collapsed.has(group.key) ? "▸" : "▾"}</span></button>
                    {canReorder ? <div className="services-category__moves">
                      <button type="button" className="services-text-action" aria-label={__vt(`Move ${group.label} up`)} disabled={groupIndex === 0} onClick={() => moveCategory(group.key, groupIndex - 1)}>↑</button>
                      <button type="button" className="services-text-action" aria-label={__vt(`Move ${group.label} down`)} disabled={groupIndex === arrangeGroups.length - 1} onClick={() => moveCategory(group.key, groupIndex + 1)}>↓</button>
                    </div> : null}
                  </header>
                  {(!collapsed.has(group.key) || (filtered && !reordering)) ? matching.map((service) => {
                const config = reordering ? serviceConfig(service) : effectiveConfigs.get(service.id) ?? serviceConfig(service);
                const readiness = draftReadiness(config, data);
                const expanded = !showCreate && expandedServiceId === service.id;
                const dirty = !reordering && Boolean(drafts[service.id]);

                return (
                  <article
                    className="service-row"
                    data-dirty={dirty || undefined}
                    data-expanded={expanded || undefined}
                    key={service.id}
                    data-order-service={service.id}
                  >
                    {selecting && data.canManage ? <label className="services-row-select"><input type="checkbox" aria-label={__vt(`Select ${config.name}`)} checked={selectedIds.includes(service.id)} disabled={isPending || imageUploading || reviewingMove} onChange={event => setSelectedIds(event.target.checked ? [...selectedIds,service.id] : selectedIds.filter(id => id !== service.id))} /><WorkspaceText text="Select" /></label> : null}
                    <div className="service-row__summary">
                      {dragHandle("service", service.id, config.name)}
                      <button aria-expanded={expanded} aria-label={__vt(`${expanded ? "Close" : data.canManage ? "Edit" : "View"} ${config.name}`)} className="service-row__open" disabled={reordering || selecting || imageUploading || showCreate || isPending} onClick={() => expanded ? closeServiceDetail() : openServiceDetail(service.id, config.category)} type="button">
                        <span className="service-row__name"><strong><WorkspaceText text={config.name || "Untitled service"} /></strong>{dirty && <em><WorkspaceText text="Unsaved" /></em>}</span>
                        <span className="service-row__meta">{money(config.basePrice)}{config.priceIsStarting ? "+" : ""} · {config.durationMinutes} <WorkspaceText text="min" /></span>
                        {(!isCatalogAddOn({ ...service, category: config.category }) || !config.isActive) ? <span className="service-row__status" data-state={readiness.ready ? "ready" : readiness.needsSetup ? "warning" : "neutral"}><WorkspaceText text={!config.isActive ? "Inactive" : !config.onlineBookingEnabled ? "Online off" : readiness.ready ? "Online ready" : "Needs setup"} /></span> : null}
                        <span className="service-row__chevron" aria-hidden="true">{expanded ? "⌃" : "›"}</span>
                      </button>
                        {canReorder ? <details className="services-move-menu"><summary aria-label={__vt(`Move ${config.name}`)}>⋯</summary><div>
                          <strong>{config.name}</strong>
                          <button type="button" disabled={group.services[0]?.id === service.id} onClick={event => { moveService(service.id, group.services[group.services.findIndex(item => item.id === service.id) - 1]?.id); event.currentTarget.closest("details")?.removeAttribute("open"); }}><WorkspaceText text="Move up"/></button>
                          <button type="button" disabled={group.services.at(-1)?.id === service.id} onClick={event => { moveService(service.id, group.services[group.services.findIndex(item => item.id === service.id) + 1]?.id); event.currentTarget.closest("details")?.removeAttribute("open"); }}><WorkspaceText text="Move down"/></button>
                          <label><WorkspaceText text="Move to category"/><select aria-label={__vt(`Category for ${config.name}`)} value={group.key} onChange={event => { moveToCategory(service.id, event.target.value); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                            {[...new Set([...originalCategoryOrder, ""])].map(key => <option key={key} value={key}>{key || __vt("Uncategorized")}</option>)}
                          </select></label>
                          <button type="button" onClick={event => event.currentTarget.closest("details")?.removeAttribute("open")}><WorkspaceText text="Close"/></button>
                        </div></details> : null}
                    </div>

                    {serviceErrors[service.id] ? (
                      <p className="service-row__error">
                        <WorkspaceText text={serviceErrors[service.id]} />
                      </p>
                    ) : null}

                  </article>
                );
              }) : null}</section>;
              })}
            </div>
          </section>
        )}
        </>}
        </div>
        {hasDetail || createMounted ? <section hidden={!hasDetail} ref={detailRef} className="service-workspace-detail" aria-label={__vt("Service details")}>
      {!awaitingData && createMounted ? (
        <Activity mode={showCreate ? "visible" : "hidden"}>
        <CreateServiceDrawer
          data={data}
          initialCategory={category !== "all" && category !== "Uncategorized" ? category : null}
          embedded
          expectedSalonId={expectedSalonId}
          canManage={data.canManage}
          onClose={closeCreate}
          onCreated={handleCreated}
          onStaffCreated={member=>setCreatedStaff(items=>[...items.filter(item=>item.id!==member.id),{...member,catalogSalonId}])}
        />
        </Activity>
      ) : null}
          {!showCreate && selectedService && selectedConfig ? (
            <div className="service-detail-form" key={selectedService.id}>
              <header className="service-detail-header">
                <button type="button" className="service-detail-back" aria-label={__vt("Back to services")} disabled={isPending || imageUploading} onClick={() => closeServiceDetail()}>&#8249;</button>
                <h2><WorkspaceText text={selectedService.name} /></h2>
                {data.canManage ? <CompactFilters label={__vt("Service detail actions")} icon={<span aria-hidden="true">&#8943;</span>}>
                  <DeleteServicesButton key={catalogSalonId + selectedService.id} expectedSalonId={catalogSalonId} ids={[selectedService.id]} names={[{ name: selectedService.name, category: selectedService.category }]} onDeleted={servicesDeleted} disabled={Boolean(drafts[selectedService.id]) || isPending || imageUploading} />
                </CompactFilters> : null}
              </header>
              {serviceErrors[selectedService.id] ? <p className="service-row__error" role="alert"><WorkspaceText text={serviceErrors[selectedService.id]} /></p> : null}
              <ServiceEditor
                canManage={data.canManage && !isPending && !imageUploading}
                config={selectedConfig}
                data={data}
                errors={drafts[selectedService.id] ? validateServiceConfig(serviceConfigForSave(selectedConfig)).fieldErrors : {}}
                onChange={patch => updateService(selectedService, patch)}
                onImageBusy={setImageUploading}
              />
              {data.canManage ? <footer className="service-detail-footer">
                <button type="button" className="services-button services-button--secondary" disabled={isPending || imageUploading} onClick={() => cancelServiceEdit(selectedService.id)}><WorkspaceText text="Cancel" /></button>
                <button type="button" className="services-button services-button--primary" disabled={!drafts[selectedService.id] || isPending || imageUploading} onClick={() => saveAll({ [selectedService.id]: selectedConfig })}><WorkspaceText text={isPending ? "Saving..." : "Save"} /></button>
              </footer> : null}
            </div>
          ) : null}
        </section> : null}
        </div>
      </div>

      {!hasDetail && !awaitingData && (reordering || (!selecting && dirtyIds.length > 0)) ? (
        <div className="services-save-bar" role="status">
          <div className="services-page__frame services-save-bar__inner">
            <p>
              {reordering ? <WorkspaceText text={arrangedOrderDirty ? "Order changed" : "Drag to reorder"} /> : <><strong>{dirtyIds.length}</strong> <WorkspaceText text={dirtyIds.length === 1 ? "service changed" : "services changed"} />{orderDirty && <span> · <WorkspaceText text="Order changed" /></span>}</>}
            </p>
            <div>
              <button
                className="services-button services-button--secondary"
                disabled={isPending || imageUploading}
                onClick={reordering ? discardArrangement : discardAll}
                type="button"
              >
                <WorkspaceText text={reordering ? "Cancel" : "Discard"} />
              </button>
              <button
                className="services-button services-button--primary"
                disabled={isPending || imageUploading || !data.canManage || (reordering && !arrangedOrderDirty)}
                onClick={() => reordering ? saveArrangement() : saveAll()}
                type="button"
              >
                <WorkspaceText text={isPending ? "Saving..." : reordering ? "Save order" : "Save"} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {preview ? <dialog ref={previewDialog} className="services-order-preview" aria-label={__vt("Booking preview")} onCancel={() => setPreview(false)} onClose={() => setPreview(false)}>
        <div><h2><WorkspaceText text="Booking preview"/></h2><p><WorkspaceText text="Category and service order. Only services ready for online booking are shown."/></p>
          {groups.map(group => { const ready = group.services.filter(service => {
            const config = effectiveConfigs.get(service.id)!;
            return !isCatalogAddOn({ ...service, category: config.category }) && draftReadiness(config, data).ready;
          }); return ready.length ? <section key={group.key}><h3>{group.label}</h3>{ready.map(service => { const config = effectiveConfigs.get(service.id)!; return <p key={service.id}><span>{config.name}</span><span>{money(config.basePrice)} · {config.durationMinutes} min</span></p>; })}</section> : null; })}
          <button autoFocus type="button" className="services-text-action" onClick={() => setPreview(false)}><WorkspaceText text="Close preview"/></button>
        </div>
      </dialog> : null}


    </main>
  );
}

/** Neutral route/admission fallback; the real toolbar carries no catalog data. */
export function ServicesLoading({ error, onRetry }: { error?: string; onRetry?: () => void | Promise<void> }) {
  return <ServicesManager data={null} pending initialServiceId={null} error={error} onRetry={onRetry} />;
}
