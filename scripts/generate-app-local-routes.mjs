import { readFile, readdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const extensions = ['.tsx', '.ts', '.jsx', '.js'];
const allRoles = ['guest', 'customer', 'owner', 'staff'];
const auth = new Set(['/login', '/signup', '/forgot-password', '/reset-password', '/account-recovery', '/security-check', '/accept-invite', '/booking/recover']);
const legal = new Set(['/terms', '/privacy', '/community', '/business-terms', '/legal']);
const creation = new Set(['/businesses/create', '/businesses/new', '/salons/new', '/customers/new', '/customers/[customerId]/edit', '/tax-company/install']);
const privateCatalog = new Set(['/account', '/settings', '/salon-settings', '/services', '/staff', '/staff/connections', '/customers', '/customers/[customerId]', '/salon-profile', '/salon-profile/client-transformations', '/beauty', '/businesses', '/salons', '/my-place', '/more', '/permissions', '/roles']);
const live = new Set(['/', '/activity', '/activity/receipts/[ticketId]', '/my-bookings', '/my-bookings/[bookingId]', '/notifications', '/notifications/visits/[visitId]', '/staff/today', '/staff/my-work', '/staff/workday', '/staff/appointments', '/bookings', '/reports', '/payroll', '/payroll/tax-company', '/tax-company', '/tax-company/[salonId]', '/pos-tickets', '/pos-tickets/[ticketId]', '/campaigns', '/support', '/support/[caseId]']);
// These existing HTTPS pages have no reviewed local renderer. Listing them does
// not add a cached DTO, offline authority, capability or new native permission.
const onlinePages = new Map([
  ['/account-deletion/recovery', { roles: allRoles, reason: 'Own deletion status and cancellation stay on HTTPS with a fresh provider session, MFA and unstarted grace-period checks. A saved receipt is status-read only; no pending account workspace admission or offline recovery authority.' }],
  ['/account/tax-documents', { roles: ['customer', 'owner', 'staff'], reason: 'Private personal tax documents require the original authenticated HTTPS session and fresh recipient authorization; no local or offline document snapshot.' }],
  ['/account-recovery/verify-contact', { roles: allRoles, reason: 'Recovery-contact token confirmation remains on its original HTTPS page and does not establish account ownership or a local session.' }],
  ['/forum', { roles: ['customer', 'owner', 'staff'], reason: 'The signed-in forum retains its original HTTPS account, moderation and write authority; no new local renderer or retained private content.' }],
  ['/gift-cards', { roles: allRoles, reason: 'Gift card identity and financial actions retain their original HTTPS authority; no new local wallet snapshot.' }],
  ['/gift-cards/manage', { roles: ['owner'], reason: 'Gift card management requires the original fresh Owner salon authorization and financial handlers.' }],
  ['/market/payroll-data', { roles: ['owner'], reason: 'Payroll downloads require fresh Owner, plugin entitlement and document authorization on the existing HTTPS page.' }],
  ['/market/publishers/[publisherId]', { roles: allRoles, classification: 'business-catalog', reason: 'The existing publisher page uses its canonical HTTPS renderer and current target-salon checks; no new retained native renderer.' }],
  ['/payroll/tax-company/workspace', { roles: ['owner'], reason: 'Tax document workspace and connection/renewal authority remain on the existing authenticated HTTPS page.' }],
  ['/reward-system', { roles: ['owner'], reason: 'Reward administration retains its original fresh salon and plugin authority on HTTPS; no new local management renderer.' }],
  ['/membership', { roles: allRoles, classification: 'business-catalog', reason: 'Current public membership plans and commercial copy use the existing HTTPS page; no new native purchase or cached plan authority.' }],
  ['/explore/posts/[kind]/[postId]', { roles: allRoles, classification: 'business-catalog', reason: 'This canonical post page has no registered local post-kind renderer; use its existing HTTPS page and original content visibility checks.' }],
  ['/pos/portable/display', { roles: ['portable'], reason: 'The paired customer display requires its original live pairing-cookie and generation authority on HTTPS; it is not the local Portable POS renderer.' }],
  ...['/developer-platform', '/developer-platform/guide', '/developer-platform/guide/recovery'].map(route => [route, { roles: [], reason: 'The separate developer portal remains outside the distributed native product and uses its original HTTPS security boundary.' }]),
  ...['/tax', '/tax/[salonId]', '/tax/forgot-password', '/tax/install', '/tax/invite/[token]', '/tax/login', '/tax/profile', '/tax/qa', '/tax/signup'].map(route => [route, { roles: [], reason: 'The separate Tax portal retains its original HTTPS identity, invitation, recipient and QA boundaries; no new native Tax renderer or cached private documents.' }]),
]);

function classify(route) {
  let classification, roles = allRoles, scope = 'public', renderStrategy = 'prepared-public-page', rendererId = `prepared:${route}`, readResources = [], onlineReason = null;
  if (route === '/local-app') return { classification: 'public-static', roles: allRoles, scope: 'public', renderStrategy: 'local-host', rendererId: 'app-local.host', readResources, onlineReason };
  if (onlinePages.has(route)) {
    const policy = onlinePages.get(route);
    classification = policy.classification ?? 'sensitive-writes'; roles = policy.roles;
    scope = 'none'; renderStrategy = 'online-only'; rendererId = null; onlineReason = policy.reason;
  } else if (route === '/beauty/library' || route === '/rewards' || route === '/staff/today/attention') {
    // Mirror already registered native renderers and their existing read rules.
    // In particular page.owner-attention still has retention:none in metadata.
    classification = route === '/beauty/library' ? 'business-catalog' : 'live';
    roles = route === '/staff/today/attention' ? ['owner'] : ['customer', 'owner', 'staff'];
    scope = route === '/staff/today/attention' ? 'workspace' : 'viewer';
    renderStrategy = 'prepared-authorized-page';
    rendererId = route === '/staff/today/attention' ? 'owner.attention' : route === '/beauty/library' ? 'personal.beauty' : 'personal.rewards';
    readResources = route === '/staff/today/attention' ? ['page.owner-attention'] : route === '/beauty/library' ? ['page.beauty'] : [];
  } else if (route === '/help' || route === '/help/[slug]') {
    classification = 'public-static'; renderStrategy = 'bundled-content'; rendererId = route === '/help' ? 'help.home' : 'help.guide';
  } else if (legal.has(route)) classification = 'public-static';
  else if (route === '/notifications/check-in/[attemptId]' || route === '/activity/receipts/[ticketId]/experience' || auth.has(route) || /^\/(?:booking-payment|booking\/manage|deletion-status|ownership\/invite|staff\/invite|check-in|visit|claim)(?:\/|$)/.test(route)
    || route.startsWith('/admin') || creation.has(route) || ['/check-writer', '/qr', '/staff/scan', '/welcome/phone', '/developers/market', '/market-review', '/market/payment-return', '/market/orders/[orderId]', '/market/booking-deposit/payment', '/market/booking-deposit/settings', '/settings/login-security', '/settings/recovery-back-office', '/pos/customer-display', '/pos/customer-display/setup', '/support/guest/[threadId]', '/contact-support', '/payroll/tax-company/settings'].includes(route)) {
    classification = 'sensitive-writes'; scope = 'none'; renderStrategy = 'online-only'; rendererId = null;
    roles = ['/developers/market','/market-review'].includes(route) ? [] : route.startsWith('/admin') ? ['admin'] : route === '/check-writer' ? ['owner'] : route === '/staff/scan' ? ['staff'] : allRoles;
    onlineReason = route.startsWith('/admin') ? 'Administrative authority and private records require the existing fresh online page.' : 'Credential, token, recovery, creation or sensitive confirmation flow uses its existing online page.';
  } else if (route === '/explore' || route.startsWith('/explore/') && route !== '/explore/favorites') {
    classification = 'business-catalog';
  } else if (route === '/market' || route === '/market/booking-deposit') {
    classification = 'business-catalog'; rendererId = 'market'; readResources = ['market.catalog'];
  } else if (route === '/book/[salonId]') {
    classification = 'business-catalog'; scope = 'viewer'; renderStrategy = 'prepared-authorized-page'; roles = allRoles;
  } else if (/^\/pos(?:\/|$)/.test(route)) {
    classification = route === '/pos/settings' ? 'business-catalog' : 'live'; roles = ['owner', 'portable']; scope = 'workspace'; renderStrategy = 'prepared-authorized-page';
    rendererId = route.startsWith('/pos/portable') ? 'pos.portable' : route === '/pos/check-in' ? 'pos.check-in' : route === '/pos' ? 'pos.checkout' : `prepared:${route}`;
  } else if (route === '/explore/favorites' || route === '/more/[section]') {
    classification = 'live'; roles = ['customer', 'owner', 'staff']; scope = 'viewer'; renderStrategy = 'prepared-authorized-page';
    readResources = route === '/explore/favorites' ? ['customer.favorites'] : ['customer.saved-posts', 'customer.following'];
  } else if (privateCatalog.has(route)) {
    classification = 'business-catalog'; roles = ['customer', 'owner', 'staff']; scope = ['services', 'staff', 'salon-settings', 'salon-profile', 'customers'].some(name => route === '/' + name || route.startsWith('/' + name + '/')) ? 'workspace' : 'viewer';
    renderStrategy = 'prepared-authorized-page'; if (route === '/settings') rendererId = 'settings.hub';
  } else if (live.has(route)) {
    classification = 'live'; roles = ['customer', 'owner', 'staff']; scope = 'workspace'; renderStrategy = 'prepared-authorized-page';
    if (route === '/staff/my-work') { scope = 'staff-binding'; roles = ['staff']; rendererId = 'staff.my-work'; readResources = ['staff.my-work']; }
    if (route === '/staff/workday') { scope = 'staff-binding'; roles = ['staff']; rendererId = 'staff.workday'; readResources = ['staff.workday']; }
    if (route === '/staff/appointments') { scope = 'staff-binding'; roles = ['staff']; rendererId = 'staff.schedule'; readResources = ['staff.schedule']; }
    if (route === '/staff/today') { roles = ['owner']; rendererId = 'owner.today'; readResources = ['owner.today']; }
    if (route === '/activity') { scope = 'viewer'; rendererId = 'customer.activity'; readResources = ['customer.activity']; }
    if (route === '/activity/receipts/[ticketId]') { scope = 'viewer'; readResources = ['customer.history']; }
    if (route === '/my-bookings' || route === '/my-bookings/[bookingId]') { scope = 'viewer'; rendererId = 'customer.bookings'; readResources = ['customer.bookings']; }
  } else throw new Error(`Unclassified app page: ${route}. Add an explicit policy; never silently cache a new route.`);
  return { classification, roles, scope, renderStrategy, rendererId, readResources, onlineReason };
}

async function existingFile(base) {
  for (const suffix of [...extensions, ...extensions.map(extension => '/index' + extension)]) {
    try { await access(base + suffix); return base + suffix; } catch { /* Next candidate. */ }
  }
  return null;
}
function moduleBase(root, importer, specifier) {
  if (specifier.startsWith('@/')) return path.join(root, specifier.slice(2));
  if (specifier.startsWith('.')) return path.resolve(path.dirname(importer), specifier);
  return null;
}
async function inspectPage(root, file) {
  const source = await readFile(file, 'utf8'), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = new Map(), clientModules = [];
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node) || !node.importClause || node.importClause.isTypeOnly || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const specifier = node.moduleSpecifier.text, names = [];
    if (node.importClause.name) names.push([node.importClause.name.text, 'default']);
    if (node.importClause.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) for (const item of node.importClause.namedBindings.elements) if (!item.isTypeOnly) names.push([item.name.text, item.propertyName?.text ?? item.name.text]);
    names.forEach(([local, exported]) => imports.set(local, { module: specifier, exported }));
    const base = moduleBase(root, file, specifier), target = base && await existingFile(base);
    if (target && /^\s*["']use client["'];?/.test(await readFile(target, 'utf8'))) clientModules.push({ source: path.relative(root, target).replaceAll('\\', '/'), exports: names.map(([, exported]) => exported) });
  }
  const propsLoaders = new Set();
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^(?:get|load|list|require|resolve)/.test(node.expression.text) && imports.has(node.expression.text)) {
      const imported = imports.get(node.expression.text); propsLoaders.add(`${imported.module}#${imported.exported}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return { clientModules, propsLoaders: [...propsLoaders].sort() };
}

/** Read the real route tree, including groups/layouts, without importing server modules. */
export async function generateAppLocalInventory(root = process.cwd(), options = {}) {
  const app = path.join(root, 'app'), pages = [], layouts = [];
  async function walk(directory) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (item.isDirectory() && !item.name.startsWith('_')) await walk(path.join(directory, item.name));
      else if (item.isFile() && /^(?:page|layout)\.[jt]sx?$/.test(item.name)) (item.name.startsWith('page.') ? pages : layouts).push(path.join(directory, item.name));
    }
  }
  await walk(app);
  const routes = [];
  for (const file of pages) {
    const relative = path.relative(app, file).replaceAll('\\', '/');
    const route = '/' + relative.split('/').slice(0, -1).filter(segment => !segment.startsWith('(') && !segment.startsWith('@')).join('/');
    if (options.routes && !options.routes.includes(route)) continue;
    const ancestors = layouts.filter(layout => file.startsWith(path.dirname(layout) + path.sep)).sort((a, b) => a.length - b.length).map(layout => path.relative(root, layout).replaceAll('\\', '/'));
    const policy = classify(route), modules = await inspectPage(root, file);
    routes.push({ route, source: 'app/' + relative, layouts: ancestors, ...policy, ...modules,
      ui: { availability: 'local-module-registration', source: 'app/' + relative, bundledContent: policy.renderStrategy === 'bundled-content', rendererReady: false, note: 'Only the actual client registry can establish a complete local renderer; inventory never reports a generic shell as done.' },
      data: { policy: policy.scope === 'none' ? 'online-only' : policy.scope === 'public' ? 'public-content' : 'scoped-authorized-snapshot', scope: policy.scope, requiresFreshServerAuthorityForWrites: true },
      actions: 'existing-online-confirmation', authority: 'server-validated-context-and-resource-ownership' });
  }
  if (options.routes?.some(route => !routes.some(row => row.route === route))) throw new Error('Requested app page is missing.');
  routes.sort((a, b) => a.route.localeCompare(b.route));
  return { schemaVersion: 1, pageCount: routes.length, layoutCount: layouts.length, routes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = process.cwd(), output = path.join(root, 'lib/app-local-route-inventory.generated.json');
  const selected = process.argv.find(argument => argument.startsWith('--route='))?.slice(8);
  if (selected && (!selected.startsWith('/') || selected.includes('..') || selected.includes('\\'))) throw new Error('Invalid selected app route.');
  let result = await generateAppLocalInventory(root, selected ? { routes: [selected] } : {});
  if (selected) {
    // A bounded feature update preserves every out-of-scope reviewed policy.
    // Full regeneration still rejects any unclassified page as before.
    const prior = JSON.parse(await readFile(output, 'utf8'));
    const merged = new Map(prior.routes.map(route => [route.route, route]));
    result.routes.forEach(route => merged.set(route.route, route));
    const routes = [...merged.values()].sort((a, b) => a.route.localeCompare(b.route));
    result = { ...prior, pageCount: routes.length, routes };
  }
  const content = JSON.stringify(result, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (await readFile(output, 'utf8') !== content) throw new Error('App local route inventory is stale. Run generate-app-local-routes.mjs.');
  } else await writeFile(output, content);
  console.log(JSON.stringify({ pages: result.pageCount, layouts: result.layoutCount, checked: process.argv.includes('--check') }));
}
