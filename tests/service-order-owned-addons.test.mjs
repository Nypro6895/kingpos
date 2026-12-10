import assert from "node:assert/strict";
import test from "node:test";
import {
  groupServiceCatalog,
  serializeServiceOrder,
  serviceOrderSnapshot,
} from "../lib/service-order.ts";

test("booking order carries top-level catalog rows without a parent-owned extra", () => {
  const catalog = [
    { id: "mani", name: "Manicure", category: "Nails", booking_parent_service_id: null },
    { id: "pedi", name: "Pedicure", category: "Feet", booking_parent_service_id: null },
    { id: "gel", name: "Gel finish", category: "Add-ons", booking_parent_service_id: "mani" },
    { id: "repair", name: "Nail repair", category: "Add-ons", booking_parent_service_id: null },
  ];

  assert.deepEqual(serviceOrderSnapshot(catalog).map((row) => row.serviceId), ["mani", "pedi", "repair"]);
  assert.deepEqual(
    serializeServiceOrder(groupServiceCatalog(catalog, ["pedi", "mani", "gel", "repair"], ["Feet", "Nails", "Add-ons"])),
    [
      { serviceId: "pedi", category: "Feet", categoryOrder: 0, serviceOrder: 0 },
      { serviceId: "mani", category: "Nails", categoryOrder: 1, serviceOrder: 0 },
      { serviceId: "repair", category: "Add-ons", categoryOrder: 2, serviceOrder: 0 },
    ],
  );
});
