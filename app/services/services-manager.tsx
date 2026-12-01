"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { ContextualSupport } from "@/components/contextual-support";
import { WorkspaceToolbar, toolbarStyles } from "@/components/workspace-toolbar";
import { CompactFilters } from "@/components/compact-filters";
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
import { groupServiceCatalog, moveInList, serializeServiceOrder, serviceCategoryKey, serviceOrderSnapshot } from "@/lib/service-order";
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
import { isAddOnCategory as isAddOnCategoryDraft } from "@/lib/service-addons";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type PointerEvent,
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
  imageEnabled:false,imagePath:null,priceIsStarting:false,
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
    <span className="services-field-error">{errors[field]}</span>
  ) : null;
}

function ServiceEditor({canManage,config,data,onChange,onImageBusy}: {
  onImageBusy:(busy:boolean)=>void;
  canManage: boolean; config: ServiceConfigInput; data: ServicesWorkspaceData;
  onChange: (patch: Partial<ServiceConfigInput>) => void;
}) {
  const t = useWorkspaceTranslation();
  const errors = validateServiceConfig(config).fieldErrors;
  const categories = [...new Set(["Add-ons", ...data.services.map(item => item.category?.trim()).filter((item): item is string => Boolean(item))])];
  return <div className="service-editor">
    <section className="service-editor__section">
      <h3><WorkspaceText text="Service details" /></h3>
      <div className="service-editor__fields">
        <label className="services-field"><span><WorkspaceText text="Name" />:</span><input disabled={!canManage} maxLength={120} value={config.name} onChange={event => onChange({name:event.target.value})}/><FieldError errors={errors} field="name" /></label>
        <ServicePhotoEditor enabled={config.imageEnabled===true} path={config.imagePath} disabled={!canManage} expectedSalonId={data.salonId} onChange={onChange} onBusyChange={onImageBusy}/>
        <label className="services-field"><span><WorkspaceText text="Category" />:</span><input disabled={!canManage} maxLength={80} list={"service-categories-" + config.serviceId} value={config.category ?? ""} placeholder={t("Uncategorized")} onChange={event => onChange({category:event.target.value || null,...(isAddOnCategoryDraft(event.target.value) ? {addOnServiceIds:[],newAddOns:[]} : {})})}/><FieldError errors={errors} field="category" /></label>
        <datalist id={"service-categories-" + config.serviceId}>{categories.map(category => <option value={category} key={category}/>)}</datalist>
        <label className="services-field"><span><WorkspaceText text="Price" />:</span><span className="services-number-field"><span>$</span><input disabled={!canManage} type="number" min={0} step="0.01" value={config.basePrice} onChange={event => onChange({basePrice:Number(event.target.value)})}/></span><FieldError errors={errors} field="basePrice" /></label>
        <label className="service-price-starting"><input type="checkbox" disabled={!canManage} checked={config.priceIsStarting===true} onChange={event=>onChange({priceIsStarting:event.target.checked})}/><WorkspaceText text="Starting price (+)"/></label>
        <label className="services-field"><span><WorkspaceText text="Duration" />:</span><span className="services-number-field services-number-field--suffix"><input disabled={!canManage} type="number" min={1} max={1440} step={1} value={config.durationMinutes} onChange={event => onChange({durationMinutes:Number(event.target.value)})}/><span><WorkspaceText text="min" /></span></span><FieldError errors={errors} field="durationMinutes" /></label>
        <label className="services-field"><span><WorkspaceText text="Description" />:</span><textarea disabled={!canManage} rows={3} maxLength={2000} value={config.description ?? ""} onChange={event => onChange({description:event.target.value || null})}/><FieldError errors={errors} field="description" /></label>
      </div>
    </section>
    <section className="service-editor__section">
      <div className="service-editor__subheading"><h3><WorkspaceText text="Staff available" /></h3><span>{config.bookingStaffIds.length} <WorkspaceText text="selected" /></span></div>
      <div className="booking-option-list">{data.staff.map(member => <label className="booking-option-row booking-option-row--with-avatar" key={member.id}>
        <input type="checkbox" disabled={!canManage || (!member.isActive && !config.bookingStaffIds.includes(member.id))}
          checked={config.bookingStaffIds.includes(member.id)} onChange={event => onChange({bookingStaffIds:event.target.checked ? [...config.bookingStaffIds,member.id] : config.bookingStaffIds.filter(id => id !== member.id)})}/>
        <span className="booking-option-row__avatar" aria-hidden="true">{initials(member.displayName)}</span><span className="booking-option-row__body"><strong>{member.displayName}</strong><span><WorkspaceText text={member.bookingReady ? "Online booking enabled" : member.isActive ? "Online booking off" : "Inactive professional"}/></span></span>
      </label>)}</div>
      {config.onlineBookingEnabled && !config.bookingStaffIds.length ? <p className="services-inline-warning"><WorkspaceText text="No booking staff selected."/></p> : null}
      <FieldError errors={errors} field="bookingStaffIds" />
    </section>
    {!isAddOnCategoryDraft(config.category) && <ServiceAddOnPicker parentServiceId={config.serviceId} services={data.services} selectedIds={config.addOnServiceIds} newAddOns={config.newAddOns ?? []} disabled={!canManage} onChange={(addOnServiceIds,newAddOns) => onChange({addOnServiceIds,newAddOns})}/>}
    <FieldError errors={errors} field="addOnServiceIds" />
  </div>;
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

  const [draft, setDraft] = useState({...EMPTY_CREATE_DRAFT, category: initialCategory ?? null});
  const [result, setResult] = useState<SaveServiceConfigsResult | null>(null);
  const [isPending, startTransition] = useTransition();
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [imageUploading,setImageUploading]=useState(false);
  const busy = isPending || creatingStaff || imageUploading;
  const [attempted, setAttempted] = useState(false);
  const errors = attempted ? validateServiceConfig({ ...draft, serviceId: null }).fieldErrors : {};
  const creationRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (embedded) creationRef.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [embedded]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    }

    if (embedded) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose, embedded]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setAttempted(true);
    const validation = validateServiceConfig({ ...draft, serviceId: null });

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
      try { response = await createServiceAction(draft, expectedSalonId ?? data.salonId); }
      catch { setResult({ ok: false, message: "Could not create service. Your changes are still here. Please try again." }); return; }
      setResult(response);

      if (response.ok && response.serviceIds[0]) {
        await onCreated(response.serviceIds[0], draft.category?.trim() || null);
      }
    });
  }

  return (
    <div ref={creationRef} className={embedded ? "service-create-inline" : "service-drawer-backdrop"} role="presentation"
      onKeyDown={embedded ? (event) => { if (event.key === "Escape") { event.stopPropagation(); if (!busy) onClose(); } } : undefined}>

      <aside
        aria-labelledby="new-service-title"
        aria-modal={embedded ? undefined : true}
        className="service-drawer"
        role={embedded ? "region" : "dialog"}
      >
        <header className="service-drawer__header">
          <div>
            <p><WorkspaceText text="Service catalog" /></p>
            <h2 id="new-service-title"><WorkspaceText text="New service" /></h2>
          </div>
          <button
            aria-label={__vt("Close new service drawer")}
            className="services-icon-button"
            disabled={busy}
            onClick={onClose}
            type="button"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <form className="service-drawer__form" onSubmit={submit}>
          <fieldset className="service-drawer__content" disabled={!canManage || busy}>
            {result && !result.ok ? (
              <p className="services-message services-message--error">
                <WorkspaceText text={result.message} />
              </p>
            ) : null}

            <label className="services-field">
              <span><WorkspaceText text="Name" /></span>
              <input
                autoFocus
                maxLength={120}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, name: event.target.value }))
                }
                value={draft.name}
              />
              <FieldError errors={errors} field="name" />
            </label>

            <ServicePhotoEditor enabled={draft.imageEnabled===true} path={draft.imagePath} disabled={!canManage||isPending||creatingStaff} expectedSalonId={expectedSalonId??data.salonId} onChange={patch=>setDraft(current=>({...current,...patch}))} onBusyChange={setImageUploading}/>
            <ServiceCategoryField value={draft.category} categories={["Add-ons",...data.services.map(service=>service.category?.trim()).filter((value):value is string=>Boolean(value))]} disabled={!canManage || busy} onChange={category=>setDraft(current=>({...current,category,...(isAddOnCategoryDraft(category)?{addOnServiceIds:[],newAddOns:[]}:{} )}))}/>
            <FieldError errors={errors} field="category" />
            <p><WorkspaceText text="Services and items in Add-ons can be selected as extras for another service." /></p>
            <div className="service-drawer__two-columns">
              <label className="services-field">
                <span><WorkspaceText text="Price" /></span>
                <span className="services-number-field">
                  <span aria-hidden="true">$</span>
                  <input
                    min="0"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        basePrice: Number(event.target.value),
                      }))
                    }
                    step="0.01"
                    type="number"
                    value={draft.basePrice}
                  />
                </span>
                <FieldError errors={errors} field="basePrice" />
              </label>

              <label className="services-field">
                <span><WorkspaceText text="Duration" /></span>
                <span className="services-number-field services-number-field--suffix">
                  <input
                    max="1440"
                    min="1"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        durationMinutes: Number(event.target.value),
                      }))
                    }
                    step="1"
                    type="number"
                    value={draft.durationMinutes}
                  />
                  <span aria-hidden="true"><WorkspaceText text="min" /></span>
                </span>
                <FieldError errors={errors} field="durationMinutes" />
              </label>
            </div>

            <label className="service-price-starting"><input type="checkbox" checked={draft.priceIsStarting===true} onChange={event=>setDraft(current=>({...current,priceIsStarting:event.target.checked}))}/><WorkspaceText text="Starting price (+)"/></label>
            <div className="service-drawer__setting">
              <div>
                <strong><WorkspaceText text="Active in salon" /></strong>
                <p><WorkspaceText text="Available for salon operations and POS." /></p>
              </div>
              <Toggle
                checked={draft.isActive}
                label={__vt("Set new service active state")}
                disabled={busy || !canManage}
                onChange={(checked) =>
                  setDraft((current) => ({
                    ...current,
                    isActive: checked,
                    onlineBookingEnabled: checked
                      ? current.onlineBookingEnabled
                      : false,
                  }))
                }
              />
            </div>

            <div className="service-drawer__setting">
              <div>
                <strong><WorkspaceText text="Online booking" /></strong>
                <p><WorkspaceText text="Turn on to choose booking staff before creating this service." /></p>
              </div>
              <Toggle
                checked={draft.onlineBookingEnabled}
                disabled={!draft.isActive || busy || !canManage}
                label={__vt("Enable online booking for new service")}
                onChange={(checked) =>
                  setDraft((current) => ({
                    ...current,
                    onlineBookingEnabled: checked,
                  }))
                }
              />
            </div>
            <div hidden={!draft.onlineBookingEnabled}>
              <ServiceBookingStaffPicker staff={data.staff} selectedIds={draft.bookingStaffIds} disabled={!canManage || isPending} canCreate={data.canManageStaff === true} expectedSalonId={expectedSalonId ?? data.salonId} onChange={bookingStaffIds=>setDraft(current=>({...current,bookingStaffIds}))} onBusyChange={setCreatingStaff} onCreated={onStaffCreated}/>
              <FieldError errors={errors} field="bookingStaffIds" />
            </div>
            {!isAddOnCategoryDraft(draft.category) && <ServiceAddOnPicker services={data.services} selectedIds={draft.addOnServiceIds} newAddOns={draft.newAddOns ?? []} disabled={!canManage || busy} onChange={(addOnServiceIds,newAddOns) => setDraft(current => ({...current,addOnServiceIds,newAddOns}))}/>}
            <FieldError errors={errors} field="addOnServiceIds" />
          </fieldset>

          <footer className="service-drawer__footer">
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
  const [createdStaff, setCreatedStaff] = useState<Array<ServiceBookingStaff & {catalogSalonId?:string}>>([]);
  const data = useMemo(()=>({...initialData, services: initialData.services.filter(service => !removedIds.includes(service.id)), staff:[...initialData.staff,...createdStaff.filter(member=>member.catalogSalonId===catalogSalonId&&!initialData.staff.some(existing=>existing.id===member.id))]}),[initialData,createdStaff,catalogSalonId,removedIds]);
  const [query, setQuery] = useState("");
  const [categoryOverride, setCategory] = useState<string | null>(null);
  const initiallyRequestedService = data.services.find(service => service.id === initialServiceId);
  const category = categoryOverride ?? (initiallyRequestedService ? initiallyRequestedService.category?.trim() || "Uncategorized" : "all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [expandedServiceId, setExpandedServiceId] = useState<string | null>(
    initialServiceId,
  );
  const [drafts, setDrafts] = useState<Record<string, ServiceConfigInput>>({});
  const [serviceErrors, setServiceErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<SaveServiceConfigsResult | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  useTransientOverlay(() => setShowCreate(false), showCreate);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [serviceOrder, setServiceOrder] = useState<string[] | null>(null);
  const [categoryOrder, setCategoryOrder] = useState<string[] | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState(false);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const [orderAnnouncement, setOrderAnnouncement] = useState("");
  const drag = useRef<{ kind: "category" | "service"; key: string; x: number; y: number } | null>(null);
  const [isPending, startTransition] = useTransition();
  const dirtyIds = Object.keys(drafts);
  const selectedIds = selection.salonId === catalogSalonId ? selection.ids.filter(id => data.services.some(service => service.id === id)) : [];
  const setSelectedIds = (ids: string[]) => setSelection({salonId: catalogSalonId, ids});
  const normalizedQuery = normalizeSearchText(query);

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
  // A service moved into another group must not carry its old group's rank.
  const effectiveCategoryOrder = [...new Set([
    ...(categoryOrder ?? groupServiceCatalog(data.services).map(group => group.key)),
    ...data.services.map(service => serviceCategoryKey(effectiveConfigs.get(service.id)?.category ?? null)),
  ])];
  const groups = groupServiceCatalog(data.services.map(service => ({ ...service,
    category: effectiveConfigs.get(service.id)?.category ?? null,
    name: effectiveConfigs.get(service.id)?.name ?? service.name,
  })), serviceOrder, effectiveCategoryOrder);
  const orderDirty = serviceOrder !== null || categoryOrder !== null || dirtyIds.some(id =>
    serviceCategoryKey(drafts[id].category) !== serviceCategoryKey(data.services.find(service => service.id === id)?.category ?? null));
  const hasChanges = dirtyIds.length > 0 || orderDirty;
  const filtered = Boolean(normalizedQuery || category !== "all" || status !== "all");
  const canReorder = data.canManage && reordering && !filtered && !isPending;
  useEffect(() => {
    if (preview) previewDialog.current?.showModal();
  }, [preview]);
  const categories = useMemo(
    () =>
      groups.map(group => group.key || "Uncategorized"),
    [groups],
  );
  const visibleServices = data.services.filter((service) => {
    const config = effectiveConfigs.get(service.id) ?? serviceConfig(service);
    const readiness = draftReadiness(config, data);
    const matchesQuery =
      !normalizedQuery ||
      searchTextMatches(
        [config.name, config.category, config.description],
        normalizedQuery,
      );
    const matchesCategory =
      category === "all" || (config.category?.trim() || "Uncategorized") === category;
    const matchesStatus =
      status === "all" ||
      (status === "active" && config.isActive) ||
      (status === "inactive" && !config.isActive) ||
      (status === "online" &&
        config.isActive &&
        config.onlineBookingEnabled) ||
      (status === "needs_setup" && readiness.needsSetup);

    return matchesQuery && matchesCategory && matchesStatus;
  });
  const summary = data.services.reduce(
    (current, service) => {
      const config = effectiveConfigs.get(service.id) ?? serviceConfig(service);
      return {
        active: current.active + (config.isActive ? 1 : 0),
        online:
          current.online +
          (config.isActive && config.onlineBookingEnabled ? 1 : 0),
      };
    },
    { active: 0, online: 0 },
  );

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
  }, [hasChanges, __vt]);

  function moveCategory(key: string, to: number) {
    if (!canReorder) return;
    const from = groups.findIndex(group => group.key === key);
    if (from === to || to < 0 || to >= groups.length) return;
    setCategoryOrder(moveInList(groups.map(group => group.key), from, to));
    setOrderAnnouncement(__vt("Category moved. Save changes to apply."));
  }

  function moveService(id: string, targetId: string, targetCategory?: string) {
    if (!canReorder || id === targetId) return;
    const ids = groups.flatMap(group => group.services.map(service => service.id));
    setServiceOrder(moveInList(ids, ids.indexOf(id), ids.indexOf(targetId)));
    const service = data.services.find(item => item.id === id);
    if (service && targetCategory !== undefined) updateService(service, { category: targetCategory || null });
    setOrderAnnouncement(__vt("Service moved. Save changes to apply."));
  }

  function moveToCategory(id: string, key: string) {
    if (!canReorder) return;
    const service = data.services.find(item => item.id === id);
    if (!service) return;
    updateService(service, { category: key || null });
    const ids = groups.flatMap(group => group.services.map(item => item.id)).filter(item => item !== id);
    const target = groups.find(group => group.key === key)?.services.filter(item => item.id !== id).at(-1)?.id;
    ids.splice(target ? ids.indexOf(target) + 1 : ids.length, 0, id);
    setServiceOrder(ids);
    setOrderAnnouncement(__vt("Service moved. Save changes to apply."));
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, kind: "category" | "service", key: string) {
    if (!canReorder || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind, key, x: event.clientX, y: event.clientY };
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>) {
    const source = drag.current;
    drag.current = null;
    if (!source || !canReorder || Math.hypot(event.clientX - source.x, event.clientY - source.y) < 8) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const categoryTarget = target?.closest<HTMLElement>("[data-order-category]")?.dataset.orderCategory;
    if (source.kind === "category" && categoryTarget !== undefined) {
      moveCategory(source.key, groups.findIndex(group => group.key === categoryTarget));
    } else if (source.kind === "service") {
      const serviceId = target?.closest<HTMLElement>("[data-order-service]")?.dataset.orderService;
      if (serviceId) moveService(source.key, serviceId, categoryTarget);
      else if (categoryTarget !== undefined) moveToCategory(source.key, categoryTarget);
    }
  }

  function dragHandle(kind: "category" | "service", key: string, name: string) {
    return canReorder ? <button className="services-drag-handle" type="button" aria-label={__vt(`Drag ${name}`)}
      onPointerDown={event => startDrag(event, kind, key)} onPointerUp={finishDrag}
      onPointerCancel={() => { drag.current = null; }}
      onPointerMove={event => { if (drag.current && event.clientY > window.innerHeight - 90) window.scrollBy(0, 12); else if (drag.current && event.clientY < 90) window.scrollBy(0, -12); }}>⠿</button> : null;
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
    setSelectedIds([]); setExpandedServiceId(null);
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

  function saveAll(onlyServiceId?: string) {
    const savingIds = onlyServiceId ? dirtyIds.filter(id => id === onlyServiceId) : dirtyIds;
    if (awaitingData || !data.canManage || isPending || !hasChanges || (onlyServiceId && orderDirty)) return;
    const configs = savingIds.map((serviceId) => drafts[serviceId]);
    const firstInvalid = configs.find(
      (config) => !validateServiceConfig(config).valid,
    );

    if (firstInvalid) {
      setExpandedServiceId(firstInvalid.serviceId ?? null);
      setMessage({
        message: "Review the highlighted fields before saving.",
        ok: false,
      });
      return;
    }

    setMessage(null);
    startTransition(async () => {
      let response: SaveServiceConfigsResult;
      try { response = await saveServiceConfigsAction(configs, expectedSalonId, orderDirty ? {
        expected: serviceOrderSnapshot(data.services), next: serializeServiceOrder(groups),
      } : undefined); }
      catch { setMessage({ ok: false, message: "Could not save services. Your changes are still here. Please try again." }); return; }
      setMessage(response);

      if (response.ok) {
        await invalidateCatalogMutation();
        setOrderAnnouncement("");
        setServiceOrder(null);
        setCategoryOrder(null);
        setReordering(false);
        setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => !savingIds.includes(id))));
        setServiceErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => !savingIds.includes(id))));
        await refreshAfterSave();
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

  function discardAll() {
    setOrderAnnouncement("");
    setServiceOrder(null);
    setCategoryOrder(null);
    setReordering(false);
    setDrafts({});
    setServiceErrors({});
    setMessage(null);
  }

  async function handleCreated(serviceId: string, createdCategory: string | null) {
    setCategory(createdCategory || "Uncategorized");
    setQuery("");
    setStatus("all");
    await invalidateCatalogMutation();
    setShowCreate(false);
    setExpandedServiceId(serviceId);
    setMessage({ message: "Service created.", ok: true, serviceIds: [serviceId] });
    if (embedded) await refreshAfterSave();
    if (!embedded) { router.replace(`/services?service=${serviceId}`); }
  }

  return (
    <main className={embedded ? "services-page settings-inline-services" : "services-page"}>
      <div className="services-page__frame services-page__content">
        {!awaitingData && refreshFailed ? <button type="button" className="services-button" disabled={isPending || imageUploading} onClick={() => startTransition(async () => { if (onSaved) await refreshAfterSave(); else { router.refresh(); setRefreshFailed(false); } })}><WorkspaceText text="Reload service list" /></button> : null}


        {!awaitingData && !data.canManage ? (
          <p className="services-message">
            <WorkspaceText text="You have read-only access to the service catalog." />
          </p>
        ) : null}

        {!awaitingData && message ? (
          <p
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

        <fieldset disabled={awaitingData} className="m-0 min-w-0 border-0 p-0">
        <WorkspaceToolbar title={embedded ? undefined : "Services"}>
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
              onChange={(event) => {setCategory(event.target.value);setSelectedIds([]);setSelecting(false);}}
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
        {data.canManage ? (
          <div className="services-page__actions">
            <button type="button" className="services-text-action" aria-pressed={reordering} disabled={isPending}
              onClick={() => setReordering(value => !value)}><WorkspaceText text={reordering ? "Done arranging" : "Reorder"}/></button>
            <button
              className={toolbarStyles.primary}
              aria-label={__vt("New service")}
              onClick={() => setShowCreate(true)}
              type="button"
            >
              <span aria-hidden="true">+</span>
              <span className="sm:hidden"><WorkspaceText text="New" /></span><span className="hidden sm:inline"><WorkspaceText text="New service" /></span>
            </button>
          </div>
        ) : null}
        {!awaitingData && !embedded && <ContextualSupport />}
        </WorkspaceToolbar>
        </fieldset>
        {awaitingData ? <section className="services-page__empty" aria-busy={!error}>
          {error ? <div role="alert"><p><WorkspaceText text={error} /></p>{onRetry && <button type="button" className="services-button services-button--secondary" onClick={() => void onRetry()}><WorkspaceText text="Try again" /></button>}</div> : <p role="status"><WorkspaceText text="Loading services…" /></p>}
        </section> : <>
        <span className="sr-only" role="status">{orderAnnouncement}</span>
        {reordering ? <p className="services-order-help"><WorkspaceText text={filtered ? "Clear search and filters to reorder the complete catalog." : "Drag categories or services, or use the move controls. Save changes to apply to Booking."}/>{filtered ? <button type="button" className="services-text-action" onClick={() => { setQuery(""); setCategory("all"); setStatus("all"); }}><WorkspaceText text="Clear filters"/></button> : null}</p> : null}
          <p className="text-xs leading-5 text-zinc-500">
            <WorkspaceText text={category !== "all" || status !== "all" ? `${visibleServices.length} matching · ` : ""} />{summary.active} <WorkspaceText text="active ·" /> {summary.online} <WorkspaceText text="online ·" /> {categories.length}{" "}
            <WorkspaceText text={categories.length === 1 ? "category" : "categories"} />
          </p>

        {category !== "all" ? <div className="services-category-actions">
          <button type="button" className="services-button services-button--secondary" onClick={() => { setCategory("all"); setExpandedServiceId(null); setSelecting(false); setSelectedIds([]); }}><WorkspaceText text="Back to categories" /></button>
          <h2><WorkspaceText text={category} /></h2>
          {data.canManage ? <button type="button" className="services-button services-button--secondary" onClick={() => { setSelecting(value => !value); setSelectedIds([]); }}><WorkspaceText text={selecting ? "Cancel selection" : "Select services"} /></button> : null}
        </div> : null}
        {category !== "all" && selecting && data.canManage ? <section className="services-bulk-actions" aria-label={__vt("Selected services")}>
          <label><input type="checkbox" aria-label={__vt("Select all visible services")} checked={visibleServices.length > 0 && visibleServices.every(service => selectedIds.includes(service.id))} onChange={event => setSelectedIds(event.target.checked ? [...new Set([...selectedIds,...visibleServices.map(service => service.id)])] : selectedIds.filter(id => !visibleServices.some(service => service.id === id)))} /> <WorkspaceText text="Select all visible services" /></label>
          <span><WorkspaceText text={`${selectedIds.length} selected`} /></span>
          <DeleteServicesButton key={catalogSalonId} ids={selectedIds} expectedSalonId={catalogSalonId} disabled={isPending || imageUploading || selectedIds.some(id => Boolean(drafts[id]))} onDeleted={servicesDeleted} />
          {selectedIds.some(id => Boolean(drafts[id])) ? <p><WorkspaceText text="Save or cancel changes to the selected services before deleting." /></p> : null}
        </section> : null}
        {data.services.length === 0 ? (
          <section className="services-page__empty">
            <h2><WorkspaceText text="No services yet" /></h2>
            <p><WorkspaceText text="Create the first service when the salon catalog is ready." /></p>
          </section>
        ) : category === "all" && !reordering ? (
          <section className="services-categories" aria-label={__vt("Service categories")}>
            {categories.map(name => {
              const matches = visibleServices.filter(service => (effectiveConfigs.get(service.id)?.category?.trim() || "Uncategorized") === name);
              if (matches.length === 0) return null;
              return <button key={name} type="button" className="services-category-card" onClick={() => {setCategory(name);setExpandedServiceId(null);setSelectedIds([]);}}>
                <strong><WorkspaceText text={name} /></strong><span><WorkspaceText text={`${matches.length} service${matches.length === 1 ? "" : "s"}`} /></span><span aria-hidden="true">&rsaquo;</span>
              </button>;
            })}
            {visibleServices.length === 0 ? <p><WorkspaceText text="No matching categories or services." /></p> : null}
          </section>
        ) : visibleServices.length === 0 ? (
          <section className="services-page__empty">
            <h2><WorkspaceText text="No matching services" /></h2>
            <p><WorkspaceText text="Try a different search, category, or status." /></p>
          </section>
        ) : (
          <section className="services-list" aria-label={__vt("Salon services")}>
            <div className="services-list__header" aria-hidden="true">
              <span><WorkspaceText text="Service" /></span>
              <span><WorkspaceText text="Price" /></span>
              <span><WorkspaceText text="Duration" /></span>
              <span><WorkspaceText text="Active" /></span>
              <span><WorkspaceText text="Online booking" /></span>
              <span><WorkspaceText text="Booking staff" /></span>
              <span />
            </div>
            <div className="services-list__rows">
              {groups.map((group, groupIndex) => {
                const matching = group.services.filter(service => visibleServices.some(item => item.id === service.id));
                if (!matching.length) return null;
                return <section className="services-category" key={group.key} data-order-category={group.key} aria-label={group.label}>
                  <header className="services-category__header">
                    {dragHandle("category", group.key, group.label)}
                    <button type="button" className="services-category__title" aria-expanded={!collapsed.has(group.key)} onClick={() => setCollapsed(current => {
                      const next = new Set(current); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next;
                    })}><strong><WorkspaceText text={group.label}/></strong><span>{matching.length}</span><span aria-hidden="true">{collapsed.has(group.key) ? "▸" : "▾"}</span></button>
                    {canReorder ? <div className="services-category__moves">
                      <button type="button" className="services-text-action" aria-label={__vt(`Move ${group.label} up`)} disabled={groupIndex === 0} onClick={() => moveCategory(group.key, groupIndex - 1)}>↑</button>
                      <button type="button" className="services-text-action" aria-label={__vt(`Move ${group.label} down`)} disabled={groupIndex === groups.length - 1} onClick={() => moveCategory(group.key, groupIndex + 1)}>↓</button>
                    </div> : null}
                  </header>
                  {!collapsed.has(group.key) ? matching.map((service) => {
                const config =
                  effectiveConfigs.get(service.id) ?? serviceConfig(service);
                const readiness = draftReadiness(config, data);
                const expanded = expandedServiceId === service.id;
                const dirty = Boolean(drafts[service.id]);

                return (
                  <article
                    className="service-row"
                    data-dirty={dirty || undefined}
                    data-expanded={expanded || undefined}
                    key={service.id}
                    data-order-service={service.id}
                  >
                    {selecting && data.canManage ? <label className="services-row-select"><input type="checkbox" aria-label={__vt(`Select ${config.name}`)} checked={selectedIds.includes(service.id)} disabled={isPending || imageUploading} onChange={event => setSelectedIds(event.target.checked ? [...selectedIds,service.id] : selectedIds.filter(id => id !== service.id))} /><WorkspaceText text="Select" /></label> : null}
                    <div className="service-row__summary">
                      <div className="service-row__identity">
                        {dragHandle("service", service.id, config.name)}
                        <div className="service-row__name">
                        <strong><WorkspaceText text={config.name || "Untitled service"} /></strong>
                        <span><WorkspaceText text={config.category || "Uncategorized"} /></span>
                        {embedded?<small className="settings-service-summary-meta">{money(config.basePrice)} · {config.durationMinutes} <WorkspaceText text="min"/> · {config.bookingStaffIds.length} <WorkspaceText text="staff"/></small>:null}
                        {dirty ? <em><WorkspaceText text="Unsaved" /></em> : null}
                        </div>
                        {canReorder ? <details className="services-move-menu"><summary aria-label={__vt(`Move ${config.name}`)}>⋯</summary><div>
                          <strong>{config.name}</strong>
                          <button type="button" disabled={group.services[0]?.id === service.id} onClick={event => { moveService(service.id, group.services[group.services.findIndex(item => item.id === service.id) - 1]?.id); event.currentTarget.closest("details")?.removeAttribute("open"); }}><WorkspaceText text="Move up"/></button>
                          <button type="button" disabled={group.services.at(-1)?.id === service.id} onClick={event => { moveService(service.id, group.services[group.services.findIndex(item => item.id === service.id) + 1]?.id); event.currentTarget.closest("details")?.removeAttribute("open"); }}><WorkspaceText text="Move down"/></button>
                          <label><WorkspaceText text="Move to category"/><select aria-label={__vt(`Category for ${config.name}`)} value={group.key} onChange={event => { moveToCategory(service.id, event.target.value); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                            {[...groups.map(item => ({ key: item.key, label: item.label })), ...(!groups.some(item => item.key === "") ? [{key:"",label:"Uncategorized"}] : [])].map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                          </select></label>
                          <button type="button" onClick={event => event.currentTarget.closest("details")?.removeAttribute("open")}><WorkspaceText text="Close"/></button>
                        </div></details> : null}
                      </div>
                      <div className="service-row__value" data-label="Price">
                        {money(config.basePrice)}{config.priceIsStarting?"+":""}
                      </div>
                      <div className="service-row__value" data-label="Duration">
                        {config.durationMinutes} <WorkspaceText text="min" />
                      </div>
                      <div className="service-row__state" data-label="Active">
                        {data.canManage ? (
                          <Toggle
                            checked={config.isActive}
                            disabled={isPending || imageUploading}
                            label={__vt(`Set ${config.name} active state`)}
                            onChange={(checked) =>
                              updateService(service, {
                                isActive: checked,
                                ...(checked
                                  ? {}
                                  : { onlineBookingEnabled: false }),
                              })
                            }
                          />
                        ) : (
                          <span
                            className="services-readonly-status"
                            data-state={config.isActive ? "ready" : "inactive"}
                          >
                            {config.isActive ? <WorkspaceText text="Active" /> : <WorkspaceText text="Inactive" />}
                          </span>
                        )}
                      </div>
                      <div className="service-row__state" data-label="Online booking">
                        {data.canManage ? (
                          <div className="service-row__toggle-with-label">
                            <Toggle
                              checked={config.onlineBookingEnabled}
                              disabled={isPending || !config.isActive}
                              label={__vt(`Enable online booking for ${config.name}`)}
                              onChange={(checked) =>
                                updateService(service, {
                                  onlineBookingEnabled: checked,
                                })
                              }
                            />
                            <span data-state={readiness.needsSetup ? "warning" : undefined}>
                              <WorkspaceText text={readiness.label} />
                            </span>
                          </div>
                        ) : (
                          <span
                            className="services-readonly-status"
                            data-state={
                              readiness.ready
                                ? "ready"
                                : readiness.needsSetup
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            <WorkspaceText text={readiness.label} />
                          </span>
                        )}
                      </div>
                      <div className="service-row__staff" data-label="Booking staff">
                        <WorkspaceText text={config.bookingStaffIds.length > 0
                          ? `${config.bookingStaffIds.length} staff`
                          : "—"} />
                      </div>
                      <button
                        aria-expanded={expanded}
                        aria-label={__vt(`${expanded ? "Close" : data.canManage ? "Edit" : "View"} ${config.name}`)}
                        className="services-expand-button"
                        onClick={() =>
                          setExpandedServiceId(expanded ? null : service.id)
                        }
                        type="button"
                      >
                        <span aria-hidden="true" />
                      </button>
                    </div>

                    {serviceErrors[service.id] ? (
                      <p className="service-row__error">
                        <WorkspaceText text={serviceErrors[service.id]} />
                      </p>
                    ) : null}

                    {expanded ? (
                      <>
                        <ServiceEditor
                          onImageBusy={setImageUploading}
                          canManage={data.canManage && !isPending && !imageUploading}
                          config={config}
                          data={data}
                          onChange={(patch) => updateService(service, patch)}
                        />
                        {data.canManage ? <div className="service-editor__actions">
                          <span aria-live="polite"><WorkspaceText text={dirty ? "Unsaved changes" : "All changes saved"}/></span>
                          <div><button className="services-button services-button--secondary" type="button" disabled={isPending || imageUploading || !dirty} onClick={() => {
                            setDrafts(current => {const next={...current};delete next[service.id];return next;});
                            setServiceErrors(current => {const next={...current};delete next[service.id];return next;});setMessage(null);
                          }}><WorkspaceText text="Cancel"/></button>
                          <button className="services-button services-button--primary" type="button" disabled={isPending || imageUploading || !dirty || orderDirty} onClick={() => saveAll(service.id)}><WorkspaceText text={isPending ? "Saving..." : "Save changes"}/></button></div>
                        </div> : null}
                        {orderDirty ? <p className="services-order-help"><WorkspaceText text="Use Save all changes below to save service edits and order together."/></p> : null}
                        {data.canManage ? <DeleteServicesButton key={catalogSalonId + service.id} expectedSalonId={catalogSalonId} ids={[service.id]} onDeleted={servicesDeleted} disabled={dirty || isPending || imageUploading} /> : null}
                      </>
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

      {!awaitingData && hasChanges ? (
        <div className="services-save-bar" role="status">
          <div className="services-page__frame services-save-bar__inner">
            <p>
              {orderDirty ? <WorkspaceText text="Unsaved service order · " /> : null}<strong>{dirtyIds.length}</strong> <WorkspaceText text="service" />
              <WorkspaceText text={dirtyIds.length === 1 ? " has" : "s have"} /> <WorkspaceText text="unsaved changes" />
            </p>
            <div>
              <button type="button" className="services-text-action" disabled={isPending} onClick={() => setPreview(true)}><WorkspaceText text="Preview booking"/></button>
              <button
                className="services-button services-button--secondary"
                disabled={isPending || imageUploading}
                onClick={discardAll}
                type="button"
              >
                <WorkspaceText text="Cancel" />
              </button>
              <button
                className="services-button services-button--primary"
                disabled={isPending || imageUploading || !data.canManage}
                onClick={() => saveAll()}
                type="button"
              >
                <WorkspaceText text={isPending ? "Saving..." : "Save all changes"} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {preview ? <dialog ref={previewDialog} className="services-order-preview" aria-label={__vt("Booking preview")} onCancel={() => setPreview(false)} onClose={() => setPreview(false)}>
        <div><h2><WorkspaceText text="Booking preview"/></h2><p><WorkspaceText text="Category and service order. Only services ready for online booking are shown."/></p>
          {groups.map(group => { const ready = group.services.filter(service => draftReadiness(effectiveConfigs.get(service.id)!, data).ready); return ready.length ? <section key={group.key}><h3>{group.label}</h3>{ready.map(service => { const config = effectiveConfigs.get(service.id)!; return <p key={service.id}><span>{config.name}</span><span>{money(config.basePrice)} · {config.durationMinutes} min</span></p>; })}</section> : null; })}
          <button autoFocus type="button" className="services-text-action" onClick={() => setPreview(false)}><WorkspaceText text="Close preview"/></button>
        </div>
      </dialog> : null}

      {!awaitingData && showCreate ? (
        <CreateServiceDrawer
          data={data}
          initialCategory={category !== "all" && category !== "Uncategorized" ? category : null}
          embedded={embedded}
          expectedSalonId={expectedSalonId}
          canManage={data.canManage}
          onClose={() => setShowCreate(false)}
          onCreated={handleCreated}
          onStaffCreated={member=>setCreatedStaff(items=>[...items.filter(item=>item.id!==member.id),{...member,catalogSalonId}])}
        />
      ) : null}
    </main>
  );
}

/** Neutral route/admission fallback; the real toolbar carries no catalog data. */
export function ServicesLoading({ error, onRetry }: { error?: string; onRetry?: () => void | Promise<void> }) {
  return <ServicesManager data={null} pending initialServiceId={null} error={error} onRetry={onRetry} />;
}
