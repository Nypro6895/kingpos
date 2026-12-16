import assert from 'node:assert/strict';
import ts from 'typescript';

const lf = source => source.toString().replaceAll('\r\n', '\n');
function fragment(source) {
  const file = ts.createSourceFile('dialog.tsx', lf(source), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let result;
  const visit = node => {
    if (ts.isConditionalExpression(node) && node.condition.getText(file) === 'editVisible' && ts.isJsxFragment(node.whenFalse)) result = node.whenFalse.getText(file);
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(result, 'Read-only Detail fragment must remain present');
  return result;
}
function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length, 2, `Expected one approved extension anchor: ${before}`);
  return source.replace(before, after);
}
function wrapper(source) {
  const file = ts.createSourceFile('workspace.tsx', lf(source), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const node = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'DetailDrawer');
  assert.ok(node, 'Book must keep its scoped Detail wrapper');
  return node.getText(file);
}
function printed(source) {
  const file = ts.createSourceFile('workspace.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: false }).printFile(file);
}

/** The coordinated release approved only these additions to the read-only body. */
export function assertApprovedDetailBody(current, prior) {
  let expected = fragment(prior);
  expected = replaceOnce(expected, '{booking.public_notes || booking.notes}', '<BookingNote text={booking.public_notes || booking.notes || ""} />');
  const history = '{canManage ? <div className={styles.historyLink}>{customerHistory}</div> : null}';
  expected = replaceOnce(expected, history, `${history}\n        {relatedActions?.(booking, pending)}`);
  assert.equal(fragment(current), expected, 'Detail must differ only by the approved post-note renderer and related actions slot');
}

/** Visual comparisons include the separately approved real note renderer on
 * both sides. Splitting text into URL/text nodes can change glyph rasterization
 * without changing Detail layout; the literal body comparison above still
 * permits only this explicit renderer extension. */
export function approvedDetailVisualBaseline(prior) {
  let source = lf(prior);
  source = replaceOnce(source, '"use client";', '"use client";\nimport { BookingNote } from "@/components/booking-ui/booking-note";');
  return replaceOnce(source, '<p className={styles.note}>{booking.public_notes || booking.notes}</p>', '<p className={styles.note}><BookingNote text={booking.public_notes || booking.notes || ""} /></p>');
}

export function assertApprovedDetailCssPrefix(current, prior) {
  assert.ok(lf(current).startsWith(lf(prior)), 'Every original Detail CSS declaration must remain an exact prefix after Git line-ending normalization');
}

/** Preserve account key, original Detail props and permission checks while adding
 * the separately approved rebook, pending-payment and future-link controls. */
export function assertApprovedDetailWrapper(current, prior) {
  let expected = wrapper(prior);
  expected = replaceOnce(expected, '{ booking, canManage, onClose, options, timezone }', '{ booking, canManage, onClose, onConfirmed, onRepeat, options, timezone }');
  // The retained-shell confirmation release already added this exact callback
  // in d061779; all original scope and permission props remain asserted below.
  expected = replaceOnce(expected, '  onClose: () => void;', '  onClose: () => void;\n  onConfirmed?: (booking: NonNullable<BookingActionResult["committedBooking"]>) => void;\n  onRepeat?: (prefill: OwnerRepeatPrefill) => void;');
  expected = replaceOnce(expected, 'onClose={onClose}', 'onClose={onClose} onConfirmed={onConfirmed}');
  expected = replaceOnce(expected, '  const scope = useExperienceScope()?.context.scope;', '  const scope = useExperienceScope()?.context.scope;\n  const clock = useBookingClock();');
  expected = replaceOnce(expected, 'customerHistory={<HistoryLinkControl owner bookingId={booking.id} timezone={timezone} />} />;', `customerHistory={<HistoryLinkControl owner bookingId={booking.id} timezone={timezone} />}
    relatedActions={(current, pending) => <>
      {canManage && onRepeat ? <OwnerBookAgain booking={current} options={options} date={todayInTimeZone(timezone)} disabled={pending} onRepeat={onRepeat} /> : null}
      {canManage && onRepeat && current.payment_status === "pending" ? <OwnerBookingPaymentLink bookingId={current.id} /> : null}
      {canManage && ["pending", "scheduled", "confirmed"].includes(current.status) && clock > 0 && Date.parse(current.start_at) > clock ? <ResendBookingLink key={current.id} bookingId={current.id} email={current.customer?.email} phone={current.customer?.phone} /> : null}
    </>} />;`);
  assert.equal(printed(wrapper(current)), printed(expected), 'Book Detail wrapper must preserve its original scope/permission props and only the approved related actions');
}
