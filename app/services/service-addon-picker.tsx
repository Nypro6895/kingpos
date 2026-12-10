"use client";

import { useId, useState } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { wouldCreateServiceAddOnCycle } from "@/lib/service-contract";
import { searchTextMatches } from "@/lib/search-normalization";
import type { ServiceOwnedAddOn, ServiceWorkspaceService } from "@/types/service";

type Props = {
  parentServiceId?: string | null;
  services: ServiceWorkspaceService[];
  selectedIds: string[];
  newAddOns: ServiceOwnedAddOn[];
  disabled: boolean;
  onChange: (ids: string[], newAddOns: ServiceOwnedAddOn[]) => void;
};

type ChoiceGroup = "one" | "many";
const groups = ["one", "many"] as const;
const groupTitle = (group: ChoiceGroup) => group === "one" ? "Choose one add-on" : "Choose multiple add-ons";

function AddOnGroup({ group, query, hidden, panelId, onAdded, ...props }: Props & {
  group: ChoiceGroup; query: string; hidden: boolean; panelId: string; onAdded: () => void;
}) {
  const t = useWorkspaceTranslation();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("0");
  const [minutes, setMinutes] = useState("15");
  const [error, setError] = useState("");
  const { parentServiceId, services, selectedIds, newAddOns, disabled, onChange } = props;
  const links = new Map(services.map(service => [service.id, service.addOnServiceIds]));
  const options = services.filter(service => service.id !== parentServiceId &&
    (service.booking_add_on_group === "one" ? "one" : "many") === group &&
    (!query.trim() || searchTextMatches([service.name, service.category, service.description], query)));
  const draftExtras = newAddOns.map((extra, index) => ({ extra, index })).filter(({ extra }) => extra.group === group);
  function addDraft() {
    const basePrice = Number(price), durationMinutes = Number(minutes);
    if (!name.trim() || name.trim().length > 120 || !price.trim() || !Number.isFinite(basePrice) || basePrice < 0 ||
      !minutes.trim() || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
      setError("Enter a name, a non-negative price and 1–1,440 extra minutes."); return;
    }
    if (newAddOns.length >= 40) { setError("Up to 40 new add-ons per service."); return; }
    onChange(selectedIds, [...newAddOns, { name: name.trim(), basePrice, durationMinutes, group }]);
    setCreating(false); setName(""); setPrice("0"); setMinutes("15"); setError("");
    onAdded();
  }
  return <div role="tabpanel" id={panelId} aria-labelledby={panelId + "-tab"} hidden={hidden}>
    <fieldset className="service-addon-group" disabled={disabled}>
    <div className="service-addon-group__options">
      {options.map(service => {
        const selected = selectedIds.includes(service.id);
        const circular = Boolean(parentServiceId && wouldCreateServiceAddOnCycle({ addOnIdsByServiceId: links, parentServiceId, addOnServiceId: service.id }));
        return <label className="booking-option-row" key={service.id}>
          <input type="checkbox" disabled={disabled || (!selected && (circular || !service.is_active))} checked={selected}
            onChange={event => onChange(event.target.checked ? [...selectedIds, service.id] : selectedIds.filter(id => id !== service.id), newAddOns)} />
          <span className="booking-option-row__body"><strong>{service.name}</strong><span>${Number(service.base_price).toFixed(2)} · {service.duration_minutes} <WorkspaceText text="min" /> · {service.category || <WorkspaceText text="Services" />}{circular ? <> · <WorkspaceText text="Circular link not allowed" /></> : null}{!service.is_active ? <> · <WorkspaceText text="Inactive" /></> : null}</span></span>
        </label>;
      })}
      {!options.length ? <p><WorkspaceText text="No matching add-ons in this group." /></p> : null}
    </div>
    {draftExtras.map(({ extra, index }) => <div className="service-addon-group__draft" key={index}>
      <span><strong>{extra.name}</strong><small>${extra.basePrice.toFixed(2)} · {extra.durationMinutes} <WorkspaceText text="min" /> · <WorkspaceText text="New" /></small></span>
      <button type="button" disabled={disabled} aria-label={t(`Remove new add-on ${extra.name}`)} onClick={() => onChange(selectedIds, newAddOns.filter((_, position) => position !== index))}><WorkspaceText text="Remove" /></button>
    </div>)}
    {creating ? <div className="service-addon-group__create">
      <label className="services-field"><span><WorkspaceText text="New add-on name" /></span><input value={name} maxLength={120} onChange={event => setName(event.target.value)} /></label>
      <div className="service-addon-group__fields">
        <label className="services-field"><span><WorkspaceText text="Additional price" /></span><input type="number" min="0" step="0.01" value={price} onChange={event => setPrice(event.target.value)} /></label>
        <label className="services-field"><span><WorkspaceText text="Extra minutes" /></span><input type="number" min="1" max="1440" step="1" value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
      </div>
      {error ? <p role="alert"><WorkspaceText text={error} /></p> : null}
      <p><WorkspaceText text="New add-ons are created when you save the service." /></p>
      <div className="services-category-actions">
        <button type="button" className="services-text-action service-child-cancel" onClick={() => { setCreating(false); setError(""); }}><WorkspaceText text="Cancel new add-on" /></button>
        <button type="button" className="services-button services-button--primary" onClick={addDraft}><WorkspaceText text="Add to service" /></button>
      </div>
    </div> : <button type="button" className="services-text-action service-child-add" disabled={disabled || newAddOns.length >= 40} onClick={() => { setName(query.trim()); setPrice("0"); setMinutes("15"); setError(""); setCreating(true); }}><WorkspaceText text="+ Create new add-on" /></button>}
    </fieldset>
  </div>;
}

export function ServiceAddOnPicker(props: Props) {
  const t = useWorkspaceTranslation();
  const pickerId = useId();
  const [currentGroup, setCurrentGroup] = useState<ChoiceGroup>("one");
  const [query, setQuery] = useState("");

  return <section className="service-editor__section service-addon-picker">
    <div className="service-addon-tabs" role="tablist" aria-label={t("Add-on choices")}>
      {groups.map(group => (
        <button type="button" role="tab" id={pickerId + group + "-tab"} aria-controls={pickerId + group}
          aria-selected={currentGroup === group} tabIndex={currentGroup === group ? 0 : -1} key={group}
          onClick={() => setCurrentGroup(group)}
          onKeyDown={event => {
            const next = event.key === "Home" ? "one" : event.key === "End" ? "many"
              : ["ArrowLeft", "ArrowRight"].includes(event.key) ? (group === "one" ? "many" : "one") : null;
            if (!next) return;
            event.preventDefault();
            setCurrentGroup(next);
            document.getElementById(pickerId + next + "-tab")?.focus();
          }}>
          <WorkspaceText text={groupTitle(group)} />
        </button>
      ))}
    </div>
    <label className="service-addon-search">
      <span className="sr-only"><WorkspaceText text="Search existing add-ons" /></span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Search add-ons by name")} />
    </label>
    {groups.map(group => <AddOnGroup key={group} {...props} group={group} query={query}
      panelId={pickerId + group} hidden={currentGroup !== group} onAdded={() => setQuery("")} />)}
  </section>;
}
