import { useEffect, useState } from 'react';
import AdminModal from './AdminModal';
import { AdminUnit, UnitDetail, fetchUnitDetail } from '../../lib/admin/units';
import { useToast } from './ToastProvider';

type Props = {
  unit: AdminUnit;
  onClose: () => void;
};

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Booking history/current/upcoming are all DERIVED from Booking (never
// duplicated onto InventoryUnit itself — see docs/physical-unit-inventory-
// feasibility-audit.md Section 6), so this is read-only. Until unit-aware
// bookings exist (Booking.unitId is only populated once a booking is made
// through the new, unit-selecting reservation path), these lists are
// correctly empty for a unit nothing has been booked against yet.
export default function UnitDetailModal({ unit, onClose }: Props) {
  const { showError } = useToast();
  const [detail, setDetail] = useState<UnitDetail | null>(null);

  useEffect(() => {
    fetchUnitDetail(unit.id)
      .then(setDetail)
      .catch((err) => showError(err instanceof Error ? err.message : 'Could not load unit details.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit.id]);

  return (
    <AdminModal title={`Unit ${unit.unitId}`} onClose={onClose}>
      <div className="mb-4">
        <p className="text-xs" style={{ color: 'rgba(239,224,205,0.6)' }}>
          {unit.product?.name || '(deleted product)'} — Size {unit.size} — Status <strong>{unit.status.replace(/_/g, ' ')}</strong>
        </p>
        {unit.condition && (
          <p className="text-xs mt-1" style={{ color: 'rgba(239,224,205,0.6)' }}>
            Condition: {unit.condition}
          </p>
        )}
      </div>

      {!detail ? (
        <div className="admin-loading">
          <span className="spinner" /> Loading…
        </div>
      ) : (
        <>
          <section className="mb-4">
            <h3 className="field-label mb-2">Current Booking</h3>
            {detail.currentBooking ? (
              <p className="text-xs">
                {fmtDate(detail.currentBooking.from)} → {fmtDate(detail.currentBooking.to)}
              </p>
            ) : (
              <p className="text-xs" style={{ color: 'rgba(239,224,205,0.5)' }}>
                Not currently rented out.
              </p>
            )}
          </section>

          <section className="mb-4">
            <h3 className="field-label mb-2">Upcoming Bookings</h3>
            {detail.upcomingBookings.length ? (
              <ul className="text-xs" style={{ listStyle: 'none', padding: 0 }}>
                {detail.upcomingBookings.map((b, i) => (
                  <li key={i}>
                    {fmtDate(b.from)} → {fmtDate(b.to)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs" style={{ color: 'rgba(239,224,205,0.5)' }}>
                No upcoming bookings.
              </p>
            )}
          </section>

          <section>
            <h3 className="field-label mb-2">Recent History</h3>
            {detail.history.length ? (
              <ul className="text-xs" style={{ listStyle: 'none', padding: 0 }}>
                {detail.history.map((b, i) => (
                  <li key={i}>
                    {fmtDate(b.from)} → {fmtDate(b.to)} — {b.status}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs" style={{ color: 'rgba(239,224,205,0.5)' }}>
                No bookings recorded for this unit yet.
              </p>
            )}
          </section>
        </>
      )}
    </AdminModal>
  );
}
