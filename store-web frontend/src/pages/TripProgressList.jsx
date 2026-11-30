import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, ArrowRight } from 'lucide-react';
import apiClient from '../api/apiClient';
import notify from '../utils/notify';

export default function TripProgressList() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState("All");
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient.get('/store/trips')
      .then(res => {
        const formatted = res.data.map(trip => {
          const origin = trip.stops?.[0]?.store?.name || 'Unknown Origin';
          const dest = trip.stops?.[trip.stops.length - 1]?.store?.name || 'Unknown Destination';

          return {
            id: trip.code,
            ref: trip.bookings?.[0]?.code || 'No Booking Ref',
            vehicle: trip.vehicle ? `${trip.vehicle.plate} (${trip.vehicle.type})` : 'Unassigned',
            origin: origin,
            dest: dest,
            eta: trip.status === 'Cancelled' ? 'Cancelled by Admin' : (trip.nextStop || 'Calculating...'),
            status: trip.status
          };
        });
        setTrips(formatted);
        setLoading(false);
      })
      .catch(err => {
        console.error("Failed to load store trips", err);
        notify.error(err?.response?.data?.message || 'Failed to load trips. Please try again.');
        setLoading(false);
      });
  }, []);

  const filtered = trips.filter(t => {
    const matchesTab = statusTab === 'All' || t.status === statusTab;
    const matchesSearch =
      t.id.toLowerCase().includes(search.toLowerCase()) ||
      t.ref.toLowerCase().includes(search.toLowerCase());
    return matchesTab && matchesSearch;
  });

  if (loading) return <div className="p-10 text-center text-slate-500">Loading shipments...</div>;

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 p-8">
      <div className="mb-6 flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Inbound Shipments &amp; Trip Progress</h1>
          <p className="text-sm text-slate-500 mt-1">Monitor live GPS tracking, delivery timelines, and confirm item receipts.</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col">
        <div className="p-4 border-b border-slate-100 flex justify-between items-center gap-4 flex-wrap">
          <div className="flex gap-2 flex-wrap">
            {['All', 'Scheduled', 'In transit', 'Completed', 'Cancelled'].map(tab => (
              <button
                key={tab}
                onClick={() => setStatusTab(tab)}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
                  statusTab === tab ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="relative w-72">
            <Search size={16} className="absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Search Trip ID or Booking..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-xs uppercase font-semibold">
              <tr>
                <th className="px-6 py-3">Trip ID</th>
                <th className="px-6 py-3">Booking Ref</th>
                <th className="px-6 py-3">Assigned Vehicle</th>
                <th className="px-6 py-3">Route</th>
                <th className="px-6 py-3">Next Stop / ETA</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map(t => (
                <tr
                  key={t.id}
                  className={`transition-colors cursor-pointer ${
                    t.status === 'Cancelled' ? 'bg-red-50/20 hover:bg-red-50/40' : 'hover:bg-slate-50/80'
                  }`}
                  onClick={() => navigate(`/trip-progress/${t.id}`)}
                >
                  <td className="px-6 py-4 font-bold text-blue-600">{t.id}</td>
                  <td className="px-6 py-4 font-medium text-slate-700">{t.ref}</td>
                  <td className="px-6 py-4 text-slate-600">{t.vehicle}</td>
                  <td className="px-6 py-4 text-slate-500 text-xs">
                    {t.origin} <ArrowRight size={12} className="inline mx-1" /> {t.dest}
                  </td>
                  <td className={`px-6 py-4 font-semibold ${t.status === 'Cancelled' ? 'text-red-600 text-xs' : 'text-slate-900'}`}>
                    {t.eta}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      t.status === 'In transit'
                        ? 'bg-blue-50 text-blue-700 border border-blue-100'
                        : t.status === 'Scheduled'
                        ? 'bg-amber-50 text-amber-700 border border-amber-100'
                        : t.status === 'Cancelled'
                        ? 'bg-red-50 text-red-700 border border-red-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                    }`}>
                      {t.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <button
                      onClick={(e) => { e.stopPropagation(); navigate(`/trip-progress/${t.id}`); }}
                      className={`px-3 py-1.5 font-semibold text-xs rounded-lg transition-colors ${
                        t.status === 'Cancelled'
                          ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          : 'bg-blue-50 text-blue-600 hover:bg-blue-100'
                      }`}
                    >
                      {t.status === 'Cancelled' ? 'View Details →' : 'Track Live →'}
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan="7" className="px-6 py-10 text-center text-slate-500">No trips found for this store.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}