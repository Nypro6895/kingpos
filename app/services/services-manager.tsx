"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { ContextualSupport } from "@/components/contextual-support";
import { useServiceDrag } from "./use-service-drag";
import "./services-compact.css";
import "./services-editor-compact.css";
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
    <span className="services-field-error"><WorkspaceText text={errors[field]!} /></span>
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

      <div className="service-editor__fields">
        <label className="services-field"><span><WorkspaceText text="Name" />:</span><input disabled={!canManage} maxLength={120} value={config.name} onChange={event => onChange({name:event.target.value})}/><FieldError errors={errors} field="name" /></label>

        <label className="services-field"><span><WorkspaceText text="Category" />:</span><input disabled={!canManage} maxLength={80} list={"service-categories-" + config.serviceId} value={config.category ?? ""} placeholder={t("Uncategorized")} onChange={event => onChange({category:event.target.value || null,...(isAddOnCategoryDraft(event.target.value) ? {addOnServiceIds:[],newAddOns:[]} : {})})}/><FieldError errors={errors} field="category" /></label>
        <datalist id={"service-categories-" + config.serviceId}>{categories.map(category => <option value={category} key={category}/>)}</datalist>
        <label className="services-field"><span><WorkspaceText text="Price" />:</span><span className="services-number-field"><span>$</span><input disabled={!canManage} type="number" min={0} step="0.01" value={config.basePrice} onChange={event => onChange({basePrice:Number(event.target.value)})}/></span><FieldError errors={errors} field="basePrice" /></label>
        <label className="service-price-starting"><input type="checkbox" disabled={!canManage} checked={config.priceIsStarting===true} onChange={event=>onChange({priceIsStarting:event.target.checked})}/><WorkspaceText text="Starting price (+)"/></label>
        <label className="services-field"><span><WorkspaceText text="Duration" />:</span><span className="services-number-field services-number-field--suffix"><input disabled={!canManage} type="number" min={1} max={1440} step={1} value={config.durationMinutes} onChange={event => onChange({durationMinutes:Number(event.target.value)})}/><span><WorkspaceText text="min" /></span></span><FieldError errors={errors} field="durationMinutes" /></label>
        <div className="service-editor__setting"><span><WorkspaceText text="Active" /></span><Toggle checked={config.isActive} disabled={!canManage} label={t("Set service active state")} onChange={checked => onChange({isActive:checked,...(!checked ? {onlineBookingEnabled:false} : {})})}/></div>
        <div className="service-editor__setting"><span><WorkspaceText text="Online booking" /></span><Toggle checked={config.onlineBookingEnabled} disabled={!canManage || !config.isActive} label={t("Enable online booking")} onChange={checked => onChange({onlineBookingEnabled:checked})}/></div>
      </div>
    </section>
    <details className="service-editor-disclosure"><summary><WorkspaceText text="Description & photo" /><span aria-hidden="true">›</span></summary><div className="service-editor-disclosure__body">
        <label className="services-field"><span><WorkspaceText text="Description" />:</span><textarea disabled={!canManage} rows={3} maxLength={2000} value={config.description ?? ""} onChange={event => onChange({description:event.target.value || null})}/><FieldError errors={errors} field="description" /></label>
        <ServicePhotoEditor enabled={config.imageEnabled===true} path={config.imagePath} disabled={!canManage} expectedSalonId={data.salonId} onChange={onChange} onBusyChange={onImageBusy}/>
    </div></details>
    <details className="service-editor-disclosure" open={errors.bookingStaffIds ? true : undefined}><summary><WorkspaceText text="Staff" /><span>{config.bookingStaffIds.length} <WorkspaceText text="selected" /> <span aria-hidden="true">›</span></span></summary><div className="service-editor-disclosure__body">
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
    </div></details>
    {!isAddOnCategoryDraft(config.category) && <details className="service-editor-disclosure" open={errors.addOnServiceIds ? true : undefined}><summary><WorkspaceText text="Add-ons" /><span>{config.addOnServiceIds.length + (config.newAddOns?.length ?? 0)} <span aria-hidden="true">›</span></span></summary><div className="service-editor-disclosure__body"><ServiceAddOnPicker parentServiceId={config.serviceId} services={data.services} selectedIds={config.addOnServiceIds} newAddOns={config.newAddOns ?? []} disabled={!canManage} onChange={(addOnServiceIds,newAddOns) => onChange({addOnServiceIds,newAddOns})}/></div></details>}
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


            <ServiceCategoryField value={draft.category} categories={["Add-ons",...data.services.map(service=>service.category?.trim()).filter((value):value is string=>Boolean(value))]} disabled={!canManage || busy} onChange={category=>setDraft(current=>({...current,category,...(isAddOnCategoryDraft(category)?{addOnServiceIds:[],newAddOns:[]}:{} )}))}/>
            <FieldError errors={errors} field="category" />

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

            <details className="service-editor-disclosure"><summary><WorkspaceText text="Description & photo" /><span aria-hidden="true">›</span></summary><div className="service-editor-disclosure__body"><label className="services-field"><span><WorkspaceText text="Description" /></span><textarea rows={3} maxLength={2000} value={draft.description ?? ""} onChange={event => setDraft(current => ({...current,description:event.target.value || null}))}/></label>
            <ServicePhotoEditor enabled={draft.imageEnabled===true} path={draft.imagePath} disabled={!canManage||isPending||creatingStaff} expectedSalonId={expectedSalonId??data.salonId} onChange={patch=>setDraft(current=>({...current,...patch}))} onBusyChange={setImageUploading}/></div></details>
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
            <details className="service-editor-disclosure" hidden={!draft.onlineBookingEnabled} open={errors.bookingStaffIds ? true : undefined}><summary><WorkspaceText text="Staff" /><span>{draft.bookingStaffIds.length} <WorkspaceText text="selected" /> ›</span></summary><div className="service-editor-disclosure__body">
              <ServiceBookingStaffPicker staff={data.staff} selectedIds={draft.bookingStaffIds} disabled={!canManage || isPending} canCreate={data.canManageStaff === true} expectedSalonId={expectedSalonId ?? data.salonId} onChange={bookingStaffIds=>setDraft(current=>({...current,bookingStaffIds}))} onBusyChange={setCreatingStaff} onCreated={onStaffCreated}/>
              <FieldError errors={errors} field="bookingStaffIds" />
            </div></details>
            {!isAddOnCategoryDraft(draft.category) && <details className="service-editor-disclosure" open={errors.addOnServiceIds ? true : undefined}><summary><WorkspaceText text="Add-ons" /><span>{draft.addOnServiceIds.length + (draft.newAddOns?.length ?? 0)} ›</span></summary><div className="service-editor-disclosure__body"><ServiceAddOnPicker services={data.services} selectedIds={draft.addOnServiceIds} newAddOns={draft.newAddOns ?? []} disabled={!canManage || busy} onChange={(addOnServiceIds,newAddOns) => setDraft(current => ({...current,addOnServiceIds,newAddOns}))}/></div></details>}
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
  const [selectionPurpose, setSelectionPurpose] = useState<"move" | "delete">("delete");
  const [bulkCategory, setBulkCategory] = useState("");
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
  const [editorPlacement, setEditorPlacement] = useState<{id:string; category:string|null} | null>(null);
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
  // Keep the open editor mounted while its category text is being typed.
  // Persistence and Booking preview continue to use the effective groups above.
  const displayGroups = groupServiceCatalog(data.services.map(service => ({...service,
    category: !reordering && service.id === expandedServiceId
      ? (editorPlacement?.id === service.id ? editorPlacement.category : service.category)
      : effectiveConfigs.get(service.id)?.category ?? null,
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
      category === "all" || (config.category?.trim() || "Uncategorized") === category ||
      (service.id === expandedServiceId && (editorPlacement?.id === service.id ? editorPlacement.category?.trim() || "Uncategorized" : service.category?.trim() || "Uncategorized") === category);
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

  useEffect(() => {
    if (!message?.ok) return;
    const timer = window.setTimeout(() => setMessage(current => current?.ok ? null : current), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);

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
    if (service && targetCategory !== undefined) updateService(service, { category: targetCategory || null,...(isAddOnCategoryDraft(targetCategory) ? {addOnServiceIds:[],newAddOns:[]} : {}) });
    setOrderAnnouncement(__vt("Service moved. Save changes to apply."));
  }

  function moveToCategory(id: string, key: string) {
    if (!canReorder) return;
    const service = data.services.find(item => item.id === id);
    if (!service) return;
    updateService(service, { category: key || null,...(isAddOnCategoryDraft(key) ? {addOnServiceIds:[],newAddOns:[]} : {}) });
    const ids = groups.flatMap(group => group.services.map(item => item.id)).filter(item => item !== id);
    const target = groups.find(group => group.key === key)?.services.filter(item => item.id !== id).at(-1)?.id;
    ids.splice(target ? ids.indexOf(target) + 1 : ids.length, 0, id);
    setServiceOrder(ids);
    setOrderAnnouncement(__vt("Service moved. Save changes to apply."));
  }

  const { handleProps } = useServiceDrag({enabled: canReorder && !imageUploading, onDrop: (source, target) => {
    if (source.kind === "category") moveCategory(source.key, groups.findIndex(group => group.key === target.categoryKey));
    else if (target.serviceId) moveService(source.key, target.serviceId, target.categoryKey);
    else moveToCategory(source.key, target.categoryKey);
  }});
  function dragHandle(kind: "category" | "service", key: string, name: string) {
    return canReorder ? <button {...handleProps(kind,key)} className="services-drag-handle" type="button" aria-label={__vt(`Drag ${name}`)}>⠿</button> : null;
  }
  function chooseAction(event: React.MouseEvent<HTMLButtonElement>, action: "arrange" | "move" | "delete" | "preview") {
    event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
    if (action === "preview") { setPreview(true); return; }
    setSelectedIds([]); setExpandedServiceId(null);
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
    <main className={embedded ? "services-page services-compact settings-inline-services" : "services-page services-compact"} data-creating={showCreate || undefined}>
      <div className="services-page__frame services-page__content">
        {!awaitingData && refreshFailed ? <button type="button" className="services-button" disabled={isPending || imageUploading} onClick={() => startTransition(async () => { if (onSaved) await refreshAfterSave(); else { router.refresh(); setRefreshFailed(false); } })}><WorkspaceText text="Reload service list" /></button> : null}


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

        <fieldset disabled={awaitingData} className="m-0 min-w-0 border-0 p-0">
        <header className="services-compact-header"><h1><WorkspaceText text="Services" /></h1><div className="services-compact-header__actions">
          {data.canManage && <button className="services-button services-button--primary" aria-label={__vt("New service")} disabled={showCreate || isPending || imageUploading} onClick={() => setShowCreate(true)} type="button">+ <WorkspaceText text="New" /></button>}
          <CompactFilters label={__vt("Service actions")} icon={<span aria-hidden="true">⋯</span>}>
            <div className="services-action-menu">
              {data.canManage && <><button type="button" disabled={isPending || imageUploading} onClick={event => chooseAction(event,"arrange")}><WorkspaceText text="Arrange categories & services" /></button>
              <button type="button" disabled={isPending || imageUploading} onClick={event => chooseAction(event,"move")}><WorkspaceText text="Select to move category…" /></button>
              <button type="button" disabled={isPending || imageUploading} onClick={event => chooseAction(event,"delete")}><WorkspaceText text="Select to delete…" /></button></>}
              <button type="button" onClick={event => chooseAction(event,"preview")}><WorkspaceText text="Preview booking" /></button>
            </div>
          </CompactFilters>
          {!awaitingData && !embedded && <ContextualSupport />}
        </div></header>
        <div className="services-compact-search">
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
        </div>
        </fieldset>
      {!awaitingData && showCreate ? (
        <CreateServiceDrawer
          data={data}
          initialCategory={category !== "all" && category !== "Uncategorized" ? category : null}
          embedded
          expectedSalonId={expectedSalonId}
          canManage={data.canManage}
          onClose={() => setShowCreate(false)}
          onCreated={handleCreated}
          onStaffCreated={member=>setCreatedStaff(items=>[...items.filter(item=>item.id!==member.id),{...member,catalogSalonId}])}
        />
      ) : null}
        {awaitingData ? <section className="services-page__empty" aria-busy={!error}>
          {error ? <div role="alert"><p><WorkspaceText text={error} /></p>{onRetry && <button type="button" className="services-button services-button--secondary" onClick={() => void onRetry()}><WorkspaceText text="Try again" /></button>}</div> : <p role="status"><WorkspaceText text="Loading services…" /></p>}
        </section> : <>
        <span className="sr-only" role="status">{orderAnnouncement}</span>
        {reordering && <div className="services-mode-bar"><span><WorkspaceText text={filtered ? "Clear filters to arrange all services." : "Drag to reorder"} /></span>{filtered && <button type="button" className="services-text-action" onClick={() => {setQuery("");setCategory("all");setStatus("all");}}><WorkspaceText text="Clear filters" /></button>}<button type="button" className="services-text-action" disabled={isPending || imageUploading} onClick={() => setReordering(false)}><WorkspaceText text="Close arranging" /></button></div>}
        {filtered && !reordering && <div className="services-mode-bar"><span>{visibleServices.length} <WorkspaceText text="matching services" /></span><button type="button" className="services-text-action" onClick={() => {setQuery("");setCategory("all");setStatus("all");}}><WorkspaceText text="Clear filters" /></button></div>}
        {selecting && data.canManage && <section className="services-bulk-actions" aria-label={__vt("Selected services")}>
          <div className="services-mode-bar"><strong><WorkspaceText text={selectionPurpose === "move" ? "Select services to move" : "Select services to delete"} /></strong><button type="button" className="services-text-action" onClick={() => {setSelecting(false);setSelectedIds([]);}}><WorkspaceText text="Cancel" /></button></div>
          <div className="services-bulk-actions__controls"><label><input type="checkbox" aria-label={__vt("Select all visible services")} checked={visibleServices.length > 0 && visibleServices.every(service => selectedIds.includes(service.id))} onChange={event => setSelectedIds(event.target.checked ? [...new Set([...selectedIds,...visibleServices.map(service => service.id)])] : selectedIds.filter(id => !visibleServices.some(service => service.id === id)))} /> <WorkspaceText text="Select all" /></label><span>{selectedIds.length} <WorkspaceText text="selected" /></span>
          {selectionPurpose === "delete" ? <DeleteServicesButton key={catalogSalonId} ids={selectedIds} expectedSalonId={catalogSalonId} disabled={isPending || imageUploading || selectedIds.some(id => Boolean(drafts[id]))} onDeleted={servicesDeleted} /> : <><select aria-label={__vt("Destination category")} value={bulkCategory} onChange={event => setBulkCategory(event.target.value)}><option value=""><WorkspaceText text="Uncategorized" /></option>{categories.filter(name => name !== "Uncategorized").map(name => <option key={name} value={name}>{name}</option>)}</select><button type="button" className="services-text-action" disabled={!selectedIds.length || isPending || imageUploading} onClick={() => {selectedIds.forEach(id => {const service=data.services.find(item=>item.id===id);if(service) updateService(service,{category:bulkCategory || null,...(isAddOnCategoryDraft(bulkCategory) ? {addOnServiceIds:[],newAddOns:[]} : {})});});setSelecting(false);setSelectedIds([]);}}><WorkspaceText text="Move" /></button></>}
          </div>
          {selectionPurpose === "delete" && selectedIds.some(id => Boolean(drafts[id])) && <p><WorkspaceText text="Save or cancel changes to the selected services before deleting." /></p>}
        </section>}
        {data.services.length === 0 ? (
          <section className="services-page__empty">
            <h2><WorkspaceText text="No services yet" /></h2>
            <p><WorkspaceText text="Create the first service when the salon catalog is ready." /></p>
          </section>
        ) : visibleServices.length === 0 ? (
          <section className="services-page__empty">
            <h2><WorkspaceText text="No matching services" /></h2>
            <p><WorkspaceText text="Try a different search, category, or status." /></p>
          </section>
        ) : (
          <section className="services-list" aria-label={__vt("Salon services")}>
            <div className="services-list__rows">
              {displayGroups.map((group, groupIndex) => {
                const matching = group.services.filter(service => visibleServices.some(item => item.id === service.id));
                if (!matching.length) return null;
                return <section className="services-category" key={group.key} data-order-category={group.key} aria-label={group.label}>
                  <header className="services-category__header">
                    {dragHandle("category", group.key, group.label)}
                    <button type="button" className="services-category__title" aria-expanded={(!collapsed.has(group.key) || filtered)} onClick={() => setCollapsed(current => {
                      const next = new Set(current); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next;
                    })}><strong><WorkspaceText text={group.label}/></strong><span>{matching.length}</span><span aria-hidden="true">{collapsed.has(group.key) ? "▸" : "▾"}</span></button>
                    {canReorder ? <div className="services-category__moves">
                      <button type="button" className="services-text-action" aria-label={__vt(`Move ${group.label} up`)} disabled={groupIndex === 0} onClick={() => moveCategory(group.key, groupIndex - 1)}>↑</button>
                      <button type="button" className="services-text-action" aria-label={__vt(`Move ${group.label} down`)} disabled={groupIndex === groups.length - 1} onClick={() => moveCategory(group.key, groupIndex + 1)}>↓</button>
                    </div> : null}
                  </header>
                  {(!collapsed.has(group.key) || filtered) ? matching.map((service) => {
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
                      {dragHandle("service", service.id, config.name)}
                      <button aria-expanded={expanded} aria-label={__vt(`${expanded ? "Close" : data.canManage ? "Edit" : "View"} ${config.name}`)} className="service-row__open" disabled={reordering || selecting || imageUploading} onClick={() => { if (!expanded) setEditorPlacement({id:service.id, category:config.category}); setExpandedServiceId(expanded ? null : service.id); }} type="button">
                        <span className="service-row__name"><strong><WorkspaceText text={config.name || "Untitled service"} /></strong>{dirty && <em><WorkspaceText text="Unsaved" /></em>}</span>
                        <span className="service-row__meta">{money(config.basePrice)}{config.priceIsStarting ? "+" : ""} · {config.durationMinutes} <WorkspaceText text="min" /></span>
                        <span className="service-row__status" data-state={readiness.ready ? "ready" : readiness.needsSetup ? "warning" : "neutral"}><i aria-hidden="true"/><WorkspaceText text={!config.isActive ? "Inactive · Online off" : !config.onlineBookingEnabled ? "Active · Online off" : readiness.ready ? "Online ready" : "Online · Needs setup"} /> · {readiness.bookingStaffCount} <WorkspaceText text="staff" /></span>
                        <span className="service-row__chevron" aria-hidden="true">{expanded ? "⌃" : "›"}</span>
                      </button>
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
              {dirtyIds.length ? <><strong>{dirtyIds.length}</strong> <WorkspaceText text={dirtyIds.length === 1 ? "service changed" : "services changed"} />{orderDirty && <span> · <WorkspaceText text="Order changed" /></span>}</> : <WorkspaceText text="Order changed" />}
            </p>
            <div>
              <button
                className="services-button services-button--secondary"
                disabled={isPending || imageUploading}
                onClick={discardAll}
                type="button"
              >
                <WorkspaceText text="Discard" />
              </button>
              <button
                className="services-button services-button--primary"
                disabled={isPending || imageUploading || !data.canManage}
                onClick={() => saveAll()}
                type="button"
              >
                <WorkspaceText text={isPending ? "Saving..." : "Save"} />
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


    </main>
  );
}

/** Neutral route/admission fallback; the real toolbar carries no catalog data. */
export function ServicesLoading({ error, onRetry }: { error?: string; onRetry?: () => void | Promise<void> }) {
  return <ServicesManager data={null} pending initialServiceId={null} error={error} onRetry={onRetry} />;
}
