"use client";

import { useState } from "react";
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

function AddOnGroup({ group, ...props }: Props & { group: "one" | "many" }) {
  const t = useWorkspaceTranslation();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("0");
  const [minutes, setMinutes] = useState("15");
  const [error, setError] = useState("");
  const { parentServiceId, services, selectedIds, newAddOns, disabled, onChange } = props;
  const title = group === "one" ? "Choose one add-on" : "Choose multiple add-ons";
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
    setCreating(false); setName(""); setPrice("0"); setMinutes("15"); setQuery(""); setError("");
  }
  return <fieldset className="service-addon-group" disabled={disabled}>
    <legend><WorkspaceText text={title} /></legend>
    <p><WorkspaceText text={group === "one" ? "Customers can choose at most one option from this group." : "Customers can choose several options from this group."} /></p>
    <label className="services-field service-addon-search"><span><WorkspaceText text="Search existing add-ons" /></span>
      <input type="search" aria-label={t(`Search ${group === "one" ? "single-choice" : "multiple-choice"} add-ons`)} value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Search add-ons by name")} />
    </label>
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
  </fieldset>;
}

export function ServiceAddOnPicker(props: Props) {
  return <section className="service-editor__section service-addon-picker">
    <h3><WorkspaceText text="Add-ons" /></h3>
    <p><WorkspaceText text="Choose the options to offer in each group. Customers make their selection when booking." /></p>
    <div className="service-addon-picker__groups">
      <AddOnGroup key={`${props.parentServiceId ?? "new"}:one`} {...props} group="one" />
      <AddOnGroup key={`${props.parentServiceId ?? "new"}:many`} {...props} group="many" />
    </div>
  </section>;
}
