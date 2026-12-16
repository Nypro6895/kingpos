import { withExperiencePage } from "@/components/experience-page";
import { SalonSetup } from "@/app/salon-setup/salon-setup";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { redirect } from "next/navigation";

type NewSalonPageProps = {
  searchParams: Promise<{
    [key: string]: string | string[] | undefined;
  }>;
};

async function NewSalonPage({ searchParams }: NewSalonPageProps) {
  const [query, context] = await Promise.all([searchParams, getCurrentBusinessContext()]);
  if (!context.user) {
    const params = new URLSearchParams();
    for (const key of ["accountId", "salonId", "setupStep"]) {
      const value = query[key]; if (typeof value === "string") params.set(key, value);
    }
    redirect(`/login?${new URLSearchParams({ next: `/salons/new${params.size ? `?${params}` : ""}` })}`);
  }
  return <SalonSetup accountId={typeof query.accountId === "string" ? query.accountId : undefined} />;
}

export default withExperiencePage(NewSalonPage);
