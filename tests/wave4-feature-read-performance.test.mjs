import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import ts from 'typescript';
// Execute the exact production definitions with delayed, authorized read
// transports. No server, account, provider, database or business write is used.
function load(file, names, globals) {
    const text = readFileSync(file, 'utf8'), ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const nodes = names.map(name => {
        const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
        assert.ok(node, `${file} production function ${name}`);
        return node.getText(ast).replace(/^export\s+(?:default\s+)?/, '');
    });
    const code = transformSync(nodes.join('\n'), { loader: 'tsx', format: 'cjs', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
    return new Function(...Object.keys(globals), `${code}\nreturn {${names.join(',')}};`)(...Object.values(globals));
}
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const turn = () => new Promise(resolve => setImmediate(resolve));
const h = (type, props, ...children) => ({ type, props, children });
const quiet = { warn() { }, error() { } };
function staffReader({ missing = false, fail = false } = {}) {
    const requests = [], users = [{ id: 'account-a', auth_user_id: 'auth-a', display_name: 'A' }, { id: 'account-b', auth_user_id: 'auth-b', display_name: 'B' }];
    const db = { from(table) {
            const query = { table };
            const chain = { select(value) { query.select = value; return chain; }, in(key, ids) { query.key = key; query.ids = ids; return chain; }, eq(key, value) { query.eq = [key, value]; return chain; }, async returns() {
                    requests.push(query);
                    if (fail && query.key === 'auth_user_id')
                        return { error: { message: 'Auth lookup unavailable' } };
                    return { data: table === 'users' ? users.filter(row => query.ids.includes(row[query.key])) : query.ids.map(user_id => ({ user_id, visibility: 'public' })), error: null };
                } };
            return chain;
        } };
    const fn = load('lib/staff-profile.ts', ['loadStaffPresentationUsers'], { STAFF_PRESENTATION_USER_SELECT: 'fields' }).loadStaffPresentationUsers;
    return { requests, run: () => fn({ supabase: db, staff: [{ account_user_id: 'account-a', user_id: 'auth-a' }, ...(missing ? [{ account_user_id: null, user_id: 'auth-b' }] : [])] }) };
}
test('linked Staff identities need only account and public-profile reads', async () => {
    const current = staffReader(), result = await current.run();
    assert.equal(result.byAccountUserId.get('account-a').auth_user_id, 'auth-a');
    assert.equal(result.beautyByAccountUserId.get('account-a').beautyProfileVisibility, 'public');
    assert.equal(current.requests.length, 2);
    assert.deepEqual(current.requests[1].eq, ['visibility', 'public']);
});
test('legacy/mixed Staff identity fallback queries only the missing auth identity; errors still fail', async () => {
    const current = staffReader({ missing: true });
    assert.equal((await current.run()).byAuthUserId.get('auth-b').id, 'account-b');
    assert.deepEqual(current.requests[1].ids, ['auth-b']);
    await assert.rejects(staffReader({ missing: true, fail: true }).run(), /Auth lookup unavailable/);
    const empty = load('lib/staff-profile.ts', ['loadStaffPresentationUsers'], { STAFF_PRESENTATION_USER_SELECT: '' }).loadStaffPresentationUsers;
    await empty({ staff: [], supabase: { from() { throw Error('empty must not read'); } } });
});
function payrollReader() {
    const started = [], staff = deferred(), setting = { cycle: 'weekly' };
    const period = { startDate: '2026-12-03', endDate: '2026-12-10' };
    const fn = load('lib/payroll.ts', ['calculateLivePayrollForAuth'], {
        loadSalonPayrollSetting: async () => setting,
        loadStaffRows: async () => { started.push('staff'); await staff.promise; return []; }, loadStaffPayrollSettings: async () => { started.push('settings'); return []; },
        staffPeriodAt: (_, cursor) => ({ startDate: cursor < '2026-12-08' ? '2026-12-01' : '2026-12-08', endDate: cursor < '2026-12-08' ? '2026-12-07' : '2026-12-14', cycleType: 'weekly' }),
        addDays: date => date === '2026-12-07' ? '2026-12-08' : '2026-12-15',
        calculateScheduledPayrollForAuth: async (_, selected) => ({ lines: [], shopDailyRows: [{ businessDate: selected.startDate, money: 4 }], corrections: [], periodInputs: [selected.startDate] }),
        buildShopSummary: rows => ({ rows: rows.length }), calculateSummary: ({ lines, corrections }) => ({ lines: lines.length, corrections: corrections.length }),
    }).calculateLivePayrollForAuth;
    return { run: () => fn({}, period), started, staff };
}
test('Payroll range projections overlap Staff/settings seed reads and keep canonical period order', async () => {
    const current = payrollReader(), pending = current.run();
    await turn();
    assert.deepEqual(current.started, ['staff', 'settings']);
    current.staff.resolve();
    const result = await pending;
    assert.deepEqual(result.periodInputs, ['2026-12-01', '2026-12-08']);
    assert.deepEqual(result.shopDailyRows, [{ businessDate: '2026-12-08', money: 4 }]);
});
test('Payroll Analytics uses the verified page timezone, preserving bounds, closed/salon filters, sums and ordering', async () => {
    const run = async () => {
        let reads = 0;
        const filters = [];
        const chain = { select() { return this; }, eq(key, value) { filters.push([key, value]); return this; }, gte(key, value) { filters.push([key, value]); return this; }, lte(key, value) { filters.push([key, value]); return this; }, order() { return this; }, range() { return this; }, async returns() { return { data: [{ service_id: 'service', pos_ticket_id: 'ticket', quantity: 2, line_total: 23.45 }] }; } };
        const fn = load('lib/payroll.ts', ['loadPayrollServiceAnalytics'], { getSalonBusinessTimezone: async () => { reads++; return 'America/Chicago'; }, getUtcBoundsForLocalDate: (date, zone) => ({ openedFrom: date + ':' + zone + ':start', openedTo: date + ':' + zone + ':end' }), numberValue: Number, roundMoney: value => Math.round(value * 100) / 100 }).loadPayrollServiceAnalytics;
        const data = await fn({ salon: { id: 'salon' }, supabase: { from: () => chain } }, { startDate: '2026-12-01', endDate: '2026-12-15' }, 'America/Chicago');
        return { data, filters, reads };
    };
    const current = await run();
    assert.equal(current.reads, 0);
    assert.deepEqual(current.data, { rows: [{ count: 2, revenue: 23.45, serviceId: 'service', serviceName: 'Unknown service', ticketCount: 1 }], ticketCount: 1 });
    assert.deepEqual(current.filters, [['salon_id', 'salon'], ['is_removed', false], ['ticket.status', 'closed'], ['ticket.opened_at', '2026-12-01:America/Chicago:start'], ['ticket.opened_at', '2026-12-15:America/Chicago:end']]);
});
function reportsReader() {
    const expense = deferred(), started = [], report = { reportDate: '2026-12-15', lock: { isLocked: true } };
    const fn = load('lib/owner-reports-read.ts', ['loadOwnerReportsRead'], {
        getDefaultReportDate: async () => '2026-12-16', isDateInputValue: () => true, normalizeReportDate: async (value) => value,
        prepareOperationalReport: async () => ({ range: { timeZone: 'America/Chicago' } }), getDailyPosReport: async () => report,
        canEditDailyPosClosing: async () => true, hasPermission: async () => true, canApplyFinancialCorrections: async () => false,
        DAILY_POS_REPORT_PERMISSIONS: { requestCorrection: 'correction' }, loadReportExpensePeriod: () => expense.promise,
        getDailyReportOverview: async (actual) => { assert.equal(actual, report); started.push('overview'); return { expected: 123.45 }; },
    }).loadOwnerReportsRead;
    return { started, expense, run: () => fn({ date: '2026-12-15' }, {}) };
}
test('Reports starts canonical overview when report resolves rather than waiting unrelated expense read', async () => {
    const current = reportsReader(), pending = current.run();
    await turn();
    assert.deepEqual(current.started, ['overview']);
    current.expense.resolve({ period: 1 });
    const result = await pending;
    assert.equal(result.canEdit, false);
    assert.deepEqual(result.accountingOverview, { expected: 123.45 });
    assert.equal(result.report.reportDate, '2026-12-15');
});
test('Reports retains expense fallback and locked-day capability semantics', async () => {
    const current = reportsReader(), running = current.run();
    current.expense.reject(Error('outage'));
    const result = await running;
    assert.match(result.expensePeriod.error, /Payroll schedule/);
    assert.equal(result.canEdit, false);
});
function customerReader(allow = true) {
    const permission = deferred(), ticket = deferred(), started = [], permissions = [];
    const context = { user: { id: 'viewer' } }, customer = { id: 'customer', name: 'Synthetic' };
    const fn = load('lib/customers.ts', ['getCurrentSalonCustomerDetail'], {
        getCurrentSalonCustomer: async () => ({ context, customer }), requireCurrentSalon: () => ({ id: 'salon' }), createAuthenticatedSupabaseServerClient: async () => ({}), isAnonymousWalkInCustomer: () => false,
        loadBookingSummariesForCustomers: async () => ({ bookingIds: ['b'], bookingHistory: ['history'], upcomingBookings: ['future'] }),
        loadBookingEvents: async (args) => { assert.deepEqual(args.bookingIds, ['b']); started.push('events'); return ['event']; },
        hasPermission: async (name) => { permissions.push(name); await permission.promise; return name === 'tickets.view' ? allow : false; },
        loadCustomerTicketsForCustomers: async (args) => { started.push('tickets'); assert.equal(args.canReadTicketSources, allow); await ticket.promise; return [{ id: 't', status: 'closed', totals: { total: 123.45 } }]; },
        loadDuplicateCandidates: async () => { started.push('duplicates'); return []; }, buildCustomerTimeline: value => value,
    }).getCurrentSalonCustomerDetail;
    return { started, permission, ticket, permissions, run: () => fn('customer') };
}
test('Customer details overlaps booking events/duplicate lookup with existing ticket permission/read branch; DTO/order match', async () => {
    const current = customerReader(), pending = current.run();
    await turn();
    assert.deepEqual(current.started, ['duplicates', 'events']);
    current.permission.resolve();
    await turn();
    assert.ok(current.started.includes('tickets'));
    current.ticket.resolve();
    const result = await pending;
    assert.equal(result.data.finalizedSpend, 123.45);
    assert.deepEqual(result.data.bookingHistory, ['history']);
    assert.deepEqual(result.data.timeline.bookingEvents, ['event']);
    assert.deepEqual(current.permissions, ['tickets.view']);
});
test('Customer ticket financial source denial still checks manage fallback and does not grant source access', async () => {
    const current = customerReader(false), pending = current.run();
    current.permission.resolve();
    current.ticket.resolve();
    const result = await pending;
    assert.equal(result.data.finalizedSpend, 123.45);
    assert.deepEqual(current.permissions, ['tickets.view', 'tickets.manage']);
});
function activityReader(count = 9, fail = false) {
    let active = 0, maximum = 0;
    const started = [], gates = [];
    const payload = { ok: true, purchases: Array.from({ length: count }, (_, i) => ({ type: 'purchase', ticketId: `t${i}`, salon: { id: `salon${i}` }, services: [], total: 10, title: 'Purchase', occurredAt: `${i}` })), bookings: [], evidence: [], visits: [] };
    const fn = load('lib/customer-activity.ts', ['getCustomerActivity'], {
        getCurrentKingUser: async () => ({ id: 'viewer' }), createAuthenticatedSupabaseServerClient: async () => ({ rpc: async () => ({ data: structuredClone(payload) }) }),
        activityFailure: code => ({ ok: false, code }), asRecord: value => value ?? {}, asArray: value => Array.isArray(value) ? value : [], readString: value => value, readUuid: value => value,
        mapPurchaseActivity: value => value, mapBookingActivity: value => value, sortDesc: (a, b) => b.occurredAt.localeCompare(a.occurredAt), sortUpcoming: () => 0,
        activityTitle: services => services.map(s => s.name).join(','),
        loadTicketFinancialSourceMap: async (_, salon, ids) => { started.push({ salon, ids }); active++; maximum = Math.max(maximum, active); const gate = deferred(); gates.push(gate); await gate.promise; active--; if (fail && salon === 'salon1')
            throw Error('outage'); return { [ids[0]]: { giftSales: [{ amountCents: 125, last4: '1111' }] } }; },
        console: quiet,
    }).getCustomerActivity;
    return { started, gates, get maximum() { return maximum; }, run: () => fn({ limit: 50 }) };
}
async function drainActivity(reader, pending) { for (let i = 0; i < 12; i++) {
    reader.gates.splice(0).forEach(gate => gate.resolve());
    await turn();
} return pending; }
test('Activity nine-salon enrichment uses bounded4-read waves with exact cents/order/source IDs', async () => {
    const current = activityReader(), pending = current.run();
    await turn();
    assert.equal(current.started.length, 4);
    const result = await drainActivity(current, pending);
    assert.equal(current.maximum, 4);
    assert.equal(result.data.history[0].total, 11.25);
    assert.equal(result.data.salonCount, 9);
    assert.equal(current.started.length, 9);
    assert.deepEqual(current.started, Array.from({ length: 9 }, (_, i) => ({ salon: `salon${i}`, ids: [`t${i}`] })));
    assert.deepEqual(result.data.history.map(item => item.ticketId), ['t8', 't7', 't6', 't5', 't4', 't3', 't2', 't1', 't0']);
});
test('Activity enrichment failure still rejects the entire payload and launches no later salon batch', async () => {
    const current = activityReader(9, true), pending = current.run();
    await turn();
    current.gates.splice(0).forEach(gate => gate.resolve());
    const result = await pending;
    assert.deepEqual(result, { ok: false, code: 'database_error' });
    assert.equal(current.started.length, 4);
});
function exploreReader(salonError = false) {
    const inspiration = deferred(), started = [];
    const fn = load('lib/explore-home.ts', ['getExploreHomeContent'], {
        createAuthenticatedSupabaseServerClient: async () => ({ rpc: async (name) => ({ data: name.endsWith('salons') ? [{ salon_id: 's', section: 'recommended' }] : [], error: salonError && name.endsWith('salons') ? { message: 'denied' } : null }) }),
        createSupabaseServerClient: () => null, HOME_NEW_LIMIT: 6, HOME_RECOMMENDED_LIMIT: 6, HOME_POPULAR_SERVICE_LIMIT: 8,
        getExploreInspirationPage: () => inspiration.promise, getExploreDecisionSignalsBySalonId: async () => { started.push('signals'); return new Map(); },
        loadPublicSalonLogoPaths: async () => { started.push('logos'); return new Map(); }, getPublicSalonOperatingStatusesBySalonId: async () => { started.push('status'); return new Map(); },
        operatingStatusFromMap: () => 'open', mapHomeSalonRow: row => ({ id: row.salon_id, homeSection: row.section }), mapPopularServiceRow: row => row,
        emptyHomeContent: error => ({ error, inspiration: { items: [] }, newSalons: [], recommendedSalons: [], popularServices: [] }), console: quiet,
    }).getExploreHomeContent;
    return { started, inspiration, run: () => fn() };
}
test('Explore home enrichment begins before unrelated inspiration completes, with identical home DTO', async () => {
    const current = exploreReader(), pending = current.run();
    await turn();
    assert.deepEqual(current.started, ['signals', 'logos', 'status']);
    current.inspiration.resolve({ items: ['look'] });
    const result = await pending;
    assert.deepEqual(result.recommendedSalons, [{ id: 's', homeSection: 'recommended' }]);
    assert.deepEqual(result.inspiration, { items: ['look'] });
});
test('Explore failed salon source never enriches unavailable rows; existing public partial failure survives', async () => {
    const current = exploreReader(true), pending = current.run();
    current.inspiration.resolve({ items: [] });
    const result = await pending;
    assert.deepEqual(current.started, []);
    assert.deepEqual(result.recommendedSalons, []);
    assert.match(result.error, /could not be loaded/);
});
function marketReader({ pluginError, paymentError } = {}) {
    const plugin = deferred(), payment = deferred(), calls = [];
    const globals = Object.fromEntries(['marketInstallationCounts', 'serviceRelayInstalled', 'payrollDataPluginInstalled', 'campaignWalletAction', 'checkinReceiptSubscription', 'bookingPolicySubscription', 'bookingDepositState', 'paymentConfig', 'marketTaxCheckoutSettings', 'taxCompanySubscription', 'bookSmsState', 'checkWriterMarketState', 'reylumiMembershipRuntime', 'loadOwnerMarketplace'].map(name => [name, async () => null]));
    Object.assign(globals, { marketBankBillingState: async () => ({ settings: { version: 0 } }), marketPaymentReady: () => false, getExperienceContext: () => ({ scope: 'scope' }), EMPTY_VIETNAMESE_PLUGIN: { active: false },
        vietnamesePluginState: async () => { calls.push('plugin'); await plugin.promise; if (pluginError)
            throw Error(pluginError); return { active: true }; }, marketPaymentSettings: async () => { calls.push('payment'); await payment.promise; if (paymentError)
            throw Error(paymentError); return { enabled: true, vietnamese_published: false }; },
    });
    const fn = load('lib/market-experience-data.ts', ['loadMarketExperienceData'], globals).loadMarketExperienceData;
    return { plugin, payment, calls, run: () => fn({ currentSalon: null }) };
}
test('Market overlaps language/payment settings and preserves partial state plus original failure precedence', async () => {
    for (const failure of [{}, { paymentError: 'payment outage' }, { paymentError: 'payment outage', pluginError: 'plugin outage' }]) {
        const current = marketReader(failure), pending = current.run();
        await turn();
        assert.deepEqual(current.calls, ['plugin', 'payment']);
        current.plugin.resolve();
        current.payment.resolve();
        const result = await pending;
        assert.equal(result.vietnameseState.active, !failure.pluginError);
        assert.equal(result.pluginLoadError, failure.pluginError ?? failure.paymentError ?? '');
    }
});
function campaignQuery(calls, data = []) { const chain = { select: () => chain, eq: (key, value) => { calls.push([key, value]); return chain; }, or: value => { calls.push(['active', value]); return chain; }, order: (key, options) => { calls.push([key, options]); return chain; }, range: async (a, b) => { calls.push(['range', a, b]); return { data, error: null }; } }; return chain; }
function campaignsReader() {
    const counts = { owner: 0, settings: 0 }, calls = [], owner = { context: { currentSalon: { city: 'City', state: 'State', country: 'US' } }, client: { from: () => campaignQuery(calls) }, salonId: 'salon' }, settings = { version: 9 };
    const globals = { requireCampaignOwner: async () => { counts.owner++; return owner; }, ownerCampaignSettings: async () => { counts.settings++; return settings; } };
    const read = load('lib/owner-campaigns.ts', ['readOwnerCampaigns'], {}).readOwnerCampaigns;
    const action = load('app/campaigns/actions.ts', ['loadOwnerCampaignsAction'], { ...globals, readOwnerCampaigns: read }).loadOwnerCampaignsAction;
    const page = load('app/(app)/campaigns/page.tsx', ['loadCampaignPage'], { ...globals, campaignWalletAction: async () => ({ installed: true }), loadOwnerCampaignsAction: action, readOwnerCampaigns: read }).loadCampaignPage;
    return { counts, calls, action, run: () => page({}) };
}
test('Campaign page reuses1 verified installed Owner/settings; each standalone action stays freshly authorized', async () => {
    const current = campaignsReader();
    assert.equal((await current.run()).kind, 'ready');
    assert.deepEqual(current.counts, { owner: 1, settings: 1 });
    assert.equal(current.calls.filter(([key]) => key === 'salon_id').length, 2);
    await current.action(50, true);
    assert.deepEqual(current.counts, { owner: 2, settings: 2 });
    assert.deepEqual(current.calls.at(-1), ['range', 50, 99]);
    await assert.rejects(current.action(-1), /Reopen campaign history/);
});
test('Campaign installed gate denial still prevents campaign row reads', async () => {
    const fn = load('app/campaigns/actions.ts', ['loadOwnerCampaignsAction'], { requireCampaignOwner: async () => { throw Error('denied'); }, ownerCampaignSettings: () => { throw Error('must not read settings'); }, readOwnerCampaigns: () => { throw Error('must not read rows'); } }).loadOwnerCampaignsAction;
    await assert.rejects(fn(), /denied/);
});
function walletReader({ walletError = false, membershipError = false, paymentError = false } = {}) {
    const wallet = deferred(), membership = deferred(), payment = deferred(), calls = [];
    const fn = load('app/campaigns/credit-actions.ts', ['campaignWalletAction'], {
        requireCampaignOwner: async (installed) => { assert.equal(installed, false); return { userId: 'owner', salonId: 'salon', client: { from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => { calls.push('wallet'); await wallet.promise; return { data: { available_credits: 100, payment_owner: 'owner', stripe_payment_method: 'pm', installed: true }, error: walletError ? {} : null }; } }) } }; },
        reylumiMembershipRuntime: async (salon) => { assert.equal(salon, 'salon'); calls.push('membership'); await membership.promise; if (membershipError)
            throw Error('membership outage'); return { balances: [] }; },
        campaignPaymentReady: async () => { calls.push('payment'); await payment.promise; if (paymentError)
            throw Error('payment outage'); return true; }, membershipResourceBalance: () => 0, membershipPluginAccess: (_, __, installed) => installed,
    }).campaignWalletAction;
    return { calls, wallet, membership, payment, run: fn };
}
test('Campaign wallet preserves successful row barrier then overlaps membership/readiness with unchanged money and fallback', async () => {
    for (const paymentError of [false, true]) {
        const current = walletReader({ paymentError }), pending = current.run();
        await turn();
        assert.deepEqual(current.calls, ['wallet']);
        current.wallet.resolve();
        await turn();
        assert.deepEqual(current.calls, ['wallet', 'membership', 'payment']);
        current.membership.resolve();
        current.payment.resolve();
        const result = await pending;
        assert.equal(result.available_credits, 100);
        assert.equal(result.payment_ready, !paymentError);
        assert.equal(result.has_payment_method, true);
    }
});
test('Campaign wallet preserves wallet error before concurrent membership error', async () => {
    const current = walletReader({ walletError: true, membershipError: true }), pending = current.run();
    current.wallet.resolve();
    current.membership.resolve();
    current.payment.resolve();
    await assert.rejects(pending, /Credits are being prepared/);
});
test('authenticated Support skips guest-cookie reads that are not rendered; guest list/error behavior unchanged', async () => {
    for (const signedIn of [true, false]) {
        let guestReads = 0;
        const fn = load('app/(app)/support/page.tsx', ['SupportPage'], { h, cookies: async () => ({ getAll: () => [{ name: 'support-case-guest' }] }), getGuestSupport: async () => { guestReads++; return { summary: 'Guest', status: 'open' }; }, supportRpc: async () => signedIn ? [] : null,
            Link: 'Link', WorkspaceText: 'Text', PublicSupportLanding: 'Landing', SupportRequestForm: 'Form', SupportRequestDate: 'Date', supportStatus: { open: 'Open' },
        }).SupportPage;
        const result = await fn({ searchParams: Promise.resolve({}) });
        assert.ok(result);
        assert.equal(guestReads, signedIn ? 0 : 1);
    }
});
test('admin advertising count starts with dashboard reads only for an authorized reviewer', async () => {
    for (const permitted of [true, false]) {
        const dashboard = deferred();
        let reviews = 0;
        const P = { dashboardRead: 'dashboard', advertisingReview: 'ads', auditRead: 'audit' };
        const globals = { h, Fragment: 'fragment', P, requirePlatformAdmin: async () => ({ userId: 'admin', permissions: permitted ? ['dashboard', 'ads'] : ['dashboard'] }), parseDashboardFilters: () => ({}),
            loadOptionalAdminSection: async (fn) => ({ data: await fn() }), getPlatformAdminDashboard: () => dashboard.promise, loadAdminDashboardWorkspace: async () => [],
            advertisingClient: () => ({ from: () => ({ select() { return this; }, eq: async () => { reviews++; return { count: 3 }; } }) }), filterDashboardQueue: () => ({ counts: { all: 0 } }),
            ...Object.fromEntries(['DashboardSurface', 'DashboardRefresh', 'SectionError', 'DashboardNewAccounts', 'DashboardIcon', 'DashboardWorkspace', 'DashboardOperations', 'DashboardAudit', 'Link'].map(name => [name, name])),
        };
        const fn = load('app/(app)/admin/page.tsx', ['AdminPage'], globals).AdminPage, pending = fn({ searchParams: Promise.resolve({}) });
        await turn();
        assert.equal(reviews, permitted ? 1 : 0);
        dashboard.resolve(undefined);
        await pending;
        assert.equal(reviews, permitted ? 1 : 0);
    }
});
