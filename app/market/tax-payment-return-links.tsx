"use client";
import {marketPaymentReturnNavigation} from "@/lib/market-target-url";

import {useEffect} from "react";
import {taxOwnerReturnPath,taxPaymentReturnPath} from "@/lib/tax-flow";
import {isReylumiIOSClient} from "@/lib/ios-client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { taxActivationHref } from "@/lib/tax-activation";

export function TaxPaymentReturnLinks() {
  const query = useSearchParams();
  const navigation = marketPaymentReturnNavigation(query.get("salon"), query.get("cancelled"));
  const setup =
    query.get("plugin") === "tax-company"
      ? taxActivationHref(navigation.salonId ?? "", true)
      : undefined;
  const origin=taxOwnerReturnPath(query.get("return"),navigation.salonId??"");
  const destination=origin?(navigation.cancelled?origin:taxPaymentReturnPath(origin,navigation.salonId??"")):setup;
  useEffect(()=>{if(origin&&destination&&!isReylumiIOSClient(navigator.userAgent))window.location.replace(destination);},[origin,destination]);
  return (
    <>
      <a
        href={navigation.appHref}
        className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-zinc-950 px-5 text-white"
      >
        Open Reylumi app
      </a>
      <p className="mt-4">
        <Link href={destination ?? navigation.marketHref} className="underline">
          {destination
            ? origin ? "Return to your Tax page" : "Continue to Tax connection setup on the website"
            : "Continue on the website"}
        </Link>
      </p>
    </>
  );
}
