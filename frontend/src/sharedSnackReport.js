// Combined (cross-employee) snack reports must count a shared snack once, not once per sharer.
// A lone (non-shared) record contributes its full quantity; a shared record contributes only its
// fair share, so summing every sharer's contribution reconstructs the original physical quantity
// -- regardless of how many separate sharing groups exist or how their records interleave.
export function physicalQuantity(record) {
  const sharedCount = Number(record?.sharedCount) > 0 ? Number(record.sharedCount) : 1;
  return Number(record?.quantity) / sharedCount;
}

// Rounds away floating-point noise (e.g. 1.9999999999999998) and drops a trailing ".00".
export function formatQty(value) {
  const n = Math.round(Number(value || 0) * 100) / 100;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}
