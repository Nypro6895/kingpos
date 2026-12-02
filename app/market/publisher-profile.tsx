import Link from "next/link";
import Image from "next/image";
import { WorkspaceText } from "@/components/workspace-language";
import type { MarketPublisher } from "@/lib/market-publishers";
import { REYLUMI_ABOUT_DETAIL, REYLUMI_BENEFITS } from "@/lib/market-publisher-copy";
import { AppLogo } from "./app-logo";
import type { MarketApp } from "./sample-apps";
import { marketTargetHref } from "@/lib/market-target-url";
import market from "./market.module.css";
import styles from "./publisher-profile.module.css";

export function PublisherProfile({ publisher, salonId }: { publisher: MarketPublisher; salonId?: string }) {
  return <main className={`${market.page} ${styles.page}`}>
    <Link href={marketTargetHref("/market", salonId)} className={styles.back}><span aria-hidden="true">←</span> <WorkspaceText text="Back to Market" /></Link>
    <header className={`${market.hero} ${styles.hero}`}>
      <div>
        <p className={market.eyebrow}><WorkspaceText text="MARKET PUBLISHER" /></p>
        <div className={styles.identity}>
          {publisher.official ? <Image src="/brand/reylumi-app-192.png" width={88} height={88} alt="Reylumi" className={styles.logo} />
            : <div className={styles.monogram} aria-hidden="true">{publisher.name.slice(0, 1).toUpperCase()}</div>}
          <div><h1>{publisher.name}</h1><span className={publisher.official ? styles.badge : styles.external}>
            {publisher.official && <span aria-hidden="true">✓ </span>}<WorkspaceText text={publisher.official ? "Official Reylumi publisher" : "External developer"} />
          </span></div>
        </div>
        <p className={styles.tagline}><WorkspaceText text={publisher.official ? "More possibilities. One Reylumi workspace." : "Independent tools for your salon."} /></p>
      </div>
      <nav className={styles.links} aria-label="Publisher links">
        {publisher.website && <a href={publisher.website} target="_blank" rel="noopener noreferrer" className={market.secondary}><WorkspaceText text="Website" /> <span aria-hidden="true">↗</span></a>}
        {publisher.supportHref && <Link href={publisher.supportHref} className={market.secondary}><WorkspaceText text="Contact support" /></Link>}
        {publisher.privacyHref && <Link href={publisher.privacyHref} className={styles.privacy}><WorkspaceText text="Privacy Policy" /></Link>}
      </nav>
    </header>
    <section className={styles.about} aria-labelledby="publisher-about">
      <p className={market.eyebrow}><WorkspaceText text={publisher.official ? "BUILT BY THE TEAM BEHIND REYLUMI" : "MEET THE PUBLISHER"} /></p>
      <h2 id="publisher-about"><WorkspaceText text={publisher.official ? "Made for the way your salon works." : "About the publisher"} /></h2>
      <div className={styles.aboutText}><p>{publisher.official ? <WorkspaceText text={publisher.description} /> : publisher.description || <WorkspaceText text="This publisher has not added an introduction yet." />}</p>
        {publisher.official && <p><WorkspaceText text={REYLUMI_ABOUT_DETAIL} /></p>}</div>
    </section>
    {publisher.official && <section className={styles.benefits} aria-labelledby="publisher-benefits">
      <h2 id="publisher-benefits"><WorkspaceText text="Why choose plugins by Reylumi?" /></h2>
      <div className={styles.benefitGrid}>{REYLUMI_BENEFITS.map((benefit, index) => <article key={benefit.title}>
        <span className={styles.benefitNumber} aria-hidden="true">0{index + 1}</span><h3><WorkspaceText text={benefit.title} /></h3><p><WorkspaceText text={benefit.text} /></p>
      </article>)}</div>
    </section>}
    <section className={styles.plugins} aria-labelledby="publisher-plugins">
      <div className={styles.sectionTitle}><div><p className={market.eyebrow}><WorkspaceText text="EXPLORE THE COLLECTION" /></p><h2 id="publisher-plugins"><WorkspaceText text="Plugins" /> <span>{publisher.plugins.length}</span></h2></div>
        <Link href={marketTargetHref("/market", salonId)}><WorkspaceText text="Explore Market" /> <span aria-hidden="true">→</span></Link></div>
      {publisher.plugins.length ? <div className={`${market.grid} ${styles.grid}`}>{publisher.plugins.map(app => <article className={market.card} key={app.id}>
        <div className={market.cardTop}>{publisher.official ? <AppLogo app={{id:app.id,symbol:app.symbol ?? app.name.slice(0,2),color:app.color ?? "mint"} as MarketApp} /> : <span className={styles.pluginMark} aria-hidden="true">↗</span>}
          <span className={market.category}>{publisher.official ? <WorkspaceText text={app.category ?? "Reylumi plugin"} /> : <WorkspaceText text="Developer app" />}</span></div>
        <h3>{app.name}</h3><span className={market.publisher}>{publisher.official ? <WorkspaceText text="Created by Reylumi" /> : publisher.name}</span>
        <p>{publisher.official ? <WorkspaceText text={app.summary} /> : app.summary}</p>
        {app.availabilityNote && <p role="status"><WorkspaceText text={app.availabilityNote} /></p>}
        <div className={market.priceLine}><strong>{publisher.official ? <WorkspaceText text={app.price} /> : app.price}</strong></div>
        <div className={market.cardBottom}><Link href={marketTargetHref(app.href, salonId)} prefetch={false}><WorkspaceText text="View in Market" /> <span aria-hidden="true">→</span><span className={styles.srOnly}> {app.name}</span></Link></div>
      </article>)}</div> : <p className={styles.empty}><WorkspaceText text="No published plugins are available." /></p>}
    </section>
  </main>;
}
